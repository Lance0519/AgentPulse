import React, { useEffect, useState } from 'react';
import {
  FileCode2,
  Terminal,
  BookOpen,
  Globe,
  Sliders,
  ChevronRight,
  ExternalLink,
} from 'lucide-react';
import { COGNITIVE_PHASES, formatNum, formatDuration } from '../utils/modelBuilder.js';

const ZONE_ICONS = {
  Codebase: FileCode2,
  'Runtime / Shell': Terminal,
  'Docs & Skills': BookOpen,
  'Web / Browser': Globe,
  'Control & Agents': Sliders,
};

export default function InterfaceModelView({
  slice,
  liveStatus,
  selectedStepIdx,
  latestArrivedStepIdx,
  onFocusStep,
  onInspectStep,
}) {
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

  if (!slice) {
    return (
      <div className="view-scroll" style={{ color: 'var(--text-3)' }}>
        Select a session on the left to inspect its live execution trace and application model.
      </div>
    );
  }

  const { activePhase, phaseCounts, focusedRequest, steps, surfaces } = slice;
  const visibleSteps = steps.filter((s) => s.type === 'USER_INPUT' || s.type === 'PLANNER_RESPONSE');
  const nonEmptySurfaces = surfaces.filter((s) => s.items.length > 0);
  const displaySurfaces = nonEmptySurfaces.length > 0 ? nonEmptySurfaces : surfaces.slice(0, 3);

  return (
    <div className="view-split">
      {/* Compact Execution State Stepper */}
      <div className="stepper-bar">
        <div className="stepper-steps">
          {COGNITIVE_PHASES.map((ph, idx) => {
            const count = phaseCounts[ph.id] || 0;
            const isActive = activePhase === ph.id;
            return (
              <React.Fragment key={ph.id}>
                <div
                  className={`step-pill ${count > 0 ? 'visited' : ''} ${isActive ? 'active' : ''}`}
                >
                  <span>{ph.label}</span>
                  <span className="mono" style={{ opacity: 0.7, fontSize: 10 }}>
                    {count}
                  </span>
                </div>
                {idx < COGNITIVE_PHASES.length - 1 && <span className="step-arrow">/</span>}
              </React.Fragment>
            );
          })}
        </div>
        <div className="mono" style={{ fontSize: 11, color: isInFlight ? 'var(--c-output)' : 'var(--text-3)' }}>
          {isInFlight
            ? `${liveStatus.detail || 'Action in flight'} · ${(elapsedMs / 1000).toFixed(1)}s`
            : focusedRequest
              ? `Req #${focusedRequest.requestIndex} · ${focusedRequest.model}`
              : 'Idle'}
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="trace-split">
        {/* Left: Chronological Execution Trace */}
        <div className="pane pane-left">
          <div className="pane-head">
            <span>Execution Trace</span>
            <span className="mono">{visibleSteps.length} turns</span>
          </div>
          <div className="pane-scroll">
            {/* Live In-Flight Card pinned at top whenever the model/tool is actively working */}
            {isInFlight && (
              <div className="live-action-row">
                <div className="live-action-head mono">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="dot busy" />
                    {liveStatus.state === 'tool' ? 'EXECUTING TOOL' : 'MODEL ACTIVE'}
                  </span>
                  <span>{(elapsedMs / 1000).toFixed(1)}s</span>
                </div>
                <div className="live-action-detail mono">
                  {liveStatus.detail || 'Streaming next step...'}
                </div>
              </div>
            )}

            {visibleSteps.length === 0 ? (
              <div style={{ color: 'var(--text-3)', fontSize: 12, padding: 12 }}>No steps recorded yet.</div>
            ) : (
              [...visibleSteps].reverse().map((st) => {
                const isUser = st.type === 'USER_INPUT';
                const isSelected = !isUser && focusedRequest?.stepIndex === st.stepIndex;
                const isJustArrived = latestArrivedStepIdx === st.stepIndex;
                return (
                  <button
                    key={st.stepIndex}
                    className={`trace-item ${isSelected ? 'selected' : ''} ${isJustArrived ? 'just-arrived' : ''}`}
                    onClick={() => (isUser ? onInspectStep(st) : onFocusStep(st.stepIndex))}
                  >
                    <div className="trace-item-head">
                      <span
                        className="mono"
                        style={{
                          fontWeight: 600,
                          color: isUser ? 'var(--c-input)' : 'var(--text-1)',
                        }}
                      >
                        {isUser ? `USER · Turn ${st.turnIndex}` : `REQ #${st.requestIndex} · ${st.phase}`}
                      </span>
                      <span className="mono" style={{ color: 'var(--text-3)', fontSize: 10.5 }}>
                        {isUser ? `step ${st.stepIndex}` : formatDuration(st.latencyMs)}
                      </span>
                    </div>

                    <div className="trace-item-body">
                      {isUser
                        ? st.content
                        : st.thinking
                          ? st.thinking
                          : st.toolCalls?.length
                            ? st.toolCalls.map((t) => `${t.name}(${t.target?.label || ''})`).join(', ')
                            : st.content || 'Response generated'}
                    </div>

                    {!isUser && (
                      <div className="trace-item-foot mono">
                        <span>
                          <span style={{ color: 'var(--c-input)' }}>{formatNum(st.inputTokens)}</span>
                          {' / '}
                          <span style={{ color: 'var(--c-cache)' }}>{formatNum(st.cacheReadTokens)}c</span>
                          {' → '}
                          <span style={{ color: 'var(--c-output)' }}>{formatNum(st.outputTokens)}</span>
                        </span>
                        <span>
                          {st.toolCalls?.length ? `${st.toolCalls.length} tools` : st.hasResponse ? 'output' : '—'}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Structured Reasoning + Live Application Surface Map */}
        <div className="pane pane-right">
          <div className="pane-head">
            <span>
              {focusedRequest
                ? `Request #${focusedRequest.requestIndex} — Reasoning & Workspace State`
                : 'Reasoning & Workspace State'}
            </span>
            {focusedRequest && (
              <button
                className="btn btn-ghost"
                style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                onClick={() => onInspectStep(focusedRequest)}
              >
                Raw JSON <ExternalLink size={11} />
              </button>
            )}
          </div>

          <div className="pane-scroll">
            <div className="detail-grid">
              {/* Left Column: Model Thinking + Tool Contracts */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="section-card">
                  <div className="section-head">
                    <span>Model Reasoning</span>
                    {focusedRequest && (
                      <span className="mono" style={{ fontWeight: 500, color: 'var(--text-2)' }}>
                        {formatNum(focusedRequest.inputTokens)} in · {Math.round(focusedRequest.cacheHitRate * 100)}% cache · {formatNum(focusedRequest.outputTokens)} out
                      </span>
                    )}
                  </div>
                  <div className="section-body">
                    {isInFlight && selectedStepIdx === null && (
                      <div
                        className="thought-block"
                        style={{ borderColor: 'var(--warn-border)', background: 'var(--warn-bg)', marginBottom: 10 }}
                      >
                        <div className="thought-prefix mono" style={{ color: 'var(--warn-text)', display: 'flex', justifyContent: 'space-between' }}>
                          <span>LIVE IN-FLIGHT · {liveStatus.state.toUpperCase()}</span>
                          <span>{(elapsedMs / 1000).toFixed(1)}s</span>
                        </div>
                        <p className="thought-copy" style={{ color: 'var(--text-1)' }}>
                          {liveStatus.detail || 'Processing active model turn...'}
                        </p>
                      </div>
                    )}

                    {!focusedRequest ? (
                      <div style={{ color: 'var(--text-3)', fontSize: 12 }}>No model invocation selected.</div>
                    ) : focusedRequest.thoughtSegments && focusedRequest.thoughtSegments.length > 0 ? (
                      focusedRequest.thoughtSegments.map((seg) => (
                        <div key={seg.id} className="thought-block">
                          <div className="thought-prefix mono">{seg.tag}</div>
                          <p className="thought-copy">{seg.text}</p>
                        </div>
                      ))
                    ) : (
                      <div style={{ color: 'var(--text-3)', fontSize: 12 }}>
                        No explicit reasoning trace emitted on Request #{focusedRequest.requestIndex}.
                      </div>
                    )}
                  </div>
                </div>

                {/* Tool Calls */}
                {focusedRequest?.toolCalls?.length > 0 && (
                  <div className="section-card">
                    <div className="section-head">
                      <span>Dispatched Tool Calls</span>
                      <span className="mono">{focusedRequest.toolCalls.length}</span>
                    </div>
                    <div className="section-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {focusedRequest.toolCalls.map((tc) => (
                        <div
                          key={tc.id}
                          className="surface-row hot"
                          onClick={() => onInspectStep(focusedRequest)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span className="tag mono">{tc.name}</span>
                            <span className="surface-path">{tc.target?.label || tc.name}</span>
                          </div>
                          <ChevronRight size={13} color="var(--text-3)" />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Synthesized Assistant Output */}
                {focusedRequest?.hasResponse && (
                  <div className="section-card">
                    <div className="section-head">
                      <span>Assistant Output</span>
                      <span className="mono">{focusedRequest.content.length} chars</span>
                    </div>
                    <div className="section-body">
                      <pre className="code-block" style={{ maxHeight: 220 }}>
                        {focusedRequest.content}
                      </pre>
                    </div>
                  </div>
                )}
              </div>

              {/* Right Column: Application Surface Blueprint */}
              <div className="section-card" style={{ alignSelf: 'start' }}>
                <div className="section-head">
                  <span>Application Surface Map</span>
                  <span className="mono">
                    {displaySurfaces.reduce((acc, s) => acc + s.items.length, 0)} targets
                  </span>
                </div>
                <div className="section-body">
                  {displaySurfaces.map((zone) => {
                    const Icon = ZONE_ICONS[zone.zoneName] || Sliders;
                    return (
                      <div key={zone.zoneName} className="surface-group">
                        <div className="surface-group-title">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <Icon size={12} />
                            {zone.zoneName}
                          </span>
                          <span className="mono">{zone.items.length}</span>
                        </div>
                        {zone.items.length === 0 ? (
                          <div style={{ fontSize: 11, color: 'var(--text-4)', padding: '4px 6px' }}>None</div>
                        ) : (
                          zone.items.slice(0, 10).map((item) => {
                            const targetStep = slice.steps.find((s) => s.stepIndex === item.lastStepIndex);
                            return (
                              <div
                                key={item.id}
                                className={`surface-row ${item.isHot ? 'hot' : ''}`}
                                title={`${item.fullPath}\nTools: ${item.tools.join(', ')}`}
                                onClick={() => targetStep && onFocusStep(targetStep.stepIndex)}
                              >
                                <span className="surface-path">{item.label}</span>
                                <span style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
                                  {item.writes > 0 && (
                                    <span className="rw-badge" style={{ color: 'var(--c-ok)' }}>
                                      W{item.writes}
                                    </span>
                                  )}
                                  {item.reads > 0 && (
                                    <span className="rw-badge" style={{ color: 'var(--c-input)' }}>
                                      R{item.reads}
                                    </span>
                                  )}
                                </span>
                              </div>
                            );
                          })
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
