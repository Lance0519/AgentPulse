import fs from 'node:fs';
import readline from 'node:readline';

// Public API reference rates (USD per 1M tokens) used ONLY when a provider does not log exact cost
// and the model is a known paid API model. Free/local/unknown models default to $0 (not $2/1M).
const KNOWN_MODEL_PRICING = [
  { match: 'gemini-4', input: 2.5, cacheRead: 0.25, output: 10.0 },
  { match: 'gemini-3', input: 2.0, cacheRead: 0.2, output: 12.0 },
  { match: 'gemini-2.5-pro', input: 1.25, cacheRead: 0.31, output: 10.0 },
  { match: 'gemini-2.5-flash', input: 0.15, cacheRead: 0.0375, output: 0.6 },
  { match: 'claude-opus', input: 15.0, cacheRead: 1.5, output: 75.0 },
  { match: 'claude-sonnet', input: 3.0, cacheRead: 0.3, output: 15.0 },
  { match: 'claude-haiku', input: 0.8, cacheRead: 0.08, output: 4.0 },
  { match: 'claude', input: 3.0, cacheRead: 0.3, output: 15.0 },
  { match: 'gpt-5', input: 1.25, cacheRead: 0.125, output: 10.0 },
  { match: 'o3', input: 2.0, cacheRead: 0.5, output: 8.0 },
  { match: 'codex', input: 1.5, cacheRead: 0.375, output: 6.0 },
  { match: 'gpt-4o', input: 2.5, cacheRead: 1.25, output: 10.0 },
];

export function getPricing(modelName = '') {
  const lower = String(modelName).toLowerCase();
  if (!lower || lower === 'unknown' || lower.includes(':free') || lower.includes('big-pickle') || lower.includes('ollama') || lower.includes('qwen') || lower.includes('local')) {
    return { input: 0, cacheRead: 0, output: 0, estimated: false };
  }
  for (const row of KNOWN_MODEL_PRICING) {
    if (lower.includes(row.match)) {
      return { input: row.input, cacheRead: row.cacheRead, output: row.output, estimated: true };
    }
  }
  return { input: 0, cacheRead: 0, output: 0, estimated: false };
}

export function cleanArgValue(val) {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return val;
}

export function normalizeArgs(args) {
  if (!args || typeof args !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(args)) {
    const cleaned = cleanArgValue(v);
    out[k] = typeof cleaned === 'string' && cleaned.length > 600 ? `${cleaned.slice(0, 600)}…` : cleaned;
  }
  return out;
}

export function extractDiffInfo(toolName = '', rawArgs = {}) {
  if (!rawArgs || typeof rawArgs !== 'object') return null;
  const name = String(toolName).toLowerCase();
  const clean = (v) => {
    const s = cleanArgValue(v);
    return typeof s === 'string' ? s : '';
  };

  const filePath = clean(rawArgs.Path || rawArgs.path || rawArgs.file_path || rawArgs.filePath || rawArgs.TargetFile);

  // 1. Direct unified diff (e.g. Codex fileChange)
  const unified = clean(rawArgs.diff || rawArgs.patch);
  if (unified && unified.length > 0) {
    return {
      path: filePath || 'file',
      kind: 'unified',
      unified: unified.length > 2200 ? `${unified.slice(0, 2200)}\n…[truncated]` : unified,
    };
  }

  // 2. Replacement edits (Antigravity edit_file, Claude Edit, OpenCode edit)
  const oldStr = clean(rawArgs.Target || rawArgs.old_string || rawArgs.oldString || rawArgs.TargetContent);
  const newStr = clean(rawArgs.Replacement || rawArgs.new_string || rawArgs.newString || rawArgs.ReplacementContent);
  if (oldStr || newStr) {
    const lines = [];
    if (oldStr) {
      for (const l of oldStr.split(/\r?\n/).slice(0, 28)) lines.push(`- ${l}`);
    }
    if (newStr) {
      for (const l of newStr.split(/\r?\n/).slice(0, 32)) lines.push(`+ ${l}`);
    }
    const text = lines.join('\n');
    return {
      path: filePath || 'file',
      kind: 'edit',
      unified: text.length > 2200 ? `${text.slice(0, 2200)}\n…[truncated]` : text,
    };
  }

  // 3. Newly written file preview
  if (['write_file', 'write'].includes(name)) {
    const content = clean(rawArgs.Content || rawArgs.content);
    if (content) {
      const preview = content
        .split(/\r?\n/)
        .slice(0, 24)
        .map((l) => `+ ${l}`)
        .join('\n');
      return {
        path: filePath || 'new-file',
        kind: 'create',
        unified: preview.length > 1800 ? `${preview.slice(0, 1800)}\n…[truncated]` : preview,
      };
    }
  }

  return null;
}

export function detectAnomalies(requests = []) {
  const anomalies = [];
  if (!Array.isArray(requests) || requests.length === 0) return anomalies;

  // 1. Loop detector: 3+ consecutive requests invoking the same tool on the same target/command
  let streakKey = null;
  let streakCount = 0;
  let streakStartReq = null;
  let streakLabel = '';

  const flushStreak = (lastReq) => {
    if (streakCount >= 3 && streakStartReq) {
      anomalies.push({
        id: `loop-${streakStartReq.stepIndex}-${lastReq.stepIndex}`,
        kind: 'loop',
        severity: 'warning',
        stepIndex: lastReq.stepIndex,
        requestIndex: lastReq.requestIndex,
        title: `Repeated action loop (${streakCount}x)`,
        detail: `${streakLabel} repeated ${streakCount} times in a row (Req #${streakStartReq.requestIndex}–#${lastReq.requestIndex})`,
      });
    }
  };

  for (let i = 0; i < requests.length; i++) {
    const r = requests[i];
    // Ignore benign progress/focus meta-tools when detecting stuck action loops
    const primaryTool = (r.toolCalls || []).find((tc) => tc.category !== 'orchestration');
    if (primaryTool) {
      const sig = `${primaryTool.name}::${primaryTool.target?.id || ''}`;
      if (sig === streakKey) {
        streakCount += 1;
      } else {
        if (i > 0) flushStreak(requests[i - 1]);
        streakKey = sig;
        streakCount = 1;
        streakStartReq = r;
        streakLabel = `${primaryTool.name}(${primaryTool.target?.label || ''})`;
      }
    } else {
      if (i > 0) flushStreak(requests[i - 1]);
      streakKey = null;
      streakCount = 0;
      streakStartReq = null;
    }

    // 2. Sudden prompt cache drop (>40 percentage points on >20k prompt context)
    if (i > 0) {
      const prev = requests[i - 1];
      if (
        prev.cacheHitRate !== null &&
        prev.cacheHitRate !== undefined &&
        r.cacheHitRate !== null &&
        r.cacheHitRate !== undefined &&
        r.promptTokens >= 20_000 &&
        prev.promptTokens >= 20_000
      ) {
        const drop = prev.cacheHitRate - r.cacheHitRate;
        if (drop >= 0.4) {
          anomalies.push({
            id: `cache-drop-${r.stepIndex}`,
            kind: 'cache_drop',
            severity: 'warning',
            stepIndex: r.stepIndex,
            requestIndex: r.requestIndex,
            title: `Cache hit dropped ${Math.round(prev.cacheHitRate * 100)}% → ${Math.round(r.cacheHitRate * 100)}%`,
            detail: `Req #${r.requestIndex} saw a ${Math.round(drop * 100)}% prompt cache drop on ${(r.promptTokens / 1000).toFixed(1)}k context`,
          });
        }
      }
    }
  }
  if (requests.length > 0) flushStreak(requests[requests.length - 1]);

  return anomalies.slice(-12);
}

export function extractUserRequest(raw = '') {
  if (!raw) return '';
  const match = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (match) return match[1].trim();
  return raw.replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, '').trim();
}

export function categorizeTool(toolName = '') {
  const name = toolName.toLowerCase();
  if (
    ['read_file', 'view_file', 'grep', 'find_by_name', 'list_dir', 'glob', 'read', 'ls', 'search'].some(
      (t) => name === t || name.includes(t)
    )
  ) {
    return { category: 'research', surface: 'Codebase', label: 'Read' };
  }
  if (
    ['write_file', 'edit_file', 'multi_replace', 'replace_file', 'write', 'edit', 'patch', 'apply_patch'].some(
      (t) => name === t || name.includes(t)
    )
  ) {
    return { category: 'build', surface: 'Codebase', label: 'Write' };
  }
  if (
    ['run_command', 'command_status', 'send_command', 'bash', 'shell', 'exec', 'terminal'].some(
      (t) => name === t || name.includes(t)
    )
  ) {
    return { category: 'runtime', surface: 'Runtime / Shell', label: 'Exec' };
  }
  if (['browser', 'search_web', 'read_url', 'webfetch', 'websearch'].some((t) => name.includes(t))) {
    return { category: 'external', surface: 'Web / Browser', label: 'Web' };
  }
  if (
    ['update_focus', 'update_steps', 'ask_question', 'invoke_subagent', 'send_message', 'task', 'todowrite'].some(
      (t) => name === t || name.includes(t)
    )
  ) {
    return { category: 'orchestration', surface: 'Control & Agents', label: 'Control' };
  }
  if (['mcp', 'resource', 'skill'].some((t) => name.includes(t))) {
    return { category: 'mcp', surface: 'Docs & Skills', label: 'MCP' };
  }
  return { category: 'other', surface: 'Control & Agents', label: 'Tool' };
}

export function extractToolTarget(toolName, args) {
  const pathVal =
    args.Path || args.path || args.file_path || args.filePath || args.TargetFile || args.AbsolutePath;
  if (typeof pathVal === 'string' && pathVal.length > 0) {
    const normalized = pathVal.replace(/\\/g, '/');
    const isSkill =
      normalized.includes('/skills/') || normalized.endsWith('SKILL.md') || normalized.includes('/builtin/');
    const parts = normalized.split('/').filter(Boolean);
    const shortName = parts.slice(-2).join('/');
    return {
      id: normalized,
      label: shortName || normalized,
      fullPath: pathVal,
      surface: isSkill ? 'Docs & Skills' : 'Codebase',
      kind: isSkill ? 'skill' : 'file',
    };
  }
  const cmdVal = args.CommandLine || args.command || args.cmd;
  if (typeof cmdVal === 'string' && cmdVal.trim().length > 0) {
    const cmd = cmdVal.trim();
    return {
      id: `cmd:${cmd.slice(0, 56)}`,
      label: args.toolSummary || args.description || cmd.slice(0, 46),
      fullPath: cmd.slice(0, 240),
      surface: 'Runtime / Shell',
      kind: 'command',
    };
  }
  if (args.focus) {
    return {
      id: `focus:${String(args.focus).slice(0, 44)}`,
      label: String(args.focus),
      fullPath: String(args.focus),
      surface: 'Control & Agents',
      kind: 'focus',
    };
  }
  if (args.query || args.pattern) {
    const q = String(args.query || args.pattern);
    return {
      id: `q:${q.slice(0, 44)}`,
      label: q.slice(0, 44),
      fullPath: q.slice(0, 200),
      surface: args.query ? 'Web / Browser' : 'Codebase',
      kind: 'query',
    };
  }
  return {
    id: `tool:${toolName}`,
    label: toolName,
    fullPath: toolName,
    surface: categorizeTool(toolName).surface,
    kind: 'tool',
  };
}

export function classifyThoughtSegment(text) {
  const lower = text.toLowerCase();
  if (/\b(user|request|asked|wants|goal|confirm|requirement|intent)\b/.test(lower)) return { tag: 'INTENT' };
  if (/\b(verify|test|check|confirm|validate|error|fail|bug|fix|caveat|issue)\b/.test(lower)) return { tag: 'VERIFY' };
  if (/\b(architect|design|structure|pipeline|model|interface|ui|layer|component|graph|schema)\b/.test(lower)) {
    return { tag: 'ARCHITECTURE' };
  }
  if (/\b(inspect|read|search|explore|analyz|look|discover|file|transcript|doc|skill)\b/.test(lower)) {
    return { tag: 'RESEARCH' };
  }
  if (/\b(implement|build|write|create|edit|install|run|execute|start|configure|refactor)\b/.test(lower)) {
    return { tag: 'ACTION' };
  }
  if (/\b(assum|evaluat|weigh|option|alternat|trade|decide|strateg|path)\b/.test(lower)) return { tag: 'DECISION' };
  return { tag: 'REASONING' };
}

export function decomposeThinking(thinkingText = '') {
  if (!thinkingText || !thinkingText.trim()) return [];
  const paragraphs = thinkingText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 12);

  return paragraphs.map((p, idx) => {
    const { tag } = classifyThoughtSegment(p);
    const trimmed = p.length > 1600 ? `${p.slice(0, 1600)}…` : p;
    return { id: `seg-${idx}`, tag, text: trimmed };
  });
}

export function inferPhase(thinkingText, toolCalls, hasFinalContent) {
  if (hasFinalContent && (!toolCalls || toolCalls.length === 0)) return 'Respond';
  const cats = (toolCalls || []).map((tc) => categorizeTool(tc.name).category);
  if (cats.includes('build')) return 'Edit';
  if (cats.includes('runtime')) return 'Verify';
  if (cats.includes('research') || cats.includes('mcp') || cats.includes('external')) return 'Research';
  const lower = (thinkingText || '').toLowerCase();
  if (/\b(verify|test|check)\b/.test(lower)) return 'Verify';
  return 'Plan';
}

// Low-RAM streaming summary reader for Antigravity JSONL transcripts.
// Scans any file size (even 25MB+) with ~O(1) memory, returning ONLY lightweight SessionSummary.
export async function summarizeAntigravityTranscript(filePath, sessionId, mtimeMs) {
  let title = `Session ${sessionId.slice(0, 8)}`;
  let firstUserFound = false;
  let primaryModel = 'unknown';

  let stepCount = 0;
  let turnCount = 0;
  let requestCount = 0;
  let totalInputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  let totalToolCalls = 0;
  let latestContextSize = 0;
  let lastTimestampMs = mtimeMs;
  let inferredLiveStatus = null;

  // Accurate model latency tracking: measure from PLANNER_RESPONSE.created_at -> NEXT step created_at
  let pendingModelStartMs = null;
  let totalLatencyMs = 0;
  let latencyCount = 0;

  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  try {
    for await (const line of rl) {
      if (!line || line.length < 2) continue;
      let s;
      try {
        s = JSON.parse(line);
      } catch {
        continue;
      }

      stepCount += 1;
      const tsMs = s.created_at ? Date.parse(s.created_at) : 0;
      if (tsMs > 0) lastTimestampMs = Math.max(lastTimestampMs, tsMs);

      if (pendingModelStartMs !== null && tsMs > 0) {
        const delta = tsMs - pendingModelStartMs;
        if (delta > 0 && delta < 300_000) {
          totalLatencyMs += delta;
          latencyCount += 1;
        }
        pendingModelStartMs = null;
      }

      if (s.type === 'USER_INPUT') {
        turnCount += 1;
        if (!firstUserFound && s.content) {
          const clean = extractUserRequest(s.content);
          if (clean) {
            firstUserFound = true;
            title = clean.length > 76 ? `${clean.slice(0, 73)}...` : clean;
          }
        }
      } else if (s.type === 'PLANNER_RESPONSE') {
        requestCount += 1;
        const model = s.model || 'unknown';
        if (model !== 'unknown') primaryModel = model;

        const inTok = Number(s.input_tokens || 0);
        const cacheTok = Number(s.cache_read_tokens || 0);
        const outTok = Number(s.output_tokens || 0);
        totalInputTokens += inTok;
        totalCacheReadTokens += cacheTok;
        totalOutputTokens += outTok;
        latestContextSize = inTok + cacheTok;

        const pricing = getPricing(model);
        totalCostUsd +=
          (inTok / 1_000_000) * pricing.input +
          (cacheTok / 1_000_000) * pricing.cacheRead +
          (outTok / 1_000_000) * pricing.output;

        if (Array.isArray(s.tool_calls)) totalToolCalls += s.tool_calls.length;
        if (tsMs > 0) pendingModelStartMs = tsMs;
      }

      const statusUpper = String(s.status || '').toUpperCase();
      if (['RUNNING', 'GENERATING', 'PENDING', 'IN_PROGRESS'].includes(statusUpper)) {
        inferredLiveStatus = {
          state: s.type === 'PLANNER_RESPONSE' ? 'thinking' : 'tool',
          detail: s.thinking ? String(s.thinking).slice(0, 90) : `Step #${s.step_index ?? stepCount} running...`,
          model: primaryModel,
          updatedAt: Date.now(),
        };
      } else {
        inferredLiveStatus = null;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  if (stepCount === 0) return null;

  const totalPromptTokens = totalInputTokens + totalCacheReadTokens;
  return {
    id: sessionId,
    provider: 'antigravity',
    providerLabel: 'Antigravity',
    title,
    model: primaryModel,
    filePath,
    isSimulation: false,
    lastActiveAt: new Date(lastTimestampMs || Date.now()).toISOString(),
    lastActiveMs: lastTimestampMs || mtimeMs,
    stepCount,
    turnCount,
    requestCount,
    usageSource: 'exact-per-turn',
    costSource: 'estimated-api',
    inferredLiveStatus,
    usage: {
      totalInputTokens,
      totalCacheReadTokens,
      totalOutputTokens,
      totalPromptTokens,
      totalTokens: totalPromptTokens + totalOutputTokens,
      latestContextSize,
      overallCacheHitRate: totalPromptTokens > 0 ? totalCacheReadTokens / totalPromptTokens : null,
      requestCount,
      toolCallCount: totalToolCalls,
      avgLatencyMs: latencyCount > 0 ? Math.round(totalLatencyMs / latencyCount) : 0,
      estimatedCostUsd: totalCostUsd,
    },
  };
}

// Parse a full Antigravity transcript file ON DEMAND with a bounded ring buffer!
// Computes exact totals across ALL lines in O(1) memory while retaining ONLY the latest `maxSteps`
// lines so opening a 25MB+ session never spikes V8 heap or RSS!
export async function parseTranscriptFileStream(filePath, sessionId, liveHookEvents = [], extraMeta = {}) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }

  const MAX_WINDOW = 400;
  const ringSteps = [];
  let totalSteps = 0;
  let totalTurns = 0;
  let totalRequests = 0;
  let totalInputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  let totalToolCalls = 0;
  let latestContextSize = 0;
  let pendingModelStartMs = null;
  let totalLatencyMs = 0;
  let latencyCount = 0;
  let firstTitle = null;

  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line || line.length < 2) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }

      totalSteps += 1;
      const tsMs = obj.created_at ? Date.parse(obj.created_at) : 0;
      if (pendingModelStartMs !== null && tsMs > 0) {
        if (obj.type !== 'USER_INPUT') {
          const delta = tsMs - pendingModelStartMs;
          if (delta > 0 && delta < 300_000) {
            totalLatencyMs += delta;
            latencyCount += 1;
          }
        }
        pendingModelStartMs = null;
      }

      if (obj.type === 'USER_INPUT') {
        totalTurns += 1;
        if (!firstTitle && obj.content) {
          const clean = extractUserRequest(obj.content);
          if (clean) firstTitle = clean.length > 76 ? `${clean.slice(0, 73)}...` : clean;
        }
      } else if (obj.type === 'PLANNER_RESPONSE') {
        totalRequests += 1;
        const inTok = Number(obj.input_tokens || 0);
        const cacheTok = Number(obj.cache_read_tokens || 0);
        const outTok = Number(obj.output_tokens || 0);
        totalInputTokens += inTok;
        totalCacheReadTokens += cacheTok;
        totalOutputTokens += outTok;
        if (inTok + cacheTok > 0) latestContextSize = inTok + cacheTok;

        const pricing = getPricing(obj.model || '');
        totalCostUsd +=
          (inTok / 1_000_000) * pricing.input +
          (cacheTok / 1_000_000) * pricing.cacheRead +
          (outTok / 1_000_000) * pricing.output;

        if (Array.isArray(obj.tool_calls)) totalToolCalls += obj.tool_calls.length;
        if (tsMs > 0) pendingModelStartMs = tsMs;
      } else if (typeof obj.content === 'string' && obj.content.length > 900) {
        obj.content = `${obj.content.slice(0, 900)}\n…[truncated]`;
      }

      // Trim large content on older ring entries before keeping
      if (obj.type === 'PLANNER_RESPONSE' && typeof obj.content === 'string' && obj.content.length > 3500) {
        obj.content = `${obj.content.slice(0, 3500)}\n…[truncated]`;
      }

      ringSteps.push(obj);
      if (ringSteps.length > MAX_WINDOW) {
        ringSteps.shift();
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  const truncated = totalSteps > MAX_WINDOW;
  const ringRequests = ringSteps.filter((s) => s.type === 'PLANNER_RESPONSE').length;
  const ringTurns = ringSteps.filter((s) => s.type === 'USER_INPUT').length;
  const model = buildSessionModel(sessionId, ringSteps, {
    filePath,
    mtimeMs: stat.mtimeMs,
    titleOverride: firstTitle || undefined,
    liveHookEvents,
    maxRetainedSteps: MAX_WINDOW,
    requestIndexOffset: Math.max(0, totalRequests - ringRequests),
    turnIndexOffset: Math.max(0, totalTurns - ringTurns),
    sessionUsageOverride: truncated
      ? {
          inputTokens: totalInputTokens,
          cacheReadTokens: totalCacheReadTokens,
          outputTokens: totalOutputTokens,
          latestContextSize,
          costUsd: totalCostUsd,
          exactCost: false,
          toolCallCount: totalToolCalls,
          hasCacheMetrics: true,
        }
      : undefined,
    ...extraMeta,
  });

  if (truncated) {
    model.truncatedHistory = true;
    model.stepCount = totalSteps;
    model.turnCount = totalTurns;
    model.requestCount = totalRequests;
    model.usage.requestCount = totalRequests;
    if (latencyCount > 0) model.usage.avgLatencyMs = Math.round(totalLatencyMs / latencyCount);
  }
  return model;
}

export function buildSessionModel(sessionId, rawSteps = [], meta = {}) {
  let title = meta.titleOverride || `Session ${sessionId.slice(0, 8)}`;
  let firstUserFound = Boolean(meta.titleOverride);
  let primaryModel = 'unknown';

  const allParsedSteps = [];
  const toolBreakdown = {};
  const phaseBreakdown = {};
  const modelBreakdown = {};

  let totalInputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  let totalLatencyMs = 0;
  let latencyCount = 0;
  let totalToolCalls = 0;
  let turnCounter = Number(meta.turnIndexOffset || 0);
  let requestCounter = Number(meta.requestIndexOffset || 0);
  let latestContextSize = 0;
  let hasExactCost = false;
  let hasCacheMetrics = false;

  // Pre-parse timestamps so PLANNER_RESPONSE can accurately compute `nextStep.ts - thisStep.ts`
  const timestamps = rawSteps.map((s) => (s.created_at ? Date.parse(s.created_at) : 0) || 0);

  for (let i = 0; i < rawSteps.length; i++) {
    const s = rawSteps[i];
    const stepIndex = typeof s.step_index === 'number' ? s.step_index : i;
    const createdAt = s.created_at || new Date().toISOString();
    const tsMs = timestamps[i] || Date.now();

    if (s.type === 'USER_INPUT') {
      turnCounter += 1;
      const cleanPrompt = extractUserRequest(s.content || '');
      if (!firstUserFound && cleanPrompt) {
        firstUserFound = true;
        title = cleanPrompt.length > 76 ? `${cleanPrompt.slice(0, 73)}...` : cleanPrompt;
      }
      allParsedSteps.push({
        stepIndex,
        turnIndex: turnCounter,
        type: 'USER_INPUT',
        source: s.source || 'USER',
        status: s.status || 'DONE',
        createdAt,
        timestampMs: tsMs,
        content: cleanPrompt.length > 2400 ? `${cleanPrompt.slice(0, 2400)}…` : cleanPrompt,
      });
      continue;
    }

    if (s.type === 'PLANNER_RESPONSE') {
      requestCounter += 1;
      const model = s.model || 'unknown';
      if (model !== 'unknown') primaryModel = model;

      const inputTokens = Number(s.input_tokens || 0);
      const cacheReadTokens = Number(s.cache_read_tokens || 0);
      const outputTokens = Number(s.output_tokens || 0);
      if (s.cache_read_tokens !== undefined && s.cache_read_tokens !== null) {
        hasCacheMetrics = true;
      }
      const promptTokens = inputTokens + cacheReadTokens;
      const cacheHitRate = promptTokens > 0 && hasCacheMetrics ? cacheReadTokens / promptTokens : null;
      if (promptTokens > 0) latestContextSize = promptTokens;

      const pricing = getPricing(model);
      let costUsd = 0;
      if (typeof s.cost_override === 'number') {
        costUsd = s.cost_override;
        hasExactCost = true;
      } else {
        costUsd =
          (inputTokens / 1_000_000) * pricing.input +
          (cacheReadTokens / 1_000_000) * pricing.cacheRead +
          (outputTokens / 1_000_000) * pricing.output;
      }

      // Accurate model latency:
      // 1. Explicit provider completed-created latency (e.g. OpenCode)
      // 2. Otherwise nextStep.created_at - thisStep.created_at (since transcript logs created_at at step start!)
      let latencyMs = 0;
      if (typeof s.latency_override_ms === 'number' && s.latency_override_ms > 0) {
        latencyMs = s.latency_override_ms;
        totalLatencyMs += latencyMs;
        latencyCount += 1;
      } else if (i + 1 < timestamps.length && timestamps[i + 1] > 0 && tsMs > 0) {
        const nextType = rawSteps[i + 1]?.type;
        // Don't measure user idle time between final assistant response and next USER_INPUT
        if (nextType !== 'USER_INPUT') {
          const delta = timestamps[i + 1] - tsMs;
          if (delta > 0 && delta < 300_000) {
            latencyMs = delta;
            totalLatencyMs += delta;
            latencyCount += 1;
          }
        }
      }

      const normalizedToolCalls = Array.isArray(s.tool_calls)
        ? s.tool_calls.map((tc, idx) => {
            const normArgs = normalizeArgs(tc.args);
            const metaCat = categorizeTool(tc.name);
            const target = extractToolTarget(tc.name, normArgs);
            const diff = extractDiffInfo(tc.name, tc.args);
            toolBreakdown[tc.name] = (toolBreakdown[tc.name] || 0) + 1;
            totalToolCalls += 1;
            return {
              id: `${stepIndex}-tc-${idx}`,
              name: tc.name,
              args: normArgs,
              category: metaCat.category,
              categoryLabel: metaCat.label,
              target,
              diff,
            };
          })
        : [];

      const thinking = typeof s.thinking === 'string' ? s.thinking.trim() : '';
      const content = typeof s.content === 'string' ? s.content : '';
      const trimmedContent = content.length > 4000 ? `${content.slice(0, 4000)}\n…[truncated]` : content;
      const thoughtSegments = decomposeThinking(thinking);
      const phase = inferPhase(thinking, normalizedToolCalls, content.trim().length > 0);

      phaseBreakdown[phase] = (phaseBreakdown[phase] || 0) + 1;
      modelBreakdown[model] = (modelBreakdown[model] || 0) + 1;

      totalInputTokens += inputTokens;
      totalCacheReadTokens += cacheReadTokens;
      totalOutputTokens += outputTokens;
      totalCostUsd += costUsd;

      allParsedSteps.push({
        requestIndex: requestCounter,
        stepIndex,
        turnIndex: turnCounter || 1,
        type: 'PLANNER_RESPONSE',
        status: s.status || 'DONE',
        createdAt,
        timestampMs: tsMs,
        model,
        inputTokens,
        cacheReadTokens,
        outputTokens,
        promptTokens,
        totalTokens: promptTokens + outputTokens,
        cacheHitRate,
        latencyMs,
        estimatedCostUsd: costUsd,
        thinking: thinking.length > 3000 ? `${thinking.slice(0, 3000)}…` : thinking,
        thoughtSegments,
        phase,
        toolCalls: normalizedToolCalls,
        content: trimmedContent,
        hasResponse: content.trim().length > 0,
      });
      continue;
    }

    const content = typeof s.content === 'string' ? s.content : '';
    const isError = /\b(error|failed|exit code [1-9]|exception)\b/i.test(content.slice(0, 400));
    allParsedSteps.push({
      stepIndex,
      turnIndex: turnCounter || 1,
      type: s.type || 'TOOL_RESULT',
      source: s.source || 'TOOL',
      status: isError ? 'WARNING' : s.status || 'DONE',
      createdAt,
      timestampMs: tsMs,
      content: content.length > 900 ? `${content.slice(0, 900)}…` : content,
      contentLength: content.length,
    });
  }

  // Apply exact session-level token/cost overrides when provider stores authoritative totals on the session row (e.g. Hermes, Codex SQLite)
  if (meta.sessionUsageOverride) {
    const ov = meta.sessionUsageOverride;
    if (typeof ov.inputTokens === 'number') totalInputTokens = ov.inputTokens;
    if (typeof ov.cacheReadTokens === 'number') {
      totalCacheReadTokens = ov.cacheReadTokens;
      hasCacheMetrics = ov.hasCacheMetrics !== false;
    }
    if (typeof ov.outputTokens === 'number') totalOutputTokens = ov.outputTokens;
    if (typeof ov.latestContextSize === 'number') latestContextSize = ov.latestContextSize;
    if (typeof ov.costUsd === 'number') {
      totalCostUsd = ov.costUsd;
      hasExactCost = Boolean(ov.exactCost);
    }
    if (typeof ov.toolCallCount === 'number' && ov.toolCallCount > totalToolCalls) {
      totalToolCalls = ov.toolCallCount;
    }
  }

  const totalPromptTokens = totalInputTokens + totalCacheReadTokens;
  const overallCacheHitRate =
    hasCacheMetrics && totalPromptTokens > 0 ? totalCacheReadTokens / totalPromptTokens : null;

  const lastStep = allParsedSteps[allParsedSteps.length - 1];
  const lastActiveMs = Math.max(meta.mtimeMs || 0, lastStep?.timestampMs || 0);

  // Cap retained steps for very large sessions (e.g. 7,800+ steps) while keeping 100% accurate session totals!
  const maxRetained = meta.maxRetainedSteps || 400;
  const truncatedHistory = allParsedSteps.length > maxRetained;
  const retainedSteps = truncatedHistory ? allParsedSteps.slice(-maxRetained) : allParsedSteps;
  const retainedRequests = retainedSteps.filter((s) => s.type === 'PLANNER_RESPONSE');
  const anomalies = detectAnomalies(retainedRequests);

  return {
    id: sessionId,
    provider: meta.provider || 'antigravity',
    providerLabel: meta.providerLabel || 'Antigravity',
    title,
    model: primaryModel,
    filePath: meta.filePath || null,
    isSimulation: Boolean(meta.isSimulation),
    lastActiveAt: new Date(lastActiveMs || Date.now()).toISOString(),
    lastActiveMs,
    stepCount: allParsedSteps.length,
    retainedStepCount: retainedSteps.length,
    truncatedHistory,
    turnCount: turnCounter,
    requestCount: requestCounter,
    usageSource: meta.usageSource || 'exact-per-turn',
    costSource: hasExactCost ? 'exact-provider' : 'estimated-api',
    anomalies,
    usage: {
      totalInputTokens,
      totalCacheReadTokens,
      totalOutputTokens,
      totalPromptTokens,
      totalTokens: totalPromptTokens + totalOutputTokens,
      latestContextSize,
      overallCacheHitRate,
      requestCount: requestCounter,
      toolCallCount: totalToolCalls,
      avgLatencyMs: latencyCount > 0 ? Math.round(totalLatencyMs / latencyCount) : 0,
      estimatedCostUsd: totalCostUsd,
      toolBreakdown,
      phaseBreakdown,
      modelBreakdown,
    },
    steps: retainedSteps,
    requests: retainedRequests,
    hooks: meta.liveHookEvents || [],
  };
}
