import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import {
  THEMES,
  applyGlobalThemeToDOM,
  resolveTheme,
  setupSystemThemeListener,
  getStoredTheme,
  saveStoredTheme,
} from '../services/themeService.js';
import {
  DEFAULT_THEME_PALETTES,
  fetchActiveTheme,
  getCachedActiveTheme,
  setCachedActiveTheme,
  subscribeToGlobalThemeChanges,
} from '../services/adminThemeService.js';
import { useAuth } from './AuthContext.jsx';
import { subscribeToAuthChanges } from '../services/authService.js';
import { supabase } from '../services/supabaseClient.js';

const ThemeContext = createContext({
  theme: THEMES.SYSTEM,
  appearanceMode: THEMES.SYSTEM,
  resolvedTheme: THEMES.DARK,
  resolvedMode: THEMES.DARK,
  isDark: true,
  setTheme: () => {},
  setAppearanceMode: () => {},
  toggleTheme: () => {},
  toggleAppearanceMode: () => {},
  activeGlobalTheme: null,
  activeColors: DEFAULT_THEME_PALETTES.dark,
  isThemeLoading: false,
  refreshGlobalTheme: async () => {},
  previewColors: null,
  setPreviewColors: () => {},
  previewMode: null,
  setPreviewMode: () => {},
});

export function ThemeProvider({ children }) {
  let authContext = null;
  try {
    authContext = useAuth();
  } catch {
    // Graceful fallback if rendered outside AuthProvider
  }
  const user = authContext?.user ?? null;
  const profile = authContext?.profile ?? null;
  const userId = user?.id ?? null;

  // 1. User appearance mode preference: 'system' | 'light' | 'dark'
  const [appearanceMode, setAppearanceModeState] = useState(() => {
    return getStoredTheme(userId);
  });

  // 2. Track OS color scheme in real time
  const [systemMode, setSystemMode] = useState(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? THEMES.DARK : THEMES.LIGHT;
    }
    return THEMES.DARK;
  });

  // Dynamic preview mode override (used inside Admin Theme Management)
  const [previewMode, setPreviewMode] = useState(null);

  // Resolved mode: 'dark' or 'light'
  const resolvedMode = useMemo(() => {
    if (previewMode) return previewMode;
    if (appearanceMode === THEMES.SYSTEM) {
      return systemMode;
    }
    return appearanceMode === THEMES.LIGHT ? THEMES.LIGHT : THEMES.DARK;
  }, [appearanceMode, systemMode, previewMode]);

  // 3. Central active global theme state (managed by Admin)
  const [activeGlobalTheme, setActiveGlobalTheme] = useState(() => {
    const cached = getCachedActiveTheme();
    // Synchronously apply initial theme immediately to prevent visual flash
    const initialMode = resolveTheme(getStoredTheme(userId));
    applyGlobalThemeToDOM(cached.colors, initialMode);
    return cached;
  });

  const [isThemeLoading, setIsThemeLoading] = useState(false);
  const [previewColors, setPreviewColors] = useState(null);

  // Sync appearanceMode when user profile loads from Supabase
  useEffect(() => {
    if (profile?.theme && Object.values(THEMES).includes(profile.theme)) {
      if (profile.theme !== appearanceMode) {
        setAppearanceModeState(profile.theme);
        saveStoredTheme(userId, profile.theme);
      }
    }
  }, [profile?.theme, userId]);

  // Listen to OS system color scheme changes
  useEffect(() => {
    const unsubscribe = setupSystemThemeListener((newMode) => {
      setSystemMode(newMode);
    });
    return unsubscribe;
  }, []);

  // Handler to fetch and refresh the central active theme from Supabase
  const refreshGlobalTheme = useCallback(async () => {
    setIsThemeLoading(true);
    try {
      const active = await fetchActiveTheme();
      if (active) {
        setActiveGlobalTheme(active);
        setCachedActiveTheme(active);
      }
    } catch (err) {
      console.warn('[ThemeContext] Error loading active global theme:', err);
    } finally {
      setIsThemeLoading(false);
    }
  }, []);

  // Initial fetch on mount & whenever user session changes
  useEffect(() => {
    refreshGlobalTheme();
  }, [userId, refreshGlobalTheme]);

  // Re-fetch on Supabase auth lifecycle events
  useEffect(() => {
    const unsubscribe = subscribeToAuthChanges((event) => {
      if (
        event === 'SIGNED_IN' ||
        event === 'TOKEN_REFRESHED' ||
        event === 'USER_UPDATED' ||
        event === 'INITIAL_SESSION'
      ) {
        refreshGlobalTheme();
      }
    });

    return () => {
      unsubscribe();
    };
  }, [refreshGlobalTheme]);

  // Realtime subscription: updates propagate automatically to all users
  useEffect(() => {
    const unsubscribe = subscribeToGlobalThemeChanges((updatedTheme) => {
      if (updatedTheme) {
        setActiveGlobalTheme(updatedTheme);
        setCachedActiveTheme(updatedTheme);
      }
    });

    // Cross-tab synchronization via storage events
    const handleStorageChange = (e) => {
      if (e.key === 'fc_active_global_theme' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed?.colors) {
            setActiveGlobalTheme(parsed);
          }
        } catch {
          // Ignore parse errors
        }
      }
      if (e.key === 'fc_appearance_mode' && e.newValue) {
        if (Object.values(THEMES).includes(e.newValue)) {
          setAppearanceModeState(e.newValue);
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);

    return () => {
      unsubscribe();
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  // Apply colors and DOM attributes whenever active theme, preview colors, or resolved mode changes
  useEffect(() => {
    const targetColors = previewColors || activeGlobalTheme?.colors || DEFAULT_THEME_PALETTES;
    applyGlobalThemeToDOM(targetColors, resolvedMode);
  }, [activeGlobalTheme, previewColors, resolvedMode]);

  // User appearance mode change handler (independent per user, persisted cross-session & cross-device)
  const setAppearanceMode = useCallback(
    async (newMode) => {
      if (!Object.values(THEMES).includes(newMode)) return;

      setAppearanceModeState(newMode);
      saveStoredTheme(userId, newMode);

      // Asynchronously update profile in Supabase
      if (userId && supabase) {
        try {
          await supabase
            .from('profiles')
            .update({
              theme: newMode,
              updated_at: new Date().toISOString(),
            })
            .eq('id', userId);
        } catch (err) {
          console.warn('[ThemeContext] Could not persist appearance preference to Supabase:', err);
        }
      }
    },
    [userId]
  );

  // Appearance toggle: cycles through dark -> light -> system
  const toggleAppearanceMode = useCallback(() => {
    const cycle = {
      [THEMES.DARK]: THEMES.LIGHT,
      [THEMES.LIGHT]: THEMES.SYSTEM,
      [THEMES.SYSTEM]: THEMES.DARK,
    };
    const next = cycle[appearanceMode] || THEMES.DARK;
    setAppearanceMode(next);
  }, [appearanceMode, setAppearanceMode]);

  // Calculate current active palette based on resolved mode
  const currentPalette = useMemo(() => {
    if (previewColors) {
      if (previewColors[resolvedMode]) return previewColors[resolvedMode];
      return previewColors;
    }
    const themeColors = activeGlobalTheme?.colors || DEFAULT_THEME_PALETTES;
    return themeColors[resolvedMode] || (resolvedMode === 'light' ? themeColors.light : themeColors.dark) || themeColors;
  }, [previewColors, activeGlobalTheme, resolvedMode]);

  const value = {
    // Mode indicators
    theme: appearanceMode,
    appearanceMode,
    resolvedTheme: resolvedMode,
    resolvedMode,
    isDark: resolvedMode === 'dark',

    // Mode controllers
    setTheme: setAppearanceMode,
    setAppearanceMode,
    toggleTheme: toggleAppearanceMode,
    toggleAppearanceMode,

    // Central theme & palette
    activeGlobalTheme,
    activeColors: currentPalette,
    isThemeLoading,
    refreshGlobalTheme,

    // Preview
    previewColors,
    setPreviewColors,
    previewMode,
    setPreviewMode,
  };

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
