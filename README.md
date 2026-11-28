<div align="center">
  <img src="docs/logo.svg" width="76" height="76" alt="Agent Pulse logo" />

  <h1>Agent Pulse</h1>

  <p>
    <strong>Real-time local observability, token &amp; cache telemetry, and interactive execution graphs for AI coding agents.</strong>
  </p>

  <p>
    <a href="https://github.com/Lance0519/AgentPulse/releases"><img src="https://img.shields.io/github/v/release/Lance0519/AgentPulse?style=flat-square&label=release&color=22c55e" alt="Latest Release" /></a>
    <a href="https://github.com/Lance0519/AgentPulse/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/Lance0519/AgentPulse/release.yml?style=flat-square&label=windows%20build" alt="Windows Build" /></a>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-27272a?style=flat-square" alt="Platforms" />
    <img src="https://img.shields.io/badge/privacy-100%25%20local%20(127.0.0.1)-3b82f6?style=flat-square" alt="100% Local" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-52525b?style=flat-square" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#interface-tour">Interface Tour</a> ·
    <a href="#supported-agents">Supported Agents</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#adding-an-agent-adapter">Extend</a>
  </p>
</div>

<br />

<p align="center">
  <img src="docs/screenshots/fleet-graph.png" width="100%" alt="Agent Pulse Dual-Mode System Graph" />
</p>

---

## Overview

**Agent Pulse** watches local AI coding agents on your machine and turns their live transcripts, SQLite WAL databases, and lifecycle hooks into a fast, low-memory visual console — without sending a single byte off `127.0.0.1`.

- **Multi-Agent Out of the Box**: Auto-discovers **Antigravity**, **Claude Code**, **OpenAI Codex**, **OpenCode**, **Hermes**, plus any custom agent via HTTP `/api/ingest`.
- **Sub-Second Live Updates**: Combines native OS `fs.watch` watchers, live SQLite `-wal` tracking, and non-blocking lifecycle hooks over Server-Sent Events (SSE).
- **Engineered for Low RAM**: O(1) streaming ring-buffer parser + 3-session LRU cache keeps memory around **`85–102 MB` RSS** even across `150+` indexed sessions and `25 MB+` (`7,800+` request) histories.
- **Custom Theme Studio**: Ships with 6 built-in light &amp; dark presets (Zinc Dark, Daylight, Tokyo Night, Catppuccin Mocha, Nord, Warm Paper), a non-blocking live custom theme editor with JSON import/export, synced across desktop &amp; browser via `~/.agent-pulse/themes.json`.
- **Native Windows App (`1.25 MB` `.exe`)**: Built on **.NET 10 + Microsoft Edge WebView2** (zero Electron/Chromium bloat) with theme-synced Windows title bar &amp; splash screen, `Ctrl+Alt+P` global summon hotkey, clean exit on close (optional tray toggle), Win32 Job Object process cleanup, and unfocused finish/error/anomaly notifications.

---

## Quick Start

Choose whichever setup fits you best:

### 1. Standalone Windows App *(Recommended — Zero Installs Required)*

1. Download **`AgentPulse-win-x64-standalone.zip`** from **[GitHub Releases](https://github.com/Lance0519/AgentPulse/releases)**.
2. Extract the entire ZIP folder anywhere (keep `AgentPulse.exe` next to its `app/` folder).
3. Double-click **`AgentPulse.exe`**.

> No Node.js or .NET installation needed. Press **`Ctrl + Alt + P`** anytime to summon or hide the window, or right-click the **Agent Pulse** icon in your Windows System Tray.

---

### 2. One-Click From Source *(Windows)*

> Requires [Node.js 22.5+](https://nodejs.org/) (uses Node's built-in `node:sqlite`).

```powershell
git clone https://github.com/Lance0519/AgentPulse.git
cd AgentPulse
```

Then double-click **`Start-AgentPulse.bat`** — it installs dependencies on first run, builds the UI, and opens `http://127.0.0.1:4310`.

---

### 3. Terminal CLI *(Windows, macOS, Linux)*

> Requires [Node.js 22.5+](https://nodejs.org/).

```bash
git clone https://github.com/Lance0519/AgentPulse.git
cd AgentPulse
npm install
npm run build
npm run start:open
```

---

## Interface Tour

### Calm Focus View *(Default)*
Designed to stay effortless on the eyes during long coding sessions: hides dense sidebars and tables, translates recent tool calls into plain English, shows a quiet 3-metric footer (`Context · Output · Cost`), and surfaces subtle amber warnings only when an action loop or sudden prompt-cache drop occurs.

<p align="center">
  <img src="docs/screenshots/focus-view.png" width="100%" alt="Agent Pulse Calm Focus View" />
</p>

### Master-Detail Trace &amp; Application Surface Console
Inspect every turn chronologically on the left while viewing decomposed model reasoning, dispatched tool calls, syntax-colored **Inline Unified Diffs**, and a live **Application Surface Map** (`R`/`W` counts across files, shell commands, skills, and browser actions) on the right — complete with a bottom time-travel **Replay** scrubber.

<p align="center">
  <img src="docs/screenshots/trace-console.png" width="100%" alt="Agent Pulse Trace and Application Model Console" />
</p>

### Full-Bleed Dual-Mode System Graph (`Fleet Map ↔ Session Graph`)
- **Fleet Map**: `Agents → Models → Top 15 Active/Recent Sessions → Telemetry Sinks` with logarithmic token-weighted wires and live traveling pulses.
- **Session Graph**: Click any session node to drill directly into `User Intent → Thinking & Requests → Tools → App Surfaces`. Hover any node to isolate its full upstream and downstream dependency path.

---

## Supported Agents

| Agent | Local Data Source | Live Mechanism | Token &amp; Cost Accuracy |
| :--- | :--- | :--- | :--- |
| **Antigravity** | `~/.gemini/antigravity/brain` | OS `fs.watch` + `.agents/hooks.json` | Exact per-turn tokens &amp; step-delta latency |
| **Claude Code** | `~/.claude/projects/**/*.jsonl` | OS `fs.watch` + `~/.claude/settings.json` hooks | Exact per-turn input, cache read/write &amp; output |
| **Codex** | `~/.codex/state_5.sqlite` + `thread_history_1.sqlite` | Live SQLite `-wal` watcher + rollout JSONL | Exact thread token total (no fabricated cache %) |
| **OpenCode** | `~/.local/share/opencode/opencode.db` | Live SQLite `-wal` watcher (`node:sqlite`) | Exact per-turn tokens, latency &amp; provider cost |
| **Hermes** | `%LOCALAPPDATA%\hermes\state.db` / `~/.hermes` | Live SQLite `-wal` watcher (`node:sqlite`) | Exact session input, cache, reasoning &amp; cost |
| **Universal / Custom** | `POST /api/ingest` or `~/.agent-pulse/sessions/*.jsonl` | Real-time HTTP push + JSONL watcher | Exact caller-supplied metrics |

### Optional: 1-Click Global Real-Time Hooks
Enable millisecond-level `PreInvocation` / `PostToolUse` / `Stop` in-flight timers and unfocused completion alerts across **every** Antigravity workspace and Claude Code project:

```bash
npm run hooks:install
# Remove anytime with:
npm run hooks:uninstall
```
*(Or right-click the Windows tray icon → **Install Global Hooks**.)*

---

## Architecture

```mermaid
flowchart LR
  subgraph Agents["Local AI Coding Agents"]
    AGY["Antigravity (JSONL + Hooks)"]
    CLD["Claude Code (JSONL + Hooks)"]
    CDX["Codex (SQLite WAL)"]
    OPC["OpenCode (SQLite WAL)"]
    HRM["Hermes (SQLite WAL)"]
    UNI["Custom Agent (POST /api/ingest)"]
  end

  subgraph Engine["Agent Pulse Engine (127.0.0.1:4310)"]
    WATCH["OS fs.watch + WAL Watcher"]
    RING["O(1) Ring-Buffer Parser + 3-Session LRU"]
    ANOM["Loop & Cache-Drop Detector"]
    SSE["SSE Stream (/api/events)"]
  end

  subgraph UI["Desktop & Web Client"]
    WV2["Native Windows WebView2 (AgentPulse.exe)"]
    WEB["Browser SPA (Focus / Trace / Graph / Usage)"]
  end

  AGY & CLD & CDX & OPC & HRM & UNI --> WATCH
  WATCH --> RING --> ANOM --> SSE
  SSE --> WV2 & WEB
```

### Footprint Comparison

| Metric | Typical Electron Wrapper | Cloud Observability SaaS | **Agent Pulse** |
| :--- | :--- | :--- | :--- |
| **App Package Size** | ~200–280 MB | Browser + SDK setup | **`1.24 MB`** slim `.exe` (`78 MB` zero-prereq ZIP) |
| **Engine Memory (150+ sessions)** | 350–700 MB | N/A | **`~85–102 MB` RSS** (`<30 MB` JS heap) |
| **Code &amp; Prompt Privacy** | Local | Uploaded to third-party cloud | **100% local (`127.0.0.1` only)** |
| **Zero-Config Local Discovery** | Single tool | Requires API keys &amp; SDK wrapping | **Auto-detects 5+ local agents immediately** |

---

## Windows Desktop Shortcuts &amp; Tray Controls

| Control | Action |
| :--- | :--- |
| **`Ctrl + Alt + P`** | Summon or hide Agent Pulse globally from any window |
| **Window Close (`X`)** | Exits cleanly and stops the local engine *(optional "Close to Tray" toggle in tray menu)* |
| **Double-click Tray Icon** *(or re-run `.exe`)* | Restores and brings existing window to the front |
| **Start with Windows** | Optional 1-click toggle in tray menu *(OFF by default)* |
| **Smart Notifications** | Alerts on turn finish, tool error, or loop/cache drop **only when unfocused** |

---

## Building Windows Packages Locally

Requires [Node.js 22.5+](https://nodejs.org/) and [.NET 10 SDK](https://dotnet.microsoft.com/download):

```bash
# Slim desktop build (~2.4 MB folder — uses installed .NET 10 + Node.js)
npm run build:exe

# Zero-prerequisite standalone ZIP (~78 MB — bundles self-contained .NET + portable node.exe)
npm run build:standalone
```

---

## Adding an Agent Adapter

Agent Pulse includes a modular adapter registry in [`server/adapters/`](server/adapters/) and a ready-to-use agent skill in [`.agents/skills/agent-monitor-adapters/SKILL.md`](.agents/skills/agent-monitor-adapters/SKILL.md).

You can also stream any custom Python/Node/Go agent directly over HTTP with zero adapter code:

```bash
curl -X POST http://127.0.0.1:4310/api/ingest \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "custom",
    "providerLabel": "My Agent",
    "sessionId": "run-01",
    "step": {
      "type": "PLANNER_RESPONSE",
      "model": "gpt-5",
      "input_tokens": 3200,
      "cache_read_tokens": 12000,
      "output_tokens": 410,
      "thinking": "Evaluating request pipeline...",
      "tool_calls": [{ "name": "read_file", "args": { "Path": "src/app.ts" } }]
    }
  }'
```

---

## Troubleshooting

- **Double-clicking `AgentPulse.exe` appears to do nothing**:
  - Keep `AgentPulse.exe` **inside its extracted folder** right next to the `app/` subfolder (create a shortcut if you want it on your Desktop or Taskbar).
  - If Agent Pulse is already running in your Windows System Tray, press **`Ctrl + Alt + P`** or double-click the tray icon (v2.0.1+ also automatically pops the hidden tray window to the front whenever you double-click `AgentPulse.exe`).
  - If Windows SmartScreen prompts on first download, click **More info → Run anyway**.
- **`Port 4310 is already in use`**: Another instance is already running at `http://127.0.0.1:4310`, or launch on a custom port with `node bin/pulse.mjs --port 4311 --open`.

---

## Contributing &amp; License

Contributions and new agent adapters are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
