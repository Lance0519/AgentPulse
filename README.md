# Agent Pulse

**A fast, 100% local real-time monitor and visual trace console for AI coding agents.**

Watch what your AI agents are thinking, what files they touch, how many tokens/cache hits each request uses, and catch stuck loops or cache drops in real time — across **Antigravity**, **Claude Code**, **Codex**, **OpenCode**, **Hermes**, and custom agents.

> **100% Private & Local**: Agent Pulse runs only on `127.0.0.1:4310` and reads local agent session logs/databases directly on your machine. Nothing is ever sent to the cloud.

---

## Quick Start (Pick the Easiest Option for You)

### Option 1: Standalone Windows App (No Coding or Installs Needed)
1. Go to the **[Releases](https://github.com/Lance0519/AgentPulse/releases)** page and download **`AgentPulse-win-x64-standalone.zip`**.
2. Unzip it anywhere (e.g., `Desktop\AgentPulse`).
3. Double-click **`AgentPulse.exe`**.

That's it — **no Node.js and no .NET installation required**. It uses Windows' built-in Edge WebView2 (zero Electron bloat), lives neatly in your System Tray, and can be summoned/hidden anytime with **`Ctrl + Alt + P`**.

---

### Option 2: 1-Click Start from Source (Windows)
> Requires [Node.js 22.5+](https://nodejs.org/) (needed for built-in `node:sqlite`).

1. Download or clone this repository:
   ```bash
   git clone https://github.com/Lance0519/AgentPulse.git
   cd AgentPulse
   ```
2. Double-click **`Start-AgentPulse.bat`**.
   - First launch automatically installs packages, builds the UI, and opens `http://127.0.0.1:4310` in your browser.

---

### Option 3: Terminal (Windows, macOS, or Linux)
> Requires [Node.js 22.5+](https://nodejs.org/).

```bash
git clone https://github.com/Lance0519/AgentPulse.git
cd AgentPulse
npm install
npm run build
npm run start:open
```

---

## Supported AI Agents (Auto-Detected)

Agent Pulse automatically detects and watches these agents on your machine with zero configuration:

| Agent | Auto-Detected Source | Real-Time Mode |
| :--- | :--- | :--- |
| **Antigravity** | `~/.gemini/antigravity/brain` | Live OS `fs.watch` + optional lifecycle hooks |
| **Claude Code** | `~/.claude/projects/**/*.jsonl` | Live OS `fs.watch` + optional Claude hooks |
| **Codex** | `~/.codex/state_5.sqlite` + `thread_history_1.sqlite` | Live SQLite WAL watcher |
| **OpenCode** | `~/.local/share/opencode/opencode.db` | Live SQLite WAL watcher |
| **Hermes** | `%LOCALAPPDATA%\hermes\state.db` / `~/.hermes` | Live SQLite WAL watcher |
| **Custom / Any Agent** | `POST http://127.0.0.1:4310/api/ingest` | Universal HTTP & JSONL drop-in |

### Optional: Enable Instant Sub-Second Hooks (Antigravity & Claude Code)
Want instant **"Model Reasoning..."** in-flight timers and native Windows alerts on turn completion or tool errors across *every* workspace?

- **In `AgentPulse.exe`**: Right-click the tray icon → **Install Global Hooks (Antigravity + Claude)**
- **Or in terminal**:
  ```bash
  npm run hooks:install
  ```
  *(Reversible anytime with `npm run hooks:uninstall`.)*

---

## Views Included

1. **Focus** *(default)* — Calm, clutter-free reading view showing what the active agent is doing right now, its latest reasoning in plain text, the last 5 plain-English steps, quiet context/cost summary, and anomaly notices.
2. **Trace & Model** — Full master-detail DevTools console with chronological Execution Trace, structured Model Reasoning, Dispatched Tool Calls, Application Surface Map (files & shell commands with `R`/`W` counts), and time-travel Replay scrubber.
3. **Flow Graph** — Full-bleed dual-mode schematic (**Fleet Map** `Agents → Models → Sessions → Telemetry` ↔ **Session Graph** `User Intent → Thinking & Requests → Tools → App Surfaces`) with hover path highlighting and live pulsing wires.
4. **Usage** — All-Agent Fleet Usage with **`Today / 7d / 30d / All`** filters, 14-day output burn sparkline, per-request stacked token chart, context window trajectory, and clickable request ledger.
5. **Adapters** — Live status of every detected agent, copy-paste setup snippets, and real-time lifecycle hook log.
6. **Step Inspector & Inline Diffs** — Click any step, action, or graph node to inspect exact tokens, reasoning, and syntax-colored unified code diffs.

---

## Windows Desktop Controls (`AgentPulse.exe`)

- **`Ctrl + Alt + P`** — Show or hide Agent Pulse from any window.
- **Close (`X`)** — Minimizes quietly to the system tray (configurable in tray menu).
- **Tray Menu** — Toggle **Close to Tray**, **Start with Windows**, **Mute Notifications**, **Install Global Hooks**, or **Quit**.
- **Smart Alerts** — Only notifies when Agent Pulse is hidden or unfocused (turn finished, tool error, repeated action loop, or sudden >40% prompt-cache drop).
- **Zero Orphan Processes** — Uses a Win32 Job Object (`KILL_ON_JOB_CLOSE`) so the telemetry engine always closes cleanly with the app.

---

## Building the Windows `.exe` Yourself

Requires [Node.js 22.5+](https://nodejs.org/) and [.NET 10 SDK](https://dotnet.microsoft.com/download).

```bash
# 1. Slim build (~2.4 MB total — uses your installed .NET 10 & Node.js)
npm run build:exe
# Output: release/AgentPulse/AgentPulse.exe

# 2. Standalone portable ZIP (zero prerequisites on target Windows 10/11 PCs)
npm run build:standalone
# Output: release/AgentPulse-win-x64-standalone.zip
```

---

## Adding Your Own AI Agent Adapter

Agent Pulse ships with a built-in agent skill at [`.agents/skills/agent-monitor-adapters/SKILL.md`](.agents/skills/agent-monitor-adapters/SKILL.md) and a clean adapter interface in `server/adapters/`. You can also stream any custom script live via HTTP:

```bash
curl -X POST http://127.0.0.1:4310/api/ingest \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "custom",
    "providerLabel": "My Agent",
    "sessionId": "demo-1",
    "step": {
      "type": "PLANNER_RESPONSE",
      "model": "gpt-5",
      "input_tokens": 3200,
      "cache_read_tokens": 12000,
      "output_tokens": 410,
      "thinking": "Analyzing request...",
      "tool_calls": [{ "name": "read_file", "args": { "Path": "src/app.ts" } }]
    }
  }'
```

---

## Troubleshooting

- **"Port 4310 is already in use"** — Another instance of Agent Pulse is already running. Open `http://127.0.0.1:4310` or run on another port: `node bin/pulse.mjs --port 4311 --open`.
- **"Node.js 22.5+ required"** — Agent Pulse uses Node's built-in `node:sqlite` module so zero native C++ compilers are required. Update Node at [nodejs.org](https://nodejs.org/) or use the standalone Windows ZIP.
- **No sessions showing yet** — Run a prompt in Antigravity, Codex, OpenCode, Hermes, or Claude Code, or click **Demo Stream** in the top bar (in Trace/Graph/Usage views) to preview a live multi-step trace.

---

## License

[MIT](LICENSE)
