import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { summarizeAntigravityTranscript, parseTranscriptFileStream } from '../parser.mjs';

function getBrainDirs() {
  const home = os.homedir();
  const candidates = [
    process.env.AGY_BRAIN_DIR,
    path.join(home, '.gemini', 'antigravity', 'brain'),
    path.join(home, '.gemini', 'antigravity-ide', 'brain'),
    path.join(home, '.gemini', 'antigravity-cli', 'brain'),
  ].filter(Boolean);
  return candidates.filter((dir) => {
    try {
      return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
}

export const antigravityAdapter = {
  id: 'antigravity',
  name: 'Antigravity',
  color: '#60a5fa',
  description: 'Watches Antigravity brain transcripts via OS fs.watch + receives real-time lifecycle hooks.',
  setupHint: {
    configPath: '~/.gemini/config/hooks.json (global) or .agents/hooks.json',
    snippet: `# Install global Antigravity + Claude Code hooks automatically:
node bin/pulse.mjs install-hooks`,
  },

  detect() {
    const dirs = getBrainDirs();
    return {
      available: dirs.length > 0,
      paths: dirs,
      watchDirs: dirs,
      mode: 'Live fs.watch JSONL (streaming summary + lazy load)',
    };
  },

  async scanSummaries({ fileFingerprints, summaryCache, force }) {
    const dirs = getBrainDirs();
    const changed = [];

    for (const brainDir of dirs) {
      let entries = [];
      try {
        entries = fs.readdirSync(brainDir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const sessionId = entry.name;
        const transcriptPath = path.join(brainDir, sessionId, '.system_generated', 'logs', 'transcript.jsonl');
        if (!fs.existsSync(transcriptPath)) continue;

        let stat;
        try {
          stat = fs.statSync(transcriptPath);
        } catch {
          continue;
        }

        const fp = `${stat.mtimeMs}:${stat.size}`;
        if (!force && fileFingerprints.get(transcriptPath) === fp && summaryCache.has(sessionId)) {
          continue;
        }

        const summary = await summarizeAntigravityTranscript(transcriptPath, sessionId, stat.mtimeMs);
        if (!summary) continue;

        fileFingerprints.set(transcriptPath, fp);
        summaryCache.set(sessionId, summary);
        changed.push(summary);
      }
    }

    return changed;
  },

  async loadSession(sessionId, summary, { hookEventsBySession }) {
    if (!summary?.filePath || !fs.existsSync(summary.filePath)) return null;
    const hooks = hookEventsBySession.get(sessionId) || [];
    return parseTranscriptFileStream(summary.filePath, sessionId, hooks, {
      provider: 'antigravity',
      providerLabel: 'Antigravity',
      usageSource: 'exact-per-turn',
    });
  },
};
