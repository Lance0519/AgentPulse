import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { buildSessionModel, getPricing } from '../parser.mjs';

function getClaudeRoots() {
  const home = os.homedir();
  const candidates = [
    process.env.CLAUDE_PROJECTS_DIR,
    path.join(home, '.claude', 'projects'),
  ].filter(Boolean);
  return candidates.filter((d) => {
    try {
      return fs.existsSync(d) && fs.statSync(d).isDirectory();
    } catch {
      return false;
    }
  });
}

function walkJsonl(dir, depth = 0) {
  if (depth > 3) return [];
  const results = [];
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) results.push(...walkJsonl(full, depth + 1));
    else if (e.isFile() && e.name.endsWith('.jsonl')) results.push(full);
  }
  return results;
}

async function parseClaudeSteps(filePath, mtimeMs) {
  const normalizedSteps = [];
  let stepIndex = 0;
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line || line.length < 2) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      const createdAt = entry.timestamp || new Date(mtimeMs).toISOString();
      const msg = entry.message || {};

      if (entry.type === 'user' || msg.role === 'user') {
        const content = msg.content;
        if (typeof content === 'string' && content.trim()) {
          normalizedSteps.push({ step_index: stepIndex++, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: createdAt, content });
        } else if (Array.isArray(content)) {
          const textParts = [];
          const toolResults = [];
          for (const block of content) {
            if (block?.type === 'text' && block.text) textParts.push(block.text);
            else if (block?.type === 'tool_result') {
              const out = typeof block.content === 'string' ? block.content : JSON.stringify(block.content || '');
              toolResults.push(out.slice(0, 900));
            }
          }
          if (textParts.length) {
            normalizedSteps.push({ step_index: stepIndex++, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: createdAt, content: textParts.join('\n') });
          }
          for (const r of toolResults) {
            normalizedSteps.push({ step_index: stepIndex++, source: 'TOOL', type: 'GENERIC', status: 'DONE', created_at: createdAt, content: r });
          }
        }
      } else if (entry.type === 'assistant' || msg.role === 'assistant') {
        const blocks = Array.isArray(msg.content) ? msg.content : [];
        const thinkingParts = [];
        const textParts = [];
        const toolCalls = [];
        for (const b of blocks) {
          if (!b || typeof b !== 'object') continue;
          if (b.type === 'thinking' && (b.thinking || b.text)) thinkingParts.push(b.thinking || b.text);
          else if (b.type === 'text' && b.text) textParts.push(b.text);
          else if (b.type === 'tool_use') toolCalls.push({ name: b.name || 'tool', args: b.input || {} });
        }
        if (typeof msg.content === 'string' && msg.content.trim()) textParts.push(msg.content);

        const usage = msg.usage || {};
        const inputTokens = Number(usage.input_tokens || 0) + Number(usage.cache_creation_input_tokens || 0);
        const cacheReadTokens = Number(usage.cache_read_input_tokens || 0);
        const outputTokens = Number(usage.output_tokens || 0);

        if (thinkingParts.length || textParts.length || toolCalls.length || outputTokens > 0) {
          normalizedSteps.push({
            step_index: stepIndex++,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: createdAt,
            model: msg.model || entry.model || 'claude',
            input_tokens: inputTokens,
            cache_read_tokens: cacheReadTokens,
            output_tokens: outputTokens,
            thinking: thinkingParts.join('\n\n'),
            content: textParts.join('\n'),
            tool_calls: toolCalls,
          });
        }
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  return normalizedSteps;
}

export const claudeAdapter = {
  id: 'claude',
  name: 'Claude Code',
  color: '#d97757',
  description: 'Watches ~/.claude/projects/**/*.jsonl for exact thinking blocks, tool calls, and token usage.',
  setupHint: {
    configPath: '~/.claude/settings.json',
    snippet: `# Install global Antigravity + Claude Code hooks automatically:
node bin/pulse.mjs install-hooks`,
  },

  detect() {
    const roots = getClaudeRoots();
    return {
      available: roots.length > 0,
      paths: roots,
      watchDirs: roots,
      mode: 'Live fs.watch JSONL + Claude hooks',
    };
  },

  async scanSummaries({ fileFingerprints, summaryCache, force }) {
    const roots = getClaudeRoots();
    const changed = [];

    for (const root of roots) {
      const files = walkJsonl(root);
      for (const filePath of files) {
        let stat;
        try { stat = fs.statSync(filePath); } catch { continue; }
        if (stat.size < 20) continue;

        const base = path.basename(filePath, '.jsonl');
        const sessionId = `claude:${base}`;
        const fp = `${stat.mtimeMs}:${stat.size}`;
        if (!force && fileFingerprints.get(filePath) === fp && summaryCache.has(sessionId)) continue;

        const steps = await parseClaudeSteps(filePath, stat.mtimeMs);
        if (steps.length === 0) continue;

        const full = buildSessionModel(sessionId, steps, {
          filePath,
          mtimeMs: stat.mtimeMs,
          provider: 'claude',
          providerLabel: 'Claude Code',
          usageSource: 'exact-per-turn',
        });
        // Keep ONLY lightweight summary in summaryCache
        const { steps: _s, requests: _r, hooks: _h, ...summary } = full;
        fileFingerprints.set(filePath, fp);
        summaryCache.set(sessionId, summary);
        changed.push(summary);
      }
    }
    return changed;
  },

  async loadSession(sessionId, summary, { hookEventsBySession }) {
    if (!summary?.filePath || !fs.existsSync(summary.filePath)) return null;
    let stat;
    try { stat = fs.statSync(summary.filePath); } catch { return null; }
    const steps = await parseClaudeSteps(summary.filePath, stat.mtimeMs);
    return buildSessionModel(sessionId, steps, {
      filePath: summary.filePath,
      mtimeMs: stat.mtimeMs,
      provider: 'claude',
      providerLabel: 'Claude Code',
      usageSource: 'exact-per-turn',
      liveHookEvents: hookEventsBySession.get(sessionId) || [],
    });
  },
};
