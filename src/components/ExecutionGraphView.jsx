import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  ArrowLeft,
  Search,
  Network,
  GitBranch,
} from 'lucide-react';
import {
  formatNum,
  formatCost,
  formatDuration,
  formatRelativeTime,
  getProviderMeta,
} from '../utils/modelBuilder.js';

const NODE_COLORS = {
  agent: 'var(--c-input)',
  model: 'var(--p-opencode)',
  session: 'var(--text-1)',
  metric: 'var(--c-cache)',
  user: 'var(--c-input)',
  request: 'var(--c-output)',
  response: 'var(--c-ok)',
  tool: 'var(--c-cache)',
  surface: 'var(--text-2)',
};

function edgeStrokeWidth(weight = 1, maxWeight = 1) {
  if (!maxWeight || maxWeight <= 1) return 1.4;
  const ratio = Math.log1p(Math.max(0, weight)) / Math.log1p(maxWeight);
  return Number((1.2 + ratio * 2.4).toFixed(2));
}

function computeConnectedSet(startId, edges) {
  if (!startId) return null;
  const nodes = new Set([startId]);
  const edgeIdxSet = new Set();

  // Forward BFS (downstream)
  const qFwd = [startId];
  while (qFwd.length) {
    const cur = qFwd.shift();
    edges.forEach((e, idx) => {
      if (e.from === cur) {
        edgeIdxSet.add(idx);
        if (!nodes.has(e.to)) {
          nodes.add(e.to);
          qFwd.push(e.to);
        }
      }
    });
  }

  // Backward BFS (upstream)
  const qBwd = [startId];
  while (qBwd.length) {
    const cur = qBwd.shift();
    edges.forEach((e, idx) => {
      if (e.to === cur) {
        edgeIdxSet.add(idx);
        if (!nodes.has(e.from)) {
          nodes.add(e.from);
          qBwd.push(e.from);
        }
      }
    });
  }

  return { nodes, edges: edgeIdxSet };
}

function buildFleetGraph({ sessions, liveStatuses, providerFilter, searchQuery }) {
  const nodes = [];
  const edges = [];

  const q = searchQuery.trim().toLowerCase();
  const filtered = (sessions || []).filter((s) => {
    if (providerFilter !== 'all' && (s.provider || 'antigravity') !== providerFilter) return false;
    if (!q) return true;
    return (
      (s.title || '').toLowerCase().includes(q) ||
      (s.model || '').toLowerCase().includes(q) ||
      (s.providerLabel || '').toLowerCase().includes(q)
    );
  });

  // Pin live active sessions first, cap to top 15 for clean legibility
  const sorted = [...filtered].sort((a, b) => {
    const aLive = liveStatuses?.[a.id]?.state === 'thinking' || liveStatuses?.[a.id]?.state === 'tool' ? 1 : 0;
    const bLive = liveStatuses?.[b.id]?.state === 'thinking' || liveStatuses?.[b.id]?.state === 'tool' ? 1 : 0;
    if (aLive !== bLive) return bLive - aLive;
    return (b.lastActiveMs || 0) - (a.lastActiveMs || 0);
  });
  const visibleSessions = sorted.slice(0, 15);

  // Column 1: Agents (aggregated across all filtered sessions so counts stay accurate)
  const agentMap = new Map();
  for (const s of filtered) {
    const pid = s.provider || 'antigravity';
    const cur = agentMap.get(pid) || {
      id: pid,
      label: s.providerLabel || pid,
      sessions: 0,
      requests: 0,
      outputTokens: 0,
      costUsd: 0,
      isLive: false,
    };
    cur.sessions += 1;
    cur.requests += s.requestCount || 0;
    cur.outputTokens += s.usage?.totalOutputTokens || 0;
    cur.costUsd += s.usage?.estimatedCostUsd || 0;
    const st = liveStatuses?.[s.id]?.state;
    if (st === 'thinking' || st === 'tool') cur.isLive = true;
    agentMap.set(pid, cur);
  }

  // Column 2: Models (from visible sessions)
  const modelMap = new Map();
  for (const s of visibleSessions) {
    const m = s.model && s.model !== 'unknown' ? s.model : `${s.provider || 'agent'}-default`;
    const cur = modelMap.get(m) || {
      id: m,
      sessions: 0,
      tokens: 0,
      outputTokens: 0,
      providers: new Set(),
      isLive: false,
    };
    cur.sessions += 1;
    cur.tokens += s.usage?.totalTokens || 0;
    cur.outputTokens += s.usage?.totalOutputTokens || 0;
    cur.providers.add(s.provider || 'antigravity');
    const st = liveStatuses?.[s.id]?.state;
    if (st === 'thinking' || st === 'tool') cur.isLive = true;
    modelMap.set(m, cur);
  }

  // Totals for Column 4 Telemetry Sink Nodes (across visible sessions)
  let visInput = 0, visCache = 0, visOutput = 0, visCost = 0, visTools = 0;
  for (const s of visibleSessions) {
    visInput += s.usage?.totalInputTokens || 0;
    visCache += s.usage?.totalCacheReadTokens || 0;
    visOutput += s.usage?.totalOutputTokens || 0;
    visCost += s.usage?.estimatedCostUsd || 0;
    visTools += s.usage?.toolCallCount || 0;
  }

  const COL_X = [40, 340, 650, 1010];
  const AGENT_H = 84, AGENT_GAP = 18;
  const MODEL_H = 74, MODEL_GAP = 14;
  const SESS_H = 68, SESS_GAP = 10;
  const METRIC_H = 78, METRIC_GAP = 18;

  const agentList = Array.from(agentMap.values()).sort((a, b) => b.sessions - a.sessions);
  const modelList = Array.from(modelMap.values()).sort((a, b) => b.sessions - a.sessions);

  const totalSessH = Math.max(360, visibleSessions.length * (SESS_H + SESS_GAP));
  const centerOffset = (count, h, gap) => Math.max(54, (totalSessH - count * (h + gap)) / 2 + 44);

  // Place Column 1: Agents
  const aStartY = centerOffset(agentList.length, AGENT_H, AGENT_GAP);
  agentList.forEach((a, idx) => {
    const meta = getProviderMeta(a.id);
    nodes.push({
      id: `agent:${a.id}`,
      col: 0,
      kind: 'agent',
      accent: meta.color,
      isLive: a.isLive,
      x: COL_X[0],
      y: aStartY + idx * (AGENT_H + AGENT_GAP),
      w: 224,
      h: AGENT_H,
      kicker: 'AGENT',
      badge: `${a.sessions} sess`,
      title: a.label,
      footer: `${formatNum(a.requests)} reqs · ${formatNum(a.outputTokens)} out`,
      meta: { providerId: a.id },
    });
  });

  // Place Column 2: Models
  const mStartY = centerOffset(modelList.length, MODEL_H, MODEL_GAP);
  modelList.forEach((m, idx) => {
    nodes.push({
      id: `model:${m.id}`,
      col: 1,
      kind: 'model',
      accent: 'var(--p-opencode)',
      isLive: m.isLive,
      x: COL_X[1],
      y: mStartY + idx * (MODEL_H + MODEL_GAP),
      w: 230,
      h: MODEL_H,
      kicker: 'MODEL',
      badge: `${m.sessions} active`,
      title: m.id,
      footer: `${formatNum(m.tokens)} tok · ${formatNum(m.outputTokens)} out`,
    });
    for (const pid of m.providers) {
      edges.push({
        from: `agent:${pid}`,
        to: `model:${m.id}`,
        weight: m.tokens || 1,
        isLive: m.isLive && agentMap.get(pid)?.isLive,
      });
    }
  });

  // Place Column 3: Top 15 Recent/Active Sessions
  const sStartY = 54;
  visibleSessions.forEach((s, idx) => {
    const meta = getProviderMeta(s.provider);
    const live = liveStatuses?.[s.id] || s.liveStatus;
    const isLive = live?.state === 'thinking' || live?.state === 'tool';
    const mKey = s.model && s.model !== 'unknown' ? s.model : `${s.provider || 'agent'}-default`;
    const nodeId = `session:${s.id}`;
    nodes.push({
      id: nodeId,
      col: 2,
      kind: 'session',
      accent: isLive ? 'var(--c-output)' : meta.color,
      isLive,
      clickable: true,
      x: COL_X[2],
      y: sStartY + idx * (SESS_H + SESS_GAP),
      w: 274,
      h: SESS_H,
      kicker: isLive ? 'LIVE · CLICK TO DRILL' : `${s.providerLabel.toUpperCase()}`,
      badge: formatRelativeTime(s.lastActiveMs),
      title: s.title,
      footer: `${s.requestCount}r · ${formatNum(s.usage?.totalOutputTokens)} out · ${formatCost(s.usage?.estimatedCostUsd)}`,
      sessionId: s.id,
    });
    edges.push({
      from: `model:${mKey}`,
      to: nodeId,
      weight: s.usage?.totalTokens || s.requestCount || 1,
      isLive,
    });
  });

  // Place Column 4: Fleet Telemetry Nodes (turns metrics into graph sinks!)
  const metricDefs = [
    {
      id: 'metric:input',
      kicker: 'CONTEXT / INPUT',
      accent: 'var(--c-input)',
      title: `${formatNum(visInput + visCache)} prompt tokens`,
      badge: `${formatNum(visInput)} fresh`,
      footer: `Across ${visibleSessions.length} shown sessions`,
      key: 'input',
    },
    {
      id: 'metric:cache',
      kicker: 'CACHE READ',
      accent: 'var(--c-cache)',
      title: `${formatNum(visCache)} cached tokens`,
      badge: visInput + visCache > 0 ? `${Math.round((visCache / (visInput + visCache)) * 100)}% hit` : '—',
      footer: 'Prompt prefix reuse',
      key: 'cache',
    },
    {
      id: 'metric:output',
      kicker: 'OUTPUT & TOOLS',
      accent: 'var(--c-output)',
      title: `${formatNum(visOutput)} output tokens`,
      badge: `${formatNum(visTools)} tools`,
      footer: 'Generated reasoning + replies',
      key: 'output',
    },
    {
      id: 'metric:cost',
      kicker: 'SLICE COST',
      accent: 'var(--c-ok)',
      title: formatCost(visCost),
      badge: `${visibleSessions.length} shown`,
      footer: `${filtered.length} total matching`,
      key: 'cost',
    },
  ];

  const metStartY = centerOffset(metricDefs.length, METRIC_H, METRIC_GAP);
  metricDefs.forEach((md, idx) => {
    nodes.push({
      id: md.id,
      col: 3,
      kind: 'metric',
      accent: md.accent,
      x: COL_X[3],
      y: metStartY + idx * (METRIC_H + METRIC_GAP),
      w: 220,
      h: METRIC_H,
      kicker: md.kicker,
      badge: md.badge,
      title: md.title,
      footer: md.footer,
    });
  });

  // Connect each visible session to relevant telemetry sinks
  for (const s of visibleSessions) {
    const isLive = liveStatuses?.[s.id]?.state === 'thinking' || liveStatuses?.[s.id]?.state === 'tool';
    const sid = `session:${s.id}`;
    if ((s.usage?.totalInputTokens || 0) > 0) {
      edges.push({ from: sid, to: 'metric:input', weight: s.usage.totalInputTokens, isLive, subtle: true });
    }
    if ((s.usage?.totalCacheReadTokens || 0) > 0) {
      edges.push({ from: sid, to: 'metric:cache', weight: s.usage.totalCacheReadTokens, isLive, subtle: true });
    }
    if ((s.usage?.totalOutputTokens || 0) > 0 || (s.usage?.toolCallCount || 0) > 0) {
      edges.push({ from: sid, to: 'metric:output', weight: s.usage.totalOutputTokens || 1, isLive, subtle: true });
    }
    if ((s.usage?.estimatedCostUsd || 0) > 0) {
      edges.push({ from: sid, to: 'metric:cost', weight: Math.round(s.usage.estimatedCostUsd * 10000), isLive, subtle: true });
    }
  }

  const colHeaders = [
    { x: COL_X[0], label: `AGENTS (${agentList.length})` },
    { x: COL_X[1], label: `MODELS (${modelList.length})` },
    { x: COL_X[2], label: `SESSIONS (${visibleSessions.length} / ${filtered.length})` },
    { x: COL_X[3], label: 'TELEMETRY' },
  ];

  return { nodes, edges, colHeaders };
}

function buildSessionGraph({ slice, liveStatus, searchQuery }) {
  const nodes = [];
  const edges = [];
  if (!slice) return { nodes, edges, colHeaders: [] };

  const q = searchQuery.trim().toLowerCase();
  const allSteps = slice.steps || [];

  // Take latest 14 requests so large sessions remain crisp & fast
  const allReqs = slice.requests || [];
  const visibleReqs = allReqs.slice(-14);
  const reqTurnSet = new Set(visibleReqs.map((r) => r.turnIndex));
  const visibleUsers = allSteps.filter((s) => s.type === 'USER_INPUT' && (reqTurnSet.has(s.turnIndex) || allReqs.length === 0)).slice(-8);

  // Aggregate unique tools & workspace surfaces touched by visible requests
  const toolMap = new Map();
  const surfaceMap = new Map();

  for (const r of visibleReqs) {
    for (const tc of r.toolCalls || []) {
      const tCur = toolMap.get(tc.name) || { name: tc.name, count: 0, categoryLabel: tc.categoryLabel, reqIds: [] };
      tCur.count += 1;
      tCur.reqIds.push(r.stepIndex);
      toolMap.set(tc.name, tCur);

      const targetId = tc.target?.id || tc.name;
      const sCur = surfaceMap.get(targetId) || {
        id: targetId,
        label: tc.target?.label || tc.name,
        surface: tc.target?.surface || 'Workspace',
        reads: 0,
        writes: 0,
        tools: new Set(),
        lastStep: r,
      };
      if (tc.category === 'build') sCur.writes += 1;
      else sCur.reads += 1;
      sCur.tools.add(tc.name);
      sCur.lastStep = r;
      surfaceMap.set(targetId, sCur);
    }
  }

  let toolList = Array.from(toolMap.values()).sort((a, b) => b.count - a.count);
  let surfaceList = Array.from(surfaceMap.values())
    .sort((a, b) => b.writes + b.reads - (a.writes + a.reads))
    .slice(0, 16);

  if (q) {
    toolList = toolList.filter((t) => t.name.toLowerCase().includes(q));
    surfaceList = surfaceList.filter(
      (s) => s.label.toLowerCase().includes(q) || s.surface.toLowerCase().includes(q)
    );
  }

  const COL_X = [40, 320, 640, 920];
  const USER_H = 82, USER_GAP = 16;
  const REQ_H = 74, REQ_GAP = 10;
  const TOOL_H = 62, TOOL_GAP = 12;
  const SURF_H = 58, SURF_GAP = 10;

  const isInFlight = liveStatus?.state === 'thinking' || liveStatus?.state === 'tool';
  const reqCountWithLive = visibleReqs.length + (isInFlight ? 1 : 0);
  const maxColH = Math.max(
    360,
    reqCountWithLive * (REQ_H + REQ_GAP),
    surfaceList.length * (SURF_H + SURF_GAP)
  );
  const centerY = (count, h, gap) => Math.max(54, (maxColH - count * (h + gap)) / 2 + 44);

  // Col 1: User Turns
  const uStartY = centerY(visibleUsers.length, USER_H, USER_GAP);
  visibleUsers.forEach((u, idx) => {
    nodes.push({
      id: `turn:${u.turnIndex}`,
      col: 0,
      kind: 'user',
      accent: 'var(--c-input)',
      clickable: true,
      step: u,
      x: COL_X[0],
      y: uStartY + idx * (USER_H + USER_GAP),
      w: 224,
      h: USER_H,
      kicker: `USER · TURN ${u.turnIndex}`,
      badge: `step ${u.stepIndex}`,
      title: (u.content || 'User prompt').slice(0, 84),
      footer: formatRelativeTime(u.timestampMs),
    });
  });

  // Col 2: Model Requests / Reasoning
  const rStartY = centerY(reqCountWithLive, REQ_H, REQ_GAP);
  visibleReqs.forEach((r, idx) => {
    const isFinal = r.hasResponse && (!r.toolCalls || r.toolCalls.length === 0);
    const id = `req:${r.stepIndex}`;
    nodes.push({
      id,
      col: 1,
      kind: isFinal ? 'response' : 'request',
      accent: isFinal ? 'var(--c-ok)' : 'var(--c-output)',
      clickable: true,
      step: r,
      x: COL_X[1],
      y: rStartY + idx * (REQ_H + REQ_GAP),
      w: 260,
      h: REQ_H,
      kicker: `REQ #${r.requestIndex} · ${r.phase.toUpperCase()}`,
      badge: formatDuration(r.latencyMs),
      title: r.thinking
        ? r.thinking.slice(0, 74)
        : r.toolCalls?.length
          ? r.toolCalls.map((t) => t.name).join(', ')
          : (r.content || 'Model response').slice(0, 74),
      footer: `${formatNum(r.inputTokens)} in · ${formatNum(r.cacheReadTokens)}c · ${formatNum(r.outputTokens)} out`,
    });

    if (visibleUsers.some((u) => u.turnIndex === r.turnIndex)) {
      edges.push({
        from: `turn:${r.turnIndex}`,
        to: id,
        weight: r.promptTokens || 1,
      });
    }
  });

  // Live in-flight node at bottom of Col 2
  if (isInFlight) {
    const liveId = 'req:live';
    const lastTurn = visibleUsers[visibleUsers.length - 1];
    nodes.push({
      id: liveId,
      col: 1,
      kind: 'request',
      accent: 'var(--c-output)',
      isLive: true,
      x: COL_X[1],
      y: rStartY + visibleReqs.length * (REQ_H + REQ_GAP),
      w: 260,
      h: REQ_H,
      kicker: 'LIVE · IN FLIGHT',
      badge: liveStatus.state.toUpperCase(),
      title: liveStatus.detail || 'Model reasoning on next step...',
      footer: liveStatus.model || 'streaming',
    });
    if (lastTurn) {
      edges.push({ from: `turn:${lastTurn.turnIndex}`, to: liveId, weight: 50000, isLive: true });
    }
  }

  // Col 3: Tool Channels
  const tStartY = centerY(toolList.length, TOOL_H, TOOL_GAP);
  toolList.forEach((t, idx) => {
    const tid = `tool:${t.name}`;
    const isLiveTool = isInFlight && liveStatus?.toolName === t.name;
    nodes.push({
      id: tid,
      col: 2,
      kind: 'tool',
      accent: isLiveTool ? 'var(--c-output)' : 'var(--c-cache)',
      isLive: isLiveTool,
      x: COL_X[2],
      y: tStartY + idx * (TOOL_H + TOOL_GAP),
      w: 214,
      h: TOOL_H,
      kicker: t.categoryLabel.toUpperCase(),
      badge: `${t.count}x`,
      title: t.name,
      footer: `${new Set(t.reqIds).size} requests`,
    });

    const uniqueReqs = new Set(t.reqIds);
    for (const rIdx of uniqueReqs) {
      edges.push({
        from: `req:${rIdx}`,
        to: tid,
        weight: t.count,
        isLive: isLiveTool,
      });
    }
    if (isLiveTool) {
      edges.push({ from: 'req:live', to: tid, weight: 10, isLive: true });
    }
  });

  // Col 4: Workspace Files & Application Surfaces
  const fStartY = centerY(surfaceList.length, SURF_H, SURF_GAP);
  surfaceList.forEach((sf, idx) => {
    const sid = `surf:${sf.id}`;
    nodes.push({
      id: sid,
      col: 3,
      kind: 'surface',
      accent: sf.writes > 0 ? 'var(--c-ok)' : 'var(--c-input)',
      clickable: true,
      step: sf.lastStep,
      x: COL_X[3],
      y: fStartY + idx * (SURF_H + SURF_GAP),
      w: 244,
      h: SURF_H,
      kicker: sf.surface.toUpperCase(),
      badge: `${sf.writes > 0 ? `W${sf.writes} ` : ''}${sf.reads > 0 ? `R${sf.reads}` : ''}`.trim(),
      title: sf.label,
      footer: Array.from(sf.tools).join(', '),
    });

    for (const tName of sf.tools) {
      if (toolList.some((t) => t.name === tName)) {
        edges.push({
          from: `tool:${tName}`,
          to: sid,
          weight: sf.reads + sf.writes,
        });
      }
    }
  });

  const colHeaders = [
    { x: COL_X[0], label: `USER INTENT (${visibleUsers.length})` },
    { x: COL_X[1], label: `THINKING & REQUESTS (${visibleReqs.length}/${allReqs.length})` },
    { x: COL_X[2], label: `TOOLS (${toolList.length})` },
    { x: COL_X[3], label: `APP SURFACES (${surfaceList.length})` },
  ];

  return { nodes, edges, colHeaders };
}

export default function ExecutionGraphView({
  sessions,
  activeSession,
  slice,
  liveStatus,
  liveStatuses,
  memoryMb,
  onSelectSession,
  onSelectStep,
}) {
  const [graphMode, setGraphMode] = useState('fleet'); // 'fleet' | 'session'
  const [providerFilter, setProviderFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hoveredNodeId, setHoveredNodeId] = useState(null);
  const [pinnedNodeId, setPinnedNodeId] = useState(null);

  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 28, y: 58 });
  const dragRef = useRef(null);
  const containerRef = useRef(null);

  const graph = useMemo(() => {
    if (graphMode === 'fleet') {
      return buildFleetGraph({ sessions, liveStatuses, providerFilter, searchQuery });
    }
    return buildSessionGraph({ slice, liveStatus, searchQuery });
  }, [graphMode, sessions, liveStatuses, providerFilter, searchQuery, slice, liveStatus]);

  const nodeMap = useMemo(() => {
    const m = new Map();
    for (const n of graph.nodes) m.set(n.id, n);
    return m;
  }, [graph.nodes]);

  const maxWeight = useMemo(
    () => Math.max(1, ...graph.edges.map((e) => e.weight || 1)),
    [graph.edges]
  );

  // Auto-fit graph cleanly into viewport
  const fitToView = useCallback(() => {
    const el = containerRef.current;
    if (!el || graph.nodes.length === 0) return;
    const rect = el.getBoundingClientRect();
    const minX = Math.min(...graph.nodes.map((n) => n.x)) - 24;
    const maxX = Math.max(...graph.nodes.map((n) => n.x + n.w)) + 24;
    const minY = Math.min(...graph.nodes.map((n) => n.y)) - 44;
    const maxY = Math.max(...graph.nodes.map((n) => n.y + n.h)) + 36;

    const gW = Math.max(1, maxX - minX);
    const gH = Math.max(1, maxY - minY);
    const availW = Math.max(200, rect.width - 40);
    const availH = Math.max(200, rect.height - 96);

    const nextZoom = Math.max(0.45, Math.min(1.08, Math.min(availW / gW, availH / gH)));
    const nextX = (rect.width - gW * nextZoom) / 2 - minX * nextZoom;
    const nextY = Math.max(66, (rect.height - gH * nextZoom) / 2 - minY * nextZoom + 18);

    setZoom(Number(nextZoom.toFixed(2)));
    setPan({ x: Math.round(nextX), y: Math.round(nextY) });
  }, [graph.nodes]);

  useEffect(() => {
    const t = setTimeout(fitToView, 40);
    return () => clearTimeout(t);
  }, [graphMode, providerFilter, activeSession?.id, fitToView]);

  const activeHighlightId = hoveredNodeId || pinnedNodeId;
  const connected = useMemo(
    () => computeConnectedSet(activeHighlightId, graph.edges),
    [activeHighlightId, graph.edges]
  );

  const onMouseDown = (e) => {
    if (e.target.closest('[data-node="true"]')) return;
    setPinnedNodeId(null);
    dragRef.current = { startX: e.clientX - pan.x, startY: e.clientY - pan.y };
  };
  const onMouseMove = (e) => {
    if (!dragRef.current) return;
    setPan({ x: e.clientX - dragRef.current.startX, y: e.clientY - dragRef.current.startY });
  };
  const onMouseUp = () => {
    dragRef.current = null;
  };
  const onWheel = (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    setZoom((z) => Math.max(0.35, Math.min(1.8, Number((z * factor).toFixed(2)))));
  };

  const handleNodeClick = (node) => {
    if (graphMode === 'fleet' && node.kind === 'session' && node.sessionId) {
      onSelectSession?.(node.sessionId);
      setGraphMode('session');
      setSearchQuery('');
      setHoveredNodeId(null);
      setPinnedNodeId(null);
      return;
    }
    if (graphMode === 'fleet' && node.kind === 'agent' && node.meta?.providerId) {
      setProviderFilter((prev) => (prev === node.meta.providerId ? 'all' : node.meta.providerId));
      return;
    }
    if (node.step) {
      onSelectStep?.(node.step);
      return;
    }
    setPinnedNodeId((prev) => (prev === node.id ? null : node.id));
  };

  return (
    <div className="view-full" ref={containerRef}>
      {/* Floating Full-Bleed Graph HUD */}
      <div className="graph-hud-top">
        <div className="graph-hud-group">
          <div className="seg-nav">
            <button
              className={`seg-btn ${graphMode === 'fleet' ? 'active' : ''}`}
              onClick={() => {
                setGraphMode('fleet');
                setPinnedNodeId(null);
                setHoveredNodeId(null);
              }}
            >
              <Network size={12} /> Fleet Map
            </button>
            <button
              className={`seg-btn ${graphMode === 'session' ? 'active' : ''}`}
              onClick={() => {
                setGraphMode('session');
                setPinnedNodeId(null);
                setHoveredNodeId(null);
              }}
            >
              <GitBranch size={12} /> Session Graph
            </button>
          </div>

          {graphMode === 'fleet' ? (
            <div className="graph-filter-row">
              {['all', 'antigravity', 'codex', 'opencode', 'hermes', 'claude'].map((pid) => {
                const meta = pid === 'all' ? null : getProviderMeta(pid);
                return (
                  <button
                    key={pid}
                    className={`filter-chip ${providerFilter === pid ? 'active' : ''}`}
                    onClick={() => setProviderFilter(pid)}
                  >
                    {meta && <span className="dot" style={{ background: meta.color }} />}
                    {pid === 'all' ? 'All' : meta.label.split(' ')[0]}
                  </button>
                );
              })}
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                className="btn btn-ghost"
                style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                onClick={() => setGraphMode('fleet')}
              >
                <ArrowLeft size={12} /> Fleet
              </button>
              <select
                className="session-select"
                style={{ height: 26, maxWidth: 230 }}
                value={activeSession?.id || ''}
                onChange={(e) => onSelectSession?.(e.target.value)}
              >
                {(sessions || []).slice(0, 40).map((s) => (
                  <option key={s.id} value={s.id}>
                    [{s.providerLabel}] {s.title.slice(0, 40)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="graph-hud-group">
          <div className="search-box" style={{ height: 26, width: 170 }}>
            <Search size={11} />
            <input
              type="text"
              placeholder={graphMode === 'fleet' ? 'Filter graph...' : 'Filter tools/files...'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <button className="btn" style={{ height: 26, padding: '0 7px' }} onClick={() => setZoom((z) => Math.min(1.8, z + 0.15))} title="Zoom in">
            <ZoomIn size={12} />
          </button>
          <button className="btn" style={{ height: 26, padding: '0 7px' }} onClick={() => setZoom((z) => Math.max(0.35, z - 0.15))} title="Zoom out">
            <ZoomOut size={12} />
          </button>
          <button className="btn" style={{ height: 26, padding: '0 8px', fontSize: 11 }} onClick={fitToView} title="Fit graph to screen">
            <Maximize2 size={11} /> Fit
          </button>
        </div>
      </div>

      {/* Main SVG Schematic Canvas */}
      <div
        className="graph-canvas"
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
        onWheel={onWheel}
      >
        <svg width="100%" height="100%">
          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Column Headers */}
            {graph.colHeaders.map((ch) => (
              <text
                key={ch.label}
                x={ch.x}
                y={28}
                fill="var(--text-3)"
                fontSize="10.5"
                fontWeight="600"
                letterSpacing="0.06em"
                fontFamily="var(--font-mono)"
              >
                {ch.label}
              </text>
            ))}

            {/* Curved Weighted Edges + Live Pulses */}
            {graph.edges.map((edge, idx) => {
              const a = nodeMap.get(edge.from);
              const b = nodeMap.get(edge.to);
              if (!a || !b) return null;

              const x1 = a.x + a.w;
              const y1 = a.y + a.h / 2;
              const x2 = b.x;
              const y2 = b.y + b.h / 2;
              const dx = Math.max(40, (x2 - x1) * 0.48);
              const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

              const isLit = !connected || connected.edges.has(idx);
              const strokeW = edgeStrokeWidth(edge.weight, maxWeight);
              const strokeColor = edge.isLive
                ? 'var(--c-output)'
                : connected && isLit
                  ? 'var(--c-accent)'
                  : edge.subtle
                    ? 'var(--graph-edge-subtle)'
                    : 'var(--graph-edge)';

              return (
                <g key={idx} style={{ opacity: isLit ? 1 : 0.09, transition: 'opacity 0.14s ease' }}>
                  <path
                    d={d}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={connected && isLit ? Math.max(strokeW, 2) : strokeW}
                  />
                  {edge.isLive && (
                    <circle r="3" fill="var(--c-output)">
                      <animateMotion dur="1.6s" repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                </g>
              );
            })}

            {/* Nodes */}
            {graph.nodes.map((node) => {
              const isLit = !connected || connected.nodes.has(node.id);
              const isFocused = activeHighlightId === node.id;
              const barColor = node.accent || NODE_COLORS[node.kind] || 'var(--text-3)';

              return (
                <g
                  key={node.id}
                  data-node="true"
                  transform={`translate(${node.x}, ${node.y})`}
                  style={{
                    cursor: node.clickable || node.kind === 'agent' ? 'pointer' : 'default',
                    opacity: isLit ? 1 : 0.2,
                    transition: 'opacity 0.14s ease',
                  }}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  onClick={() => handleNodeClick(node)}
                >
                  <rect
                    width={node.w}
                    height={node.h}
                    rx="6"
                    fill={isFocused ? 'var(--graph-node-focus)' : 'var(--graph-node-bg)'}
                    stroke={node.isLive ? 'var(--c-output)' : isFocused ? 'var(--c-accent)' : 'var(--border-strong)'}
                    strokeWidth={isFocused || node.isLive ? '1.5' : '1.1'}
                  />
                  <rect width="3" height={node.h} rx="1.5" fill={barColor} />
                  <foreignObject x="6" y="0" width={node.w - 10} height={node.h}>
                    <div
                      xmlns="http://www.w3.org/1999/xhtml"
                      style={{
                        height: '100%',
                        padding: '7px 8px',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        color: 'var(--text-1)',
                        fontFamily: 'var(--font-sans)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 9.5,
                            fontWeight: 600,
                            letterSpacing: '0.05em',
                            color: node.isLive ? 'var(--c-output)' : barColor,
                            fontFamily: 'var(--font-mono)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {node.kicker}
                        </span>
                        <span
                          style={{
                            fontSize: 9.5,
                            color: 'var(--text-3)',
                            fontFamily: 'var(--font-mono)',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                          }}
                        >
                          {node.badge}
                        </span>
                      </div>

                      <div
                        style={{
                          fontSize: 11.5,
                          fontWeight: 500,
                          lineHeight: 1.3,
                          color: 'var(--text-1)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {node.title}
                      </div>

                      <div
                        style={{
                          fontSize: 10,
                          color: 'var(--text-3)',
                          fontFamily: 'var(--font-mono)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {node.footer}
                      </div>
                    </div>
                  </foreignObject>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Compact Floating Bottom Legend */}
      <div className="graph-hud-bottom mono">
        <span>{graph.nodes.length} nodes · {graph.edges.length} edges</span>
        <span style={{ color: 'var(--border-strong)' }}>|</span>
        <span>
          {graphMode === 'fleet'
            ? 'Hover any node to trace path · Click session to drill in · Click agent to filter'
            : 'Hover any node to trace Intent → Reasoning → Tool → File · Click node to inspect'}
        </span>
        {memoryMb && (
          <>
            <span style={{ color: 'var(--border-strong)' }}>|</span>
            <span>{memoryMb.rss} MB RAM</span>
          </>
        )}
      </div>
    </div>
  );
}
