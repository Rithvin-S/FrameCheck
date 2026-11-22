/**
 * FrameCheck 2.0 - Theme Service
 * Dual-Palette Theme System (Dark Mode + Light Mode).
 * Manages light, dark, and system themes, OS preference detection,
 * DOM attribute application, 12-color dual-palette CSS generation, and persistence.
 */

export const THEMES = Object.freeze({
  LIGHT: 'light',
  DARK: 'dark',
  SYSTEM: 'system',
});

const THEME_STORAGE_KEY_PREFIX = 'fc_theme_preference_';
const GLOBAL_THEME_STORAGE_KEY = 'fc_appearance_mode';
const DYNAMIC_STYLESHEET_ID = 'fc-global-theme-stylesheet';

/**
 * Converts a 6-character hex color to { r, g, b }.
 */
export function hexToRgb(hex) {
  if (!hex || typeof hex !== 'string') return { r: 30, g: 30, b: 30 };
  const cleaned = hex.replace('#', '').trim();
  if (cleaned.length !== 6) return { r: 30, g: 30, b: 30 };
  return {
    r: parseInt(cleaned.substring(0, 2), 16),
    g: parseInt(cleaned.substring(2, 4), 16),
    b: parseInt(cleaned.substring(4, 6), 16),
  };
}

/**
 * Converts a hex color into an rgba(...) CSS string with custom alpha.
 */
export function hexToRgba(hex, alpha = 1) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Resolves whether the current appearance preference should render dark or light.
 * If 'system', evaluates the OS window.matchMedia query.
 * @param {string} theme
 * @returns {'dark' | 'light'}
 */
export function resolveTheme(theme = THEMES.SYSTEM) {
  if (theme === THEMES.DARK) return THEMES.DARK;
  if (theme === THEMES.LIGHT) return THEMES.LIGHT;

  if (typeof window !== 'undefined' && window.matchMedia) {
    try {
      const isOsDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      return isOsDark ? THEMES.DARK : THEMES.LIGHT;
    } catch {
      return THEMES.DARK;
    }
  }

  return THEMES.DARK;
}

/**
 * Generates mode-specific CSS variable rules and selector bindings.
 */
function generateModeCSS(mode, palette) {
  const isDark = mode === 'dark';
  const {
    background = isDark ? '#1E1E1E' : '#FFFFFF',
    primary = '#0D99FF',
    secondary = isDark ? '#2C2C2C' : '#F0F0F0',
    accent = '#9747FF',
    accentSecondary = '#14AE5C',
    foreground = isDark ? '#F5F5F5' : '#242424',
  } = palette;

  const selector = `[data-theme='${mode}'], :root.${mode}-theme, body.${mode}-theme`;

  // Calculated surfaces and text
  const surfaceBg = secondary;
  const cardBg = isDark ? secondary : '#FFFFFF';
  const inputBg = isDark ? hexToRgba(background, 0.88) : '#FFFFFF';
  const tableHeaderBg = isDark ? hexToRgba(background, 0.95) : hexToRgba(secondary, 0.85);
  const borderCol = isDark ? hexToRgba(foreground, 0.16) : hexToRgba(foreground, 0.14);
  const borderSubtleCol = isDark ? hexToRgba(foreground, 0.1) : hexToRgba(foreground, 0.08);
  const textMuted = isDark ? hexToRgba(foreground, 0.62) : hexToRgba(foreground, 0.58);
  const textSecondary = isDark ? hexToRgba(foreground, 0.82) : hexToRgba(foreground, 0.78);
  const overlayBg = isDark ? hexToRgba(background, 0.85) : 'rgba(15, 23, 42, 0.45)';

  return `
/* FrameCheck 2.0 - ${mode.toUpperCase()} MODE VARIABLES */
${selector} {
  color-scheme: ${mode};
  --fc-color-bg: ${background};
  --fc-color-primary: ${primary};
  --fc-color-secondary: ${secondary};
  --fc-color-accent: ${accent};
  --fc-color-accent-secondary: ${accentSecondary};
  --fc-color-foreground: ${foreground};

  /* Palette Variable Aliases */
  --fc-color-midnight-plum: ${background};
  --fc-color-muted-plum: ${secondary};
  --fc-color-dusty-burgundy: ${primary};
  --fc-color-muted-orchid: ${accent};
  --fc-color-dusty-peach: ${accent};
  --fc-color-dusty-rose: ${accentSecondary};

  /* Surfaces & Backgrounds */
  --fc-bg-app: ${background};
  --fc-bg-canvas: ${background};
  --fc-bg-surface: ${surfaceBg};
  --fc-bg-elevated: ${cardBg};
  --fc-bg-muted: ${hexToRgba(secondary, 0.88)};
  --fc-bg-subtle: ${hexToRgba(secondary, 0.55)};
  --fc-bg-input: ${inputBg};
  --fc-bg-hover: ${hexToRgba(primary, 0.16)};
  --fc-bg-active: ${hexToRgba(primary, 0.28)};

  /* Borders */
  --fc-border: ${borderCol};
  --fc-border-subtle: ${borderSubtleCol};
  --fc-border-strong: ${hexToRgba(accent, 0.45)};
  --fc-border-hover: ${accent};
  --fc-border-focus: ${accent};

  /* Typography */
  --fc-text-primary: ${foreground};
  --fc-text-secondary: ${textSecondary};
  --fc-text-muted: ${textMuted};
  --fc-text-tertiary: ${hexToRgba(foreground, 0.42)};
  --fc-text-inverse: ${background};

  /* Primary Interactive / Action */
  --fc-primary: ${primary};
  --fc-primary-hover: ${accent};
  --fc-primary-active: ${secondary};
  --fc-primary-soft: ${hexToRgba(primary, 0.18)};
  --fc-primary-subtle: ${hexToRgba(primary, 0.1)};
  --fc-primary-border: ${hexToRgba(primary, 0.5)};
  --fc-primary-text: #ffffff;

  /* Accent / Highlights / Focus */
  --fc-accent: ${accent};
  --fc-accent-hover: ${accent};
  --fc-accent-active: ${secondary};
  --fc-accent-soft: ${hexToRgba(accent, 0.2)};
  --fc-accent-subtle: ${hexToRgba(accent, 0.1)};
  --fc-accent-border: ${hexToRgba(accent, 0.5)};
  --fc-accent-text: #ffffff;

  /* Secondary Accent / Badges */
  --fc-badge-bg: ${hexToRgba(accentSecondary, 0.18)};
  --fc-badge-border: ${hexToRgba(accentSecondary, 0.45)};
  --fc-badge-text: ${isDark ? foreground : primary};
}

/* ==========================================================================
   Component Surface Selectors for [data-theme='${mode}']
   ========================================================================== */

/* Base Viewports & Stages */
[data-theme='${mode}'] body,
[data-theme='${mode}'] #root,
[data-theme='${mode}'] .fc-app-shell,
[data-theme='${mode}'] .fc-page-main,
[data-theme='${mode}'] .fc-auth-main,
[data-theme='${mode}'] .fc-dashboard,
[data-theme='${mode}'] .fc-batch-overview-page,
[data-theme='${mode}'] .fc-batch-detail-page,
[data-theme='${mode}'] .fc-analytics-page,
[data-theme='${mode}'] .fc-admin-page,
[data-theme='${mode}'] .fc-create-batch-page,
[data-theme='${mode}'] .fc-review-workspace,
[data-theme='${mode}'] .fc-workspace-body,
[data-theme='${mode}'] .fc-canvas-container,
[data-theme='${mode}'] .fc-workspace-canvas-area,
[data-theme='${mode}'] .fc-canvas-area,
[data-theme='${mode}'] .fc-image-preview-wrapper,
[data-theme='${mode}'] .fc-preview-workspace,
[data-theme='${mode}'] .fc-cmp-slider-container,
[data-theme='${mode}'] .fc-cmp-slider-frame,
[data-theme='${mode}'] .fc-whiteboard-page,
[data-theme='${mode}'] .fc-whiteboard-canvas-viewport,
[data-theme='${mode}'] .fc-uiv-container,
[data-theme='${mode}'] .fc-cmp-stage,
[data-theme='${mode}'] .fc-ram-stage-viewport,
[data-theme='${mode}'] .fc-call-grid-area,
[data-theme='${mode}'] .fc-templates-list-pane {
  background-color: ${background} !important;
  color: ${foreground} !important;
}

/* Header & Main Navigation */
[data-theme='${mode}'] .fc-header,
[data-theme='${mode}'] .fc-review-header,
[data-theme='${mode}'] .fc-whiteboard-header,
[data-theme='${mode}'] .fc-uiv-header,
[data-theme='${mode}'] .fc-cmp-header,
[data-theme='${mode}'] .fc-call-modal-header {
  background-color: ${surfaceBg} !important;
  border-bottom-color: ${borderCol} !important;
  color: ${foreground} !important;
}

/* Toolbars, Rails, Panels & Sidebars */
[data-theme='${mode}'] .fc-figma-toolbar-container,
[data-theme='${mode}'] .fc-figma-tool-rail,
[data-theme='${mode}'] .fc-review-sidebar,
[data-theme='${mode}'] .fc-preview-toolbar,
[data-theme='${mode}'] .fc-image-action-bar,
[data-theme='${mode}'] .fc-whiteboard-toolbar,
[data-theme='${mode}'] .fc-uiv-references-sidebar,
[data-theme='${mode}'] .fc-thumbnails-panel,
[data-theme='${mode}'] .fc-ann-toolbar,
[data-theme='${mode}'] .fc-ann-tool-group,
[data-theme='${mode}'] .fc-ann-zoom-group,
[data-theme='${mode}'] .fc-wb-collaborators-bar,
[data-theme='${mode}'] .fc-wb-zoom-controls,
[data-theme='${mode}'] .fc-review-tool-rail,
[data-theme='${mode}'] .fc-review-settings-panel,
[data-theme='${mode}'] .fc-annotation-toolbar-container,
[data-theme='${mode}'] .fc-canvas-action-bar {
  background-color: ${surfaceBg} !important;
  border-color: ${borderCol} !important;
  color: ${foreground} !important;
}

/* Cards & Modals */
[data-theme='${mode}'] .fc-card,
[data-theme='${mode}'] .fc-batch-card,
[data-theme='${mode}'] .fc-stat-card,
[data-theme='${mode}'] .fc-section-card,
[data-theme='${mode}'] .fc-batch-panel,
[data-theme='${mode}'] .fc-table-panel,
[data-theme='${mode}'] .fc-create-card,
[data-theme='${mode}'] .fc-summary-card,
[data-theme='${mode}'] .fc-auth-card,
[data-theme='${mode}'] .fc-batch-header-card,
[data-theme='${mode}'] .fc-analytics-card,
[data-theme='${mode}'] .fc-chart-container,
[data-theme='${mode}'] .fc-notification-panel,
[data-theme='${mode}'] .fc-shortcuts-modal,
[data-theme='${mode}'] .fc-templates-modal,
[data-theme='${mode}'] .fc-preferences-modal,
[data-theme='${mode}'] .fc-layer-modal,
[data-theme='${mode}'] .fc-props-modal,
[data-theme='${mode}'] .fc-ref-comparison-modal,
[data-theme='${mode}'] .fc-export-modal,
[data-theme='${mode}'] .fc-onboarding-modal,
[data-theme='${mode}'] .fc-call-modal-container,
[data-theme='${mode}'] .fc-rim-card,
[data-theme='${mode}'] .fc-ram-card,
[data-theme='${mode}'] .fc-vhm-card,
[data-theme='${mode}'] .fc-collab-popover,
[data-theme='${mode}'] .fc-layout-popover,
[data-theme='${mode}'] .fc-style-popover,
[data-theme='${mode}'] .fc-tb-dropdown-menu,
[data-theme='${mode}'] .fc-layout-dropdown,
[data-theme='${mode}'] .fc-dropdown-menu,
[data-theme='${mode}'] .fc-user-menu-dropdown,
[data-theme='${mode}'] .fc-shortcuts-popover,
[data-theme='${mode}'] .fc-templates-popover,
[data-theme='${mode}'] .fc-call-tile,
[data-theme='${mode}'] .fc-cmp-pane,
[data-theme='${mode}'] .fc-templates-preview-pane,
[data-theme='${mode}'] .fc-templates-form-pane,
[data-theme='${mode}'] .fc-ram-sbs-pane,
[data-theme='${mode}'] .fc-uiv-thumb-card {
  background-color: ${cardBg} !important;
  border-color: ${borderCol} !important;
  color: ${foreground} !important;
}

/* Subtle Cards & Nested Items */
[data-theme='${mode}'] .fc-comment-card,
[data-theme='${mode}'] .fc-activity-item,
[data-theme='${mode}'] .fc-discussion-message,
[data-theme='${mode}'] .fc-thumbnail-card,
[data-theme='${mode}'] .fc-template-card,
[data-theme='${mode}'] .fc-radio-card,
[data-theme='${mode}'] .fc-shortcut-kbd,
[data-theme='${mode}'] .fc-layer-row,
[data-theme='${mode}'] .fc-export-info-card,
[data-theme='${mode}'] .fc-cmp-floating-label,
[data-theme='${mode}'] .fc-cmp-slider-controls,
[data-theme='${mode}'] .fc-cmp-slider-presets,
[data-theme='${mode}'] .fc-template-props-grid,
[data-theme='${mode}'] .fc-template-visual-preview,
[data-theme='${mode}'] .fc-notification-item {
  background-color: ${hexToRgba(secondary, isDark ? 0.55 : 0.45)} !important;
  border-color: ${borderSubtleCol} !important;
  color: ${foreground} !important;
}

/* Item Hover States */
[data-theme='${mode}'] .fc-comment-card:hover,
[data-theme='${mode}'] .fc-thumbnail-card:hover,
[data-theme='${mode}'] .fc-template-card:hover,
[data-theme='${mode}'] .fc-layer-row:hover,
[data-theme='${mode}'] .fc-batch-card:hover,
[data-theme='${mode}'] .fc-notification-item:hover,
[data-theme='${mode}'] .fc-tb-dropdown-item:hover,
[data-theme='${mode}'] .fc-menu-item:hover,
[data-theme='${mode}'] .fc-radio-card:hover {
  border-color: ${accent} !important;
}

/* Item Selected States */
[data-theme='${mode}'] .fc-comment-card.is-selected,
[data-theme='${mode}'] .fc-thumbnail-card.is-active,
[data-theme='${mode}'] .fc-template-card.is-selected,
[data-theme='${mode}'] .fc-radio-card.is-selected,
[data-theme='${mode}'] .fc-card.is-selected {
  background-color: ${hexToRgba(primary, 0.18)} !important;
  border-color: ${primary} !important;
}

/* Table Headers */
[data-theme='${mode}'] .fc-batch-table th,
[data-theme='${mode}'] .fc-batches-table th,
[data-theme='${mode}'] .fc-users-table th,
[data-theme='${mode}'] .fc-shortcuts-table th,
[data-theme='${mode}'] table th {
  background-color: ${tableHeaderBg} !important;
  color: ${foreground} !important;
  border-color: ${borderCol} !important;
}

/* Table Rows & Cells */
[data-theme='${mode}'] .fc-batch-table td,
[data-theme='${mode}'] .fc-batches-table td,
[data-theme='${mode}'] .fc-users-table td,
[data-theme='${mode}'] .fc-shortcuts-table td,
[data-theme='${mode}'] table td {
  border-color: ${borderSubtleCol} !important;
  color: ${foreground} !important;
}

[data-theme='${mode}'] .fc-batch-table tr:hover,
[data-theme='${mode}'] .fc-batches-table tr:hover,
[data-theme='${mode}'] .fc-users-table tr:hover,
[data-theme='${mode}'] .fc-shortcuts-table tr:hover,
[data-theme='${mode}'] table tbody tr:hover {
  background-color: ${hexToRgba(primary, 0.12)} !important;
}

/* Primary Action Buttons */
[data-theme='${mode}'] .fc-btn-primary,
[data-theme='${mode}'] .fc-export-submit-btn,
[data-theme='${mode}'] .fc-submit-btn,
[data-theme='${mode}'] .fc-btn-create,
[data-theme='${mode}'] button.fc-btn-primary {
  background-color: ${primary} !important;
  border-color: ${primary} !important;
  color: #ffffff !important;
}

[data-theme='${mode}'] .fc-btn-primary:hover:not(:disabled),
[data-theme='${mode}'] .fc-export-submit-btn:hover:not(:disabled),
[data-theme='${mode}'] .fc-submit-btn:hover:not(:disabled),
[data-theme='${mode}'] .fc-btn-create:hover:not(:disabled) {
  background-color: ${accent} !important;
  border-color: ${accent} !important;
  color: #ffffff !important;
}

/* Active Tools & Selected Controls */
[data-theme='${mode}'] .fc-tool-button.is-active,
[data-theme='${mode}'] .fc-tool-btn.active,
[data-theme='${mode}'] .fc-wb-tool-btn.active,
[data-theme='${mode}'] .fc-uiv-thumb-selected,
[data-theme='${mode}'] .fc-ann-mode-btn-active,
[data-theme='${mode}'] .fc-figma-rail-btn.fc-figma-rail-btn-active,
[data-theme='${mode}'] .fc-nav-link.fc-nav-link-active,
[data-theme='${mode}'] .fc-sidebar-tab-btn.is-active,
[data-theme='${mode}'] .fc-batch-tab-btn.is-active,
[data-theme='${mode}'] .fc-templates-tab-btn.is-active {
  background-color: ${primary} !important;
  border-color: ${accent} !important;
  color: #ffffff !important;
}

/* Secondary Buttons & Interactive Pills */
[data-theme='${mode}'] .fc-btn-secondary,
[data-theme='${mode}'] .fc-btn-outline,
[data-theme='${mode}'] .fc-btn-ghost,
[data-theme='${mode}'] .fc-btn-subtle,
[data-theme='${mode}'] .fc-uiv-banner-btn,
[data-theme='${mode}'] .fc-uiv-back-btn,
[data-theme='${mode}'] .fc-cmp-back-btn {
  background-color: ${hexToRgba(accentSecondary, 0.16)} !important;
  border-color: ${hexToRgba(accentSecondary, 0.5)} !important;
  color: ${foreground} !important;
}

[data-theme='${mode}'] .fc-btn-secondary:hover:not(:disabled),
[data-theme='${mode}'] .fc-btn-outline:hover:not(:disabled),
[data-theme='${mode}'] .fc-uiv-banner-btn:hover,
[data-theme='${mode}'] .fc-uiv-back-btn:hover,
[data-theme='${mode}'] .fc-cmp-back-btn:hover {
  background-color: ${accentSecondary} !important;
  border-color: ${accentSecondary} !important;
  color: #ffffff !important;
}

/* Badges & Tags */
[data-theme='${mode}'] .fc-badge,
[data-theme='${mode}'] .fc-shortcuts-category-tag,
[data-theme='${mode}'] .fc-template-builtin-tag,
[data-theme='${mode}'] .fc-template-custom-tag,
[data-theme='${mode}'] .fc-export-version-badge,
[data-theme='${mode}'] .fc-role-badge,
[data-theme='${mode}'] .fc-batch-status-pill {
  background-color: ${hexToRgba(accentSecondary, 0.18)} !important;
  border-color: ${hexToRgba(accentSecondary, 0.4)} !important;
  color: ${foreground} !important;
}

/* Form Inputs */
[data-theme='${mode}'] input[type='text'],
[data-theme='${mode}'] input[type='email'],
[data-theme='${mode}'] input[type='password'],
[data-theme='${mode}'] input[type='search'],
[data-theme='${mode}'] input[type='number'],
[data-theme='${mode}'] input[type='url'],
[data-theme='${mode}'] input:not([type]),
[data-theme='${mode}'] select,
[data-theme='${mode}'] textarea,
[data-theme='${mode}'] .fc-input,
[data-theme='${mode}'] .fc-select,
[data-theme='${mode}'] .fc-select-input,
[data-theme='${mode}'] .fc-templates-input,
[data-theme='${mode}'] .fc-templates-select,
[data-theme='${mode}'] .fc-templates-textarea,
[data-theme='${mode}'] .fc-shortcuts-search-input,
[data-theme='${mode}'] .fc-comment-input,
[data-theme='${mode}'] .fc-discussion-textarea {
  background-color: ${inputBg} !important;
  border-color: ${borderCol} !important;
  color: ${foreground} !important;
}

[data-theme='${mode}'] input:focus,
[data-theme='${mode}'] select:focus,
[data-theme='${mode}'] textarea:focus,
[data-theme='${mode}'] .fc-input:focus,
[data-theme='${mode}'] .fc-select:focus,
[data-theme='${mode}'] .fc-select-input:focus {
  border-color: ${accent} !important;
  box-shadow: 0 0 0 2px ${hexToRgba(accent, 0.35)} !important;
  outline: none !important;
}

/* Typography */
[data-theme='${mode}'] h1,
[data-theme='${mode}'] h2,
[data-theme='${mode}'] h3,
[data-theme='${mode}'] h4,
[data-theme='${mode}'] h5,
[data-theme='${mode}'] h6,
[data-theme='${mode}'] .fc-page-title,
[data-theme='${mode}'] .fc-auth-title,
[data-theme='${mode}'] .fc-batch-heading,
[data-theme='${mode}'] .fc-stat-value,
[data-theme='${mode}'] label {
  color: ${foreground} !important;
}

[data-theme='${mode}'] .fc-page-subtitle,
[data-theme='${mode}'] .fc-auth-subtitle,
[data-theme='${mode}'] .fc-stat-label,
[data-theme='${mode}'] .fc-text-secondary,
[data-theme='${mode}'] .fc-nav-link {
  color: ${textSecondary} !important;
}

[data-theme='${mode}'] .fc-text-muted,
[data-theme='${mode}'] .fc-field-hint {
  color: ${textMuted} !important;
}

[data-theme='${mode}'] a:hover,
[data-theme='${mode}'] .fc-nav-link:hover {
  color: ${accent} !important;
}

/* Modal Backdrops & Overlays */
[data-theme='${mode}'] .fc-modal-overlay,
[data-theme='${mode}'] .fc-call-modal-overlay:not(.fc-call-overlay-floating),
[data-theme='${mode}'] .fc-rim-overlay,
[data-theme='${mode}'] .fc-ram-overlay,
[data-theme='${mode}'] .fc-vhm-overlay {
  background-color: ${overlayBg} !important;
}

/* Scrollbars */
[data-theme='${mode}'] ::-webkit-scrollbar-track {
  background: ${background} !important;
}
[data-theme='${mode}'] ::-webkit-scrollbar-thumb {
  background: ${hexToRgba(secondary, 0.9)} !important;
}
[data-theme='${mode}'] ::-webkit-scrollbar-thumb:hover {
  background: ${accent} !important;
}
`;
}

/**
 * Generates application-wide dynamic CSS rules for both Dark and Light palettes.
 *
 * @param {any} themeOrPalette
 * @param {'dark' | 'light'} activeMode
 * @returns {string} CSS rule text
 */
export function generateGlobalThemeCSS(themeOrPalette, activeMode = 'dark') {
  if (!themeOrPalette) return '';

  const darkPalette = themeOrPalette.dark || themeOrPalette;
  const lightPalette = themeOrPalette.light || {
    background: '#FFFFFF',
    primary: darkPalette.primary || '#0D99FF',
    secondary: '#F0F0F0',
    accent: darkPalette.accent || '#9747FF',
    accentSecondary: darkPalette.accentSecondary || '#14AE5C',
    foreground: '#242424',
  };

  const activePalette = activeMode === 'light' ? lightPalette : darkPalette;

  return `
/* ==========================================================================
   FrameCheck 2.0 - Dynamic Dual-Palette Global Stylesheet
   Active Appearance Mode: ${activeMode.toUpperCase()}
   ========================================================================== */

:root,
html,
body {
  --fc-color-bg: ${activePalette.background};
  --fc-color-primary: ${activePalette.primary};
  --fc-color-secondary: ${activePalette.secondary};
  --fc-color-accent: ${activePalette.accent};
  --fc-color-accent-secondary: ${activePalette.accentSecondary};
  --fc-color-foreground: ${activePalette.foreground};
  --fc-bg-app: ${activePalette.background};
  --fc-bg-canvas: ${activePalette.background};
  --fc-bg-surface: ${activePalette.secondary};
  --fc-primary: ${activePalette.primary};
  --fc-accent: ${activePalette.accent};
  --fc-text-primary: ${activePalette.foreground};
}

${generateModeCSS('dark', darkPalette)}
${generateModeCSS('light', lightPalette)}
`;
}

/**
 * Injects or updates the dynamic theme style element in document.head
 * and binds CSS custom properties on document.documentElement.style.
 *
 * @param {any} colorsOrTheme
 * @param {'dark' | 'light'} mode
 */
export function applyGlobalThemeToDOM(colorsOrTheme, mode = 'dark') {
  if (typeof document === 'undefined' || !colorsOrTheme) return;

  const resolvedMode = mode === 'light' ? 'light' : 'dark';
  const root = document.documentElement;
  const body = document.body;

  // Set DOM theme indicators
  root.setAttribute('data-theme', resolvedMode);
  root.classList.remove('dark-theme', 'light-theme');
  root.classList.add(`${resolvedMode}-theme`);
  root.style.colorScheme = resolvedMode;

  if (body) {
    body.setAttribute('data-theme', resolvedMode);
    body.classList.remove('dark-theme', 'light-theme');
    body.classList.add(`${resolvedMode}-theme`);
  }

  // Inject or update stylesheet in head
  const css = generateGlobalThemeCSS(colorsOrTheme, resolvedMode);
  let styleEl = document.getElementById(DYNAMIC_STYLESHEET_ID);

  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = DYNAMIC_STYLESHEET_ID;
    document.head.appendChild(styleEl);
  }

  styleEl.textContent = css;

  // Resolve palette for current mode and bind custom properties inline
  const dark = colorsOrTheme.dark || colorsOrTheme;
  const light = colorsOrTheme.light || {
    background: '#FFFFFF',
    primary: dark.primary || '#0D99FF',
    secondary: '#F0F0F0',
    accent: dark.accent || '#9747FF',
    accentSecondary: dark.accentSecondary || '#14AE5C',
    foreground: '#242424',
  };
  const activePalette = resolvedMode === 'light' ? light : dark;

  const props = {
    '--fc-color-bg': activePalette.background,
    '--fc-color-primary': activePalette.primary,
    '--fc-color-secondary': activePalette.secondary,
    '--fc-color-accent': activePalette.accent,
    '--fc-color-accent-secondary': activePalette.accentSecondary,
    '--fc-color-foreground': activePalette.foreground,
    '--fc-bg-app': activePalette.background,
    '--fc-bg-canvas': activePalette.background,
    '--fc-bg-surface': activePalette.secondary,
    '--fc-primary': activePalette.primary,
    '--fc-accent': activePalette.accent,
    '--fc-text-primary': activePalette.foreground,
  };

  for (const [key, val] of Object.entries(props)) {
    root.style.setProperty(key, val);
    if (body) {
      body.style.setProperty(key, val);
    }
  }
}

/**
 * Retrieves the stored appearance preference (light/dark/system).
 */
export function getStoredTheme(userId = 'guest') {
  if (typeof window === 'undefined' || !window.localStorage) {
    return THEMES.SYSTEM;
  }

  try {
    const userKey = `${THEME_STORAGE_KEY_PREFIX}${userId || 'guest'}`;
    const userStored = window.localStorage.getItem(userKey);
    if (userStored && Object.values(THEMES).includes(userStored)) {
      return userStored;
    }

    const globalStored = window.localStorage.getItem(GLOBAL_THEME_STORAGE_KEY);
    if (globalStored && Object.values(THEMES).includes(globalStored)) {
      return globalStored;
    }
  } catch (err) {
    console.warn('[themeService] Failed reading stored appearance mode:', err);
  }

  return THEMES.SYSTEM;
}

/**
 * Persists a user's appearance mode preference (light/dark/system).
 */
export function saveStoredTheme(userId = 'guest', theme = THEMES.SYSTEM) {
  if (typeof window === 'undefined' || !window.localStorage) return false;

  try {
    const userKey = `${THEME_STORAGE_KEY_PREFIX}${userId || 'guest'}`;
    window.localStorage.setItem(userKey, theme);
    window.localStorage.setItem(GLOBAL_THEME_STORAGE_KEY, theme);
    return true;
  } catch (err) {
    console.error('[themeService] Failed saving appearance mode:', err);
    return false;
  }
}

/**
 * Subscribes to OS color scheme changes when theme is set to 'system'.
 */
export function setupSystemThemeListener(onSystemChange) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};

  try {
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e) => {
      onSystemChange(e.matches ? THEMES.DARK : THEMES.LIGHT);
    };

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(handler);
      return () => mql.removeListener(handler);
    }
  } catch (err) {
    console.warn('[themeService] Could not attach OS theme listener:', err);
  }

  return () => {};
}
