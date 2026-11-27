import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { buildSessionModel, getPricing } from '../parser.mjs';

function getHermesDirs() {
  const home = os.homedir();
  const candidates = [
    process.env.HERMES_HOME,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'hermes') : null,
    path.join(home, '.hermes'),
    path.join(home, '.config', 'hermes'),
  ].filter(Boolean);
  return [...new Set(candidates)].filter((d) => {
    try {
      return fs.existsSync(d) && fs.statSync(d).isDirectory();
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

function toMs(ts) {
  const n = Number(ts || 0);
  if (!n) return Date.now();
  // Hermes stores Unix epoch seconds as floats (e.g. 1791276708.76)
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
}

function parseHermesToolCalls(rawToolCalls) {
  if (!rawToolCalls) return [];
  let arr = rawToolCalls;
  if (typeof arr === 'string') {
    try {
      arr = JSON.parse(arr);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((tc) => {
    const fn = tc.function || tc;
    let args = fn.arguments || fn.args || {};
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        args = { raw: args };
      }
    }
    return { name: fn.name || tc.name || 'tool', args };
  });
}

function buildHermesSummaryFromRow(sr, stateDbPath) {
  const sessionId = `hermes:${sr.id}`;
  const model = sr.model || 'hermes';
  const inputTokens = Number(sr.input_tokens || 0) + Number(sr.cache_write_tokens || 0);
  const cacheReadTokens = Number(sr.cache_read_tokens || 0);
  const outputTokens = Number(sr.output_tokens || 0) + Number(sr.reasoning_tokens || 0);
  const totalPromptTokens = inputTokens + cacheReadTokens;

  let costUsd = 0;
  let costSource = 'exact-provider';
  if (typeof sr.actual_cost_usd === 'number') {
    costUsd = sr.actual_cost_usd;
  } else if (typeof sr.estimated_cost_usd === 'number' && sr.cost_status !== 'unknown') {
    costUsd = sr.estimated_cost_usd;
  } else {
    const pricing = getPricing(model);
    costUsd =
      (inputTokens / 1_000_000) * pricing.input +
      (cacheReadTokens / 1_000_000) * pricing.cacheRead +
      (outputTokens / 1_000_000) * pricing.output;
    costSource = pricing.estimated ? 'estimated-api' : 'exact-provider';
  }

  let latestContextSize = totalPromptTokens;
  if (sr.model_config) {
    try {
      const cfg = JSON.parse(sr.model_config);
      if (cfg?._usage_anchor?.prompt_tokens) {
        latestContextSize = Number(cfg._usage_anchor.prompt_tokens);
      }
    } catch {}
  }

  const lastActiveMs = toMs(sr.last_activity_at || sr.ended_at || sr.started_at);
  const requestCount = Number(sr.api_call_count || Math.max(1, Math.floor((sr.message_count || 0) / 2)));

  return {
    id: sessionId,
    rawId: sr.id,
    provider: 'hermes',
    providerLabel: 'Hermes',
    title: sr.title || sr.display_name || `Hermes ${String(sr.id).slice(0, 12)}`,
    model,
    filePath: stateDbPath,
    isSimulation: false,
    lastActiveAt: new Date(lastActiveMs).toISOString(),
    lastActiveMs,
    stepCount: Number(sr.message_count || 0),
    turnCount: Math.max(1, Math.floor((sr.message_count || 1) / 3)),
    requestCount,
    usageSource: 'exact-session-total',
    costSource,
    inferredLiveStatus:
      !sr.ended_at && Date.now() - lastActiveMs < 45_000
        ? { state: 'thinking', detail: sr.last_activity_description || 'Hermes session active...', model, updatedAt: Date.now() }
        : null,
    usage: {
      totalInputTokens: inputTokens,
      totalCacheReadTokens: cacheReadTokens,
      totalOutputTokens: outputTokens,
      totalPromptTokens,
      totalTokens: totalPromptTokens + outputTokens,
      latestContextSize,
      overallCacheHitRate: totalPromptTokens > 0 ? cacheReadTokens / totalPromptTokens : null,
      requestCount,
      toolCallCount: Number(sr.tool_call_count || 0),
      avgLatencyMs: 0,
      estimatedCostUsd: costUsd,
    },
  };
}

export const hermesAdapter = {
  id: 'hermes',
  name: 'Hermes',
  color: '#eab308',
  description: 'Watches Hermes state.db WAL natively for exact token totals, reasoning traces, and tools.',
  setupHint: {
    configPath: '%LOCALAPPDATA%/hermes/state.db or ~/.hermes/state.db',
    snippet: `# Automatic: Agent Pulse watches Hermes state.db-wal natively.
# Override directory with HERMES_HOME=/path/to/hermes`,
  },

  detect() {
    const dirs = getHermesDirs();
    return {
      available: dirs.length > 0,
      paths: dirs,
      watchDirs: dirs,
      mode: 'Live SQLite WAL reader (state.db)',
    };
  },

  async scanSummaries({ fileFingerprints, summaryCache, force }) {
    const dirs = getHermesDirs();
    const changed = [];

    for (const root of dirs) {
      const stateDb = path.join(root, 'state.db');
      if (!fs.existsSync(stateDb)) continue;

      const fp = [statSig(stateDb), statSig(`${stateDb}-wal`), statSig(`${stateDb}-shm`)].join('|');
      if (!force && fileFingerprints.get(stateDb) === fp) continue;

      let db;
      try {
        db = new DatabaseSync(stateDb, { readOnly: true });
        const rows = db
          .prepare(
            `SELECT id, title, display_name, model, model_config, started_at, ended_at, last_activity_at,
                    last_activity_description, message_count, tool_call_count, api_call_count,
                    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
                    actual_cost_usd, estimated_cost_usd, cost_status
             FROM sessions
             WHERE COALESCE(message_count, 0) > 0
             ORDER BY COALESCE(last_activity_at, started_at) DESC
             LIMIT 40`
          )
          .all();

        for (const sr of rows) {
          const summary = buildHermesSummaryFromRow(sr, stateDb);
          const prev = summaryCache.get(summary.id);
          const diff =
            !prev ||
            prev.stepCount !== summary.stepCount ||
            prev.lastActiveMs !== summary.lastActiveMs ||
            prev.usage.totalTokens !== summary.usage.totalTokens;
          summaryCache.set(summary.id, summary);
          if (diff) changed.push(summary);
        }

        fileFingerprints.set(stateDb, fp);
      } catch {
        // DB busy; retry next cycle
      } finally {
        try { db?.close(); } catch {}
      }
    }

    return changed;
  },

  async loadSession(sessionId, summary, { hookEventsBySession }) {
    const stateDb = summary?.filePath;
    const rawId = summary?.rawId || sessionId.replace(/^hermes:/, '');
    if (!stateDb || !fs.existsSync(stateDb)) return null;

    let db;
    try {
      db = new DatabaseSync(stateDb, { readOnly: true });
      const sr = db
        .prepare(
          `SELECT id, title, display_name, model, model_config, started_at, ended_at, last_activity_at,
                  message_count, tool_call_count, api_call_count, input_tokens, output_tokens,
                  cache_read_tokens, cache_write_tokens, reasoning_tokens, actual_cost_usd, estimated_cost_usd, cost_status
           FROM sessions WHERE id = ?`
        )
        .get(rawId);
      if (!sr) return null;

      const msgRows = db
        .prepare(
          `SELECT id, role, content, tool_calls, tool_name, timestamp, token_count, reasoning, reasoning_content
           FROM messages WHERE session_id = ? ORDER BY COALESCE(display_order, id) ASC`
        )
        .all(rawId);

      const rawSteps = [];
      let idx = 0;
      const modelName = sr.model || 'hermes';
      for (const m of msgRows) {
        const createdAt = new Date(toMs(m.timestamp)).toISOString();
        if (m.role === 'user') {
          if (m.content && String(m.content).trim()) {
            rawSteps.push({
              step_index: idx++,
              source: 'USER_EXPLICIT',
              type: 'USER_INPUT',
              status: 'DONE',
              created_at: createdAt,
              content: String(m.content),
            });
          }
        } else if (m.role === 'assistant') {
          const tcs = parseHermesToolCalls(m.tool_calls);
          rawSteps.push({
            step_index: idx++,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: createdAt,
            model: modelName,
            input_tokens: 0,
            cache_read_tokens: 0,
            output_tokens: Number(m.token_count || 0),
            thinking: String(m.reasoning_content || m.reasoning || '').trim(),
            content: String(m.content || ''),
            tool_calls: tcs,
          });
        } else if (m.role === 'tool') {
          rawSteps.push({
            step_index: idx++,
            source: 'TOOL',
            type: 'GENERIC',
            status: 'DONE',
            created_at: createdAt,
            content: String(m.content || '').slice(0, 900),
          });
        }
      }

      const freshSummary = buildHermesSummaryFromRow(sr, stateDb);
      return buildSessionModel(sessionId, rawSteps, {
        filePath: stateDb,
        mtimeMs: freshSummary.lastActiveMs,
        titleOverride: freshSummary.title,
        provider: 'hermes',
        providerLabel: 'Hermes',
        usageSource: 'exact-session-total',
        sessionUsageOverride: {
          inputTokens: freshSummary.usage.totalInputTokens,
          cacheReadTokens: freshSummary.usage.totalCacheReadTokens,
          outputTokens: freshSummary.usage.totalOutputTokens,
          latestContextSize: freshSummary.usage.latestContextSize,
          costUsd: freshSummary.usage.estimatedCostUsd,
          exactCost: freshSummary.costSource === 'exact-provider',
          toolCallCount: freshSummary.usage.toolCallCount,
          hasCacheMetrics: true,
        },
        liveHookEvents: hookEventsBySession.get(sessionId) || [],
      });
    } catch {
      return null;
    } finally {
      try { db?.close(); } catch {}
    }
  },
};
