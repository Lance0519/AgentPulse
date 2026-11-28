import React, { useMemo, useState } from 'react';
import { formatNum, formatCost, formatDuration, getProviderMeta } from '../utils/modelBuilder.js';

const RANGES = [
  { id: 'today', label: 'Today', ms: 24 * 60 * 60 * 1000 },
  { id: '7d', label: '7d', ms: 7 * 24 * 60 * 60 * 1000 },
  { id: '30d', label: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
  { id: 'all', label: 'All', ms: null },
];

export default function UsageAnalyticsView({ sessions, slice, providerStats, onSelectStep }) {
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [range, setRange] = useState('all');

  const { filteredFleet, dailyBars, fleetTotals } = useMemo(() => {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const rangeDef = RANGES.find((r) => r.id === range) || RANGES[3];
    const cutoffMs =
      range === 'today'
        ? startOfToday.getTime()
        : rangeDef.ms
          ? now - rangeDef.ms
          : 0;

    const src = (sessions || []).filter((s) => !cutoffMs || (s.lastActiveMs || 0) >= cutoffMs);

    const byProv = new Map();
    let totReqs = 0, totOut = 0, totCost = 0;

    for (const s of src) {
      const p = s.provider || 'antigravity';
      const cur = byProv.get(p) || {
        provider: p,
        providerLabel: s.providerLabel || p,
        sessions: 0,
        requests: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        toolCalls: 0,
        estimatedCostUsd: 0,
      };
      cur.sessions += 1;
      cur.requests += s.usage?.requestCount || 0;
      cur.inputTokens += s.usage?.totalInputTokens || 0;
      cur.cacheReadTokens += s.usage?.totalCacheReadTokens || 0;
      cur.outputTokens += s.usage?.totalOutputTokens || 0;
      cur.toolCalls += s.usage?.toolCallCount || 0;
      cur.estimatedCostUsd += s.usage?.estimatedCostUsd || 0;
      byProv.set(p, cur);

      totReqs += s.usage?.requestCount || 0;
      totOut += s.usage?.totalOutputTokens || 0;
      totCost += s.usage?.estimatedCostUsd || 0;
    }

    // 14-day daily burn bars
    const days = [];
    const dayMap = new Map();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now - i * 86_400_000);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const item = { key, label: `${d.getMonth() + 1}/${d.getDate()}`, tokens: 0, requests: 0, cost: 0 };
      days.push(item);
      dayMap.set(key, item);
    }
    for (const s of sessions || []) {
      const d = new Date(s.lastActiveMs || 0);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const bucket = dayMap.get(key);
      if (bucket) {
        bucket.tokens += s.usage?.totalOutputTokens || 0;
        bucket.requests += s.usage?.requestCount || 0;
        bucket.cost += s.usage?.estimatedCostUsd || 0;
      }
    }

    const fleet =
      range === 'all' && providerStats?.length && src.length === 0
        ? providerStats
        : Array.from(byProv.values()).sort((a, b) => b.requests - a.requests);

    return {
      filteredFleet: fleet,
      dailyBars: days,
      fleetTotals: { sessions: src.length, requests: totReqs, output: totOut, cost: totCost },
    };
  }, [sessions, providerStats, range]);

  if (!slice) return null;

  const { requests, usage } = slice;
  const maxReqTokens = Math.max(
    1,
    ...requests.map((r) => (r.inputTokens || 0) + (r.cacheReadTokens || 0) + (r.outputTokens || 0))
  );
  const maxContext = Math.max(1, ...requests.map((r) => r.promptTokens || 0));
  const maxDailyOut = Math.max(1, ...dailyBars.map((d) => d.tokens));

  const toolEntries = Object.entries(usage.toolBreakdown || {}).sort((a, b) => b[1] - a[1]);
  const maxToolCount = Math.max(1, ...toolEntries.map(([, c]) => c));

  const chartW = 560;
  const chartH = 200;
  const padL = 44;
  const padB = 24;
  const padT = 12;
  const plotW = chartW - padL - 10;
  const plotH = chartH - padB - padT;

  return (
    <div className="view-scroll">
      {/* Cross-Provider Fleet Usage with Time-Window Filter + 14-Day Burn Sparkline */}
      <div className="section-card" style={{ marginBottom: 12 }}>
        <div className="section-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>All-Agent Fleet Usage</span>
            <span className="mono" style={{ color: 'var(--text-3)', fontWeight: 400 }}>
              {fleetTotals.sessions} sess · {formatNum(fleetTotals.requests)} reqs · {formatCost(fleetTotals.cost)}
            </span>
          </div>
          <div className="seg-nav">
            {RANGES.map((r) => (
              <button
                key={r.id}
                className={`seg-btn ${range === r.id ? 'active' : ''}`}
                style={{ padding: '2px 8px', fontSize: 11 }}
                onClick={() => setRange(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* 14-Day Daily Output Sparkline */}
        <div
          style={{
            padding: '10px 12px 6px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
          }}
        >
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
            14-DAY OUTPUT BURN
          </span>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, flex: 1, height: 28, maxWidth: 420 }}>
            {dailyBars.map((d) => {
              const hPct = d.tokens > 0 ? Math.max(12, Math.round((d.tokens / maxDailyOut) * 100)) : 4;
              return (
                <div
                  key={d.key}
                  title={`${d.label}: ${formatNum(d.tokens)} output tokens · ${d.requests} reqs · ${formatCost(d.cost)}`}
                  style={{
                    flex: 1,
                    height: `${hPct}%`,
                    background: d.tokens > 0 ? 'var(--c-input)' : 'var(--border)',
                    borderRadius: '2px 2px 0 0',
                    opacity: d.tokens > 0 ? 0.85 : 0.6,
                  }}
                />
              );
            })}
          </div>
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-2)', whiteSpace: 'nowrap' }}>
            Peak {formatNum(maxDailyOut)} out/day
          </span>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Sessions</th>
                <th>Requests</th>
                <th>Fresh Input</th>
                <th>Cache Read</th>
                <th>Output</th>
                <th>Tool Calls</th>
                <th>Est. / Provider Cost</th>
              </tr>
            </thead>
            <tbody>
              {filteredFleet.length === 0 ? (
                <tr style={{ cursor: 'default' }}>
                  <td colSpan={8} style={{ color: 'var(--text-3)', textAlign: 'center', padding: 16 }}>
                    No sessions active in this time window.
                  </td>
                </tr>
              ) : (
                filteredFleet.map((ps) => {
                  const meta = getProviderMeta(ps.provider);
                  return (
                    <tr key={ps.provider} style={{ cursor: 'default' }}>
                      <td>
                        <span className="provider-label">
                          <span className="dot" style={{ background: meta.color }} />
                          {ps.providerLabel}
                        </span>
                      </td>
                      <td className="mono">{ps.sessions}</td>
                      <td className="mono">{formatNum(ps.requests)}</td>
                      <td className="mono" style={{ color: 'var(--c-input)' }}>{formatNum(ps.inputTokens)}</td>
                      <td className="mono" style={{ color: 'var(--c-cache)' }}>{formatNum(ps.cacheReadTokens)}</td>
                      <td className="mono" style={{ color: 'var(--c-output)' }}>{formatNum(ps.outputTokens)}</td>
                      <td className="mono">{formatNum(ps.toolCalls)}</td>
                      <td className="mono">{formatCost(ps.estimatedCostUsd)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Session Charts */}
      <div className="analytics-grid">
        <div className="section-card">
          <div className="section-head">
            <span>Session Tokens / Request</span>
            <div className="mono" style={{ display: 'flex', gap: 10, fontSize: 10.5, fontWeight: 500 }}>
              <span style={{ color: 'var(--c-cache)' }}>■ Cache</span>
              <span style={{ color: 'var(--c-input)' }}>■ Input</span>
              <span style={{ color: 'var(--c-output)' }}>■ Output</span>
            </div>
          </div>
          <div className="section-body">
            {requests.length === 0 ? (
              <div style={{ color: 'var(--text-3)', fontSize: 12, padding: 24 }}>No requests recorded.</div>
            ) : (
              <svg viewBox={`0 0 ${chartW} ${chartH}`} style={{ width: '100%', height: 205 }}>
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const y = padT + plotH * (1 - t);
                  return (
                    <g key={t}>
                      <line x1={padL} y1={y} x2={chartW - 8} y2={y} stroke="var(--border)" />
                      <text
                        x={padL - 6}
                        y={y + 3}
                        textAnchor="end"
                        fill="var(--text-3)"
                        fontSize="9.5"
                        fontFamily="var(--font-mono)"
                      >
                        {formatNum(Math.round(maxReqTokens * t))}
                      </text>
                    </g>
                  );
                })}

                {requests.map((r, i) => {
                  const slot = plotW / Math.max(requests.length, 1);
                  const barW = Math.max(6, Math.min(28, slot * 0.62));
                  const x = padL + i * slot + (slot - barW) / 2;

                  const cacheH = (r.cacheReadTokens / maxReqTokens) * plotH;
                  const inputH = (r.inputTokens / maxReqTokens) * plotH;
                  const outH = (r.outputTokens / maxReqTokens) * plotH;

                  const yCache = padT + plotH - cacheH;
                  const yInput = yCache - inputH;
                  const yOut = yInput - outH;
                  const isHov = hoveredIdx === i;

                  return (
                    <g
                      key={r.stepIndex}
                      style={{ cursor: 'pointer' }}
                      onMouseEnter={() => setHoveredIdx(i)}
                      onMouseLeave={() => setHoveredIdx(null)}
                      onClick={() => onSelectStep(r)}
                    >
                      {isHov && (
                        <rect x={x - 3} y={padT} width={barW + 6} height={plotH} fill="var(--bg-3)" rx="2" />
                      )}
                      <rect x={x} y={yCache} width={barW} height={Math.max(0, cacheH)} fill="var(--c-cache)" opacity="0.82" />
                      <rect x={x} y={yInput} width={barW} height={Math.max(0, inputH)} fill="var(--c-input)" opacity="0.9" />
                      <rect x={x} y={yOut} width={barW} height={Math.max(0, outH)} fill="var(--c-output)" opacity="0.9" />
                      {(requests.length <= 24 || i % Math.ceil(requests.length / 20) === 0) && (
                        <text
                          x={x + barW / 2}
                          y={chartH - 7}
                          textAnchor="middle"
                          fill={isHov ? 'var(--text-1)' : 'var(--text-3)'}
                          fontSize="9.5"
                          fontFamily="var(--font-mono)"
                        >
                          {r.requestIndex}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}
            {hoveredIdx !== null && requests[hoveredIdx] && (
              <div
                className="mono"
                style={{
                  marginTop: 6,
                  padding: '6px 9px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-0)',
                  border: '1px solid var(--border)',
                  fontSize: 11,
                  display: 'flex',
                  justifyContent: 'space-between',
                  color: 'var(--text-2)',
                }}
              >
                <span>Req #{requests[hoveredIdx].requestIndex} · {requests[hoveredIdx].phase}</span>
                <span>
                  Cache {formatNum(requests[hoveredIdx].cacheReadTokens)} · Input {formatNum(requests[hoveredIdx].inputTokens)} · Out {formatNum(requests[hoveredIdx].outputTokens)}
                </span>
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="section-card">
            <div className="section-head">
              <span>Context Window Trajectory</span>
              <span className="mono">Peak {formatNum(maxContext)}</span>
            </div>
            <div className="section-body">
              {requests.length > 0 ? (
                <svg viewBox="0 0 420 102" style={{ width: '100%', height: 102 }}>
                  {(() => {
                    const pts = requests.map((r, i) => {
                      const x = requests.length === 1 ? 210 : 12 + (i / (requests.length - 1)) * 396;
                      const y = 90 - (r.promptTokens / maxContext) * 76;
                      return { x, y, r };
                    });
                    const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
                    const areaD = `${lineD} L ${pts[pts.length - 1].x} 90 L ${pts[0].x} 90 Z`;
                    return (
                      <>
                        {pts.length > 1 && <path d={areaD} fill="var(--c-input-area)" />}
                        {pts.length > 1 && <path d={lineD} fill="none" stroke="var(--c-input)" strokeWidth="1.6" />}
                        {pts.map((p) => (
                          <circle
                            key={p.r.stepIndex}
                            cx={p.x}
                            cy={p.y}
                            r="3"
                            fill="var(--text-1)"
                            stroke="var(--bg-0)"
                            strokeWidth="1.2"
                            style={{ cursor: 'pointer' }}
                            onClick={() => onSelectStep(p.r)}
                          />
                        ))}
                      </>
                    );
                  })()}
                </svg>
              ) : (
                <div style={{ color: 'var(--text-3)', fontSize: 12 }}>No requests recorded.</div>
              )}
            </div>
          </div>

          <div className="section-card">
            <div className="section-head">
              <span>Tool Distribution</span>
              <span className="mono">{usage.toolCallCount} calls</span>
            </div>
            <div className="section-body">
              {toolEntries.length === 0 ? (
                <div style={{ color: 'var(--text-3)', fontSize: 12 }}>No tool calls in this session.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  {toolEntries.slice(0, 6).map(([name, count]) => (
                    <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span
                        className="mono"
                        style={{
                          width: 120,
                          fontSize: 11,
                          color: 'var(--text-1)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {name}
                      </span>
                      <div style={{ flex: 1, height: 6, background: 'var(--bg-3)', borderRadius: 2, overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${(count / maxToolCount) * 100}%`,
                            height: '100%',
                            background: 'var(--c-accent)',
                            opacity: 0.78,
                          }}
                        />
                      </div>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-2)', width: 26, textAlign: 'right' }}>
                        {count}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Request Ledger */}
      <div className="section-card">
        <div className="section-head">
          <span>Model Request Ledger</span>
          <span className="mono">{requests.length} rows</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Req</th>
                <th>Phase</th>
                <th>Model</th>
                <th>Fresh In</th>
                <th>Cache Read</th>
                <th>Cache %</th>
                <th>Output</th>
                <th>Latency</th>
                <th>Cost</th>
                <th>Tools</th>
              </tr>
            </thead>
            <tbody>
              {[...requests].reverse().map((r) => (
                <tr key={r.stepIndex} onClick={() => onSelectStep(r)}>
                  <td className="mono" style={{ fontWeight: 600 }}>#{r.requestIndex}</td>
                  <td><span className="tag">{r.phase}</span></td>
                  <td className="mono" style={{ fontSize: 11, color: 'var(--text-2)' }}>{r.model}</td>
                  <td className="mono" style={{ color: 'var(--c-input)' }}>{formatNum(r.inputTokens)}</td>
                  <td className="mono" style={{ color: 'var(--c-cache)' }}>{formatNum(r.cacheReadTokens)}</td>
                  <td className="mono">
                    {r.cacheHitRate !== null && r.cacheHitRate !== undefined
                      ? `${Math.round(r.cacheHitRate * 100)}%`
                      : '—'}
                  </td>
                  <td className="mono" style={{ color: 'var(--c-output)' }}>{formatNum(r.outputTokens)}</td>
                  <td className="mono">{formatDuration(r.latencyMs)}</td>
                  <td className="mono">{formatCost(r.estimatedCostUsd)}</td>
                  <td className="mono" style={{ fontSize: 11, color: 'var(--text-2)' }}>
                    {r.toolCalls?.length ? r.toolCalls.map((t) => t.name).join(', ') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
