#!/usr/bin/env node
// Lightweight Antigravity lifecycle telemetry relay.
// Reads hook JSON from stdin, forwards it to the local Antigravity Pulse server (with a strict 200ms timeout),
// and always outputs a neutral {} response so it never blocks or alters Antigravity execution.

const ENDPOINT = process.env.AGY_PULSE_URL || 'http://127.0.0.1:4310/api/hooks';

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) {
    raw += chunk;
  }

  let payload = {};
  try {
    payload = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    payload = {};
  }

  try {
    await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(250),
    });
  } catch {
    // Server offline or busy: fail silently so agent execution is never affected
  }

  process.stdout.write('{}');
}

main().catch(() => {
  process.stdout.write('{}');
});
