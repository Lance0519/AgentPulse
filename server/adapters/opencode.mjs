import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { buildSessionModel } from '../parser.mjs';

function getOpenCodeDbPaths() {
  const home = os.homedir();
  const candidates = [
    process.env.OPENCODE_DB_PATH,
    path.join(home, '.local', 'share', 'opencode', 'opencode.db'),
    path.join(home, '.opencode', 'opencode.db'),
  ].filter(Boolean);
  return candidates.filter((p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

function statSig(p) {
  try {
    const s = fs.statSync(p);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return '0:0';
  }
}

export const opencodeAdapter = {
  id: 'opencode',
  name: 'OpenCode',
  color: '#a78bfa',
  description: 'Watches ~/.local/share/opencode/opencode.db-wal live for exact tokens, cost, reasoning, and tools.',
  setupHint: {
    configPath: '~/.local/share/opencode/opencode.db',
    snippet: `# Automatic: Agent Pulse watches OpenCode's live SQLite WAL natively
# via Node.js node:sqlite (zero plugins required).
# Override path with OPENCODE_DB_PATH=/path/to/opencode.db`,
  },

  detect() {
    const paths = getOpenCodeDbPaths();
    return {
      available: paths.length > 0,
      paths,
      watchDirs: paths.map((p) => path.dirname(p)),
      mode: 'Live SQLite WAL (lazy session load)',
    };
  },

  async scanSummaries({ fileFingerprints, summaryCache, force }) {
    const dbPaths = getOpenCodeDbPaths();
    const changed = [];

    for (const dbPath of dbPaths) {
      const fp = [statSig(dbPath), statSig(`${dbPath}-wal`), statSig(`${dbPath}-shm`)].join('|');
      if (!force && fileFingerprints.get(dbPath) === fp) continue;

      let db;
      try {
        db = new DatabaseSync(dbPath, { readOnly: true });
        const rows = db
          .prepare(
            `SELECT id, title, slug, model, cost, tokens_input, tokens_output, tokens_reasoning,
                    tokens_cache_read, tokens_cache_write, time_created, time_updated
             FROM session ORDER BY time_updated DESC LIMIT 40`
          )
          .all();

        const msgStmt = db.prepare(`SELECT data, time_created FROM message WHERE session_id = ? ORDER BY time_created ASC`);
        const toolCounts = new Map();
        try {
          const toolRows = db
            .prepare(`SELECT session_id, COUNT(*) as c FROM part WHERE json_extract(data, '$.type') = 'tool' GROUP BY session_id`)
            .all();
          for (const tr of toolRows) toolCounts.set(tr.session_id, Number(tr.c || 0));
        } catch {}

        for (const sess of rows) {
          const msgs = msgStmt.all(sess.id);
          if (msgs.length === 0) continue;

          let inTok = 0, cacheTok = 0, outTok = 0, cost = 0, reqCount = 0, latestCtx = 0, totalLat = 0, latCnt = 0;
          let modelName = sess.model || 'opencode';
          let isLive = false;

          for (const m of msgs) {
            let md;
            try { md = JSON.parse(m.data); } catch { continue; }
            if (md.role !== 'assistant') continue;
            reqCount += 1;
            if (md.modelID) modelName = md.modelID;
            const tok = md.tokens || {};
            const iT = Number(tok.input || 0) + Number(tok.cache?.write || 0);
            const cT = Number(tok.cache?.read || 0);
            const oT = Number(tok.output || 0) + Number(tok.reasoning || 0);
            inTok += iT;
            cacheTok += cT;
            outTok += oT;
            if (iT + cT > 0) latestCtx = iT + cT;
            if (typeof md.cost === 'number') cost += md.cost;
            if (md.time?.completed && md.time?.created) {
              const d = md.time.completed - md.time.created;
              if (d > 0 && d < 300_000) { totalLat += d; latCnt += 1; }
            } else if (!md.time?.completed && Date.now() - (md.time?.created || m.time_created || 0) < 120_000) {
              isLive = true;
            }
          }

          const totalPromptTokens = inTok + cacheTok;
          const mtimeMs = sess.time_updated || sess.time_created || Date.now();
          const sessionId = `opencode:${sess.id}`;

          const summary = {
            id: sessionId,
            rawId: sess.id,
            provider: 'opencode',
            providerLabel: 'OpenCode',
            title: sess.title || sess.slug || `OpenCode ${sess.id.slice(0, 10)}`,
            model: modelName,
            filePath: dbPath,
            isSimulation: false,
            lastActiveAt: new Date(mtimeMs).toISOString(),
            lastActiveMs: mtimeMs,
            stepCount: msgs.length,
            turnCount: Math.max(1, msgs.length - reqCount),
            requestCount: reqCount,
            usageSource: 'exact-per-turn',
            costSource: 'exact-provider',
            inferredLiveStatus: isLive
              ? { state: 'thinking', detail: 'OpenCode model streaming...', model: modelName, updatedAt: Date.now() }
              : null,
            usage: {
              totalInputTokens: inTok,
              totalCacheReadTokens: cacheTok,
              totalOutputTokens: outTok,
              totalPromptTokens,
              totalTokens: totalPromptTokens + outTok,
              latestContextSize: latestCtx,
              overallCacheHitRate: totalPromptTokens > 0 ? cacheTok / totalPromptTokens : null,
              requestCount: reqCount,
              toolCallCount: toolCounts.get(sess.id) || 0,
              avgLatencyMs: latCnt > 0 ? Math.round(totalLat / latCnt) : 0,
              estimatedCostUsd: cost,
            },
          };

          const prev = summaryCache.get(sessionId);
          const diff = !prev || prev.stepCount !== summary.stepCount || prev.usage.totalTokens !== summary.usage.totalTokens || isLive;
          summaryCache.set(sessionId, summary);
          if (diff) changed.push(summary);
        }

        fileFingerprints.set(dbPath, fp);
      } catch {
        // DB busy; retry next cycle
      } finally {
        try { db?.close(); } catch {}
      }
    }

    return changed;
  },

  async loadSession(sessionId, summary, { hookEventsBySession }) {
    const dbPath = summary?.filePath;
    const rawId = summary?.rawId || sessionId.replace(/^opencode:/, '');
    if (!dbPath || !fs.existsSync(dbPath)) return null;

    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const sess = db.prepare(`SELECT id, title, slug, model, time_created, time_updated FROM session WHERE id = ?`).get(rawId);
      if (!sess) return null;

      const messages = db.prepare(`SELECT id, time_created, time_updated, data FROM message WHERE session_id = ? ORDER BY time_created ASC`).all(rawId);
      const parts = db.prepare(`SELECT id, message_id, time_created, data FROM part WHERE session_id = ? ORDER BY time_created ASC`).all(rawId);

      const partsByMsg = new Map();
      for (const p of parts) {
        if (!partsByMsg.has(p.message_id)) partsByMsg.set(p.message_id, []);
        try { partsByMsg.get(p.message_id).push(JSON.parse(p.data)); } catch {}
      }

      const rawSteps = [];
      let stepIdx = 0;
      let activeLiveStatus = null;

      for (const m of messages) {
        let md;
        try { md = JSON.parse(m.data); } catch { continue; }
        const msgParts = partsByMsg.get(m.id) || [];
        const createdAt = new Date(md.time?.created || m.time_created || Date.now()).toISOString();

        if (md.role === 'user') {
          const userText = msgParts.filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n').trim();
          rawSteps.push({
            step_index: stepIdx++,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: createdAt,
            content: userText || sess.title || 'OpenCode prompt',
          });
        } else if (md.role === 'assistant') {
          const reasoningTexts = [];
          const textOutputs = [];
          const toolCalls = [];
          const toolResultTexts = [];
          let runningToolName = null;

          for (const p of msgParts) {
            if (p.type === 'reasoning' && p.text) reasoningTexts.push(p.text);
            else if (p.type === 'text' && p.text) textOutputs.push(p.text);
            else if (p.type === 'tool') {
              if (p.state?.status === 'running' || p.state?.status === 'pending') runningToolName = p.tool || 'tool';
              toolCalls.push({ name: p.tool || 'tool', args: p.state?.input || {} });
              if (p.state?.output) toolResultTexts.push(String(p.state.output).slice(0, 900));
            }
          }

          const isAssistantOpen = !md.time?.completed && Date.now() - (md.time?.created || m.time_created || 0) < 120_000;
          if (runningToolName) {
            activeLiveStatus = { state: 'tool', detail: `Running ${runningToolName}...`, model: md.modelID || sess.model || 'opencode', toolName: runningToolName, updatedAt: Date.now() };
          } else if (isAssistantOpen) {
            activeLiveStatus = { state: 'thinking', detail: reasoningTexts[reasoningTexts.length - 1]?.slice(0, 90) || 'OpenCode model streaming...', model: md.modelID || sess.model || 'opencode', updatedAt: Date.now() };
          }

          const tok = md.tokens || {};
          rawSteps.push({
            step_index: stepIdx++,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: isAssistantOpen ? 'RUNNING' : 'DONE',
            created_at: createdAt,
            model: md.modelID || sess.model || 'opencode',
            input_tokens: Number(tok.input || 0) + Number(tok.cache?.write || 0),
            cache_read_tokens: Number(tok.cache?.read || 0),
            output_tokens: Number(tok.output || 0) + Number(tok.reasoning || 0),
            cost_override: typeof md.cost === 'number' ? md.cost : 0, // Honor exact $0 for free models!
            latency_override_ms: md.time?.completed && md.time?.created ? Math.max(0, md.time.completed - md.time.created) : undefined,
            thinking: reasoningTexts.join('\n\n'),
            content: textOutputs.join('\n'),
            tool_calls: toolCalls,
          });

          for (const outText of toolResultTexts) {
            rawSteps.push({ step_index: stepIdx++, source: 'TOOL', type: 'GENERIC', status: 'DONE', created_at: createdAt, content: outText });
          }
        }
      }

      const model = buildSessionModel(sessionId, rawSteps, {
        filePath: dbPath,
        mtimeMs: sess.time_updated || sess.time_created || Date.now(),
        titleOverride: sess.title || sess.slug || undefined,
        provider: 'opencode',
        providerLabel: 'OpenCode',
        usageSource: 'exact-per-turn',
        liveHookEvents: hookEventsBySession.get(sessionId) || [],
      });
      if (activeLiveStatus) model.inferredLiveStatus = activeLiveStatus;
      return model;
    } catch {
      return null;
    } finally {
      try { db?.close(); } catch {}
    }
  },
};
