#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const HOOK_SCRIPT = path.join(ROOT_DIR, '.agents', 'telemetry-hook.mjs').replace(/\\/g, '/');

const args = process.argv.slice(2);
const subcommand = args[0] && !args[0].startsWith('-') ? args[0] : 'start';

function installGlobalHooks() {
  const home = os.homedir();
  const nodeBin = process.execPath.replace(/\\/g, '/');
  const cmd = `"${nodeBin}" "${HOOK_SCRIPT}"`;

  // 1. Antigravity global hooks (~/.gemini/config/hooks.json)
  const agyConfigDir = path.join(home, '.gemini', 'config');
  const agyHooksPath = path.join(agyConfigDir, 'hooks.json');
  fs.mkdirSync(agyConfigDir, { recursive: true });
  let agyHooks = {};
  if (fs.existsSync(agyHooksPath)) {
    try {
      agyHooks = JSON.parse(fs.readFileSync(agyHooksPath, 'utf8'));
    } catch {
      fs.copyFileSync(agyHooksPath, `${agyHooksPath}.bak`);
    }
  }
  agyHooks['agent-pulse-global'] = {
    enabled: true,
    SessionStart: [{ type: 'command', command: cmd, timeout: 3 }],
    PreInvocation: [{ type: 'command', command: cmd, timeout: 3 }],
    PostInvocation: [{ type: 'command', command: cmd, timeout: 3 }],
    PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: cmd, timeout: 3 }] }],
    Stop: [{ type: 'command', command: cmd, timeout: 3 }],
  };
  fs.writeFileSync(agyHooksPath, JSON.stringify(agyHooks, null, 2) + '\n', 'utf8');
  console.log(`  ✓ Installed Antigravity global hooks -> ${agyHooksPath}`);

  // 2. Claude Code hooks (~/.claude/settings.json) if ~/.claude exists
  const claudeDir = path.join(home, '.claude');
  if (fs.existsSync(claudeDir)) {
    const claudeSettingsPath = path.join(claudeDir, 'settings.json');
    let settings = {};
    if (fs.existsSync(claudeSettingsPath)) {
      try {
        settings = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
      } catch {
        fs.copyFileSync(claudeSettingsPath, `${claudeSettingsPath}.bak`);
      }
    }
    settings.hooks = settings.hooks || {};
    const addHook = (event, withMatcher) => {
      const arr = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
      const already = arr.some((item) => JSON.stringify(item).includes('telemetry-hook.mjs'));
      if (!already) {
        arr.push(
          withMatcher
            ? { matcher: '.*', hooks: [{ type: 'command', command: cmd }] }
            : { hooks: [{ type: 'command', command: cmd }] }
        );
      }
      settings.hooks[event] = arr;
    };
    addHook('PostToolUse', true);
    addHook('Stop', false);
    fs.writeFileSync(claudeSettingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf8');
    console.log(`  ✓ Installed Claude Code hooks -> ${claudeSettingsPath}`);
  }

  console.log('\n  Real-time hooks enabled. Start Agent Pulse with: npm start\n');
  process.exit(0);
}

function uninstallGlobalHooks() {
  const home = os.homedir();
  const agyHooksPath = path.join(home, '.gemini', 'config', 'hooks.json');
  if (fs.existsSync(agyHooksPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(agyHooksPath, 'utf8'));
      delete data['agent-pulse-global'];
      fs.writeFileSync(agyHooksPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
      console.log(`  ✓ Removed Antigravity global hook from ${agyHooksPath}`);
    } catch {}
  }
  const claudeSettingsPath = path.join(home, '.claude', 'settings.json');
  if (fs.existsSync(claudeSettingsPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
      if (data.hooks) {
        for (const key of Object.keys(data.hooks)) {
          if (Array.isArray(data.hooks[key])) {
            data.hooks[key] = data.hooks[key].filter((h) => !JSON.stringify(h).includes('telemetry-hook.mjs'));
          }
        }
      }
      fs.writeFileSync(claudeSettingsPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
      console.log(`  ✓ Removed Claude Code hook from ${claudeSettingsPath}`);
    } catch {}
  }
  process.exit(0);
}

if (subcommand === 'install-hooks') installGlobalHooks();
if (subcommand === 'uninstall-hooks') uninstallGlobalHooks();

let port = Number(process.env.PORT || 4310);
let shouldOpen = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if ((a === '--port' || a === '-p') && args[i + 1]) {
    port = Number(args[i + 1]);
    i++;
  } else if (a === '--open' || a === '-o') {
    shouldOpen = true;
  } else if (a === '--help' || a === '-h') {
    console.log(`
Agent Pulse — Local Multi-Agent Real-Time Trace & Usage Console

Usage:
  agent-pulse [--port 4310] [--open]
  agent-pulse install-hooks      Install global real-time hooks for Antigravity & Claude Code
  agent-pulse uninstall-hooks    Remove global hooks cleanly

Options:
  -p, --port <port>   Port to bind (default: 4310)
  -o, --open          Open dashboard in default browser
  -h, --help          Show this help message
`);
    process.exit(0);
  }
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

const DIST_INDEX = path.join(ROOT_DIR, 'dist', 'index.html');
if (!fs.existsSync(DIST_INDEX)) {
  console.log('\n  [Agent Pulse] UI bundle not built yet. Run "npm run build" first (or double-click Start-AgentPulse.bat).\n');
}

const { host } = await startServer({ port });
if (shouldOpen) openBrowser(`http://${host}:${port}`);
