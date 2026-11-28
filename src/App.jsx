import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import {
  Terminal,
  Search,
  Play,
  Pause,
  RefreshCw,
  GitBranch,
  BarChart3,
  Layers,
  Plug,
  Radio,
  Eye,
  Palette,
} from 'lucide-react';
import FocusView from './components/FocusView.jsx';
import InterfaceModelView from './components/InterfaceModelView.jsx';
import ExecutionGraphView from './components/ExecutionGraphView.jsx';
import UsageAnalyticsView from './components/UsageAnalyticsView.jsx';
import HookStreamView from './components/HookStreamView.jsx';
import StepInspector from './components/StepInspector.jsx';
import ThemeDrawer from './components/ThemeDrawer.jsx';
import {
  applyThemeToDocument,
  findThemeById,
  loadLocalThemeStore,
  saveLocalThemeStore,
  sanitizeTheme,
} from './utils/themes.js';
import {
  computeSliceState,
  formatNum,
  formatCost,
  formatDuration,
  formatRelativeTime,
  getProviderMeta,
} from './utils/modelBuilder.js';

export default function App() {
  const [sessions, setSessions] = useState([]);
  const [adapters, setAdapters] = useState([]);
  const [providerStats, setProviderStats] = useState([]);
  const [providerFilter, setProviderFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedId, setSelectedId] = useState(null);
  const [activeSession, setActiveSession] = useState(null);
  const [focusedStepIdx, setFocusedStepIdx] = useState(null);
  const [latestArrivedStepIdx, setLatestArrivedStepIdx] = useState(null);
  const [activeTab, setActiveTab] = useState('focus'); // Default: calm Focus / Now view
  const [sseConnected, setSseConnected] = useState(false);
  const [hookFeed, setHookFeed] = useState([]);
  const [activityFeed, setActivityFeed] = useState([]);
  const [memoryMb, setMemoryMb] = useState(null);
  const [liveStatuses, setLiveStatuses] = useState({});
  const [inspectedStep, setInspectedStep] = useState(null);

  // Theme state (instant localStorage boot + synced with ~/.agent-pulse/themes.json)
  const [themeStore, setThemeStore] = useState(() => loadLocalThemeStore());
  const [previewTheme, setPreviewTheme] = useState(null);
  const [themeDrawerOpen, setThemeDrawerOpen] = useState(false);

  const activeTheme = useMemo(
    () => findThemeById(themeStore.activeThemeId, themeStore.customThemes),
    [themeStore.activeThemeId, themeStore.customThemes]
  );

  const displayedTheme = previewTheme || activeTheme;

  useEffect(() => {
    applyThemeToDocument(displayedTheme, { persistBootCache: !previewTheme });
  }, [displayedTheme, previewTheme]);

  const persistThemeStore = useCallback(async (nextStore) => {
    setThemeStore(nextStore);
    saveLocalThemeStore(nextStore);
    try {
      await fetch('/api/themes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextStore),
      });
    } catch {}
  }, []);

  // Load authoritative theme library from local server on boot
  useEffect(() => {
    let cancelled = false;
    fetch('/api/themes')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || typeof data !== 'object') return;
        const clean = {
          activeThemeId: typeof data.activeThemeId === 'string' ? data.activeThemeId : 'zinc-dark',
          customThemes: Array.isArray(data.customThemes)
            ? data.customThemes.map((t) => sanitizeTheme({ ...t, builtIn: false })).filter(Boolean)
            : [],
        };
        setThemeStore(clean);
        saveLocalThemeStore(clean);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSelectTheme = useCallback(
    (themeId) => {
      setPreviewTheme(null);
      persistThemeStore({ ...themeStore, activeThemeId: themeId });
    },
    [themeStore, persistThemeStore]
  );

  const handleSaveCustomTheme = useCallback(
    (themeObj) => {
      const clean = sanitizeTheme({ ...themeObj, builtIn: false }, themeObj.id);
      if (!clean) return;
      const exists = themeStore.customThemes.some((t) => t.id === clean.id);
      const nextCustom = exists
        ? themeStore.customThemes.map((t) => (t.id === clean.id ? clean : t))
        : [...themeStore.customThemes, clean];
      persistThemeStore({
        activeThemeId: clean.id,
        customThemes: nextCustom,
      });
    },
    [themeStore, persistThemeStore]
  );

  const handleDeleteCustomTheme = useCallback(
    (themeId) => {
      const nextCustom = themeStore.customThemes.filter((t) => t.id !== themeId);
      const nextActive = themeStore.activeThemeId === themeId ? 'zinc-dark' : themeStore.activeThemeId;
      persistThemeStore({
        activeThemeId: nextActive,
        customThemes: nextCustom,
      });
    },
    [themeStore, persistThemeStore]
  );

  const [autoFollowActive, setAutoFollowActive] = useState(true);
  const autoFollowRef = useRef(true);
  useEffect(() => {
    autoFollowRef.current = autoFollowActive;
  }, [autoFollowActive]);

  const [followLive, setFollowLive] = useState(true);
  const followLiveRef = useRef(true);
  useEffect(() => {
    followLiveRef.current = followLive;
  }, [followLive]);

  const [cursorStep, setCursorStep] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const loadSessionDetail = useCallback(async (id) => {
    if (!id) return;
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
      if (!res.ok) return;
      const data = await res.json();
      setActiveSession(data);
    } catch {}
  }, []);

  const loadInitial = useCallback(async () => {
    try {
      const res = await fetch('/api/sessions');
      if (!res.ok) return;
      const data = await res.json();
      setSessions(data.sessions || []);
      setAdapters(data.adapters || []);
      setProviderStats(data.providerStats || []);
      setHookFeed(data.hookFeed || []);
      setActivityFeed(data.activityFeed || []);
      if (data.memoryMb) setMemoryMb(data.memoryMb);
      if (data.sessions?.length > 0) {
        setSelectedId((prev) => prev || data.sessions[0].id);
      }
    } catch {}
  }, []);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (selectedId) {
      setFollowLive(true);
      setIsPlaying(false);
      setFocusedStepIdx(null);
      loadSessionDetail(selectedId);
    }
  }, [selectedId, loadSessionDetail]);

  // Live Server-Sent Events subscription
  useEffect(() => {
    const es = new EventSource('/api/events');

    es.addEventListener('connected', (e) => {
      setSseConnected(true);
      try {
        const d = JSON.parse(e.data);
        if (d.adapters) setAdapters(d.adapters);
        if (d.providerStats) setProviderStats(d.providerStats);
        if (d.activityFeed) setActivityFeed(d.activityFeed);
        if (d.memoryMb) setMemoryMb(d.memoryMb);
      } catch {}
    });

    es.addEventListener('sessions_updated', (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d.memoryMb) setMemoryMb(d.memoryMb);
        if (d.sessions) {
          setSessions(d.sessions);
          setSelectedId((prev) => {
            if (!prev) return d.sessions[0]?.id ?? null;
            if (autoFollowRef.current && followLiveRef.current && d.updatedIds?.length === 1) {
              const hotId = d.updatedIds[0];
              if (hotId && hotId !== prev) return hotId;
            }
            return prev;
          });
        }
        if (d.adapters) setAdapters(d.adapters);
        if (d.providerStats) setProviderStats(d.providerStats);
      } catch {}
    });

    es.addEventListener('session_update', (e) => {
      try {
        const updated = JSON.parse(e.data);
        setActiveSession((curr) => {
          if (curr && curr.id === updated.id) {
            if (updated.stepCount > (curr.stepCount || 0)) {
              const lastStep = updated.steps?.[updated.steps.length - 1];
              if (lastStep) {
                setLatestArrivedStepIdx(lastStep.stepIndex);
                setTimeout(() => setLatestArrivedStepIdx(null), 1300);
              }
              if (followLiveRef.current) setFocusedStepIdx(null);
            }
            return updated;
          }
          return curr;
        });
      } catch {}
    });

    es.addEventListener('hook_event', (e) => {
      try {
        const evt = JSON.parse(e.data);
        setHookFeed((prev) => [evt, ...prev].slice(0, 120));
        if (autoFollowRef.current && followLiveRef.current && evt.conversationId && evt.conversationId !== 'unknown') {
          setSelectedId((prev) => (prev === evt.conversationId ? prev : evt.conversationId));
        }
      } catch {}
    });

    es.addEventListener('activity_event', (e) => {
      try {
        const act = JSON.parse(e.data);
        setActivityFeed((prev) => [act, ...prev].slice(0, 80));
      } catch {}
    });

    es.addEventListener('live_status', (e) => {
      try {
        const { sessionId, status } = JSON.parse(e.data);
        setLiveStatuses((prev) => ({ ...prev, [sessionId]: status }));
        if (
          autoFollowRef.current &&
          followLiveRef.current &&
          (status?.state === 'thinking' || status?.state === 'tool') &&
          sessionId &&
          sessionId !== 'unknown'
        ) {
          setSelectedId((prev) => (prev === sessionId ? prev : sessionId));
        }
      } catch {}
    });

    es.addEventListener('themes_updated', (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d && typeof d === 'object') {
          const clean = {
            activeThemeId: typeof d.activeThemeId === 'string' ? d.activeThemeId : 'zinc-dark',
            customThemes: Array.isArray(d.customThemes)
              ? d.customThemes.map((t) => sanitizeTheme({ ...t, builtIn: false })).filter(Boolean)
              : [],
          };
          setThemeStore(clean);
          saveLocalThemeStore(clean);
        }
      } catch {}
    });

    es.onerror = () => setSseConnected(false);
    return () => es.close();
  }, []);

  const totalSteps = activeSession?.steps?.length || 0;
  useEffect(() => {
    if (followLive) setCursorStep(totalSteps);
  }, [followLive, totalSteps]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => {
      setCursorStep((prev) => {
        if (prev >= totalSteps) {
          setIsPlaying(false);
          setFollowLive(true);
          return totalSteps;
        }
        return prev + 1;
      });
    }, 750);
    return () => clearInterval(timer);
  }, [isPlaying, totalSteps]);

  const handleSimulate = async () => {
    try {
      const targetProvider = providerFilter !== 'all' ? providerFilter : 'claude';
      const res = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: targetProvider }),
      });
      const data = await res.json();
      if (data.sessionId) {
        setProviderFilter('all');
        setSelectedId(data.sessionId);
        setFollowLive(true);
        setFocusedStepIdx(null);
        setIsPlaying(false);
        setTimeout(() => loadSessionDetail(data.sessionId), 150);
      }
    } catch {}
  };

  const handleManualSelectSession = (id) => {
    setSelectedId(id);
    if (liveStatuses[id]?.state !== 'thinking' && liveStatuses[id]?.state !== 'tool') {
      setAutoFollowActive(false);
    }
  };

  const providerCounts = useMemo(() => {
    const counts = { all: sessions.length };
    for (const s of sessions) {
      const p = s.provider || 'antigravity';
      counts[p] = (counts[p] || 0) + 1;
    }
    return counts;
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (providerFilter !== 'all' && (s.provider || 'antigravity') !== providerFilter) return false;
      if (!q) return true;
      return (
        (s.title || '').toLowerCase().includes(q) ||
        (s.model || '').toLowerCase().includes(q) ||
        (s.providerLabel || '').toLowerCase().includes(q) ||
        (s.id || '').toLowerCase().includes(q)
      );
    });
  }, [sessions, providerFilter, searchQuery]);

  // Detect if another agent/session is actively running while user is locked onto a different one
  const backgroundActiveSession = useMemo(() => {
    for (const s of sessions) {
      if (s.id === selectedId) continue;
      const live = liveStatuses[s.id] || s.liveStatus;
      if (live?.state === 'thinking' || live?.state === 'tool') {
        return s;
      }
    }
    return null;
  }, [sessions, selectedId, liveStatuses]);

  const currentLiveStatus =
    (selectedId && liveStatuses[selectedId]) || activeSession?.liveStatus || { state: 'idle' };
  const isBusy = currentLiveStatus?.state === 'thinking' || currentLiveStatus?.state === 'tool';

  const slice = useMemo(
    () => computeSliceState(activeSession, followLive ? totalSteps : cursorStep, focusedStepIdx),
    [activeSession, followLive, totalSteps, cursorStep, focusedStepIdx]
  );

  const activeProviderMeta = getProviderMeta(activeSession?.provider || 'antigravity');
  const latestActivity = activityFeed[0] || null;
  const latestActMeta = latestActivity ? getProviderMeta(latestActivity.provider) : null;
  const isFullCanvasMode = activeTab === 'focus' || activeTab === 'graph';

  return (
    <div className={`app-shell ${isFullCanvasMode ? 'zen-mode' : ''}`}>
      {/* Minimal Top Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Terminal size={13} />
          </div>
          <span className="brand-name">Agent Pulse</span>

          {activeTab === 'focus' ? (
            sessions.length > 0 && (
              <>
                <span className="brand-sep">/</span>
                <select
                  className="session-select"
                  value={selectedId || ''}
                  onChange={(e) => handleManualSelectSession(e.target.value)}
                  aria-label="Switch session"
                >
                  {sessions.slice(0, 40).map((s) => (
                    <option key={s.id} value={s.id}>
                      [{s.providerLabel}] {s.title.slice(0, 44)}
                    </option>
                  ))}
                </select>
              </>
            )
          ) : activeTab === 'graph' ? (
            <>
              <span className="brand-sep">/</span>
              <span className="brand-crumb">System Graph</span>
            </>
          ) : (
            activeSession && (
              <>
                <span className="brand-sep">/</span>
                <span className="provider-label" style={{ fontSize: 12 }}>
                  <span className="dot" style={{ background: activeProviderMeta.color }} />
                  {activeSession.providerLabel}
                </span>
                <span className="brand-sep">/</span>
                <span className="brand-crumb mono">{activeSession.id.slice(0, 18)}</span>
              </>
            )
          )}
        </div>

        <nav className="seg-nav">
          <button
            className={`seg-btn ${activeTab === 'focus' ? 'active' : ''}`}
            onClick={() => setActiveTab('focus')}
          >
            <Eye size={13} /> Focus
          </button>
          <button
            className={`seg-btn ${activeTab === 'interface' ? 'active' : ''}`}
            onClick={() => setActiveTab('interface')}
          >
            <Layers size={13} /> Trace &amp; Model
          </button>
          <button
            className={`seg-btn ${activeTab === 'graph' ? 'active' : ''}`}
            onClick={() => setActiveTab('graph')}
          >
            <GitBranch size={13} /> Flow Graph
          </button>
          <button
            className={`seg-btn ${activeTab === 'usage' ? 'active' : ''}`}
            onClick={() => setActiveTab('usage')}
          >
            <BarChart3 size={13} /> Usage
          </button>
          <button
            className={`seg-btn ${activeTab === 'adapters' ? 'active' : ''}`}
            onClick={() => setActiveTab('adapters')}
          >
            <Plug size={13} /> Adapters
          </button>
        </nav>

        <div className="topbar-right">
          <button
            className={`btn ${autoFollowActive ? 'btn-toggle-on' : 'btn-ghost'}`}
            onClick={() => setAutoFollowActive((v) => !v)}
            title="Automatically switch to whichever agent or session is actively running"
          >
            <Radio size={12} color={autoFollowActive ? 'var(--c-ok)' : 'var(--text-3)'} />
            Auto-Follow
          </button>
          <div className="status-indicator mono">
            <span className={`dot ${!sseConnected ? 'err' : isBusy ? 'busy' : 'ok'}`} />
            {!sseConnected ? 'OFFLINE' : isBusy ? 'ACTIVE' : 'LIVE'}
          </div>
          {activeTab !== 'focus' && (
            <>
              <button className="btn" onClick={handleSimulate}>
                <Play size={11} /> Demo Stream
              </button>
              <button className="btn btn-ghost" onClick={loadInitial} title="Rescan all agents">
                <RefreshCw size={13} />
              </button>
            </>
          )}
          <button
            className={`btn ${themeDrawerOpen ? 'btn-toggle-on' : 'btn-ghost'}`}
            onClick={() => setThemeDrawerOpen((v) => !v)}
            title={`Theme: ${activeTheme.name}`}
            aria-label="Open theme settings"
          >
            <span
              className="theme-btn-swatch"
              style={{ background: displayedTheme.colors.accent }}
            />
            <Palette size={13} />
          </button>
        </div>
      </header>

      {/* Full-Canvas Views (Focus / System Graph) vs Dense Multi-Panel Console */}
      {activeTab === 'focus' ? (
        <FocusView
          session={activeSession}
          slice={slice}
          liveStatus={currentLiveStatus}
          memoryMb={memoryMb}
          backgroundActiveSession={backgroundActiveSession}
          onSwitchSession={(id) => {
            setSelectedId(id);
            setAutoFollowActive(true);
          }}
          onInspectStep={setInspectedStep}
          onOpenTrace={() => setActiveTab('interface')}
        />
      ) : activeTab === 'graph' ? (
        <ExecutionGraphView
          sessions={sessions}
          activeSession={activeSession}
          slice={slice}
          liveStatus={currentLiveStatus}
          liveStatuses={liveStatuses}
          memoryMb={memoryMb}
          onSelectSession={(id) => {
            setSelectedId(id);
          }}
          onSelectStep={setInspectedStep}
        />
      ) : (
        <>
          <div className="workspace-body">
            {/* Left Session Rail */}
            <aside className="sidebar">
              <div className="sidebar-controls">
                <div className="search-box">
                  <Search size={12} />
                  <input
                    type="text"
                    placeholder="Filter sessions, models..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <div className="provider-filters">
                  <button
                    className={`filter-chip ${providerFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setProviderFilter('all')}
                  >
                    All <span className="mono">{providerCounts.all || 0}</span>
                  </button>
                  {['antigravity', 'codex', 'opencode', 'claude', 'hermes'].map((pid) => {
                    const meta = getProviderMeta(pid);
                    const count = providerCounts[pid] || 0;
                    return (
                      <button
                        key={pid}
                        className={`filter-chip ${providerFilter === pid ? 'active' : ''}`}
                        onClick={() => setProviderFilter(pid)}
                      >
                        <span className="dot" style={{ background: meta.color }} />
                        {meta.label.split(' ')[0]}
                        <span className="mono" style={{ opacity: 0.7 }}>{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="session-list">
                {filteredSessions.length === 0 ? (
                  <div style={{ padding: 14, fontSize: 12, color: 'var(--text-3)' }}>
                    No matching sessions. Run an agent or click <strong>Demo Stream</strong>.
                  </div>
                ) : (
                  filteredSessions.map((s) => {
                    const isSelected = s.id === selectedId;
                    const meta = getProviderMeta(s.provider);
                    const live = liveStatuses[s.id] || s.liveStatus;
                    const isSessionBusy = live?.state === 'thinking' || live?.state === 'tool';
                    const activeNow = s.isLiveActive || isSessionBusy;
                    return (
                      <button
                        key={s.id}
                        className={`session-row ${isSelected ? 'active' : ''}`}
                        onClick={() => handleManualSelectSession(s.id)}
                      >
                        <div className="session-row-top">
                          <span className="provider-label">
                            <span className="dot" style={{ background: meta.color }} />
                            {s.providerLabel}
                            {isSessionBusy ? (
                              <span className="mono" style={{ color: 'var(--c-output)', fontSize: 9.5 }}>RUN</span>
                            ) : activeNow && !s.isSimulation ? (
                              <span className="mono" style={{ color: 'var(--c-ok)', fontSize: 9.5 }}>●</span>
                            ) : null}
                          </span>
                          <span className="mono">{formatRelativeTime(s.lastActiveMs)}</span>
                        </div>
                        <div className="session-row-title">{s.title}</div>
                        <div className="session-row-foot mono">
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 130 }}>
                            {s.model !== 'unknown' ? s.model : s.provider}
                          </span>
                          <span>
                            {s.requestCount}r · {formatNum(s.usage?.totalOutputTokens)}o
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Main Telemetry Stage */}
            <main className="main-stage">
              <div className="metric-strip">
                <div className="metric-cell">
                  <div className="metric-k">Requests</div>
                  <div className="metric-v mono">{slice?.usage.requestCount ?? 0}</div>
                  <div className="metric-s mono">avg {formatDuration(slice?.usage.avgLatencyMs)}</div>
                </div>

                <div className="metric-cell">
                  <div className="metric-k">Context Peak</div>
                  <div className="metric-v mono" style={{ color: 'var(--c-input)' }}>
                    {formatNum(slice?.usage.latestContextSize)}
                  </div>
                  <div className="metric-s mono">{formatNum(slice?.usage.totalInputTokens)} fresh in</div>
                </div>

                <div className="metric-cell">
                  <div className="metric-k">Cache Hit</div>
                  <div className="metric-v mono" style={{ color: 'var(--c-cache)' }}>
                    {slice?.usage.cacheHitRate !== null && slice?.usage.cacheHitRate !== undefined
                      ? `${Math.round(slice.usage.cacheHitRate * 100)}%`
                      : '—'}
                  </div>
                  <div className="metric-s mono">
                    {slice?.usage.cacheHitRate !== null && slice?.usage.cacheHitRate !== undefined
                      ? `${formatNum(slice?.usage.totalCacheReadTokens)} read`
                      : 'not split by agent'}
                  </div>
                </div>

                <div className="metric-cell">
                  <div className="metric-k">Output Tokens</div>
                  <div className="metric-v mono" style={{ color: 'var(--c-output)' }}>
                    {formatNum(slice?.usage.totalOutputTokens)}
                  </div>
                  <div className="metric-s mono">{formatNum(slice?.usage.totalTokens)} total</div>
                </div>

                <div className="metric-cell">
                  <div className="metric-k">Tool Calls</div>
                  <div className="metric-v mono">{slice?.usage.toolCallCount ?? 0}</div>
                  <div className="metric-s mono">
                    {Object.keys(slice?.usage.toolBreakdown || {}).length} tools
                  </div>
                </div>

                <div className="metric-cell">
                  <div className="metric-k">
                    {activeSession?.costSource === 'exact-provider' ? 'Provider Cost' : 'Est. API Cost'}
                  </div>
                  <div className="metric-v mono">{formatCost(slice?.usage.estimatedCostUsd)}</div>
                  <div className="metric-s mono">{activeSession?.model || '—'}</div>
                </div>
              </div>

              {activeTab === 'interface' && (
                <InterfaceModelView
                  slice={slice}
                  liveStatus={currentLiveStatus}
                  selectedStepIdx={focusedStepIdx}
                  latestArrivedStepIdx={latestArrivedStepIdx}
                  onFocusStep={setFocusedStepIdx}
                  onInspectStep={setInspectedStep}
                />
              )}
              {activeTab === 'usage' && (
                <UsageAnalyticsView
                  sessions={sessions}
                  slice={slice}
                  providerStats={providerStats}
                  onSelectStep={setInspectedStep}
                />
              )}
              {activeTab === 'adapters' && (
                <HookStreamView adapters={adapters} hookFeed={hookFeed} />
              )}
            </main>
          </div>

          {/* Live Ticker Strip */}
          <div className="live-ticker mono">
            {latestActivity ? (
              <div
                className="ticker-main"
                onClick={() => {
                  if (latestActivity.sessionId) {
                    setSelectedId(latestActivity.sessionId);
                    setActiveTab('interface');
                    setFollowLive(true);
                    setFocusedStepIdx(null);
                  }
                }}
                title="Click to jump to this live action"
              >
                <span className={`dot ${isBusy ? 'busy' : 'ok'}`} />
                <span style={{ color: latestActMeta?.color || 'var(--text-2)', fontWeight: 600, flexShrink: 0 }}>
                  [{latestActivity.providerLabel}]
                </span>
                <span className="ticker-label">{latestActivity.label}</span>
                {latestActivity.detail && <span className="ticker-detail">— {latestActivity.detail}</span>}
              </div>
            ) : (
              <div className="ticker-main" style={{ color: 'var(--text-3)', cursor: 'default' }}>
                <span className={`dot ${sseConnected ? 'ok' : 'err'}`} />
                <span>Watching all local agents via OS fs.watch + live hooks...</span>
              </div>
            )}
            <span style={{ color: 'var(--text-4)', flexShrink: 0 }}>
              {latestActivity ? `${formatRelativeTime(latestActivity.atMs)} · ${activityFeed.length} events` : 'SSE ready'}
              {memoryMb ? ` · ${memoryMb.rss} MB RAM` : ''}
            </span>
          </div>

          {/* Bottom Time-Travel Bar */}
          <footer className="playback-bar">
            <button
              className="btn"
              style={{ height: 24, fontSize: 11 }}
              disabled={totalSteps === 0}
              onClick={() => {
                if (isPlaying) {
                  setIsPlaying(false);
                } else {
                  setFollowLive(false);
                  setFocusedStepIdx(null);
                  setCursorStep((prev) => (prev >= totalSteps ? 1 : prev));
                  setIsPlaying(true);
                }
              }}
            >
              {isPlaying ? <Pause size={11} /> : <Play size={11} />}
              {isPlaying ? 'Pause' : 'Replay'}
            </button>

            <span className="mono" style={{ fontSize: 11, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
              step {followLive ? totalSteps : cursorStep} / {totalSteps}
            </span>

            <input
              type="range"
              className="scrubber"
              min={totalSteps > 0 ? 1 : 0}
              max={totalSteps}
              value={followLive ? totalSteps : cursorStep}
              disabled={totalSteps === 0}
              onChange={(e) => {
                const val = Number(e.target.value);
                setIsPlaying(false);
                setFocusedStepIdx(null);
                setFollowLive(val >= totalSteps);
                setCursorStep(val);
              }}
            />

            <button
              className={`btn ${followLive ? 'btn-solid' : ''}`}
              style={{ height: 24, fontSize: 11 }}
              onClick={() => {
                setIsPlaying(false);
                setFocusedStepIdx(null);
                setFollowLive(true);
                setCursorStep(totalSteps);
              }}
            >
              {followLive ? 'Live' : 'Jump to Live'}
            </button>
          </footer>
        </>
      )}

      <StepInspector step={inspectedStep} onClose={() => setInspectedStep(null)} />

      <ThemeDrawer
        isOpen={themeDrawerOpen}
        onClose={() => {
          setPreviewTheme(null);
          setThemeDrawerOpen(false);
        }}
        activeTheme={activeTheme}
        customThemes={themeStore.customThemes}
        onSelectTheme={handleSelectTheme}
        onPreviewTheme={setPreviewTheme}
        onSaveCustomTheme={handleSaveCustomTheme}
        onDeleteCustomTheme={handleDeleteCustomTheme}
        onImportTheme={handleSaveCustomTheme}
      />
    </div>
  );
}
