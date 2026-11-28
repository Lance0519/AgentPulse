export const THEME_STORAGE_KEY = 'agent-pulse:theme-store-v1';
export const THEME_BOOT_KEY = 'agent-pulse:theme-boot-v1';

export const FONT_PRESETS = {
  inter: {
    id: 'inter',
    label: 'Inter',
    sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  system: {
    id: 'system',
    label: 'System UI',
    sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable', 'Segoe UI', Roboto, sans-serif",
    mono: "'JetBrains Mono', 'Cascadia Code', ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  ibm: {
    id: 'ibm',
    label: 'IBM Plex',
    sans: "'IBM Plex Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  mono: {
    id: 'mono',
    label: 'Mono Tech',
    sans: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  },
};

export const RADIUS_PRESETS = {
  sharp: { id: 'sharp', label: 'Sharp', sm: '2px', md: '3px', lg: '5px' },
  default: { id: 'default', label: 'Default', sm: '4px', md: '6px', lg: '12px' },
  rounded: { id: 'rounded', label: 'Rounded', sm: '7px', md: '10px', lg: '16px' },
};

export const DEFAULT_SEMANTIC_DARK = {
  input: '#60a5fa',
  cache: '#2dd4bf',
  output: '#f59e0b',
  ok: '#22c55e',
  err: '#ef4444',
};

export const DEFAULT_SEMANTIC_LIGHT = {
  input: '#2563eb',
  cache: '#0d9488',
  output: '#d97706',
  ok: '#16a34a',
  err: '#dc2626',
};

export const BUILTIN_THEMES = [
  {
    id: 'zinc-dark',
    name: 'Zinc Dark',
    builtIn: true,
    mode: 'dark',
    colors: {
      bg: '#09090b',
      surface: '#16161b',
      text: '#f4f4f5',
      accent: '#60a5fa',
      border: '#22222a',
      ...DEFAULT_SEMANTIC_DARK,
    },
    fontPreset: 'inter',
    radiusPreset: 'default',
  },
  {
    id: 'daylight',
    name: 'Daylight',
    builtIn: true,
    mode: 'light',
    colors: {
      bg: '#f4f6f9',
      surface: '#ffffff',
      text: '#0f172a',
      accent: '#2563eb',
      border: '#dbe2ea',
      ...DEFAULT_SEMANTIC_LIGHT,
    },
    fontPreset: 'inter',
    radiusPreset: 'default',
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    builtIn: true,
    mode: 'dark',
    colors: {
      bg: '#16161e',
      surface: '#1f2335',
      text: '#c0caf5',
      accent: '#7aa2f7',
      border: '#292e42',
      input: '#7aa2f7',
      cache: '#73daca',
      output: '#e0af68',
      ok: '#9ece6a',
      err: '#f7768e',
    },
    fontPreset: 'inter',
    radiusPreset: 'default',
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    builtIn: true,
    mode: 'dark',
    colors: {
      bg: '#181825',
      surface: '#232334',
      text: '#cdd6f4',
      accent: '#cba6f7',
      border: '#313244',
      input: '#89b4fa',
      cache: '#94e2d5',
      output: '#fab387',
      ok: '#a6e3a1',
      err: '#f38ba8',
    },
    fontPreset: 'inter',
    radiusPreset: 'rounded',
  },
  {
    id: 'nord',
    name: 'Nord',
    builtIn: true,
    mode: 'dark',
    colors: {
      bg: '#242933',
      surface: '#2e3440',
      text: '#eceff4',
      accent: '#88c0d0',
      border: '#3b4252',
      input: '#81a1c1',
      cache: '#88c0d0',
      output: '#ebcb8b',
      ok: '#a3be8c',
      err: '#bf616a',
    },
    fontPreset: 'inter',
    radiusPreset: 'default',
  },
  {
    id: 'warm-paper',
    name: 'Warm Paper',
    builtIn: true,
    mode: 'light',
    colors: {
      bg: '#f3efe6',
      surface: '#fbf8f1',
      text: '#29231b',
      accent: '#b45309',
      border: '#dfd6c5',
      input: '#2563eb',
      cache: '#0f766e',
      output: '#b45309',
      ok: '#15803d',
      err: '#b91c1c',
    },
    fontPreset: 'ibm',
    radiusPreset: 'default',
  },
];

// Color math utilities
export function normalizeHex(hex, fallback = '#09090b') {
  if (typeof hex !== 'string') return fallback;
  let clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    clean = clean
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return `#${clean.toLowerCase()}`;
}

export function hexToRgb(hex) {
  const n = normalizeHex(hex).slice(1);
  return {
    r: parseInt(n.slice(0, 2), 16),
    g: parseInt(n.slice(2, 4), 16),
    b: parseInt(n.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function mixHex(hexA, hexB, weightB = 0.5) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, weightB));
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

export function hexToRgba(hex, alpha = 1) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Number(alpha).toFixed(3)})`;
}

export function getLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function inferModeFromBg(bgHex) {
  return getLuminance(bgHex) > 0.36 ? 'light' : 'dark';
}

export function sanitizeTheme(raw, fallbackId = null) {
  if (!raw || typeof raw !== 'object') return null;
  const srcColors = raw.colors && typeof raw.colors === 'object' ? raw.colors : {};
  const bg = normalizeHex(srcColors.bg, '#09090b');
  const mode = raw.mode === 'light' || raw.mode === 'dark' ? raw.mode : inferModeFromBg(bg);
  const isLight = mode === 'light';
  const semDefaults = isLight ? DEFAULT_SEMANTIC_LIGHT : DEFAULT_SEMANTIC_DARK;

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 64)
        : fallbackId || `custom-${Date.now().toString(36)}`,
    name:
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, 40)
        : 'Custom Theme',
    builtIn: Boolean(raw.builtIn),
    mode,
    colors: {
      bg,
      surface: normalizeHex(srcColors.surface, isLight ? '#ffffff' : '#16161b'),
      text: normalizeHex(srcColors.text, isLight ? '#0f172a' : '#f4f4f5'),
      accent: normalizeHex(srcColors.accent, isLight ? '#2563eb' : '#60a5fa'),
      border: normalizeHex(srcColors.border, isLight ? '#dbe2ea' : '#22222a'),
      input: normalizeHex(srcColors.input, semDefaults.input),
      cache: normalizeHex(srcColors.cache, semDefaults.cache),
      output: normalizeHex(srcColors.output, semDefaults.output),
      ok: normalizeHex(srcColors.ok, semDefaults.ok),
      err: normalizeHex(srcColors.err, semDefaults.err),
    },
    fontPreset: FONT_PRESETS[raw.fontPreset] ? raw.fontPreset : 'inter',
    radiusPreset: RADIUS_PRESETS[raw.radiusPreset] ? raw.radiusPreset : 'default',
  };
}

export function deriveThemeTokens(themeInput) {
  const theme = sanitizeTheme(themeInput) || BUILTIN_THEMES[0];
  const c = theme.colors;
  const isLight = theme.mode === 'light';
  const font = FONT_PRESETS[theme.fontPreset] || FONT_PRESETS.inter;
  const rad = RADIUS_PRESETS[theme.radiusPreset] || RADIUS_PRESETS.default;

  // Elevation surfaces
  const bg0 = c.bg;
  const bg1 = isLight ? mixHex(c.bg, c.surface, 0.58) : mixHex(c.bg, c.surface, 0.52);
  const bg2 = c.surface;
  const bg3 = isLight ? mixHex(c.surface, c.text, 0.06) : mixHex(c.surface, c.text, 0.075);
  const bgActive = isLight ? mixHex(c.surface, c.accent, 0.11) : mixHex(c.surface, c.accent, 0.14);
  const bgFocus = isLight ? bg0 : mixHex(c.bg, c.surface, 0.42);
  const bgFocusCard = bg2;
  const bgTicker = isLight ? mixHex(c.bg, c.surface, 0.35) : mixHex(c.bg, c.surface, 0.25);

  // Borders
  const border = c.border;
  const borderStrong = mixHex(c.border, c.text, isLight ? 0.15 : 0.12);
  const borderHover = mixHex(c.border, c.text, isLight ? 0.25 : 0.22);

  // Text hierarchy
  const text1 = c.text;
  const text2 = mixHex(c.text, c.bg, isLight ? 0.28 : 0.30);
  const text3 = mixHex(c.text, c.bg, isLight ? 0.46 : 0.50);
  const text4 = mixHex(c.text, c.bg, isLight ? 0.62 : 0.67);
  const textOnAccent = getLuminance(c.accent) > 0.42 ? '#09090b' : '#ffffff';

  // Semantic warning / live highlights
  const warnBg = isLight ? mixHex(c.surface, c.output, 0.10) : mixHex(c.bg, c.output, 0.11);
  const warnBgHover = isLight ? mixHex(c.surface, c.output, 0.16) : mixHex(c.bg, c.output, 0.17);
  const warnBorder = isLight ? mixHex(c.border, c.output, 0.38) : mixHex(c.border, c.output, 0.32);
  const warnText = isLight ? mixHex(c.output, '#1a1205', 0.28) : mixHex(c.output, '#ffffff', 0.26);

  // Diff colors
  const diffAddBg = hexToRgba(c.ok, isLight ? 0.13 : 0.12);
  const diffAddText = isLight ? mixHex(c.ok, '#052e16', 0.35) : mixHex(c.ok, '#ffffff', 0.42);
  const diffDelBg = hexToRgba(c.err, isLight ? 0.11 : 0.13);
  const diffDelText = isLight ? mixHex(c.err, '#450a0a', 0.30) : mixHex(c.err, '#ffffff', 0.45);
  const diffHunkBg = hexToRgba(c.input, isLight ? 0.11 : 0.09);
  const diffHunkText = c.input;

  // Graph & chart tokens
  const graphDot = isLight ? mixHex(c.bg, c.text, 0.16) : mixHex(c.bg, c.text, 0.13);
  const graphEdge = isLight ? mixHex(c.border, c.text, 0.30) : mixHex(c.border, c.text, 0.22);
  const graphEdgeSubtle = isLight ? mixHex(c.border, c.text, 0.12) : mixHex(c.border, c.text, 0.08);
  const graphNodeBg = isLight ? c.surface : mixHex(c.bg, c.surface, 0.65);
  const graphNodeFocus = isLight ? mixHex(c.surface, c.accent, 0.07) : bg3;
  const hudBg = hexToRgba(bg1, isLight ? 0.94 : 0.92);
  const backdropBg = isLight ? 'rgba(15, 23, 42, 0.28)' : 'rgba(0, 0, 0, 0.58)';

  // Distinct provider colors automatically tuned for light/dark legibility
  const providers = isLight
    ? {
        '--p-antigravity': '#2563eb',
        '--p-claude': '#c25533',
        '--p-codex': '#059669',
        '--p-opencode': '#7c3aed',
        '--p-hermes': '#b45309',
        '--p-universal': '#64748b',
      }
    : {
        '--p-antigravity': '#60a5fa',
        '--p-claude': '#d97757',
        '--p-codex': '#10b981',
        '--p-opencode': '#a78bfa',
        '--p-hermes': '#eab308',
        '--p-universal': '#94a3b8',
      };

  const chevronStroke = encodeURIComponent(text3);
  const selectChevron = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='${chevronStroke}' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`;

  return {
    mode: theme.mode,
    vars: {
      '--bg-0': bg0,
      '--bg-1': bg1,
      '--bg-2': bg2,
      '--bg-3': bg3,
      '--bg-active': bgActive,
      '--bg-focus': bgFocus,
      '--bg-focus-card': bgFocusCard,
      '--bg-ticker': bgTicker,
      '--bg-hud': hudBg,
      '--bg-backdrop': backdropBg,

      '--border': border,
      '--border-strong': borderStrong,
      '--border-hover': borderHover,

      '--text-1': text1,
      '--text-2': text2,
      '--text-3': text3,
      '--text-4': text4,
      '--text-on-accent': textOnAccent,

      '--c-input': c.input,
      '--c-input-area': hexToRgba(c.input, isLight ? 0.14 : 0.12),
      '--c-input-flash': hexToRgba(c.input, isLight ? 0.16 : 0.18),
      '--c-cache': c.cache,
      '--c-output': c.output,
      '--c-ok': c.ok,
      '--c-err': c.err,
      '--c-accent': c.accent,
      '--c-accent-soft': hexToRgba(c.accent, isLight ? 0.12 : 0.16),

      '--warn-bg': warnBg,
      '--warn-bg-hover': warnBgHover,
      '--warn-border': warnBorder,
      '--warn-text': warnText,

      '--diff-add-bg': diffAddBg,
      '--diff-add-text': diffAddText,
      '--diff-del-bg': diffDelBg,
      '--diff-del-text': diffDelText,
      '--diff-hunk-bg': diffHunkBg,
      '--diff-hunk-text': diffHunkText,

      '--graph-dot': graphDot,
      '--graph-edge': graphEdge,
      '--graph-edge-subtle': graphEdgeSubtle,
      '--graph-node-bg': graphNodeBg,
      '--graph-node-focus': graphNodeFocus,

      '--scroll-thumb': borderStrong,
      '--scroll-thumb-hover': borderHover,
      '--select-chevron': selectChevron,

      '--font-sans': font.sans,
      '--font-mono': font.mono,
      '--radius-sm': rad.sm,
      '--radius-md': rad.md,
      '--radius-lg': rad.lg,

      ...providers,
    },
  };
}

export function applyThemeToDocument(themeInput, { persistBootCache = true } = {}) {
  const { mode, vars } = deriveThemeTokens(themeInput);
  const root = document.documentElement;
  root.dataset.themeMode = mode;
  root.style.colorScheme = mode === 'light' ? 'light' : 'dark';
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }

  if (persistBootCache) {
    try {
      localStorage.setItem(THEME_BOOT_KEY, JSON.stringify({ mode, vars }));
    } catch {}
  }

  // Sync native Windows desktop titlebar & splash colors when running inside AgentPulse.exe WebView2
  try {
    window.chrome?.webview?.postMessage({
      type: 'theme_changed',
      mode,
      bg: vars['--bg-0'],
      captionBg: vars['--bg-1'],
      text: vars['--text-1'],
      mutedText: vars['--text-3'],
    });
  } catch {}
}

export function loadLocalThemeStore() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return { activeThemeId: 'zinc-dark', customThemes: [] };
    const parsed = JSON.parse(raw);
    return {
      activeThemeId: typeof parsed?.activeThemeId === 'string' ? parsed.activeThemeId : 'zinc-dark',
      customThemes: Array.isArray(parsed?.customThemes)
        ? parsed.customThemes.map((t) => sanitizeTheme({ ...t, builtIn: false })).filter(Boolean)
        : [],
    };
  } catch {
    return { activeThemeId: 'zinc-dark', customThemes: [] };
  }
}

export function saveLocalThemeStore(store) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(store));
  } catch {}
}

export function findThemeById(id, customThemes = []) {
  return (
    BUILTIN_THEMES.find((t) => t.id === id) ||
    customThemes.find((t) => t.id === id) ||
    BUILTIN_THEMES[0]
  );
}

export function cloneAsCustomTheme(baseTheme, customThemes = []) {
  const base = sanitizeTheme(baseTheme) || BUILTIN_THEMES[0];
  const existingNames = new Set(customThemes.map((t) => t.name.toLowerCase()));
  let candidateName = base.builtIn ? `${base.name} Custom` : `${base.name} Copy`;
  let n = 2;
  while (existingNames.has(candidateName.toLowerCase())) {
    candidateName = `${base.name} ${n++}`;
  }
  return {
    ...base,
    id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name: candidateName,
    builtIn: false,
    colors: { ...base.colors },
  };
}
