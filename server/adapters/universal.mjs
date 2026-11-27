import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildSessionModel } from '../parser.mjs';

function getUniversalDir() {
  return process.env.AGENT_PULSE_DIR || path.join(os.homedir(), '.agent-pulse', 'sessions');
}

const ingestedSessions = new Map();

export function ingestStepPayload(payload = {}) {
  const provider = String(payload.provider || 'universal').toLowerCase();
  const providerLabel = payload.providerLabel || provider.charAt(0).toUpperCase() + provider.slice(1);
  const rawId = payload.sessionId || `live-${Date.now()}`;
  const sessionId = rawId.includes(':') ? rawId : `${provider}:${rawId}`;

  if (!ingestedSessions.has(sessionId)) {
    ingestedSessions.set(sessionId, {
      provider,
      providerLabel,
      title: payload.title || undefined,
      rawSteps: [],
      mtimeMs: Date.now(),
    });
  }

  const bucket = ingestedSessions.get(sessionId);
  bucket.mtimeMs = Date.now();
  if (payload.title) bucket.title = payload.title;

  const incomingSteps = Array.isArray(payload.steps) ? payload.steps : payload.step ? [payload.step] : [];
  for (const s of incomingSteps) {
    bucket.rawSteps.push({ step_index: bucket.rawSteps.length, created_at: s.created_at || new Date().toISOString(), ...s });
  }
  if (bucket.rawSteps.length > 400) bucket.rawSteps = bucket.rawSteps.slice(-400);

  return buildSessionModel(sessionId, bucket.rawSteps, {
    mtimeMs: bucket.mtimeMs,
    titleOverride: bucket.title,
    provider: bucket.provider,
    providerLabel: bucket.providerLabel,
    usageSource: 'exact-per-turn',
  });
}

export const universalAdapter = {
  id: 'universal',
  name: 'Universal / Custom',
  color: '#94a3b8',
  description: 'HTTP ingest (POST /api/ingest) and drop-in JSONL folder (~/.agent-pulse/sessions) for Cursor, Aider, Gemini CLI, or custom agents.',
  setupHint: {
    configPath: 'POST http://127.0.0.1:4310/api/ingest',
    snippet: `curl -X POST http://127.0.0.1:4310/api/ingest -H "Content-Type: application/json" -d '{
  "provider": "custom",
  "providerLabel": "My Agent",
  "sessionId": "run-001",
  "step": {
    "type": "PLANNER_RESPONSE",
    "model": "gpt-5",
    "input_tokens": 4200,
    "cache_read_tokens": 12000,
    "output_tokens": 380,
    "thinking": "Evaluating API latency...",
    "tool_calls": [{ "name": "read_file", "args": { "Path": "src/api.ts" } }]
  }
}'`,
  },

  detect() {
    const dir = getUniversalDir();
    const exists = fs.existsSync(dir);
    return {
      available: true,
      paths: exists ? [dir, 'http://127.0.0.1:4310/api/ingest'] : ['http://127.0.0.1:4310/api/ingest'],
      watchDirs: exists ? [dir] : [],
      mode: 'HTTP /api/ingest + ~/.agent-pulse/sessions/*.jsonl',
    };
  },

  async scanSummaries({ fileFingerprints, summaryCache, force }) {
    const changed = [];
    const dir = getUniversalDir();
    if (!fs.existsSync(dir)) return changed;

    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { return changed; }

    for (const fname of files) {
      const filePath = path.join(dir, fname);
      let stat;
      try { stat = fs.statSync(filePath); } catch { continue; }
      const fp = `${stat.mtimeMs}:${stat.size}`;
      const base = path.basename(fname, '.jsonl');
      const sessionId = `universal:${base}`;
      if (!force && fileFingerprints.get(filePath) === fp && summaryCache.has(sessionId)) continue;

      const rawSteps = [];
      try {
        for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
          if (!line.trim()) continue;
          try { rawSteps.push(JSON.parse(line)); } catch {}
        }
      } catch { continue; }
      if (rawSteps.length === 0) continue;

      const full = buildSessionModel(sessionId, rawSteps, {
        filePath,
        mtimeMs: stat.mtimeMs,
        provider: 'universal',
        providerLabel: 'Custom Agent',
      });
      const { steps: _s, requests: _r, hooks: _h, ...summary } = full;
      fileFingerprints.set(filePath, fp);
      summaryCache.set(sessionId, summary);
      changed.push(summary);
    }
    return changed;
  },

  async loadSession(sessionId, summary, { hookEventsBySession }) {
    if (ingestedSessions.has(sessionId)) {
      const b = ingestedSessions.get(sessionId);
      return buildSessionModel(sessionId, b.rawSteps, {
        mtimeMs: b.mtimeMs,
        titleOverride: b.title,
        provider: b.provider,
        providerLabel: b.providerLabel,
        liveHookEvents: hookEventsBySession.get(sessionId) || [],
      });
    }
    if (!summary?.filePath || !fs.existsSync(summary.filePath)) return null;
    const rawSteps = [];
    for (const line of fs.readFileSync(summary.filePath, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { rawSteps.push(JSON.parse(line)); } catch {}
    }
    return buildSessionModel(sessionId, rawSteps, {
      filePath: summary.filePath,
      mtimeMs: summary.lastActiveMs,
      provider: 'universal',
      providerLabel: 'Custom Agent',
      liveHookEvents: hookEventsBySession.get(sessionId) || [],
    });
  },
};
