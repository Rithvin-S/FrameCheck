import { supabase } from './supabaseClient.js';

/**
 * Authoritative default dual palettes specified for FrameCheck 2.0 (Indigo & Slate SaaS).
 * Dark Mode: Deep slate canvas, clean elevated panels, Indigo primary, Teal secondary collaboration accent.
 * Light Mode: Soft Off-White (#F8FAFC) canvas, crisp White (#FFFFFF) cards/panels, Indigo (#4F46E5) primary, Dark Indigo (#4338CA) hover, Teal (#0D9488) secondary.
 */
export const DEFAULT_THEME_PALETTES = Object.freeze({
  dark: Object.freeze({
    background: '#0F111A',
    primary: '#6366F1',
    secondary: '#161925',
    accent: '#4F46E5',
    accentSecondary: '#10B981',
    foreground: '#F8FAFC',
  }),
  light: Object.freeze({
    background: '#F8FAFC',
    primary: '#4F46E5',
    secondary: '#FFFFFF',
    accent: '#4338CA',
    accentSecondary: '#0D9488',
    foreground: '#0F172A',
  }),
});

/**
 * Backward compatibility alias for single-palette consumers.
 */
export const DEFAULT_THEME_PALETTE = DEFAULT_THEME_PALETTES.light;

/**
 * Built-in curated presets for rapid Administrator customization.
 * Each preset defines 12 configurable colors (6 Dark + 6 Light).
 */
export const PRESET_THEMES = Object.freeze([
  {
    id: 'preset-figma',
    name: 'FrameCheck Modern (Indigo SaaS Default)',
    colors: {
      dark: { ...DEFAULT_THEME_PALETTES.dark },
      light: { ...DEFAULT_THEME_PALETTES.light },
      ...DEFAULT_THEME_PALETTES.light,
    },
    is_default: true,
  },
  {
    id: 'preset-plum',
    name: 'Deep Midnight Plum',
    colors: {
      dark: {
        background: '#0C0420',
        primary: '#7B4664',
        secondary: '#5D3C64',
        accent: '#D39180',
        accentSecondary: '#BA6E8F',
        foreground: '#FCF9FB',
      },
      light: {
        background: '#FAF6F9',
        primary: '#7B4664',
        secondary: '#EFE5EC',
        accent: '#BA6E8F',
        accentSecondary: '#D39180',
        foreground: '#22081E',
      },
      background: '#0C0420',
      primary: '#7B4664',
      secondary: '#5D3C64',
      accent: '#D39180',
      accentSecondary: '#BA6E8F',
      foreground: '#FCF9FB',
    },
    is_default: false,
  },
  {
    id: 'preset-slate',
    name: 'Classic Slate / Modern Blue',
    colors: {
      dark: {
        background: '#0F172A',
        primary: '#2563EB',
        secondary: '#1E293B',
        accent: '#38BDF8',
        accentSecondary: '#60A5FA',
        foreground: '#F8FAFC',
      },
      light: {
        background: '#F8FAFC',
        primary: '#2563EB',
        secondary: '#E2E8F0',
        accent: '#0284C7',
        accentSecondary: '#3B82F6',
        foreground: '#0F172A',
      },
      background: '#0F172A',
      primary: '#2563EB',
      secondary: '#1E293B',
      accent: '#38BDF8',
      accentSecondary: '#60A5FA',
      foreground: '#F8FAFC',
    },
    is_default: false,
  },
  {
    id: 'preset-sunset',
    name: 'Obsidian Sunset / Terracotta',
    colors: {
      dark: {
        background: '#120D1C',
        primary: '#8B263E',
        secondary: '#3B1E34',
        accent: '#E07A5F',
        accentSecondary: '#F4A261',
        foreground: '#F9F7F3',
      },
      light: {
        background: '#FCF9F5',
        primary: '#8B263E',
        secondary: '#F2E9DE',
        accent: '#C85A32',
        accentSecondary: '#D97706',
        foreground: '#231518',
      },
      background: '#120D1C',
      primary: '#8B263E',
      secondary: '#3B1E34',
      accent: '#E07A5F',
      accentSecondary: '#F4A261',
      foreground: '#F9F7F3',
    },
    is_default: false,
  },
]);

export const COLOR_ROLES = Object.freeze([
  {
    key: 'background',
    label: 'Background',
    intendedRole: 'Canvas workspace stages, viewports and deepest base surfaces',
  },
  {
    key: 'primary',
    label: 'Primary',
    intendedRole: 'Primary interactive buttons, key actions and active tool states',
  },
  {
    key: 'secondary',
    label: 'Secondary',
    intendedRole: 'Secondary panels, headers, toolbars, sidebars and cards',
  },
  {
    key: 'accent',
    label: 'Accent',
    intendedRole: 'Primary highlights, focus rings, attention pulses and active indicators',
  },
  {
    key: 'accentSecondary',
    label: 'Accent Secondary',
    intendedRole: 'Secondary highlights, badges, category tags and supporting elements',
  },
  {
    key: 'foreground',
    label: 'Foreground',
    intendedRole: 'High-contrast typography, text content and subtle structural dividers',
  },
]);

const LOCAL_STORAGE_ACTIVE_THEME_KEY = 'fc_active_global_theme';
const LOCAL_STORAGE_SAVED_THEMES_KEY = 'fc_saved_themes';

/**
 * Validates whether a value is a strict 6-character hexadecimal color string.
 * @param {string} hex
 * @returns {boolean}
 */
export function isValidHexColor(hex) {
  if (typeof hex !== 'string') return false;
  return /^#[0-9A-Fa-f]{6}$/.test(hex.trim());
}

/**
 * Normalizes input text into a valid #RRGGBB uppercase format if possible.
 * @param {string} input
 * @returns {string}
 */
export function normalizeHexColor(input) {
  if (!input) return '#000000';
  let cleaned = input.trim();
  if (!cleaned.startsWith('#')) {
    cleaned = '#' + cleaned;
  }
  return cleaned.toUpperCase().slice(0, 7);
}

/**
 * Validates an individual 6-color palette.
 * @param {Record<string, string>} palette
 * @param {string} label
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateSinglePalette(palette, label = 'Palette') {
  if (!palette || typeof palette !== 'object') {
    return { valid: false, error: `${label} configuration object is required.` };
  }

  const requiredKeys = [
    'background',
    'primary',
    'secondary',
    'accent',
    'accentSecondary',
    'foreground',
  ];

  for (const key of requiredKeys) {
    const val = palette[key];
    if (!val || !isValidHexColor(val)) {
      return {
        valid: false,
        error: `${label}: Color '${key}' must be a valid 6-character HEX code (e.g., #0D99FF). Received: ${val || 'empty'}`,
      };
    }
  }

  return { valid: true };
}

/**
 * Validates theme colors. Supports both dual palette { dark, light } structure
 * and flat 6-color object for backward compatibility.
 * @param {any} colors
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateThemeColors(colors) {
  if (!colors || typeof colors !== 'object') {
    return { valid: false, error: 'Color configuration object is required.' };
  }

  // Dual-palette configuration
  if (colors.dark || colors.light) {
    if (colors.dark) {
      const darkValidation = validateSinglePalette(colors.dark, 'Dark Palette');
      if (!darkValidation.valid) return darkValidation;
    } else {
      return { valid: false, error: 'Dark Mode Palette is required.' };
    }

    if (colors.light) {
      const lightValidation = validateSinglePalette(colors.light, 'Light Palette');
      if (!lightValidation.valid) return lightValidation;
    } else {
      return { valid: false, error: 'Light Mode Palette is required.' };
    }

    return { valid: true };
  }

  // Flat single palette (backward compatibility)
  return validateSinglePalette(colors, 'Color Palette');
}

// ============================================================================
// Accessibility & WCAG Contrast Ratio Calculation
// ============================================================================

/**
 * Calculates WCAG 2.1 relative luminance for a given hex color.
 * @param {string} hex
 * @returns {number} Luminance between 0 and 1
 */
export function calculateLuminance(hex) {
  if (!isValidHexColor(hex)) return 0;
  const cleaned = hex.replace('#', '');
  const r = parseInt(cleaned.substring(0, 2), 16) / 255;
  const g = parseInt(cleaned.substring(2, 4), 16) / 255;
  const b = parseInt(cleaned.substring(4, 6), 16) / 255;

  const toLinear = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Calculates WCAG 2.1 contrast ratio between two hex colors.
 * @param {string} hex1
 * @param {string} hex2
 * @returns {number} Ratio between 1 and 21
 */
export function calculateContrastRatio(hex1, hex2) {
  const l1 = calculateLuminance(hex1);
  const l2 = calculateLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

/**
 * Evaluates WCAG accessibility rating for a contrast ratio.
 * @param {number} ratio
 * @returns {{ rating: 'AAA' | 'AA' | 'AA Large' | 'Fail', passesNormalText: boolean, passesLargeText: boolean }}
 */
export function getContrastRating(ratio) {
  if (ratio >= 7.0) {
    return { rating: 'AAA', passesNormalText: true, passesLargeText: true };
  }
  if (ratio >= 4.5) {
    return { rating: 'AA', passesNormalText: true, passesLargeText: true };
  }
  if (ratio >= 3.0) {
    return { rating: 'AA Large', passesNormalText: false, passesLargeText: true };
  }
  return { rating: 'Fail', passesNormalText: false, passesLargeText: false };
}

/**
 * Detects whether an error was caused by Supabase Row-Level Security (RLS) or authorization failure.
 */
export function isAuthOrRlsError(err) {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  const code = String(err.code || '');
  return (
    code === '42501' ||
    msg.includes('row-level security') ||
    msg.includes('access denied') ||
    msg.includes('permission denied') ||
    msg.includes('unauthorized') ||
    msg.includes('administrator privileges are required')
  );
}

/**
 * Normalizes database row to application Theme model.
 * Always populates both dark and light palette objects.
 */
function mapRowToTheme(row) {
  if (!row) return null;

  const darkColors = {
    background: row.color_background || DEFAULT_THEME_PALETTES.dark.background,
    primary: row.color_primary || DEFAULT_THEME_PALETTES.dark.primary,
    secondary: row.color_secondary || DEFAULT_THEME_PALETTES.dark.secondary,
    accent: row.color_accent || DEFAULT_THEME_PALETTES.dark.accent,
    accentSecondary: row.color_accent_secondary || DEFAULT_THEME_PALETTES.dark.accentSecondary,
    foreground: row.color_foreground || DEFAULT_THEME_PALETTES.dark.foreground,
  };

  const lightColors = {
    background: row.color_light_background || DEFAULT_THEME_PALETTES.light.background,
    primary: row.color_light_primary || DEFAULT_THEME_PALETTES.light.primary,
    secondary: row.color_light_secondary || DEFAULT_THEME_PALETTES.light.secondary,
    accent: row.color_light_accent || DEFAULT_THEME_PALETTES.light.accent,
    accentSecondary: row.color_light_accent_secondary || DEFAULT_THEME_PALETTES.light.accentSecondary,
    foreground: row.color_light_foreground || DEFAULT_THEME_PALETTES.light.foreground,
  };

  return {
    id: row.id,
    name: row.name,
    colors: {
      dark: darkColors,
      light: lightColors,
      // Backward compatibility aliases
      ...darkColors,
    },
    is_active: Boolean(row.is_active),
    is_default: Boolean(row.is_default),
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Normalizes application model to database row representation.
 * Includes both dark and light palette columns.
 */
function mapThemeToRow(theme, userId = null) {
  const dark = theme.colors?.dark || theme.colors || DEFAULT_THEME_PALETTES.dark;
  const light = theme.colors?.light || DEFAULT_THEME_PALETTES.light;

  return {
    name: theme.name.trim(),
    color_background: normalizeHexColor(dark.background),
    color_primary: normalizeHexColor(dark.primary),
    color_secondary: normalizeHexColor(dark.secondary),
    color_accent: normalizeHexColor(dark.accent),
    color_accent_secondary: normalizeHexColor(dark.accentSecondary),
    color_foreground: normalizeHexColor(dark.foreground),
    color_light_background: normalizeHexColor(light.background),
    color_light_primary: normalizeHexColor(light.primary),
    color_light_secondary: normalizeHexColor(light.secondary),
    color_light_accent: normalizeHexColor(light.accent),
    color_light_accent_secondary: normalizeHexColor(light.accentSecondary),
    color_light_foreground: normalizeHexColor(light.foreground),
    is_active: Boolean(theme.is_active),
    is_default: Boolean(theme.is_default),
    created_by: userId,
    updated_at: new Date().toISOString(),
  };
}

// ============================================================================
// Local Storage Persistence & Fallback
// ============================================================================

export function getCachedActiveTheme() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {
      id: 'default-active',
      name: 'FrameCheck Modern (Default)',
      colors: {
        dark: { ...DEFAULT_THEME_PALETTES.dark },
        light: { ...DEFAULT_THEME_PALETTES.light },
        ...DEFAULT_THEME_PALETTES.dark,
      },
      is_active: true,
      is_default: true,
    };
  }

  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_ACTIVE_THEME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.colors) {
        const isLegacyUntouchedDefault =
          (parsed.id === 'default-active' || parsed.id === 'preset-figma') &&
          ((parsed.colors?.dark?.primary === '#0D99FF' &&
            parsed.colors?.light?.primary === '#0D99FF') ||
            (parsed.colors?.dark?.background === '#0F172A' &&
              parsed.colors?.dark?.primary === '#4F46E5'));
        if (!isLegacyUntouchedDefault) {
          // Ensure both dark and light palettes exist
          if (!parsed.colors.dark) {
            parsed.colors.dark = { ...parsed.colors };
          }
          if (!parsed.colors.light) {
            parsed.colors.light = { ...DEFAULT_THEME_PALETTES.light };
          }
          return parsed;
        }
      }
    }
  } catch (err) {
    console.warn('[adminThemeService] Error reading cached active theme:', err);
  }

  return {
    id: 'default-active',
    name: 'FrameCheck Modern (Default)',
    colors: {
      dark: { ...DEFAULT_THEME_PALETTES.dark },
      light: { ...DEFAULT_THEME_PALETTES.light },
      ...DEFAULT_THEME_PALETTES.dark,
    },
    is_active: true,
    is_default: true,
  };
}

export function setCachedActiveTheme(theme) {
  if (typeof window === 'undefined' || !window.localStorage || !theme) return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_ACTIVE_THEME_KEY, JSON.stringify(theme));
  } catch (err) {
    console.warn('[adminThemeService] Error saving cached active theme:', err);
  }
}

export function getCachedSavedThemes() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return PRESET_THEMES.map((t, idx) => ({ ...t, is_active: idx === 0 }));
  }

  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_SAVED_THEMES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((t) => {
          if (!t.colors.dark) t.colors.dark = { ...t.colors };
          if (!t.colors.light) t.colors.light = { ...DEFAULT_THEME_PALETTES.light };
          return t;
        });
      }
    }
  } catch (err) {
    console.warn('[adminThemeService] Error reading cached saved themes:', err);
  }

  const initial = PRESET_THEMES.map((t, idx) => ({ ...t, is_active: idx === 0 }));
  setCachedSavedThemes(initial);
  return initial;
}

export function setCachedSavedThemes(themes) {
  if (typeof window === 'undefined' || !window.localStorage || !Array.isArray(themes)) return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_SAVED_THEMES_KEY, JSON.stringify(themes));
  } catch (err) {
    console.warn('[adminThemeService] Error caching saved themes:', err);
  }
}

// ============================================================================
// Database Operations (with graceful offline / schema-missing fallback)
// ============================================================================

/**
 * Fetches all saved application themes from Supabase (ordered active first).
 * @returns {Promise<Array<any>>}
 */
export async function fetchAllThemes() {
  if (!supabase) {
    return getCachedSavedThemes();
  }

  try {
    const { data, error } = await supabase
      .from('application_themes')
      .select('*')
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) {
      console.warn('[adminThemeService] Supabase themes query notice:', error.message);
      return getCachedSavedThemes();
    }

    if (!data || data.length === 0) {
      return getCachedSavedThemes();
    }

    const normalized = data.map(mapRowToTheme);
    setCachedSavedThemes(normalized);

    const active = normalized.find((t) => t.is_active);
    if (active) {
      setCachedActiveTheme(active);
    }

    return normalized;
  } catch (err) {
    console.warn('[adminThemeService] Falling back to local storage cache:', err.message);
    return getCachedSavedThemes();
  }
}

/**
 * Fetches the currently globally active application theme.
 * @returns {Promise<any>}
 */
export async function fetchActiveTheme() {
  if (!supabase) {
    return getCachedActiveTheme();
  }

  try {
    // 1. Primary query: look for active theme
    const { data, error } = await supabase
      .from('application_themes')
      .select('*')
      .eq('is_active', true)
      .order('updated_at', { ascending: false })
      .limit(1);

    if (error) {
      console.warn('[adminThemeService] fetchActiveTheme query error:', error.message);
    } else if (data && data.length > 0) {
      const theme = mapRowToTheme(data[0]);
      setCachedActiveTheme(theme);
      return theme;
    }

    // 2. Fallback query: default or newest theme
    const { data: defaultData, error: defaultError } = await supabase
      .from('application_themes')
      .select('*')
      .order('is_default', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(1);

    if (defaultError) {
      console.warn('[adminThemeService] fetchActiveTheme fallback query error:', defaultError.message);
    } else if (defaultData && defaultData.length > 0) {
      const theme = mapRowToTheme(defaultData[0]);
      setCachedActiveTheme(theme);
      return theme;
    }

    return getCachedActiveTheme();
  } catch (err) {
    console.warn('[adminThemeService] fetchActiveTheme unexpected failure:', err?.message || err);
    return getCachedActiveTheme();
  }
}

/**
 * Creates a new theme record in Supabase.
 * Supports dual palette colors: { dark: {...}, light: {...} }.
 * @param {{ name: string, colors: any, userId?: string }} payload
 * @returns {Promise<any>}
 */
export async function createTheme({ name, colors, userId = null }) {
  const trimmedName = (name || '').trim();
  if (!trimmedName || trimmedName.length > 80) {
    throw new Error('Theme name must be between 1 and 80 characters.');
  }

  const validation = validateThemeColors(colors);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const dark = colors.dark || colors;
  const light = colors.light || DEFAULT_THEME_PALETTES.light;

  const normalizedColors = {
    dark: { ...dark },
    light: { ...light },
    ...dark,
  };

  const themeData = {
    name: trimmedName,
    colors: normalizedColors,
    is_active: false,
    is_default: false,
  };

  if (!supabase) {
    const cached = getCachedSavedThemes();
    const newTheme = {
      ...themeData,
      id: 'local-' + Date.now(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const nextList = [...cached, newTheme];
    setCachedSavedThemes(nextList);
    return newTheme;
  }

  try {
    const row = mapThemeToRow(themeData, userId);
    let { data, error } = await supabase
      .from('application_themes')
      .insert([row])
      .select()
      .single();

    // If light columns don't exist yet in Supabase (migration 029 pending), fallback to dark columns
    if (error && error.message && error.message.includes('color_light')) {
      const darkOnlyRow = {
        name: row.name,
        color_background: row.color_background,
        color_primary: row.color_primary,
        color_secondary: row.color_secondary,
        color_accent: row.color_accent,
        color_accent_secondary: row.color_accent_secondary,
        color_foreground: row.color_foreground,
        is_active: row.is_active,
        is_default: row.is_default,
        created_by: row.created_by,
        updated_at: row.updated_at,
      };
      const retryRes = await supabase
        .from('application_themes')
        .insert([darkOnlyRow])
        .select()
        .single();
      data = retryRes.data;
      error = retryRes.error;
    }

    if (error) throw error;
    const created = mapRowToTheme(data);
    // Ensure light colors are retained even if DB columns were pending
    created.colors.light = { ...light };

    const cached = getCachedSavedThemes();
    setCachedSavedThemes([...cached, created]);
    return created;
  } catch (err) {
    if (isAuthOrRlsError(err)) {
      throw new Error(err.message || 'Access denied. Administrator privileges are required to create themes.');
    }
    console.warn('[adminThemeService] Using offline persistence:', err.message);
    const cached = getCachedSavedThemes();
    const newTheme = {
      ...themeData,
      id: 'local-' + Date.now(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    setCachedSavedThemes([...cached, newTheme]);
    return newTheme;
  }
}

/**
 * Updates an existing theme's name and/or colors.
 * Supports dual palette colors: { dark: {...}, light: {...} }.
 * @param {string} themeId
 * @param {{ name: string, colors: any }} payload
 * @returns {Promise<any>}
 */
export async function updateTheme(themeId, { name, colors }) {
  const trimmedName = (name || '').trim();
  if (!trimmedName || trimmedName.length > 80) {
    throw new Error('Theme name must be between 1 and 80 characters.');
  }

  const validation = validateThemeColors(colors);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const dark = colors.dark || colors;
  const light = colors.light || DEFAULT_THEME_PALETTES.light;

  const normalizedColors = {
    dark: { ...dark },
    light: { ...light },
    ...dark,
  };

  if (!supabase) {
    const cached = getCachedSavedThemes();
    const updatedList = cached.map((t) =>
      t.id === themeId
        ? {
            ...t,
            name: trimmedName,
            colors: normalizedColors,
            updated_at: new Date().toISOString(),
          }
        : t
    );
    setCachedSavedThemes(updatedList);
    const updated = updatedList.find((t) => t.id === themeId);
    if (updated?.is_active) {
      setCachedActiveTheme(updated);
    }
    return updated;
  }

  try {
    const rowUpdate = {
      name: trimmedName,
      color_background: normalizeHexColor(dark.background),
      color_primary: normalizeHexColor(dark.primary),
      color_secondary: normalizeHexColor(dark.secondary),
      color_accent: normalizeHexColor(dark.accent),
      color_accent_secondary: normalizeHexColor(dark.accentSecondary),
      color_foreground: normalizeHexColor(dark.foreground),
      color_light_background: normalizeHexColor(light.background),
      color_light_primary: normalizeHexColor(light.primary),
      color_light_secondary: normalizeHexColor(light.secondary),
      color_light_accent: normalizeHexColor(light.accent),
      color_light_accent_secondary: normalizeHexColor(light.accentSecondary),
      color_light_foreground: normalizeHexColor(light.foreground),
      updated_at: new Date().toISOString(),
    };

    let { data, error } = await supabase
      .from('application_themes')
      .update(rowUpdate)
      .eq('id', themeId)
      .select()
      .single();

    // If light columns don't exist yet in Supabase (migration 029 pending), fallback to dark columns
    if (error && error.message && error.message.includes('color_light')) {
      const darkOnlyUpdate = {
        name: rowUpdate.name,
        color_background: rowUpdate.color_background,
        color_primary: rowUpdate.color_primary,
        color_secondary: rowUpdate.color_secondary,
        color_accent: rowUpdate.color_accent,
        color_accent_secondary: rowUpdate.color_accent_secondary,
        color_foreground: rowUpdate.color_foreground,
        updated_at: rowUpdate.updated_at,
      };
      const retryRes = await supabase
        .from('application_themes')
        .update(darkOnlyUpdate)
        .eq('id', themeId)
        .select()
        .single();
      data = retryRes.data;
      error = retryRes.error;
    }

    if (error) throw error;
    const updated = mapRowToTheme(data);
    updated.colors.light = { ...light };

    const cached = getCachedSavedThemes();
    const updatedList = cached.map((t) => (t.id === themeId ? updated : t));
    setCachedSavedThemes(updatedList);

    if (updated.is_active) {
      setCachedActiveTheme(updated);
    }

    return updated;
  } catch (err) {
    if (isAuthOrRlsError(err)) {
      throw new Error(err.message || 'Access denied. Administrator privileges are required to update themes.');
    }
    console.warn('[adminThemeService] Using offline fallback for update:', err.message);
    const cached = getCachedSavedThemes();
    const updatedList = cached.map((t) =>
      t.id === themeId
        ? {
            ...t,
            name: trimmedName,
            colors: normalizedColors,
            updated_at: new Date().toISOString(),
          }
        : t
    );
    setCachedSavedThemes(updatedList);
    const updated = updatedList.find((t) => t.id === themeId);
    if (updated?.is_active) {
      setCachedActiveTheme(updated);
    }
    return updated;
  }
}

/**
 * Duplicates a theme into a new saved theme.
 * Preserves both dark and light palette configurations.
 * @param {string} themeId
 * @param {string} [userId]
 * @returns {Promise<any>}
 */
export async function duplicateTheme(themeId, userId = null) {
  const all = await fetchAllThemes();
  const source = all.find((t) => t.id === themeId);
  if (!source) {
    throw new Error('Source theme not found.');
  }

  const newName = `${source.name} (Copy)`.slice(0, 80);
  return await createTheme({
    name: newName,
    colors: source.colors,
    userId,
  });
}

/**
 * Atomically activates a theme globally across the application.
 * @param {string} themeId
 * @returns {Promise<any>}
 */
export async function activateTheme(themeId) {
  if (!themeId) throw new Error('Theme ID is required.');

  if (!supabase) {
    const cached = getCachedSavedThemes();
    let activated = null;
    const nextList = cached.map((t) => {
      const isTarget = t.id === themeId;
      if (isTarget) activated = { ...t, is_active: true };
      return { ...t, is_active: isTarget };
    });
    setCachedSavedThemes(nextList);
    if (activated) setCachedActiveTheme(activated);
    return activated;
  }

  try {
    // Attempt security definer RPC first for atomic transaction
    const { data, error } = await supabase.rpc('activate_application_theme', {
      theme_id: themeId,
    });

    if (!error && data) {
      const theme = mapRowToTheme(data);
      setCachedActiveTheme(theme);
      return theme;
    }

    // Direct transaction fallback if RPC is not compiled
    await supabase.from('application_themes').update({ is_active: false }).neq('id', themeId);
    const { data: updatedData, error: updateError } = await supabase
      .from('application_themes')
      .update({ is_active: true, updated_at: new Date().toISOString() })
      .eq('id', themeId)
      .select()
      .single();

    if (updateError) throw updateError;
    const theme = mapRowToTheme(updatedData);
    setCachedActiveTheme(theme);
    return theme;
  } catch (err) {
    if (isAuthOrRlsError(err)) {
      throw new Error(err.message || 'Access denied. Administrator privileges are required to activate themes.');
    }
    console.warn('[adminThemeService] Using local activation fallback:', err.message);
    const cached = getCachedSavedThemes();
    let activated = null;
    const nextList = cached.map((t) => {
      const isTarget = t.id === themeId;
      if (isTarget) activated = { ...t, is_active: true };
      return { ...t, is_active: isTarget };
    });
    setCachedSavedThemes(nextList);
    if (activated) setCachedActiveTheme(activated);
    return activated;
  }
}

/**
 * Safely deletes an inactive theme.
 * @param {string} themeId
 * @returns {Promise<boolean>}
 */
export async function deleteTheme(themeId) {
  if (!themeId) throw new Error('Theme ID is required.');

  const all = await fetchAllThemes();
  const target = all.find((t) => t.id === themeId);
  if (!target) {
    throw new Error('Theme not found.');
  }

  if (target.is_active) {
    throw new Error('Cannot delete the currently active theme. Activate another theme first.');
  }

  if (all.length <= 1) {
    throw new Error('Cannot delete the last remaining theme.');
  }

  if (!supabase) {
    const nextList = all.filter((t) => t.id !== themeId);
    setCachedSavedThemes(nextList);
    return true;
  }

  try {
    const { error: rpcError } = await supabase.rpc('delete_application_theme', {
      theme_id: themeId,
    });

    if (!rpcError) {
      const nextList = all.filter((t) => t.id !== themeId);
      setCachedSavedThemes(nextList);
      return true;
    }

    const { error } = await supabase
      .from('application_themes')
      .delete()
      .eq('id', themeId);

    if (error) throw error;

    const nextList = all.filter((t) => t.id !== themeId);
    setCachedSavedThemes(nextList);
    return true;
  } catch (err) {
    if (isAuthOrRlsError(err)) {
      throw new Error(err.message || 'Access denied. Administrator privileges are required to delete themes.');
    }
    console.warn('[adminThemeService] Using offline delete fallback:', err.message);
    const nextList = all.filter((t) => t.id !== themeId);
    setCachedSavedThemes(nextList);
    return true;
  }
}

/**
 * Resets a theme's colors to the default FrameCheck dual palettes.
 * @param {string} themeId
 * @returns {Promise<any>}
 */
export async function resetTheme(themeId) {
  if (!themeId) throw new Error('Theme ID is required.');

  if (!supabase) {
    return await updateTheme(themeId, {
      name: 'FrameCheck Modern (Reset)',
      colors: {
        dark: { ...DEFAULT_THEME_PALETTES.dark },
        light: { ...DEFAULT_THEME_PALETTES.light },
      },
    });
  }

  try {
    const { data, error } = await supabase.rpc('reset_application_theme', {
      theme_id: themeId,
    });

    if (!error && data) {
      const theme = mapRowToTheme(data);
      if (theme.is_active) setCachedActiveTheme(theme);
      return theme;
    }

    return await updateTheme(themeId, {
      name: 'FrameCheck Modern (Reset)',
      colors: {
        dark: { ...DEFAULT_THEME_PALETTES.dark },
        light: { ...DEFAULT_THEME_PALETTES.light },
      },
    });
  } catch (err) {
    if (isAuthOrRlsError(err)) {
      throw new Error(err.message || 'Access denied. Administrator privileges are required to reset themes.');
    }
    console.warn('[adminThemeService] Using reset fallback:', err.message);
    return await updateTheme(themeId, {
      name: 'FrameCheck Modern (Reset)',
      colors: {
        dark: { ...DEFAULT_THEME_PALETTES.dark },
        light: { ...DEFAULT_THEME_PALETTES.light },
      },
    });
  }
}

// ============================================================================
// Realtime Subscription
// ============================================================================

/**
 * Subscribes to application theme changes broadcasted across Supabase.
 * @param {(theme: any) => void} onActiveThemeChanged
 * @returns {() => void} Cleanup unsubscribe callback
 */
export function subscribeToGlobalThemeChanges(onActiveThemeChanged) {
  if (!supabase) return () => {};

  try {
    const channelId = `fc-global-theme-mgmt-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const channel = supabase
      .channel(channelId)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'application_themes',
        },
        async () => {
          try {
            const active = await fetchActiveTheme();
            if (active && onActiveThemeChanged) {
              onActiveThemeChanged(active);
            }
          } catch (err) {
            console.warn('[adminThemeService] Realtime active theme refresh error:', err);
          }
        }
      )
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(channel);
      } catch {
        // Ignore unsubscribe error
      }
    };
  } catch (err) {
    console.warn('[adminThemeService] Could not establish realtime theme channel:', err);
    return () => {};
  }
}
