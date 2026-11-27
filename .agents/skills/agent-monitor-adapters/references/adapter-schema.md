# Agent Pulse Adapter Contract & Hook Reference

## Adapter Object Interface

Every adapter in `server/adapters/<agent>.mjs` exports an object:

```js
export const myAgentAdapter = {
  id: 'my-agent',
  name: 'My Agent',
  color: '#38bdf8',
  description: 'Short one-line description of what files/DB it reads.',
  setupHint: {
    configPath: '~/.my-agent/config.json',
    snippet: '# Copy-paste setup snippet shown in Adapters view',
  },
  detect() {
    return { available: true, paths: ['...'], mode: 'JSONL watcher' };
  },
  scan({ fileFingerprints, sessionCache, hookEventsBySession, force }) {
    // Return array of newly created/updated Session objects
    return [];
  },
};
```

## Normalized Step Schema (`buildSessionModel`)

Pass an array of raw steps to `buildSessionModel(sessionId, rawSteps, meta)`:

- **User Turn**:
  ```json
  { "type": "USER_INPUT", "created_at": "ISO-8601", "content": "Prompt text" }
  ```
- **Model Request / Thinking Turn**:
  ```json
  {
    "type": "PLANNER_RESPONSE",
    "created_at": "ISO-8601",
    "model": "claude-sonnet-4-6",
    "input_tokens": 3200,
    "cache_read_tokens": 24000,
    "output_tokens": 480,
    "thinking": "Reasoning text...",
    "content": "Final assistant response...",
    "tool_calls": [{ "name": "read_file", "args": { "Path": "src/app.ts" } }]
  }
  ```
- **Tool Result**:
  ```json
  { "type": "GENERIC", "created_at": "ISO-8601", "content": "Tool stdout/result" }
  ```

## Universal HTTP Ingest (`POST /api/ingest`)

Any agent (Hermes, Cursor, Aider, LangGraph, custom Python/Node scripts) can push
live steps directly:

```json
{
  "provider": "hermes",
  "providerLabel": "Hermes",
  "sessionId": "session-42",
  "title": "Optional session title",
  "step": {
    "type": "PLANNER_RESPONSE",
    "model": "hermes-4-405b",
    "input_tokens": 2400,
    "cache_read_tokens": 8000,
    "output_tokens": 310,
    "thinking": "Inspecting target module...",
    "tool_calls": [{ "name": "bash", "args": { "command": "pytest" } }]
  }
}
```
