# Contributing to Agent Pulse

Thanks for helping improve Agent Pulse!

## Local Development

1. Install **Node.js 22.5+** (required for built-in `node:sqlite`).
2. Clone the repository and install frontend dependencies:
   ```bash
   git clone https://github.com/Lance0519/AgentPulse.git
   cd AgentPulse
   npm install
   ```
3. Build and run locally:
   ```bash
   npm run build
   npm run start:open
   ```
   For hot-reloading UI edits during development, run `npm start` in one terminal (`:4310`) and `npm run dev:client` in a second terminal (`:5173`).

## Adding a New Agent Provider

1. Read [`.agents/skills/agent-monitor-adapters/SKILL.md`](.agents/skills/agent-monitor-adapters/SKILL.md) and [`references/adapter-schema.md`](.agents/skills/agent-monitor-adapters/references/adapter-schema.md).
2. Create `server/adapters/<provider>.mjs` implementing `scanSummaries()` and `loadSession()` so idle memory stays O(1) per session.
3. Register the adapter in `server/adapters/index.mjs` and add its dot color to `PROVIDER_META` in `src/utils/modelBuilder.js`.
4. Verify ground-truth token/request counts match the raw log/SQLite source before opening a PR.

## Design Guidelines

- Keep the server **zero-npm-dependency** (built-in Node modules only) so standalone packaging stays fast and tiny.
- Keep the UI clean, flat, and high-signal (no neon glow effects, heavy external chart libraries, or unnecessary animations).
