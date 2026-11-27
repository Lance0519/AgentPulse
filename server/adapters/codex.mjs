import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { buildSessionModel, getPricing } from '../parser.mjs';

function getCodexDir() {
  const dir = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : null;
  } catch {
    return null;
  }
}

function statSig(p) {
  try {
    const s = fs.statSync(p);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return '0:0';
  }
}

function sqliteSig(dbPath) {
  return [statSig(dbPath), statSig(`${dbPath}-wal`), statSig(`${dbPath}-shm`)].join('|');
}

export const codexAdapter = {
  id: 'codex',
  name: 'Codex',
  color: '#10b981',
  description: 'Reads ~/.codex SQLite WAL thread store (state_5 + thread_history_1) accurately with zero fabricated splits.',
  setupHint: {
    configPath: '~/.codex/config.toml',
    snippet: `# Automatic real-time WAL watching on ~/.codex/thread_history_1.sqlite-wal.
# Optional notify hook in ~/.codex/config.toml:
notify = ["node", "<path-to-AgentPulse>/.agents/telemetry-hook.mjs"]`,
  },

  detect() {
    const dir = getCodexDir();
    return {
      available: Boolean(dir),
      paths: dir ? [dir] : [],
      watchDirs: dir ? [dir, path.join(dir, 'sessions')].filter((d) => fs.existsSync(d)) : [],
      mode: 'Live SQLite WAL (lazy session load)',
    };
  },

  async scanSummaries({ fileFingerprints, summaryCache, force }) {
    const codexDir = getCodexDir();
    if (!codexDir) return [];

    const stateDbPath = path.join(codexDir, 'state_5.sqlite');
    const histDbPath = path.join(codexDir, 'thread_history_1.sqlite');
    if (!fs.existsSync(stateDbPath) || !fs.existsSync(histDbPath)) return [];

    const fpKey = `codex:sqlite:${histDbPath}`;
    const fp = `${sqliteSig(stateDbPath)}||${sqliteSig(histDbPath)}`;
    if (!force && fileFingerprints.get(fpKey) === fp) return [];

    const changed = [];
    let stateDb, histDb;
    try {
      stateDb = new DatabaseSync(stateDbPath, { readOnly: true });
      histDb = new DatabaseSync(histDbPath, { readOnly: true });

      const threads = stateDb
        .prepare(
          `SELECT id, title, name, first_user_message, model, tokens_used, cwd, created_at_ms, updated_at_ms, created_at, updated_at
           FROM threads ORDER BY COALESCE(updated_at_ms, updated_at * 1000) DESC LIMIT 40`
        )
        .all();

      const itemsStmt = histDb.prepare(`SELECT item_type, item_json FROM thread_items WHERE thread_id = ?`);
      const turnStmt = histDb.prepare(
        `SELECT COUNT(*) as turns, AVG(CASE WHEN duration_ms > 0 THEN duration_ms END) as avgMs FROM thread_turns WHERE thread_id = ?`
      );
      const latestTurnStmt = histDb.prepare(
        `SELECT status FROM thread_turns WHERE thread_id = ? ORDER BY rollout_ordinal DESC LIMIT 1`
      );

      for (const t of threads) {
        const itemRows = itemsStmt.all(t.id);
        const itemCount = itemRows.length;
        if (itemCount === 0) continue;

        let exactReqCount = 0;
        let exactToolCount = 0;
        for (const it of itemRows) {
          if (it.item_type === 'agentMessage') {
            exactReqCount += 1;
          } else if (it.item_type === 'commandExecution') {
            exactReqCount += 1;
            exactToolCount += 1;
          } else if (it.item_type === 'fileChange') {
            exactReqCount += 1;
            try {
              const parsed = JSON.parse(it.item_json);
              if (Array.isArray(parsed.changes)) exactToolCount += parsed.changes.length;
            } catch {}
          }
        }

        const turnInfo = turnStmt.get(t.id) || {};
        const latestTurn = latestTurnStmt.get(t.id);
        const isInFlight =
          latestTurn && ['running', 'in_progress', 'inProgress', 'pending'].includes(String(latestTurn.status || ''));

        const model = t.model || 'codex';
        const totalTokens = Number(t.tokens_used || 0);
        const pricing = getPricing(model);
        const estCost = (totalTokens / 1_000_000) * pricing.input;
        const mtimeMs = t.updated_at_ms || (t.updated_at ? t.updated_at * 1000 : Date.now());
        const sessionId = `codex:${t.id}`;

        const summary = {
          id: sessionId,
          rawId: t.id,
          provider: 'codex',
          providerLabel: 'Codex',
          title: t.title || t.name || (t.first_user_message || '').slice(0, 72) || `Codex ${t.id.slice(0, 8)}`,
          model,
          filePath: histDbPath,
          stateDbPath,
          isSimulation: false,
          lastActiveAt: new Date(mtimeMs).toISOString(),
          lastActiveMs: mtimeMs,
          stepCount: itemCount,
          turnCount: Number(turnInfo.turns || 1),
          requestCount: exactReqCount,
          usageSource: 'exact-thread-total',
          costSource: 'estimated-api',
          inferredLiveStatus: isInFlight
            ? { state: 'thinking', detail: 'Codex turn in progress...', model, updatedAt: Date.now() }
            : null,
          usage: {
            totalInputTokens: totalTokens,
            totalCacheReadTokens: 0,
            totalOutputTokens: 0,
            totalPromptTokens: totalTokens,
            totalTokens,
            latestContextSize: totalTokens,
            overallCacheHitRate: null,
            requestCount: exactReqCount,
            toolCallCount: exactToolCount,
            avgLatencyMs: Math.round(Number(turnInfo.avgMs || 0)),
            estimatedCostUsd: estCost,
          },
        };

        const prev = summaryCache.get(sessionId);
        const diff = !prev || prev.stepCount !== summary.stepCount || prev.lastActiveMs !== summary.lastActiveMs || isInFlight;
        summaryCache.set(sessionId, summary);
        if (diff) changed.push(summary);
      }

      fileFingerprints.set(fpKey, fp);
    } catch {
      // Retry next cycle if DB locked
    } finally {
      try { stateDb?.close(); } catch {}
      try { histDb?.close(); } catch {}
    }

    return changed;
  },

  async loadSession(sessionId, summary, { hookEventsBySession }) {
    const codexDir = getCodexDir();
    if (!codexDir) return null;
    const rawId = summary?.rawId || sessionId.replace(/^codex:/, '');
    const stateDbPath = path.join(codexDir, 'state_5.sqlite');
    const histDbPath = path.join(codexDir, 'thread_history_1.sqlite');
    if (!fs.existsSync(stateDbPath) || !fs.existsSync(histDbPath)) return null;

    let stateDb, histDb;
    try {
      stateDb = new DatabaseSync(stateDbPath, { readOnly: true });
      histDb = new DatabaseSync(histDbPath, { readOnly: true });

      const thread = stateDb.prepare(`SELECT * FROM threads WHERE id = ?`).get(rawId);
      if (!thread) return null;

      const items = histDb
        .prepare(
          `SELECT turn_id, item_id, item_type, item_json, created_at_ms, started_at_ms, completed_at_ms
           FROM thread_items WHERE thread_id = ? ORDER BY rollout_ordinal ASC, created_at_ms ASC`
        )
        .all(rawId);

      const modelName = thread.model || 'codex';
      const rawSteps = [];
      let stepIdx = 0;

      for (const row of items) {
        let item;
        try {
          item = JSON.parse(row.item_json);
        } catch {
          continue;
        }
        const tsMs = row.created_at_ms || row.started_at_ms || thread.updated_at_ms || Date.now();
        const createdAt = new Date(tsMs).toISOString();
        const durationMs =
          row.completed_at_ms && row.started_at_ms ? Math.max(0, row.completed_at_ms - row.started_at_ms) : undefined;

        if (row.item_type === 'userMessage') {
          const text = Array.isArray(item.content)
            ? item.content.map((c) => c.text || '').join('\n').trim()
            : String(item.text || '');
          rawSteps.push({
            step_index: stepIdx++,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: createdAt,
            content: text || thread.first_user_message || thread.title || 'Codex task',
          });
        } else if (row.item_type === 'agentMessage') {
          const isCommentary = item.phase === 'commentary' || item.phase === 'reasoning';
          rawSteps.push({
            step_index: stepIdx++,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: createdAt,
            model: modelName,
            input_tokens: 0,
            output_tokens: 0,
            latency_override_ms: durationMs,
            thinking: isCommentary ? item.text || '' : '',
            content: isCommentary ? '' : item.text || '',
            tool_calls: [],
          });
        } else if (row.item_type === 'commandExecution') {
          rawSteps.push({
            step_index: stepIdx++,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: row.completed_at_ms ? 'DONE' : 'RUNNING',
            created_at: createdAt,
            model: modelName,
            input_tokens: 0,
            output_tokens: 0,
            latency_override_ms: durationMs,
            thinking: item.description || '',
            tool_calls: [{ name: 'run_command', args: { CommandLine: String(item.command || ''), cwd: item.cwd || '' } }],
          });
          if (item.aggregatedOutput || item.output) {
            rawSteps.push({
              step_index: stepIdx++,
              source: 'TOOL',
              type: 'GENERIC',
              status: item.exitCode && item.exitCode !== 0 ? 'WARNING' : 'DONE',
              created_at: new Date(row.completed_at_ms || tsMs).toISOString(),
              content: String(item.aggregatedOutput || item.output || '').slice(0, 900),
            });
          }
        } else if (row.item_type === 'fileChange') {
          const changes = Array.isArray(item.changes) ? item.changes : [];
          rawSteps.push({
            step_index: stepIdx++,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: createdAt,
            model: modelName,
            input_tokens: 0,
            output_tokens: 0,
            latency_override_ms: durationMs,
            thinking: `Modifying ${changes.length} file(s) in workspace.`,
            tool_calls: changes.map((ch) => ({
              name: ch.kind?.type === 'create' ? 'write_file' : 'edit_file',
              args: { Path: ch.path || 'workspace-file', diff: ch.diff || '' },
            })),
          });
        }
      }

      const totalTokens = Number(thread.tokens_used || 0);
      const pricing = getPricing(modelName);
      const mtimeMs = thread.updated_at_ms || (thread.updated_at ? thread.updated_at * 1000 : Date.now());

      return buildSessionModel(sessionId, rawSteps, {
        filePath: histDbPath,
        mtimeMs,
        titleOverride: thread.title || thread.name || undefined,
        provider: 'codex',
        providerLabel: 'Codex',
        usageSource: 'exact-thread-total',
        sessionUsageOverride: {
          inputTokens: totalTokens,
          cacheReadTokens: 0,
          outputTokens: 0,
          latestContextSize: totalTokens,
          costUsd: (totalTokens / 1_000_000) * pricing.input,
          exactCost: false,
          hasCacheMetrics: false,
        },
        liveHookEvents: hookEventsBySession.get(sessionId) || [],
      });
    } catch {
      return null;
    } finally {
      try { stateDb?.close(); } catch {}
      try { histDb?.close(); } catch {}
    }
  },
};
