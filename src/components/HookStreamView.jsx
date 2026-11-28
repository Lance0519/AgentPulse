import React, { useState } from 'react';
import { Copy, Check, Terminal } from 'lucide-react';
import { formatRelativeTime, getProviderMeta } from '../utils/modelBuilder.js';

export default function HookStreamView({ adapters, hookFeed }) {
  const [expandedId, setExpandedId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  const handleCopy = (id, text) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="view-scroll">
      {/* Multi-Agent Adapter Cards */}
      <div className="adapter-grid">
        {(adapters || []).map((a) => {
          const isOpen = expandedId === a.id;
          const meta = getProviderMeta(a.id);
          return (
            <div key={a.id} className="section-card">
              <div className="section-head">
                <span className="provider-label" style={{ color: 'var(--text-1)', textTransform: 'none', letterSpacing: 0 }}>
                  <span className="dot" style={{ background: meta.color || a.color }} />
                  {a.name}
                </span>
                <span className="mono" style={{ fontSize: 10.5, color: a.available ? 'var(--c-ok)' : 'var(--text-3)' }}>
                  {a.available ? `ACTIVE · ${a.sessionCount}` : 'STANDBY'}
                </span>
              </div>
              <div className="section-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.45 }}>{a.description}</div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-3)', wordBreak: 'break-all' }}>
                  {a.paths?.length ? a.paths[0] : a.setupHint?.configPath || 'Not detected yet'}
                </div>
                {a.setupHint && (
                  <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                    <button
                      className="btn"
                      style={{ height: 24, fontSize: 11 }}
                      onClick={() => setExpandedId(isOpen ? null : a.id)}
                    >
                      <Terminal size={11} /> {isOpen ? 'Hide Setup' : 'Setup / Hook'}
                    </button>
                    <button
                      className="btn btn-ghost"
                      style={{ height: 24, fontSize: 11 }}
                      onClick={() => handleCopy(a.id, a.setupHint.snippet)}
                    >
                      {copiedId === a.id ? <Check size={11} /> : <Copy size={11} />}
                      {copiedId === a.id ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}
                {isOpen && a.setupHint && (
                  <pre className="code-block" style={{ fontSize: 10.5, maxHeight: 160 }}>
                    {a.setupHint.snippet}
                  </pre>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Lifecycle Hook Event Log */}
      <div className="section-card">
        <div className="section-head">
          <span>Live Lifecycle Hook &amp; Event Log</span>
          <span className="mono">{hookFeed.length} events</span>
        </div>
        {hookFeed.length === 0 ? (
          <div className="section-body" style={{ color: 'var(--text-3)', fontSize: 12 }}>
            No hook events received yet in this process. Active transcripts still stream automatically via file/SQLite watchers.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Agent</th>
                  <th>Session</th>
                  <th>Detail</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {hookFeed.map((evt) => {
                  const meta = getProviderMeta(evt.provider || 'antigravity');
                  return (
                    <tr key={evt.id} style={{ cursor: 'default' }}>
                      <td className="mono" style={{ fontWeight: 600 }}>{evt.hookEventName}</td>
                      <td>
                        <span className="provider-label">
                          <span className="dot" style={{ background: meta.color }} />
                          {meta.label}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                        {String(evt.conversationId).slice(0, 14)}
                      </td>
                      <td
                        className="mono"
                        style={{
                          fontSize: 11,
                          color: evt.error ? 'var(--c-err)' : 'var(--text-2)',
                          maxWidth: 320,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {evt.error
                          ? evt.error
                          : evt.toolCall?.name
                            ? `${evt.toolCall.name}(${JSON.stringify(evt.toolCall.args || {}).slice(0, 80)})`
                            : evt.terminationReason || evt.modelName || (evt.invocationNum ? `invocation #${evt.invocationNum}` : '—')}
                      </td>
                      <td className="mono" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                        {formatRelativeTime(evt.receivedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
