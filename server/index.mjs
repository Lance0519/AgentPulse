import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSessionModel } from './parser.mjs';
import { ADAPTERS, getAdapterStatuses } from './adapters/index.mjs';
import { ingestStepPayload } from './adapters/universal.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const THEMES_DIR = path.join(os.homedir(), '.agent-pulse');
const THEMES_FILE = path.join(THEMES_DIR, 'themes.json');

function loadThemeStore() {
  try {
    if (fs.existsSync(THEMES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(THEMES_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          activeThemeId: typeof parsed.activeThemeId === 'string' ? parsed.activeThemeId : 'zinc-dark',
          customThemes: Array.isArray(parsed.customThemes) ? parsed.customThemes.slice(0, 50) : [],
        };
      }
    }
  } catch {}
  return { activeThemeId: 'zinc-dark', customThemes: [] };
}

function saveThemeStore(payload) {
  const safe = {
    activeThemeId: typeof payload?.activeThemeId === 'string' && payload.activeThemeId.trim()
      ? payload.activeThemeId.trim().slice(0, 80)
      : 'zinc-dark',
    customThemes: Array.isArray(payload?.customThemes)
      ? payload.customThemes.filter((t) => t && typeof t === 'object' && typeof t.id === 'string').slice(0, 50)
      : [],
  };
  fs.mkdirSync(THEMES_DIR, { recursive: true });
  const tmpFile = `${THEMES_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(safe, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpFile, THEMES_FILE);
  return safe;
}

// Low-RAM Two-Tier Cache:
// 1. summaryCache: ~1 KB metadata per session (all 155+ sessions fit in < 250 KB!)
// 2. fullSessionLRU: at most MAX_FULL_SESSIONS (3) parsed step arrays in RAM at once!
const MAX_FULL_SESSIONS = 3;
const summaryCache = new Map();
const fullSessionLRU = new Map();
const fileFingerprints = new Map();
const hookEventsBySession = new Map();
const globalHookFeed = [];
const liveActivityFeed = [];
const alertedAnomalyIds = new Set();
const liveAgentStatus = new Map();
const sseClients = new Set();
const fsWatchers = [];

function emitAlert({ kind, title, message, provider = 'antigravity', sessionId = '' }) {
  const alert = {
    id: `alt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    at: new Date().toISOString(),
    kind, // 'completed' | 'error' | 'anomaly'
    title,
    message,
    provider,
    sessionId,
  };
  broadcast('alert_event', alert);
  return alert;
}

const adapterById = new Map(ADAPTERS.map((a) => [a.id, a]));

function getMemoryMb() {
  const m = process.memoryUsage();
  return {
    rss: Math.round((m.rss / 1048576) * 10) / 10,
    heapUsed: Math.round((m.heapUsed / 1048576) * 10) / 10,
  };
}

function putFullSession(id, fullObj) {
  if (fullSessionLRU.has(id)) fullSessionLRU.delete(id);
  fullSessionLRU.set(id, fullObj);
  while (fullSessionLRU.size > MAX_FULL_SESSIONS) {
    const oldestKey = fullSessionLRU.keys().next().value;
    fullSessionLRU.delete(oldestKey);
  }
}

async function getOrLoadFullSession(id, forceReload = false) {
  if (!forceReload && fullSessionLRU.has(id)) {
    const cached = fullSessionLRU.get(id);
    // Refresh LRU order
    fullSessionLRU.delete(id);
    fullSessionLRU.set(id, cached);
    return cached;
  }

  const summary = summaryCache.get(id);
  if (!summary) return null;
  if (summary.isSimulation && fullSessionLRU.has(id)) return fullSessionLRU.get(id);

  const adapter = adapterById.get(summary.provider || 'antigravity');
  if (!adapter || typeof adapter.loadSession !== 'function') return null;

  const full = await adapter.loadSession(id, summary, { hookEventsBySession });
  if (full) {
    putFullSession(id, full);
  }
  return full;
}

function broadcast(eventName, payload) {
  if (sseClients.size === 0) return;
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

function pushActivity(entry) {
  const item = {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    at: new Date().toISOString(),
    atMs: Date.now(),
    ...entry,
  };
  liveActivityFeed.unshift(item);
  if (liveActivityFeed.length > 60) liveActivityFeed.length = 60;
  broadcast('activity_event', item);
  return item;
}

function getProviderStats() {
  const byProvider = {};
  for (const s of summaryCache.values()) {
    const p = s.provider || 'antigravity';
    if (!byProvider[p]) {
      byProvider[p] = {
        provider: p,
        providerLabel: s.providerLabel || p,
        sessions: 0,
        requests: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        toolCalls: 0,
        estimatedCostUsd: 0,
      };
    }
    const b = byProvider[p];
    b.sessions += 1;
    b.requests += s.usage?.requestCount || 0;
    b.inputTokens += s.usage?.totalInputTokens || 0;
    b.cacheReadTokens += s.usage?.totalCacheReadTokens || 0;
    b.outputTokens += s.usage?.totalOutputTokens || 0;
    b.toolCalls += s.usage?.toolCallCount || 0;
    b.estimatedCostUsd += s.usage?.estimatedCostUsd || 0;
  }
  return Object.values(byProvider).sort((a, b) => b.requests - a.requests);
}

function getSessionSummaries() {
  const now = Date.now();
  return Array.from(summaryCache.values())
    .map((s) => {
      const live = liveAgentStatus.get(s.id) || s.inferredLiveStatus || null;
      const recentlyModified = now - (s.lastActiveMs || 0) < 20_000;
      const isLiveActive =
        (live && live.state !== 'idle' && now - (live.updatedAt || 0) < 60_000) || recentlyModified;
      return {
        id: s.id,
        provider: s.provider || 'antigravity',
        providerLabel: s.providerLabel || 'Antigravity',
        title: s.title,
        model: s.model,
        isSimulation: Boolean(s.isSimulation),
        lastActiveAt: s.lastActiveAt,
        lastActiveMs: s.lastActiveMs,
        stepCount: s.stepCount,
        turnCount: s.turnCount,
        requestCount: s.requestCount,
        usageSource: s.usageSource || 'exact-per-turn',
        costSource: s.costSource || 'estimated-api',
        usage: s.usage,
        liveStatus: live || { state: isLiveActive ? 'active' : 'idle', updatedAt: s.lastActiveMs },
        isLiveActive,
      };
    })
    .sort((a, b) => b.lastActiveMs - a.lastActiveMs);
}

let isInitialScanComplete = false;
let scanInProgress = false;

async function scanAllAdapters(force = false) {
  if (scanInProgress) return 0;
  scanInProgress = true;
  try {
    const prevCounts = new Map();
    if (isInitialScanComplete) {
      for (const [id, s] of summaryCache.entries()) prevCounts.set(id, s.stepCount);
    }

    const changedSummaries = [];
    for (const adapter of ADAPTERS) {
      try {
        const updated = await adapter.scanSummaries({
          fileFingerprints,
          summaryCache,
          force,
        });
        if (Array.isArray(updated) && updated.length > 0) {
          changedSummaries.push(...updated);
        }
      } catch {
        // Isolate adapter failures
      }
    }

    if (changedSummaries.length > 0) {
      for (const summary of changedSummaries) {
        if (summary.inferredLiveStatus) {
          liveAgentStatus.set(summary.id, summary.inferredLiveStatus);
          broadcast('live_status', { sessionId: summary.id, status: summary.inferredLiveStatus });
        }

        // Only reload & broadcast full session payload if it's currently open in the LRU cache (or newly active after startup)!
        const shouldPushFull = fullSessionLRU.has(summary.id) || (isInitialScanComplete && changedSummaries.length <= 2);
        if (shouldPushFull && isInitialScanComplete) {
          const full = await getOrLoadFullSession(summary.id, true);
          if (full) {
            const oldCount = prevCounts.get(summary.id) || 0;
            if (full.stepCount > oldCount) {
              const last = full.steps[full.steps.length - 1];
              if (last?.type === 'PLANNER_RESPONSE') {
                const tools = last.toolCalls?.map((t) => `${t.name}(${t.target?.label || ''})`).join(', ');
                pushActivity({
                  sessionId: full.id,
                  provider: full.provider,
                  providerLabel: full.providerLabel,
                  kind: last.toolCalls?.length ? 'tool' : 'response',
                  label: last.toolCalls?.length ? `Req #${last.requestIndex} → ${tools}` : `Req #${last.requestIndex} (${last.phase})`,
                  detail: last.thinking ? last.thinking.slice(0, 110) : (last.content || '').slice(0, 110),
                  stepIndex: last.stepIndex,
                });
              } else if (last?.type === 'USER_INPUT') {
                pushActivity({
                  sessionId: full.id,
                  provider: full.provider,
                  providerLabel: full.providerLabel,
                  kind: 'user',
                  label: 'User prompt',
                  detail: (last.content || '').slice(0, 110),
                  stepIndex: last.stepIndex,
                });
              }
            }
            // Emit alert on newly detected loop or cache-drop anomalies
            for (const an of full.anomalies || []) {
              const key = `${full.id}::${an.id}`;
              if (!alertedAnomalyIds.has(key)) {
                alertedAnomalyIds.add(key);
                if (alertedAnomalyIds.size > 300) alertedAnomalyIds.clear();
                emitAlert({
                  kind: 'anomaly',
                  title: `${full.providerLabel}: ${an.title}`,
                  message: an.detail,
                  provider: full.provider,
                  sessionId: full.id,
                });
              }
            }
            broadcast('session_update', {
              ...full,
              liveStatus: liveAgentStatus.get(full.id) || summary.inferredLiveStatus || { state: 'idle', updatedAt: full.lastActiveMs },
            });
          }
        }
      }

      broadcast('sessions_updated', {
        sessions: getSessionSummaries(),
        adapters: getAdapterStatuses(summaryCache),
        providerStats: getProviderStats(),
        memoryMb: getMemoryMb(),
        updatedIds: changedSummaries.map((s) => s.id),
      });
    }

    isInitialScanComplete = true;
    return changedSummaries.length;
  } finally {
    scanInProgress = false;
  }
}

// Native OS fs.watch (80ms debounce) for instant live updates without burning CPU/RAM
let watchDebounceTimer = null;
function triggerFastScan() {
  if (watchDebounceTimer) return;
  watchDebounceTimer = setTimeout(() => {
    watchDebounceTimer = null;
    scanAllAdapters(false);
  }, 80);
}

function setupFileWatchers() {
  const watchedPaths = new Set();
  for (const adapter of ADAPTERS) {
    try {
      const info = adapter.detect();
      const dirs = info.watchDirs || info.paths || [];
      for (const d of dirs) {
        if (!d || d.startsWith('http') || watchedPaths.has(d)) continue;
        if (!fs.existsSync(d)) continue;
        const target = fs.statSync(d).isDirectory() ? d : path.dirname(d);
        if (watchedPaths.has(target)) continue;
        watchedPaths.add(target);
        try {
          const watcher = fs.watch(target, { recursive: process.platform === 'win32' || process.platform === 'darwin' }, () => {
            triggerFastScan();
          });
          watcher.on('error', () => {});
          fsWatchers.push(watcher);
        } catch {
          try {
            const watcher = fs.watch(target, () => triggerFastScan());
            watcher.on('error', () => {});
            fsWatchers.push(watcher);
          } catch {}
        }
      }
    } catch {}
  }
  return watchedPaths.size;
}

// Demo stream
let activeSimTimers = [];
function startLiveSimulation(provider = 'claude') {
  for (const t of activeSimTimers) clearTimeout(t);
  activeSimTimers = [];

  const simId = `sim:${provider}-live-trace`;
  const simSteps = [];
  const simHooks = [];
  hookEventsBySession.set(simId, simHooks);

  const labelMap = { antigravity: 'Antigravity', claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', hermes: 'Hermes' };
  const modelMap = { antigravity: 'gemini-4-neon-high', claude: 'claude-sonnet-4-6', codex: 'gpt-5.3-codex', opencode: 'claude-sonnet-4-6', hermes: 'hermes-4-405b' };
  const providerLabel = labelMap[provider] || 'Claude Code';
  const modelName = modelMap[provider] || 'claude-sonnet-4-6';

  const pushHook = (hookEventName, extra = {}) => {
    const evt = {
      id: `sim-hk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      receivedAt: new Date().toISOString(),
      conversationId: simId,
      provider,
      hookEventName,
      modelName,
      ...extra,
    };
    simHooks.push(evt);
    globalHookFeed.unshift(evt);
    if (globalHookFeed.length > 120) globalHookFeed.length = 120;
    broadcast('hook_event', evt);
  };

  const emitSim = (state, detail, actionLabel) => {
    const statusObj = { state, detail, model: modelName, startedAtMs: Date.now(), updatedAt: Date.now() };
    liveAgentStatus.set(simId, statusObj);
    const full = buildSessionModel(simId, simSteps, {
      isSimulation: true,
      provider,
      providerLabel,
      mtimeMs: Date.now(),
      liveHookEvents: [...simHooks],
    });
    const { steps: _s, requests: _r, hooks: _h, ...summary } = full;
    summaryCache.set(simId, summary);
    putFullSession(simId, full);
    if (actionLabel) {
      pushActivity({ sessionId: simId, provider, providerLabel, kind: state, label: actionLabel, detail });
    }
    broadcast('live_status', { sessionId: simId, status: statusObj });
    broadcast('session_update', { ...full, liveStatus: statusObj });
    broadcast('sessions_updated', {
      sessions: getSessionSummaries(),
      adapters: getAdapterStatuses(summaryCache),
      providerStats: getProviderStats(),
      memoryMb: getMemoryMb(),
      updatedIds: [simId],
    });
  };

  const timeline = [
    [0, () => {
      pushHook('SessionStart');
      simSteps.push({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: new Date().toISOString(), content: 'Add rate-limiting middleware with sliding window counters and verify burst handling under load.' });
      pushHook('PreInvocation', { invocationNum: 1 });
      emitSim('thinking', 'Evaluating middleware pipeline (Invocation #1)...', 'PreInvocation #1');
    }],
    [1300, () => {
      simSteps.push({
        step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(),
        model: modelName, input_tokens: 14280, cache_read_tokens: 0, output_tokens: 340, latency_override_ms: 1280,
        thinking: 'Reviewing the request for sliding-window rate limiting and burst test coverage.\n\nInspecting src/server/router.ts and existing middleware tests to verify where request context and client IP resolution happen.',
        tool_calls: [{ name: 'read_file', args: { Path: 'src/server/router.ts' } }, { name: 'read_file', args: { Path: 'tests/middleware.spec.ts' } }],
      });
      pushHook('PostToolUse', { toolCall: { name: 'read_file', args: { Path: 'src/server/router.ts' } }, stepIdx: 2 });
      pushHook('PostInvocation', { invocationNum: 1 });
      emitSim('tool', 'read_file(src/server/router.ts)', 'Tool: read_file(src/server/router.ts)');
    }],
    [2800, () => {
      simSteps.push({ step_index: 2, source: 'TOOL', type: 'GENERIC', status: 'DONE', created_at: new Date().toISOString(), content: 'Read 118 lines from src/server/router.ts.' });
      pushHook('PreInvocation', { invocationNum: 2 });
      emitSim('thinking', 'Designing sliding window store (Invocation #2)...', 'PreInvocation #2');
    }],
    [4500, () => {
      simSteps.push({
        step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(),
        model: modelName, input_tokens: 2150, cache_read_tokens: 14280, output_tokens: 685, latency_override_ms: 1680,
        thinking: 'Architecture decision: use a two-bucket weighted sliding window counter keyed by client IP + route group.\n\nWriting src/server/rateLimit.ts, mounting it in src/server/router.ts, and adding burst tests.',
        tool_calls: [{ name: 'write_file', args: { Path: 'src/server/rateLimit.ts' } }, { name: 'edit_file', args: { Path: 'src/server/router.ts' } }, { name: 'edit_file', args: { Path: 'tests/middleware.spec.ts' } }],
      });
      pushHook('PostToolUse', { toolCall: { name: 'write_file', args: { Path: 'src/server/rateLimit.ts' } }, stepIdx: 4 });
      pushHook('PostInvocation', { invocationNum: 2 });
      emitSim('tool', 'write_file(src/server/rateLimit.ts)', 'Tool: write_file + 2 edits');
    }],
    [6200, () => {
      simSteps.push({ step_index: 4, source: 'TOOL', type: 'GENERIC', status: 'DONE', created_at: new Date().toISOString(), content: 'Applied edits across 3 files.' });
      pushHook('PreInvocation', { invocationNum: 3 });
      emitSim('thinking', 'Running middleware test suite (Invocation #3)...', 'PreInvocation #3');
    }],
    [7600, () => {
      simSteps.push({
        step_index: 5, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(),
        model: modelName, input_tokens: 1120, cache_read_tokens: 16430, output_tokens: 195, latency_override_ms: 1380,
        thinking: 'Verifying sliding-window rollover and HTTP 429 Retry-After headers via unit test runner.',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test -- tests/middleware.spec.ts' } }],
      });
      pushHook('PostToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'npm test -- tests/middleware.spec.ts' } }, stepIdx: 6 });
      pushHook('PostInvocation', { invocationNum: 3 });
      emitSim('tool', 'run_command(npm test)', 'Tool: npm test (8/8 passed)');
    }],
    [9100, () => {
      simSteps.push({ step_index: 6, source: 'TOOL', type: 'GENERIC', status: 'DONE', created_at: new Date().toISOString(), content: 'PASS tests/middleware.spec.ts (8/8 passed, 184ms)' });
      pushHook('PreInvocation', { invocationNum: 4 });
      emitSim('thinking', 'Summarizing verified changes (Invocation #4)...', 'PreInvocation #4');
    }],
    [10400, () => {
      simSteps.push({
        step_index: 7, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(),
        model: modelName, input_tokens: 680, cache_read_tokens: 17550, output_tokens: 390, latency_override_ms: 1290,
        thinking: 'All 8 rate-limit tests passed. Returning a concise summary.',
        content: 'Added weighted sliding-window rate limiting in `src/server/rateLimit.ts`, wired it into `src/server/router.ts`, and verified burst handling with 8 passing tests.',
      });
      pushHook('PostInvocation', { invocationNum: 4 });
      pushHook('Stop', { terminationReason: 'NO_TOOL_CALL', fullyIdle: true });
      emitSim('idle', 'Completed', 'Turn completed (NO_TOOL_CALL)');
    }],
  ];

  for (const [delay, fn] of timeline) activeSimTimers.push(setTimeout(fn, delay));
  return simId;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, obj) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) req.destroy();
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { resolve({}); }
    });
  });
}

export async function startServer({ port = Number(process.env.PORT || 4310), host = '127.0.0.1', quiet = false } = {}) {
  await scanAllAdapters(true);
  const watcherCount = setupFileWatchers();

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${host}:${port}`);
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(
        `event: connected\ndata: ${JSON.stringify({
          ok: true,
          adapters: getAdapterStatuses(summaryCache),
          providerStats: getProviderStats(),
          activityFeed: liveActivityFeed.slice(0, 40),
          memoryMb: getMemoryMb(),
        })}\n\n`
      );
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        port,
        sessionCount: summaryCache.size,
        loadedFullSessions: fullSessionLRU.size,
        watchers: fsWatchers.length,
        memoryMb: getMemoryMb(),
        adapters: getAdapterStatuses(summaryCache),
      });
      return;
    }

    if (pathname === '/api/adapters' && req.method === 'GET') {
      sendJson(res, 200, {
        adapters: getAdapterStatuses(summaryCache),
        providerStats: getProviderStats(),
        memoryMb: getMemoryMb(),
      });
      return;
    }

    if (pathname === '/api/sessions' && req.method === 'GET') {
      sendJson(res, 200, {
        sessions: getSessionSummaries(),
        adapters: getAdapterStatuses(summaryCache),
        providerStats: getProviderStats(),
        hookFeed: globalHookFeed.slice(0, 80),
        activityFeed: liveActivityFeed.slice(0, 40),
        memoryMb: getMemoryMb(),
      });
      return;
    }

    if (pathname.startsWith('/api/sessions/') && req.method === 'GET') {
      const id = decodeURIComponent(pathname.slice('/api/sessions/'.length));
      const full = await getOrLoadFullSession(id, false);
      if (!full) {
        sendJson(res, 404, { error: 'Session not found' });
        return;
      }
      sendJson(res, 200, {
        ...full,
        liveStatus: liveAgentStatus.get(id) || full.inferredLiveStatus || { state: 'idle', updatedAt: full.lastActiveMs },
      });
      return;
    }

    if (pathname === '/api/hooks' && req.method === 'POST') {
      const payload = await readBody(req);
      const convId = payload.conversationId || payload.session_id || 'unknown';
      const hookName = payload.hookEventName || payload.hook_event_name || 'HookEvent';
      const provider = payload.provider || (payload.session_id ? 'claude' : 'antigravity');
      const providerLabel = provider === 'claude' ? 'Claude Code' : provider === 'codex' ? 'Codex' : 'Antigravity';

      const enriched = {
        id: `hk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        receivedAt: new Date().toISOString(),
        conversationId: convId,
        provider,
        hookEventName: hookName,
        modelName: payload.modelName || payload.model || '',
        invocationNum: payload.invocationNum,
        stepIdx: payload.stepIdx,
        toolCall: payload.toolCall || (payload.tool_name ? { name: payload.tool_name, args: payload.tool_input } : null),
        error: payload.error || '',
        terminationReason: payload.terminationReason || '',
        fullyIdle: payload.fullyIdle,
      };

      if (!hookEventsBySession.has(convId)) hookEventsBySession.set(convId, []);
      const list = hookEventsBySession.get(convId);
      list.push(enriched);
      if (list.length > 100) list.shift();

      globalHookFeed.unshift(enriched);
      if (globalHookFeed.length > 120) globalHookFeed.length = 120;

      let nextState = 'active';
      let detail = hookName;
      let activityLabel = hookName;
      if (hookName === 'PreInvocation') {
        nextState = 'thinking';
        detail = `Model reasoning · Invocation #${payload.invocationNum || '?'}`;
        activityLabel = `Model reasoning (Inv #${payload.invocationNum || '?'})`;
      } else if (hookName === 'PostInvocation') {
        nextState = 'active';
        detail = `Completed invocation #${payload.invocationNum || '?'}`;
        activityLabel = `Completed Inv #${payload.invocationNum || '?'}`;
      } else if (hookName === 'PostToolUse') {
        nextState = 'tool';
        const tn = enriched.toolCall?.name || 'tool';
        detail = `Tool finished: ${tn}`;
        activityLabel = `Tool: ${tn}`;
        if (enriched.error) {
          emitAlert({
            kind: 'error',
            title: `${providerLabel}: Tool error (${tn})`,
            message: String(enriched.error).slice(0, 140),
            provider,
            sessionId: convId,
          });
        }
      } else if (hookName === 'Stop') {
        nextState = 'idle';
        detail = payload.terminationReason || 'Idle';
        activityLabel = `Turn finished (${payload.terminationReason || 'DONE'})`;
        const sessTitle = summaryCache.get(convId)?.title || convId.slice(0, 10);
        emitAlert({
          kind: 'completed',
          title: `${providerLabel}: Turn finished`,
          message: `${sessTitle} (${payload.terminationReason || 'DONE'})`,
          provider,
          sessionId: convId,
        });
      } else if (hookName === 'SessionStart') {
        nextState = 'active';
        detail = 'Session started';
        activityLabel = 'Session started';
      }

      const prevStatus = liveAgentStatus.get(convId);
      const statusObj = {
        state: nextState,
        detail,
        model: enriched.modelName || prevStatus?.model || '',
        toolName: enriched.toolCall?.name || '',
        invocationNum: payload.invocationNum || prevStatus?.invocationNum || null,
        startedAtMs:
          nextState === 'thinking' && prevStatus?.state === 'thinking'
            ? prevStatus.startedAtMs
            : Date.now(),
        updatedAt: Date.now(),
      };
      liveAgentStatus.set(convId, statusObj);

      pushActivity({
        sessionId: convId,
        provider,
        providerLabel,
        kind: nextState,
        label: activityLabel,
        detail: enriched.toolCall?.args ? JSON.stringify(enriched.toolCall.args).slice(0, 100) : enriched.modelName || detail,
      });

      broadcast('hook_event', enriched);
      broadcast('live_status', { sessionId: convId, status: statusObj });

      triggerFastScan();
      setTimeout(() => triggerFastScan(), 200);
      sendJson(res, 200, { received: true });
      return;
    }

    if (pathname === '/api/ingest' && req.method === 'POST') {
      const payload = await readBody(req);
      const full = ingestStepPayload(payload);
      const { steps: _s, requests: _r, hooks: _h, ...summary } = full;
      summaryCache.set(full.id, summary);
      putFullSession(full.id, full);
      if (payload.status) {
        liveAgentStatus.set(full.id, { ...payload.status, updatedAt: Date.now(), startedAtMs: Date.now() });
        broadcast('live_status', { sessionId: full.id, status: liveAgentStatus.get(full.id) });
      }
      pushActivity({
        sessionId: full.id,
        provider: full.provider,
        providerLabel: full.providerLabel,
        kind: 'tool',
        label: payload.label || `Ingested step #${full.stepCount}`,
        detail: payload.step?.thinking?.slice(0, 100) || payload.step?.content?.slice(0, 100) || full.title,
      });
      broadcast('session_update', full);
      broadcast('sessions_updated', {
        sessions: getSessionSummaries(),
        adapters: getAdapterStatuses(summaryCache),
        providerStats: getProviderStats(),
        memoryMb: getMemoryMb(),
        updatedIds: [full.id],
      });
      sendJson(res, 200, { ok: true, sessionId: full.id, stepCount: full.stepCount });
      return;
    }

    if (pathname === '/api/simulate' && req.method === 'POST') {
      const body = await readBody(req);
      const simId = startLiveSimulation(body.provider || 'claude');
      sendJson(res, 200, { ok: true, sessionId: simId });
      return;
    }

    if (pathname === '/api/themes' && req.method === 'GET') {
      sendJson(res, 200, loadThemeStore());
      return;
    }

    if (pathname === '/api/themes' && req.method === 'POST') {
      try {
        const body = await readBody(req);
        const saved = saveThemeStore(body);
        broadcast('themes_updated', saved);
        sendJson(res, 200, { ok: true, ...saved });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err?.message || 'Failed to save themes' });
      }
      return;
    }

    // Serve static frontend from dist/
    let staticPath = path.join(DIST_DIR, pathname === '/' ? 'index.html' : pathname);
    if (!staticPath.startsWith(DIST_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(staticPath) || fs.statSync(staticPath).isDirectory()) {
      staticPath = path.join(DIST_DIR, 'index.html');
    }
    if (fs.existsSync(staticPath)) {
      const ext = path.extname(staticPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(staticPath).pipe(res);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Frontend not built yet. Run `npm run build` first.');
  });

  // Low-overhead 1500ms fallback poll (OS fs.watch handles instant ~80ms detection!)
  const pollTimer = setInterval(() => scanAllAdapters(false), 1500);
  const hbTimer = setInterval(() => {
    for (const res of sseClients) {
      try { res.write(': heartbeat\n\n'); } catch { sseClients.delete(res); }
    }
  }, 15_000);

  server.on('close', () => {
    clearInterval(pollTimer);
    clearInterval(hbTimer);
    for (const w of fsWatchers) { try { w.close(); } catch {} }
  });

  return new Promise((resolve, reject) => {
    server.on('error', (err) => {
      if (err?.code === 'EADDRINUSE') {
        console.error(`\n  [Agent Pulse] Port ${port} is already in use (another Agent Pulse instance may be running at http://${host}:${port}).\n`);
      } else {
        console.error(`\n  [Agent Pulse] Server error: ${err?.message || err}\n`);
      }
      reject(err);
    });
    server.listen(port, host, () => {
      const statuses = getAdapterStatuses(summaryCache);
      const mem = getMemoryMb();
      if (!quiet) {
        console.log(`\n  Agent Pulse · http://${host}:${port}  (${watcherCount} OS watchers · RAM ${mem.rss} MB RSS / ${mem.heapUsed} MB heap)\n`);
        for (const a of statuses) {
          const mark = a.available ? '●' : '○';
          console.log(`  ${mark} ${a.name.padEnd(18)} ${String(a.sessionCount).padStart(4)} sessions   ${a.mode}`);
        }
        console.log(`\n  Total indexed sessions: ${summaryCache.size} (LRU cap: ${MAX_FULL_SESSIONS} full sessions)\n`);
      }
      resolve({ server, port, host, statuses, totalSessions: summaryCache.size, memoryMb: mem });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer();
}
