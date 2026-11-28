import React, { useState, useRef } from 'react';
import {
  X,
  Plus,
  Check,
  Copy,
  Trash2,
  Pencil,
  Download,
  Upload,
  ChevronDown,
  ChevronRight,
  Sun,
  Moon,
  RotateCcw,
  ArrowLeft,
  Sparkles,
} from 'lucide-react';
import {
  BUILTIN_THEMES,
  FONT_PRESETS,
  RADIUS_PRESETS,
  DEFAULT_SEMANTIC_DARK,
  DEFAULT_SEMANTIC_LIGHT,
  cloneAsCustomTheme,
  inferModeFromBg,
  normalizeHex,
  sanitizeTheme,
} from '../utils/themes.js';

function ColorField({ label, value, onChange }) {
  const [textVal, setTextVal] = useState(value);

  React.useEffect(() => {
    setTextVal(value);
  }, [value]);

  const handleText = (next) => {
    setTextVal(next);
    const cleaned = next.trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(cleaned)) {
      onChange(normalizeHex(cleaned, value));
    }
  };

  return (
    <div className="theme-color-row">
      <span className="theme-color-label">{label}</span>
      <div className="theme-color-inputs">
        <label className="theme-swatch-btn" style={{ background: value }}>
          <input
            type="color"
            value={normalizeHex(value)}
            onChange={(e) => onChange(e.target.value)}
            aria-label={label}
          />
        </label>
        <input
          type="text"
          className="theme-hex-input mono"
          value={textVal}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => handleText(e.target.value)}
          onBlur={() => setTextVal(value)}
        />
      </div>
    </div>
  );
}

function ThemeCard({ theme, isActive, onSelect, onCustomize, onEdit, onDuplicate, onExport, onDelete }) {
  const c = theme.colors;
  return (
    <div
      className={`theme-preset-card ${isActive ? 'active' : ''}`}
      onClick={() => onSelect(theme.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(theme.id);
        }
      }}
    >
      {/* Mini Live Preview Window */}
      <div
        className="theme-mini-preview"
        style={{ background: c.bg, borderColor: c.border }}
      >
        <div className="theme-mini-bar" style={{ background: c.surface, borderBottomColor: c.border }}>
          <span className="theme-mini-dot" style={{ background: c.accent }} />
          <span className="theme-mini-line" style={{ background: c.text, opacity: 0.7, width: '34%' }} />
          <span className="theme-mini-dot" style={{ background: c.ok, marginLeft: 'auto' }} />
        </div>
        <div className="theme-mini-body">
          <div className="theme-mini-card" style={{ background: c.surface, borderColor: c.border }}>
            <span className="theme-mini-line" style={{ background: c.text, opacity: 0.85, width: '68%' }} />
            <span className="theme-mini-line" style={{ background: c.text, opacity: 0.35, width: '48%' }} />
            <div className="theme-mini-bars">
              <span style={{ background: c.input, width: '36%' }} />
              <span style={{ background: c.cache, width: '28%' }} />
              <span style={{ background: c.output, width: '22%' }} />
            </div>
          </div>
        </div>
      </div>

      <div className="theme-card-foot">
        <div className="theme-card-meta">
          <span className="theme-card-name">{theme.name}</span>
          <span className="theme-mode-pill mono">
            {theme.mode === 'light' ? 'Light' : 'Dark'}
          </span>
        </div>

        <div className="theme-card-actions" onClick={(e) => e.stopPropagation()}>
          {isActive && (
            <span className="theme-active-badge" title="Active theme">
              <Check size={11} />
            </span>
          )}
          {theme.builtIn ? (
            <button
              className="theme-icon-btn"
              title="Clone & customize"
              onClick={() => onCustomize(theme)}
            >
              <Sparkles size={11} />
            </button>
          ) : (
            <>
              <button className="theme-icon-btn" title="Edit theme" onClick={() => onEdit(theme)}>
                <Pencil size={11} />
              </button>
              <button className="theme-icon-btn" title="Duplicate" onClick={() => onDuplicate(theme)}>
                <Copy size={11} />
              </button>
              <button className="theme-icon-btn" title="Export JSON" onClick={() => onExport(theme)}>
                <Download size={11} />
              </button>
              <button
                className="theme-icon-btn danger"
                title="Delete theme"
                onClick={() => onDelete(theme.id)}
              >
                <Trash2 size={11} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ThemeDrawer({
  isOpen,
  onClose,
  activeTheme,
  customThemes,
  onSelectTheme,
  onPreviewTheme,
  onSaveCustomTheme,
  onDeleteCustomTheme,
  onImportTheme,
}) {
  const [editingDraft, setEditingDraft] = useState(null);
  const [isNewDraft, setIsNewDraft] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);
  const fileInputRef = useRef(null);

  if (!isOpen) return null;

  const flashStatus = (msg, isError = false) => {
    setStatusMsg({ text: msg, isError });
    setTimeout(() => setStatusMsg(null), 2600);
  };

  const startCreateFrom = (baseTheme) => {
    const draft = cloneAsCustomTheme(baseTheme, customThemes);
    setEditingDraft(draft);
    setIsNewDraft(true);
    setAdvancedOpen(false);
    onPreviewTheme(draft);
  };

  const startEditExisting = (theme) => {
    const copy = { ...theme, colors: { ...theme.colors } };
    setEditingDraft(copy);
    setIsNewDraft(false);
    setAdvancedOpen(false);
    onPreviewTheme(copy);
  };

  const updateDraft = (updater) => {
    setEditingDraft((prev) => {
      if (!prev) return prev;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      onPreviewTheme(next);
      return next;
    });
  };

  const updateColor = (key, hex) => {
    updateDraft((prev) => {
      const nextColors = { ...prev.colors, [key]: hex };
      let nextMode = prev.mode;
      // Automatically switch dark/light mode when canvas bg luminance crosses threshold
      if (key === 'bg') {
        const inferred = inferModeFromBg(hex);
        if (inferred !== prev.mode) {
          nextMode = inferred;
        }
      }
      return { ...prev, mode: nextMode, colors: nextColors };
    });
  };

  const switchDraftMode = (mode) => {
    updateDraft((prev) => ({
      ...prev,
      mode,
    }));
  };

  const autoTuneSemantics = () => {
    updateDraft((prev) => {
      const defaults = prev.mode === 'light' ? DEFAULT_SEMANTIC_LIGHT : DEFAULT_SEMANTIC_DARK;
      return {
        ...prev,
        colors: {
          ...prev.colors,
          ...defaults,
        },
      };
    });
  };

  const handleSaveDraft = () => {
    if (!editingDraft) return;
    const clean = sanitizeTheme({ ...editingDraft, builtIn: false }, editingDraft.id);
    onSaveCustomTheme(clean);
    onPreviewTheme(null);
    setEditingDraft(null);
    setIsNewDraft(false);
    flashStatus(`Saved "${clean.name}"`);
  };

  const handleCancelDraft = () => {
    onPreviewTheme(null);
    setEditingDraft(null);
    setIsNewDraft(false);
  };

  const handleCloseDrawer = () => {
    if (editingDraft) {
      onPreviewTheme(null);
      setEditingDraft(null);
      setIsNewDraft(false);
    }
    onClose();
  };

  const handleExportTheme = (theme) => {
    const clean = sanitizeTheme(theme);
    if (!clean) return;
    const exportPayload = {
      schema: 'agent-pulse-theme-v1',
      ...clean,
      builtIn: false,
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${clean.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'agent-pulse-theme'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    flashStatus(`Exported "${clean.name}"`);
  };

  const handleDuplicate = (theme) => {
    const copy = cloneAsCustomTheme(theme, customThemes);
    onSaveCustomTheme(copy);
    flashStatus(`Duplicated as "${copy.name}"`);
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const imported = sanitizeTheme(
        {
          ...parsed,
          id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          builtIn: false,
        },
        null
      );
      if (!imported) throw new Error('Invalid theme JSON');
      onImportTheme(imported);
      flashStatus(`Imported "${imported.name}"`);
    } catch {
      flashStatus('Invalid theme JSON file', true);
    }
  };

  return (
    <aside className="theme-drawer" aria-label="Appearance & Custom Themes">
      <div className="theme-drawer-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {editingDraft && (
            <button
              className="btn btn-ghost"
              style={{ height: 24, padding: '0 6px' }}
              onClick={handleCancelDraft}
              title="Back to themes"
            >
              <ArrowLeft size={13} />
            </button>
          )}
          <span className="theme-drawer-title">
            {editingDraft ? (isNewDraft ? 'New Custom Theme' : 'Edit Custom Theme') : 'Themes'}
          </span>
        </div>
        <button
          className="btn btn-ghost"
          style={{ height: 24, padding: '0 6px' }}
          onClick={handleCloseDrawer}
          title="Close theme drawer"
        >
          <X size={14} />
        </button>
      </div>

      {statusMsg && (
        <div className={`theme-toast ${statusMsg.isError ? 'err' : ''}`}>
          {statusMsg.text}
        </div>
      )}

      {editingDraft ? (
        <>
          <div className="theme-drawer-body">
            {/* Name + Mode */}
            <div className="theme-field-group">
              <label className="theme-field-label">Theme Name</label>
              <input
                type="text"
                className="theme-name-input"
                value={editingDraft.name}
                maxLength={40}
                placeholder="My Studio Theme"
                onChange={(e) => updateDraft((p) => ({ ...p, name: e.target.value }))}
              />
            </div>

            <div className="theme-field-group">
              <label className="theme-field-label">Base Mode</label>
              <div className="seg-nav" style={{ width: '100%' }}>
                <button
                  className={`seg-btn ${editingDraft.mode === 'dark' ? 'active' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => switchDraftMode('dark')}
                >
                  <Moon size={12} /> Dark
                </button>
                <button
                  className={`seg-btn ${editingDraft.mode === 'light' ? 'active' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => switchDraftMode('light')}
                >
                  <Sun size={12} /> Light
                </button>
              </div>
            </div>

            {/* Simple 5 Core Color Pickers */}
            <div className="theme-editor-section">
              <div className="theme-section-title">Core Colors</div>
              <ColorField
                label="Canvas Background"
                value={editingDraft.colors.bg}
                onChange={(v) => updateColor('bg', v)}
              />
              <ColorField
                label="Card Surface"
                value={editingDraft.colors.surface}
                onChange={(v) => updateColor('surface', v)}
              />
              <ColorField
                label="Primary Text"
                value={editingDraft.colors.text}
                onChange={(v) => updateColor('text', v)}
              />
              <ColorField
                label="Accent"
                value={editingDraft.colors.accent}
                onChange={(v) => updateColor('accent', v)}
              />
              <ColorField
                label="Border"
                value={editingDraft.colors.border}
                onChange={(v) => updateColor('border', v)}
              />
            </div>

            {/* Expandable Advanced Section */}
            <div className="theme-editor-section">
              <button
                className="theme-advanced-toggle"
                onClick={() => setAdvancedOpen((v) => !v)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {advancedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  Advanced (Data Colors, Font &amp; Radius)
                </span>
              </button>

              {advancedOpen && (
                <div className="theme-advanced-body">
                  <div className="theme-subhead">
                    <span>Semantic Data Palette</span>
                    <button className="focus-link" style={{ fontSize: 11 }} onClick={autoTuneSemantics}>
                      <RotateCcw size={11} /> Auto-tune
                    </button>
                  </div>

                  <ColorField
                    label="Input / Context"
                    value={editingDraft.colors.input}
                    onChange={(v) => updateColor('input', v)}
                  />
                  <ColorField
                    label="Cache Read"
                    value={editingDraft.colors.cache}
                    onChange={(v) => updateColor('cache', v)}
                  />
                  <ColorField
                    label="Output / Active"
                    value={editingDraft.colors.output}
                    onChange={(v) => updateColor('output', v)}
                  />
                  <ColorField
                    label="Success / Write"
                    value={editingDraft.colors.ok}
                    onChange={(v) => updateColor('ok', v)}
                  />
                  <ColorField
                    label="Error / Alert"
                    value={editingDraft.colors.err}
                    onChange={(v) => updateColor('err', v)}
                  />

                  <div className="theme-subhead" style={{ marginTop: 8 }}>
                    <span>Typography</span>
                  </div>
                  <div className="theme-pill-grid">
                    {Object.values(FONT_PRESETS).map((fp) => (
                      <button
                        key={fp.id}
                        className={`filter-chip ${editingDraft.fontPreset === fp.id ? 'active' : ''}`}
                        style={{ justifyContent: 'center', padding: '5px 8px' }}
                        onClick={() => updateDraft((p) => ({ ...p, fontPreset: fp.id }))}
                      >
                        {fp.label}
                      </button>
                    ))}
                  </div>

                  <div className="theme-subhead" style={{ marginTop: 8 }}>
                    <span>Corner Radius</span>
                  </div>
                  <div className="seg-nav" style={{ width: '100%' }}>
                    {Object.values(RADIUS_PRESETS).map((rp) => (
                      <button
                        key={rp.id}
                        className={`seg-btn ${editingDraft.radiusPreset === rp.id ? 'active' : ''}`}
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => updateDraft((p) => ({ ...p, radiusPreset: rp.id }))}
                      >
                        {rp.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="theme-drawer-foot">
            <button
              className="btn btn-ghost"
              onClick={() => handleExportTheme(editingDraft)}
              title="Download theme as JSON"
            >
              <Download size={12} /> Export
            </button>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn" onClick={handleCancelDraft}>
                Cancel
              </button>
              <button className="btn btn-solid" onClick={handleSaveDraft}>
                <Check size={12} /> Save Theme
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="theme-drawer-body">
            {/* Built-in Presets */}
            <div className="theme-section-header">
              <span>Built-in Presets</span>
              <span className="mono">{BUILTIN_THEMES.length}</span>
            </div>
            <div className="theme-preset-grid">
              {BUILTIN_THEMES.map((t) => (
                <ThemeCard
                  key={t.id}
                  theme={t}
                  isActive={activeTheme.id === t.id}
                  onSelect={onSelectTheme}
                  onCustomize={startCreateFrom}
                />
              ))}
            </div>

            {/* Custom Theme Library */}
            <div className="theme-section-header" style={{ marginTop: 18 }}>
              <span>Custom Themes</span>
              <span className="mono">{customThemes.length}</span>
            </div>

            {customThemes.length === 0 ? (
              <div className="theme-empty-box">
                <p>No custom themes yet. Clone any preset or build your own palette with live preview.</p>
                <button className="btn btn-solid" onClick={() => startCreateFrom(activeTheme)}>
                  <Plus size={12} /> Customize Current Theme
                </button>
              </div>
            ) : (
              <div className="theme-preset-grid">
                {customThemes.map((t) => (
                  <ThemeCard
                    key={t.id}
                    theme={t}
                    isActive={activeTheme.id === t.id}
                    onSelect={onSelectTheme}
                    onEdit={startEditExisting}
                    onDuplicate={handleDuplicate}
                    onExport={handleExportTheme}
                    onDelete={onDeleteCustomTheme}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="theme-drawer-foot">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleImportFile}
            />
            <button
              className="btn btn-ghost"
              onClick={() => fileInputRef.current?.click()}
              title="Import a theme JSON file"
            >
              <Upload size={12} /> Import JSON
            </button>
            <button className="btn btn-solid" onClick={() => startCreateFrom(activeTheme)}>
              <Plus size={12} /> New Custom Theme
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
