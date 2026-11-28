import React, { useEffect, useState, useMemo } from 'react';
import {
  FileText,
  Pencil,
  FilePlus2,
  Terminal,
  Search,
  Globe,
  Sliders,
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  MessageSquare,
} from 'lucide-react';
import {
  formatNum,
  formatCost,
  formatDuration,
  formatRelativeTime,
  getProviderMeta,
} from '../utils/modelBuilder.js';

function shortFileName(p = '') {
  const clean = String(p).replace(/\\/g, '/').replace(/^["']|["']$/g, '');
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || clean;
}

function humanizeToolCall(tc) {
  const name = String(tc.name || '').toLowerCase();
  const args = tc.args || {};
  const pathVal = args.Path || args.path || args.file_path || args.filePath || args.TargetFile;
  const file = pathVal ? shortFileName(pathVal) : tc.target?.label || '';
  const cmd = args.toolSummary || args.description || args.CommandLine || args.command || args.cmd || '';

  if (['read_file', 'view_file', 'read'].some((k) => name === k || name.includes(k))) {
    return { verb: 'Read', subject: file || 'file', icon: FileText };
  }
  if (['write_file', 'write'].some((k) => name === k || name.includes(k))) {
    return { verb: 'Wrote', subject: file || 'file', icon: FilePlus2 };
  }
  if (['edit_file', 'replace_file', 'multi_replace', 'edit', 'patch'].some((k) => name === k || name.includes(k))) {
    return { verb: 'Edited', subject: file || 'file', icon: Pencil };
  }
  if (['run_command', 'bash', 'shell', 'exec', 'terminal'].some((k) => name === k || name.includes(k))) {
    const cleanCmd = String(cmd).replace(/^["']|["']$/g, '').trim();
    const label = cleanCmd.length > 54 ? `${cleanCmd.slice(0, 51)}…` : cleanCmd || 'shell command';
    return { verb: 'Ran', subject: label, icon: Terminal };
  }
  if (['grep', 'find_by_name', 'glob', 'list_dir', 'search'].some((k) => name.includes(k))) {
    const q = args.query || args.pattern || file || 'workspace';
    return { verb: 'Searched', subject: String(q).slice(0, 48), icon: Search };
  }
  if (['browser', 'webview', 'read_url', 'webfetch'].some((k) => name.includes(k))) {
    return { verb: 'Checked', subject: 'browser preview', icon: Globe };
  }
  if (name.includes('update_focus') && args.focus) {
    return { verb: 'Focused on', subject: String(args.focus), icon: Sliders };
  }
  if (name.includes('update_steps')) {
    return { verb: 'Updated', subject: 'progress checklist', icon: Sliders };
  }
  if (name.includes('subagent') || name.includes('send_message')) {
    return { verb: 'Coordinated', subject: args.Role || 'subagent', icon: MessageSquare };
  }
  return { verb: 'Used', subject: file || tc.name, icon: Sliders };
}

function humanizePhase(phase = 'Plan', liveState = 'idle') {
  if (liveState === 'thinking') return 'Thinking through next step';
  if (liveState === 'tool') return 'Running action';
  const map = {
    Intent: 'Reading your request',
    Plan: 'Planning approach',
    Research: 'Exploring files & context',
    Edit: 'Updating code',
    Verify: 'Testing & verifying',
    Respond: 'Ready',
  };
  return map[phase] || 'Working';
}

export default function FocusView({
  session,
  slice,
  liveStatus,
  memoryMb,
  backgroundActiveSession,
  onSwitchSession,
  onInspectStep,
  onOpenTrace,
}) {
  const [showDetails, setShowDetails] = useState(false);
  const isInFlight = liveStatus?.state === 'thinking' || liveStatus?.state === 'tool';
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isInFlight) {
      setElapsedMs(0);
      return;
    }
    const base = liveStatus?.startedAtMs || liveStatus?.updatedAt || Date.now();
    const tick = () => setElapsedMs(Math.max(0, Date.now() - base));
    tick();
    const t = setInterval(tick, 100);
    return () => clearInterval(t);
  }, [isInFlight, liveStatus?.startedAtMs, liveStatus?.updatedAt, liveStatus?.detail]);

  // Extract last 5 human-readable actions from the session requests
  const recentActions = useMemo(() => {
    if (!slice?.requests) return [];
    const items = [];
    for (let i = slice.requests.length - 1; i >= 0 && items.length < 5; i--) {
      const req = slice.requests[i];
      if (req.toolCalls && req.toolCalls.length > 0) {
        for (let j = req.toolCalls.length - 1; j >= 0 && items.length < 5; j--) {
          const tc = req.toolCalls[j];
          // Skip noisy internal focus updates if we already have real actions
          const h = humanizeToolCall(tc);
          items.push({
            id: `${req.stepIndex}-${tc.id}`,
            verb: h.verb,
            subject: h.subject,
            Icon: h.icon,
            atMs: req.timestampMs,
            step: req,
            isLatest: items.length === 0,
          });
        }
      } else if (req.hasResponse && items.length < 5) {
        items.push({
          id: `${req.stepIndex}-reply`,
          verb: 'Replied',
          subject: req.content.replace(/\s+/g, ' ').slice(0, 62) + (req.content.length > 62 ? '…' : ''),
          Icon: MessageSquare,
          atMs: req.timestampMs,
          step: req,
          isLatest: items.length === 0,
        });
      }
    }
    return items;
  }, [slice?.requests]);

  if (!session || !slice) {
    return (
      <div className="focus-stage">
        <div className="focus-container" style={{ textAlign: 'center', color: 'var(--text-3)', paddingTop: 80 }}>
          Waiting for an active AI agent session...
        </div>
      </div>
    );
  }

  const providerMeta = getProviderMeta(session.provider);
  const latestReq = slice.latestRequest;
  const latestThoughtReq =
    [...(slice.requests || [])].reverse().find((r) => r.thinking && r.thinking.trim().length > 0) || latestReq;

  const thoughtText = latestThoughtReq?.thinking?.trim() || '';
  const summaryText =
    thoughtText ||
    (latestReq?.hasResponse ? latestReq.content.slice(0, 420) : '') ||
    'Standing by for the next model turn.';

  // Soft context progress bar (reference 200k typical context window, capped at 100%)
  const ctxTokens = slice.usage?.latestContextSize || 0;
  const ctxPct = Math.min(100, Math.round((ctxTokens / 200_000) * 100));

  const bgMeta = backgroundActiveSession ? getProviderMeta(backgroundActiveSession.provider) : null;
  const latestAnomaly = session.anomalies?.length ? session.anomalies[session.anomalies.length - 1] : null;
  const anomalyStep = latestAnomaly
    ? slice.requests?.find((r) => r.stepIndex === latestAnomaly.stepIndex)
    : null;

  return (
    <div className="focus-stage">
      <div className="focus-container">
        {/* Top Context & Calm Status Header */}
        <div className="focus-header">
          <div className="focus-meta-row">
            <span className="focus-agent-pill">
              <span className="dot" style={{ background: providerMeta.color }} />
              <span>{session.providerLabel}</span>
              {session.model && session.model !== 'unknown' && (
                <span className="focus-model-name mono">{session.model}</span>
              )}
            </span>

            <span className={`focus-status-text ${isInFlight ? 'active' : ''}`}>
              <span className={`dot ${isInFlight ? 'busy' : 'ok'}`} />
              <span>{humanizePhase(slice.activePhase, liveStatus?.state)}</span>
              {isInFlight && (
                <span className="mono" style={{ opacity: 0.85 }}>
                  · {(elapsedMs / 1000).toFixed(1)}s
                </span>
              )}
            </span>
          </div>

          <h1 className="focus-title">{session.title}</h1>
        </div>

        {/* Quiet Anomaly Notice (only shown if loop or cache drop detected) */}
        {latestAnomaly && (
          <button
            className="anomaly-banner"
            onClick={() => anomalyStep && onInspectStep(anomalyStep)}
          >
            <span className="dot busy" />
            <span style={{ fontWeight: 500, color: 'var(--warn-text)' }}>{latestAnomaly.title}</span>
            <span style={{ color: 'var(--text-2)' }}>— {latestAnomaly.detail}</span>
          </button>
        )}

        {/* Main Now Card: What the model is thinking right now */}
        <section className="focus-card">
          <div className="focus-card-label">
            <span>{isInFlight ? 'Working right now' : 'Latest reasoning'}</span>
            {latestThoughtReq && (
              <button className="focus-link" onClick={onOpenTrace}>
                Open in Trace <ArrowUpRight size={13} />
              </button>
            )}
          </div>

          {isInFlight && liveStatus?.detail && (
            <div className="focus-live-line">
              <span className="dot busy" />
              <span>{liveStatus.detail}</span>
            </div>
          )}

          <p className="focus-thought-prose">
            {summaryText.length > 520 ? `${summaryText.slice(0, 520)}…` : summaryText}
          </p>

          {/* Recent 3–5 Plain-English Actions */}
          {recentActions.length > 0 && (
            <div className="focus-actions-wrap">
              <div className="focus-section-kicker">Recent steps</div>
              <div className="focus-action-list">
                {recentActions.map((act) => {
                  const Icon = act.Icon;
                  return (
                    <button
                      key={act.id}
                      className={`focus-action-row ${act.isLatest ? 'latest' : ''}`}
                      onClick={() => onInspectStep(act.step)}
                      title="Click to inspect raw step details"
                    >
                      <span className="focus-action-left">
                        <Icon size={14} className="focus-action-icon" />
                        <span className="focus-action-verb">{act.verb}</span>
                        <span className="focus-action-subject">{act.subject}</span>
                      </span>
                      <span className="focus-action-time mono">{formatRelativeTime(act.atMs)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quiet Single-Line Usage Footer + Soft Context Bar */}
          <div className="focus-footer">
            <div className="focus-ctx-track" title={`Context window: ${formatNum(ctxTokens)} tokens`}>
              <div className="focus-ctx-fill" style={{ width: `${Math.max(ctxTokens > 0 ? 3 : 0, ctxPct)}%` }} />
            </div>

            <div className="focus-footer-row">
              <div className="focus-quiet-metrics mono">
                <span>
                  <span className="focus-metric-lbl">Context</span> {formatNum(ctxTokens)}
                </span>
                <span className="focus-dot-sep">·</span>
                <span>
                  <span className="focus-metric-lbl">Output</span> {formatNum(slice.usage?.totalOutputTokens)}
                </span>
                <span className="focus-dot-sep">·</span>
                <span>
                  <span className="focus-metric-lbl">
                    {session.costSource === 'exact-provider' ? 'Cost' : 'Est.'}
                  </span>{' '}
                  {formatCost(slice.usage?.estimatedCostUsd)}
                </span>
              </div>

              <button
                className="focus-link"
                onClick={() => setShowDetails((v) => !v)}
              >
                {showDetails ? 'Hide details' : 'Details'}
                {showDetails ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            </div>

            {showDetails && (
              <div className="focus-details-drawer mono">
                <div>
                  <span className="focus-metric-lbl">Requests</span>
                  <strong>{slice.usage?.requestCount ?? 0}</strong>
                </div>
                <div>
                  <span className="focus-metric-lbl">Cache Hit</span>
                  <strong>
                    {slice.usage?.cacheHitRate !== null && slice.usage?.cacheHitRate !== undefined
                      ? `${Math.round(slice.usage.cacheHitRate * 100)}%`
                      : '—'}
                  </strong>
                </div>
                <div>
                  <span className="focus-metric-lbl">Avg Latency</span>
                  <strong>{formatDuration(slice.usage?.avgLatencyMs)}</strong>
                </div>
                <div>
                  <span className="focus-metric-lbl">Tools</span>
                  <strong>{slice.usage?.toolCallCount ?? 0}</strong>
                </div>
                {memoryMb && (
                  <div>
                    <span className="focus-metric-lbl">Server RAM</span>
                    <strong>{memoryMb.rss} MB</strong>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Subtle Switcher Pill — only shown when ANOTHER agent becomes active in background */}
        {backgroundActiveSession && bgMeta && (
          <div className="focus-bg-notice">
            <button
              className="focus-bg-pill"
              onClick={() => onSwitchSession(backgroundActiveSession.id)}
            >
              <span className="dot busy" />
              <span style={{ color: bgMeta.color, fontWeight: 500 }}>
                {backgroundActiveSession.providerLabel}
              </span>
              <span style={{ color: 'var(--text-2)' }}>is active now —</span>
              <span style={{ color: 'var(--text-1)', fontWeight: 500 }}>Switch</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
