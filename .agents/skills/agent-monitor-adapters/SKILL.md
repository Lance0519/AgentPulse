---
name: agent-monitor-adapters
description: >-
  Adds, debugs, or configures AI coding agent adapters (Antigravity, Claude Code,
  Codex, OpenCode, Hermes, Cursor, Aider, Gemini CLI, or custom agents) and
  real-time lifecycle hooks in Agent Pulse. Use when adding a new agent provider,
  extending log/SQLite parsers, wiring telemetry hooks, or preparing the local
  terminal CLI / Windows desktop build.
---

# Agent Pulse — Multi-Agent Adapter & Telemetry Skill

Agent Pulse monitors live token usage, cache hit rates, reasoning traces, and
workspace/application state across local AI coding agents from one local server
(`http://127.0.0.1:4310`).

## Built-In Adapters (`server/adapters/`)

| Adapter | File | Data Source |
| :--- | :--- | :--- |
| **Antigravity** | `server/adapters/antigravity.mjs` | `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl` + `.agents/hooks.json` |
| **Claude Code** | `server/adapters/claude.mjs` | `~/.claude/projects/**/*.jsonl` + Claude hooks |
| **Codex** | `server/adapters/codex.mjs` | `~/.codex/state_5.sqlite`, `thread_history_1.sqlite`, and `sessions/**/*.jsonl` |
| **OpenCode** | `server/adapters/opencode.mjs` | `~/.local/share/opencode/opencode.db` (`session`, `message`, `part` tables via `node:sqlite`) |
| **Hermes** | `server/adapters/hermes.mjs` | `~/.hermes/` (`state.db`, `sessions/*.jsonl`, `trajectories/*.jsonl`) |
| **Universal** | `server/adapters/universal.mjs` | `POST /api/ingest` + `~/.agent-pulse/sessions/*.jsonl` |

## Adding a New Agent Adapter

1. Create `server/adapters/<agent>.mjs` exporting `<agent>Adapter` matching the
   contract in [references/adapter-schema.md](./references/adapter-schema.md).
2. Normalize each turn into `rawSteps` (`USER_INPUT`, `PLANNER_RESPONSE`,
   `GENERIC`) and pass them to `buildSessionModel(sessionId, rawSteps, meta)`
   from `server/parser.mjs` with `provider` and `providerLabel`.
3. Use `fileFingerprints` (file `mtimeMs:size`, plus `-wal` for SQLite) so
   unchanged files skip re-parsing on the 800ms poll loop.
4. Register the adapter in `ADAPTERS` inside `server/adapters/index.mjs` and
   add its dot color in `PROVIDER_META` inside `src/utils/modelBuilder.js`.
5. Validate syntax and live discovery:
   ```sh
   node --check server/adapters/<agent>.mjs
   npm run build
   node bin/pulse.mjs
   ```

## Wiring Real-Time Lifecycle Hooks

See [references/adapter-schema.md](./references/adapter-schema.md) for copy-paste
hook configurations for Antigravity, Claude Code, Codex, and HTTP `/api/ingest`
streaming from custom scripts.

## Terminal & Windows App Readiness

- **Terminal CLI**: Run `node bin/pulse.mjs --open` (or `npm run start:open`).
- **Windows Desktop Packaging**: Because `dist/` is a self-contained static SPA
  backed by `server/index.mjs` on `127.0.0.1`, wrap it later with Tauri
  (`tauri.conf.json` sidecar + WebView2) or Electron (`BrowserWindow.loadURL`)
  without modifying any adapter or frontend component.
