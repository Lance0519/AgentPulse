export const COGNITIVE_PHASES = [
  { id: 'Intent', label: 'Intent' },
  { id: 'Plan', label: 'Plan' },
  { id: 'Research', label: 'Research' },
  { id: 'Edit', label: 'Edit' },
  { id: 'Verify', label: 'Verify' },
  { id: 'Respond', label: 'Respond' },
];

export const PROVIDER_META = {
  antigravity: { label: 'Antigravity', color: 'var(--p-antigravity, #60a5fa)' },
  claude: { label: 'Claude Code', color: 'var(--p-claude, #d97757)' },
  codex: { label: 'Codex', color: 'var(--p-codex, #10b981)' },
  opencode: { label: 'OpenCode', color: 'var(--p-opencode, #a78bfa)' },
  hermes: { label: 'Hermes', color: 'var(--p-hermes, #eab308)' },
  universal: { label: 'Custom', color: 'var(--p-universal, #94a3b8)' },
};

export function getProviderMeta(provider = 'antigravity') {
  return PROVIDER_META[provider] || { label: provider, color: 'var(--p-universal, #94a3b8)' };
}

export function formatNum(n = 0) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString();
}

export function formatCost(usd = 0) {
  const n = Number(usd || 0);
  if (n === 0) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(3)}`;
}

export function formatDuration(ms = 0) {
  const n = Number(ms || 0);
  if (n <= 0) return '—';
  if (n < 1000) return `${n}ms`;
  return `${(n / 1000).toFixed(1)}s`;
}

export function formatRelativeTime(isoOrMs) {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!ms) return '';
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 10_000) return 'now';
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export function computeSliceState(session, cursorStepCount, focusedStepIndex = null) {
  if (!session) return null;
  const allSteps = session.steps || [];
  const limit = Math.max(0, Math.min(cursorStepCount ?? allSteps.length, allSteps.length));
  const steps = allSteps.slice(0, limit);
  const requests = steps.filter((s) => s.type === 'PLANNER_RESPONSE');

  let totalInputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  let totalLatencyMs = 0;
  let latencyCount = 0;
  let totalToolCalls = 0;

  const toolBreakdown = {};
  const phaseCounts = {
    Intent: 0,
    Plan: 0,
    Research: 0,
    Edit: 0,
    Verify: 0,
    Respond: 0,
  };

  const surfaceMap = new Map([
    ['Codebase', new Map()],
    ['Runtime / Shell', new Map()],
    ['Docs & Skills', new Map()],
    ['Web / Browser', new Map()],
    ['Control & Agents', new Map()],
  ]);

  let activeUserPrompt = '';
  let latestRequest = null;
  let activePhase = 'Intent';

  for (const step of steps) {
    if (step.type === 'USER_INPUT') {
      phaseCounts.Intent += 1;
      activeUserPrompt = step.content || activeUserPrompt;
      activePhase = 'Intent';
    } else if (step.type === 'PLANNER_RESPONSE') {
      latestRequest = step;
      activePhase = step.phase || 'Plan';
      phaseCounts[activePhase] = (phaseCounts[activePhase] || 0) + 1;

      totalInputTokens += step.inputTokens || 0;
      totalCacheReadTokens += step.cacheReadTokens || 0;
      totalOutputTokens += step.outputTokens || 0;
      totalCostUsd += step.estimatedCostUsd || 0;
      if (step.latencyMs > 0) {
        totalLatencyMs += step.latencyMs;
        latencyCount += 1;
      }

      for (const tc of step.toolCalls || []) {
        totalToolCalls += 1;
        toolBreakdown[tc.name] = (toolBreakdown[tc.name] || 0) + 1;
        const surfName = tc.target?.surface || 'Control & Agents';
        if (!surfaceMap.has(surfName)) surfaceMap.set(surfName, new Map());
        const zone = surfaceMap.get(surfName);
        const key = tc.target?.id || tc.name;
        const existing = zone.get(key) || {
          id: key,
          label: tc.target?.label || tc.name,
          fullPath: tc.target?.fullPath || tc.name,
          kind: tc.target?.kind || 'tool',
          hits: 0,
          writes: 0,
          reads: 0,
          lastStepIndex: step.stepIndex,
          tools: new Set(),
        };
        existing.hits += 1;
        if (tc.category === 'build') existing.writes += 1;
        else existing.reads += 1;
        existing.lastStepIndex = step.stepIndex;
        existing.tools.add(tc.name);
        zone.set(key, existing);
      }
    }
  }

  const focusedRequest =
    (focusedStepIndex !== null
      ? requests.find((r) => r.stepIndex === focusedStepIndex)
      : null) || latestRequest;

  const hotTargets = new Set();
  if (focusedRequest) {
    for (const tc of focusedRequest.toolCalls || []) {
      hotTargets.add(tc.target?.id || tc.name);
    }
  }

  const isFullCursor = limit >= allSteps.length;
  const useAuthoritativeUsage =
    isFullCursor &&
    session.usage &&
    (session.truncatedHistory ||
      session.usageSource === 'exact-session-total' ||
      session.usageSource === 'exact-thread-total');

  const totalPromptTokens = totalInputTokens + totalCacheReadTokens;
  const computedCacheHitRate =
    requests.some((r) => r.cacheHitRate !== null && r.cacheHitRate !== undefined) && totalPromptTokens > 0
      ? totalCacheReadTokens / totalPromptTokens
      : null;

  const usageOut = useAuthoritativeUsage
    ? {
        ...session.usage,
        cacheHitRate: session.usage.overallCacheHitRate,
        toolBreakdown: Object.keys(toolBreakdown).length ? toolBreakdown : session.usage.toolBreakdown || {},
      }
    : {
        totalInputTokens,
        totalCacheReadTokens,
        totalOutputTokens,
        totalPromptTokens,
        totalTokens: totalPromptTokens + totalOutputTokens,
        latestContextSize: latestRequest ? latestRequest.promptTokens : 0,
        cacheHitRate: computedCacheHitRate,
        requestCount: requests.length,
        toolCallCount: totalToolCalls,
        avgLatencyMs: latencyCount > 0 ? Math.round(totalLatencyMs / latencyCount) : 0,
        estimatedCostUsd: totalCostUsd,
        toolBreakdown,
      };

  const surfaces = Array.from(surfaceMap.entries()).map(([zoneName, itemMap]) => ({
    zoneName,
    items: Array.from(itemMap.values())
      .map((item) => ({
        ...item,
        tools: Array.from(item.tools),
        isHot: hotTargets.has(item.id),
      }))
      .sort((a, b) => Number(b.isHot) - Number(a.isHot) || b.lastStepIndex - a.lastStepIndex),
  }));

  return {
    steps,
    requests,
    latestRequest,
    focusedRequest,
    activeUserPrompt,
    activePhase: focusedRequest?.phase || activePhase,
    phaseCounts,
    surfaces,
    usage: usageOut,
  };
}
