import React, { useState } from 'react';
import { X } from 'lucide-react';
import { formatNum, formatCost, formatDuration } from '../utils/modelBuilder.js';

function DiffViewer({ diff }) {
  if (!diff?.unified) return null;
  const lines = diff.unified.split(/\r?\n/);
  return (
    <div className="diff-block mono">
      <div className="diff-header">
        <span>{diff.path}</span>
        <span style={{ color: 'var(--text-3)', textTransform: 'uppercase', fontSize: 10 }}>{diff.kind}</span>
      </div>
      <div className="diff-lines">
        {lines.map((line, i) => {
          let cls = 'diff-ctx';
          if (line.startsWith('+') && !line.startsWith('+++')) cls = 'diff-add';
          else if (line.startsWith('-') && !line.startsWith('---')) cls = 'diff-del';
          else if (line.startsWith('@@')) cls = 'diff-hunk';
          return (
            <div key={i} className={`diff-line ${cls}`}>
              {line || ' '}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function StepInspector({ step, onClose }) {
  const [rawOpen, setRawOpen] = useState({});
  if (!step) return null;
  const isModel = step.type === 'PLANNER_RESPONSE';

  return (
    <div className="inspector-backdrop" onClick={onClose}>
      <div className="inspector-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="pane-head" style={{ height: 42, padding: '0 14px' }}>
          <span className="mono" style={{ color: 'var(--text-1)' }}>
            {isModel
              ? `REQ #${step.requestIndex} · STEP ${step.stepIndex} · ${step.model}`
              : `${step.type} · STEP ${step.stepIndex}`}
          </span>
          <button className="btn btn-ghost" style={{ height: 24, padding: '0 6px' }} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="inspector-body">
          {isModel && (
            <div className="section-card">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)' }}>
                <div className="metric-cell">
                  <div className="metric-k">Input</div>
                  <div className="metric-v mono" style={{ fontSize: 14, color: 'var(--c-input)' }}>
                    {formatNum(step.inputTokens)}
                  </div>
                </div>
                <div className="metric-cell">
                  <div className="metric-k">Cache</div>
                  <div className="metric-v mono" style={{ fontSize: 14, color: 'var(--c-cache)' }}>
                    {formatNum(step.cacheReadTokens)}
                  </div>
                  <div className="metric-s mono">
                    {step.cacheHitRate !== null && step.cacheHitRate !== undefined
                      ? `${Math.round(step.cacheHitRate * 100)}%`
                      : '—'}
                  </div>
                </div>
                <div className="metric-cell">
                  <div className="metric-k">Output</div>
                  <div className="metric-v mono" style={{ fontSize: 14, color: 'var(--c-output)' }}>
                    {formatNum(step.outputTokens)}
                  </div>
                </div>
                <div className="metric-cell">
                  <div className="metric-k">Latency / Cost</div>
                  <div className="metric-v mono" style={{ fontSize: 13 }}>
                    {formatDuration(step.latencyMs)}
                  </div>
                  <div className="metric-s mono">{formatCost(step.estimatedCostUsd)}</div>
                </div>
              </div>
            </div>
          )}

          {isModel && step.thinking && (
            <div className="section-card">
              <div className="section-head">
                <span>Model Reasoning Trace</span>
              </div>
              <div className="section-body">
                {step.thoughtSegments?.map((seg) => (
                  <div key={seg.id} className="thought-block">
                    <div className="thought-prefix mono">{seg.tag}</div>
                    <p className="thought-copy">{seg.text}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {isModel && step.toolCalls?.length > 0 && (
            <div className="section-card">
              <div className="section-head">
                <span>Tool Invocations &amp; Diffs</span>
                <span className="mono">{step.toolCalls.length}</span>
              </div>
              <div className="section-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {step.toolCalls.map((tc) => {
                  const hasDiff = Boolean(tc.diff?.unified);
                  const showRaw = !hasDiff || Boolean(rawOpen[tc.id]);
                  return (
                    <div key={tc.id}>
                      <div
                        className="mono"
                        style={{
                          fontSize: 11.5,
                          color: 'var(--text-1)',
                          marginBottom: 5,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <span>
                          {tc.name} <span style={{ color: 'var(--text-3)' }}>· {tc.categoryLabel}</span>
                        </span>
                        {hasDiff && (
                          <button
                            className="focus-link"
                            style={{ fontSize: 10.5 }}
                            onClick={() => setRawOpen((p) => ({ ...p, [tc.id]: !p[tc.id] }))}
                          >
                            {showRaw ? 'Hide raw args' : 'Raw args'}
                          </button>
                        )}
                      </div>
                      {hasDiff && <DiffViewer diff={tc.diff} />}
                      {showRaw && (
                        <pre className="code-block" style={{ marginTop: hasDiff ? 6 : 0 }}>
                          {JSON.stringify(tc.args, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {step.content && (
            <div className="section-card">
              <div className="section-head">
                <span>Content</span>
              </div>
              <div className="section-body">
                <pre className="code-block" style={{ maxHeight: 340 }}>
                  {step.content}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
