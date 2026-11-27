import { antigravityAdapter } from './antigravity.mjs';
import { claudeAdapter } from './claude.mjs';
import { codexAdapter } from './codex.mjs';
import { opencodeAdapter } from './opencode.mjs';
import { hermesAdapter } from './hermes.mjs';
import { universalAdapter } from './universal.mjs';

// Ordered registry of all enabled AI agent adapters.
// To add a new agent (e.g. Cursor, Aider, Gemini CLI), create server/adapters/<name>.mjs
// and register it in ADAPTERS below (see .agents/skills/agent-monitor-adapters/SKILL.md).
export const ADAPTERS = [
  antigravityAdapter,
  claudeAdapter,
  codexAdapter,
  opencodeAdapter,
  hermesAdapter,
  universalAdapter,
];

export function getAdapterStatuses(sessionCache) {
  const counts = {};
  for (const s of sessionCache.values()) {
    const key = s.provider || 'antigravity';
    counts[key] = (counts[key] || 0) + 1;
  }

  return ADAPTERS.map((adapter) => {
    const info = adapter.detect();
    return {
      id: adapter.id,
      name: adapter.name,
      color: adapter.color,
      description: adapter.description,
      available: info.available,
      paths: info.paths || [],
      mode: info.mode || '',
      sessionCount: counts[adapter.id] || 0,
      setupHint: adapter.setupHint || null,
    };
  });
}
