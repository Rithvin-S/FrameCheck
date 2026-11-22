import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import {
  COLOR_ROLES,
  DEFAULT_THEME_PALETTES,
  PRESET_THEMES,
  activateTheme,
  calculateContrastRatio,
  createTheme,
  deleteTheme,
  duplicateTheme,
  fetchAllThemes,
  getContrastRating,
  isValidHexColor,
  normalizeHexColor,
  resetTheme,
  updateTheme,
  validateThemeColors,
} from '../services/adminThemeService.js';
import './DashboardPage.css';
import './AdminUsersPage.css';
import './AdminThemesPage.css';

/**
 * Admin-Only Global Theme Management Page.
 * Allows Administrators to configure, preview, and activate dual-palette
 * (Dark Mode + Light Mode = 12 HEX colors) application themes globally.
 */
export function AdminThemesPage() {
  const { profile } = useAuth();

  // Strict role guard: non-admin accounts are blocked from accessing theme management
  if (profile && profile.role !== 'admin') {
    return <Navigate to="/dashboard" replace />;
  }

  const {
    activeGlobalTheme,
    refreshGlobalTheme,
    previewColors,
    setPreviewColors,
    setPreviewMode,
  } = useTheme();

  // Theme list state
  const [themes, setThemes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionInProgress, setActionInProgress] = useState(false);
  const [actionTargetId, setActionTargetId] = useState(null);

  // Alerts
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Editor state (progressive disclosure)
  const [editingThemeId, setEditingThemeId] = useState(null); // 'new' or theme id or null
  const [draftName, setDraftName] = useState('');
  const [activePaletteTab, setActivePaletteTab] = useState('dark'); // 'dark' | 'light'
  const [draftColors, setDraftColors] = useState({
    dark: { ...DEFAULT_THEME_PALETTES.dark },
    light: { ...DEFAULT_THEME_PALETTES.light },
  });
  const [colorErrors, setColorErrors] = useState({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Sandbox preview mode inside editor: 'dark' or 'light'
  const [sandboxPreviewMode, setSandboxPreviewMode] = useState('dark');

  // Modals state
  const [themeToDelete, setThemeToDelete] = useState(null);
  const [themeToReset, setThemeToReset] = useState(null);

  // Full-app live preview mode toggle
  const [isAppPreviewActive, setIsAppPreviewActive] = useState(false);

  // Load all saved themes
  const loadThemes = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const data = await fetchAllThemes();
      setThemes(data);
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to load saved application themes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadThemes();
  }, [loadThemes]);

  // Clean up full app preview on unmount
  useEffect(() => {
    return () => {
      setPreviewColors(null);
      setPreviewMode(null);
    };
  }, [setPreviewColors, setPreviewMode]);

  // Open editor for a new theme
  const handleStartCreate = () => {
    setEditingThemeId('new');
    setDraftName('Custom Dual Theme');
    setDraftColors({
      dark: { ...DEFAULT_THEME_PALETTES.dark },
      light: { ...DEFAULT_THEME_PALETTES.light },
    });
    setActivePaletteTab('dark');
    setSandboxPreviewMode('dark');
    setColorErrors({});
    setHasUnsavedChanges(true);
    setErrorMessage('');
    setSuccessMessage('');
  };

  // Open editor for an existing theme
  const handleStartEdit = (theme) => {
    setEditingThemeId(theme.id);
    setDraftName(theme.name);

    const dark = theme.colors?.dark || { ...theme.colors };
    const light = theme.colors?.light || { ...DEFAULT_THEME_PALETTES.light };

    setDraftColors({
      dark: {
        background: dark.background || DEFAULT_THEME_PALETTES.dark.background,
        primary: dark.primary || DEFAULT_THEME_PALETTES.dark.primary,
        secondary: dark.secondary || DEFAULT_THEME_PALETTES.dark.secondary,
        accent: dark.accent || DEFAULT_THEME_PALETTES.dark.accent,
        accentSecondary: dark.accentSecondary || DEFAULT_THEME_PALETTES.dark.accentSecondary,
        foreground: dark.foreground || DEFAULT_THEME_PALETTES.dark.foreground,
      },
      light: {
        background: light.background || DEFAULT_THEME_PALETTES.light.background,
        primary: light.primary || DEFAULT_THEME_PALETTES.light.primary,
        secondary: light.secondary || DEFAULT_THEME_PALETTES.light.secondary,
        accent: light.accent || DEFAULT_THEME_PALETTES.light.accent,
        accentSecondary: light.accentSecondary || DEFAULT_THEME_PALETTES.light.accentSecondary,
        foreground: light.foreground || DEFAULT_THEME_PALETTES.light.foreground,
      },
    });

    setActivePaletteTab('dark');
    setSandboxPreviewMode('dark');
    setColorErrors({});
    setHasUnsavedChanges(false);
    setErrorMessage('');
    setSuccessMessage('');
  };

  // Discard changes and close editor
  const handleCancelEdit = () => {
    setEditingThemeId(null);
    setDraftName('');
    setDraftColors({
      dark: { ...DEFAULT_THEME_PALETTES.dark },
      light: { ...DEFAULT_THEME_PALETTES.light },
    });
    setColorErrors({});
    setHasUnsavedChanges(false);
    if (isAppPreviewActive) {
      setIsAppPreviewActive(false);
      setPreviewColors(null);
      setPreviewMode(null);
    }
  };

  // Color modification handler (for active palette tab: 'dark' or 'light')
  const handleColorChange = (roleKey, rawValue) => {
    const formatted = rawValue.startsWith('#') ? rawValue : '#' + rawValue;
    const sanitized = formatted.slice(0, 7);

    setDraftColors((prev) => {
      const updated = {
        ...prev,
        [activePaletteTab]: {
          ...prev[activePaletteTab],
          [roleKey]: sanitized,
        },
      };

      if (isAppPreviewActive) {
        setPreviewColors(updated);
      }
      return updated;
    });

    setHasUnsavedChanges(true);

    const errorKey = `${activePaletteTab}_${roleKey}`;
    if (isValidHexColor(sanitized)) {
      setColorErrors((prev) => ({ ...prev, [errorKey]: null }));
    } else {
      setColorErrors((prev) => ({
        ...prev,
        [errorKey]: 'Must be valid 6-char HEX (e.g. #0D99FF)',
      }));
    }
  };

  // Preset quick-loader
  const handleApplyPreset = (presetColors) => {
    const dark = presetColors.dark || { ...presetColors };
    const light = presetColors.light || { ...DEFAULT_THEME_PALETTES.light };

    const nextColors = {
      dark: { ...dark },
      light: { ...light },
    };

    setDraftColors(nextColors);
    setColorErrors({});
    setHasUnsavedChanges(true);

    if (isAppPreviewActive) {
      setPreviewColors(nextColors);
    }
  };

  // Toggle full-app live preview
  const handleToggleAppPreview = () => {
    if (isAppPreviewActive) {
      setIsAppPreviewActive(false);
      setPreviewColors(null);
      setPreviewMode(null);
    } else {
      const validation = validateThemeColors(draftColors);
      if (!validation.valid) {
        setErrorMessage(validation.error);
        return;
      }
      setIsAppPreviewActive(true);
      setPreviewColors(draftColors);
      setPreviewMode(sandboxPreviewMode);
    }
  };

  // Save draft theme
  const handleSaveTheme = async (activateImmediately = false) => {
    setErrorMessage('');
    setSuccessMessage('');

    if (!draftName.trim()) {
      setErrorMessage('Theme name cannot be empty.');
      return;
    }

    const validation = validateThemeColors(draftColors);
    if (!validation.valid) {
      setErrorMessage(validation.error);
      return;
    }

    setActionInProgress(true);
    try {
      let savedTheme = null;

      if (editingThemeId === 'new') {
        savedTheme = await createTheme({
          name: draftName.trim(),
          colors: draftColors,
          userId: profile?.id,
        });
      } else {
        savedTheme = await updateTheme(editingThemeId, {
          name: draftName.trim(),
          colors: draftColors,
        });
      }

      if (activateImmediately && savedTheme?.id) {
        await activateTheme(savedTheme.id);
        await refreshGlobalTheme();
        setSuccessMessage(`Theme '${savedTheme.name}' saved and activated globally across FrameCheck.`);
      } else {
        setSuccessMessage(`Theme '${savedTheme.name}' saved successfully.`);
      }

      setHasUnsavedChanges(false);
      setEditingThemeId(null);
      if (isAppPreviewActive) {
        setIsAppPreviewActive(false);
        setPreviewColors(null);
        setPreviewMode(null);
      }
      await loadThemes();
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to save theme configuration.');
    } finally {
      setActionInProgress(false);
    }
  };

  // Activate saved theme globally
  const handleActivate = async (theme) => {
    if (theme.is_active) return;

    setErrorMessage('');
    setSuccessMessage('');
    setActionInProgress(true);
    setActionTargetId(theme.id);

    try {
      await activateTheme(theme.id);
      await refreshGlobalTheme();
      setSuccessMessage(`Theme '${theme.name}' is now globally active for all users.`);
      await loadThemes();
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to activate theme.');
    } finally {
      setActionInProgress(false);
      setActionTargetId(null);
    }
  };

  // Duplicate saved theme
  const handleDuplicate = async (theme) => {
    setErrorMessage('');
    setSuccessMessage('');
    setActionInProgress(true);
    setActionTargetId(theme.id);

    try {
      const duplicated = await duplicateTheme(theme.id, profile?.id);
      setSuccessMessage(`Duplicated '${theme.name}' as '${duplicated.name}'.`);
      await loadThemes();
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to duplicate theme.');
    } finally {
      setActionInProgress(false);
      setActionTargetId(null);
    }
  };

  // Confirm and execute theme deletion
  const handleConfirmDelete = async () => {
    if (!themeToDelete) return;
    setErrorMessage('');
    setSuccessMessage('');
    setActionInProgress(true);

    try {
      await deleteTheme(themeToDelete.id);
      setSuccessMessage(`Theme '${themeToDelete.name}' has been deleted.`);
      setThemeToDelete(null);
      await loadThemes();
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to delete theme.');
    } finally {
      setActionInProgress(false);
    }
  };

  // Confirm and execute theme reset
  const handleConfirmReset = async () => {
    if (!themeToReset) return;
    setErrorMessage('');
    setSuccessMessage('');
    setActionInProgress(true);

    try {
      const resetRes = await resetTheme(themeToReset.id);
      if (resetRes.is_active) {
        await refreshGlobalTheme();
      }
      setSuccessMessage(`Theme '${themeToReset.name}' reset to initial default dual palettes.`);
      setThemeToReset(null);
      await loadThemes();
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to reset theme colors.');
    } finally {
      setActionInProgress(false);
    }
  };

  // Active theme summary
  const currentActiveTheme = useMemo(() => {
    return themes.find((t) => t.is_active) || activeGlobalTheme;
  }, [themes, activeGlobalTheme]);

  // Colors currently displayed in the sandbox preview
  const sandboxPalette = draftColors[sandboxPreviewMode] || DEFAULT_THEME_PALETTES[sandboxPreviewMode];

  // Contrast calculations for active editor palette tab
  const activeTabPalette = draftColors[activePaletteTab] || DEFAULT_THEME_PALETTES[activePaletteTab];
  const textContrast = calculateContrastRatio(activeTabPalette.background, activeTabPalette.foreground);
  const textRating = getContrastRating(textContrast);
  const primaryContrast = calculateContrastRatio(activeTabPalette.primary, '#FFFFFF');
  const primaryRating = getContrastRating(primaryContrast);

  return (
    <main className="fc-page-main">
      {/* Full-app preview floating banner */}
      {isAppPreviewActive ? (
        <div className="fc-preview-banner" role="status">
          <div className="fc-preview-banner-content">
            <span className="fc-preview-banner-indicator" aria-hidden="true" />
            <span>
              <strong>Preview Mode Active:</strong> Previewing &ldquo;{draftName}&rdquo; across the application in {sandboxPreviewMode.toUpperCase()} mode. Changes are temporary.
            </span>
            <div className="fc-preview-mode-switch">
              <button
                type="button"
                className={`fc-preview-mode-btn${sandboxPreviewMode === 'dark' ? ' active' : ''}`}
                onClick={() => {
                  setSandboxPreviewMode('dark');
                  setPreviewMode('dark');
                }}
              >
                🌙 Dark
              </button>
              <button
                type="button"
                className={`fc-preview-mode-btn${sandboxPreviewMode === 'light' ? ' active' : ''}`}
                onClick={() => {
                  setSandboxPreviewMode('light');
                  setPreviewMode('light');
                }}
              >
                ☀️ Light
              </button>
            </div>
          </div>
          <div className="fc-preview-banner-actions">
            <button
              type="button"
              className="fc-btn fc-btn-primary fc-btn-sm"
              onClick={() => handleSaveTheme(true)}
              disabled={actionInProgress}
            >
              Activate Globally
            </button>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={handleToggleAppPreview}
            >
              Exit Preview
            </button>
          </div>
        </div>
      ) : null}

      {/* Page Header */}
      <div className="fc-page-header">
        <div className="fc-page-title-group">
          <h1 className="fc-page-title">Appearance &amp; Theme Management</h1>
          <p className="fc-page-subtitle">
            Configure, preview, and activate application-wide dual-palette color themes (Dark Mode + Light Mode).
          </p>
        </div>

        <div className="fc-page-header-actions">
          <button
            type="button"
            className="fc-btn fc-btn-secondary"
            onClick={loadThemes}
            disabled={loading || actionInProgress}
            title="Refresh theme records from Supabase"
          >
            {loading ? 'Refreshing…' : 'Refresh Themes'}
          </button>
          <button
            type="button"
            className="fc-btn fc-btn-primary"
            onClick={handleStartCreate}
            disabled={loading || actionInProgress || editingThemeId !== null}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            <span>Create New Theme</span>
          </button>
        </div>
      </div>

      {/* Shared Admin Portal Sub-Navigation Tabs */}
      <nav className="fc-admin-nav-tabs" aria-label="Admin sections">
        <NavLink
          to="/admin/users"
          className={({ isActive }) =>
            `fc-admin-tab${isActive ? ' fc-admin-tab-active' : ''}`
          }
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
          <span>User &amp; Role Management</span>
        </NavLink>
        <NavLink
          to="/admin/themes"
          className={({ isActive }) =>
            `fc-admin-tab${isActive ? ' fc-admin-tab-active' : ''}`
          }
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 2a10 10 0 0 1 10 10c0 5.52-4.48 10-10 10S2 17.52 2 12 6.48 2 12 2z" />
            <circle cx="12" cy="7" r="1" />
            <circle cx="16" cy="11" r="1" />
            <circle cx="8" cy="11" r="1" />
            <circle cx="10" cy="16" r="1" />
            <circle cx="14" cy="16" r="1" />
          </svg>
          <span>Appearance &amp; Theme Management</span>
        </NavLink>
      </nav>

      {/* Status Messages */}
      {errorMessage ? (
        <div className="fc-alert fc-alert-error" role="alert">
          <span>{errorMessage}</span>
          <button type="button" className="fc-alert-close-btn" onClick={() => setErrorMessage('')}>&times;</button>
        </div>
      ) : null}

      {successMessage ? (
        <div className="fc-alert fc-alert-success" role="status">
          <span>{successMessage}</span>
          <button type="button" className="fc-alert-close-btn" onClick={() => setSuccessMessage('')}>&times;</button>
        </div>
      ) : null}

      {/* Currently Active Theme Summary Banner */}
      {currentActiveTheme ? (
        <section className="fc-active-theme-card" aria-label="Currently active theme">
          <div className="fc-active-theme-info">
            <div className="fc-active-theme-badge">
              <span className="fc-pulse-dot" aria-hidden="true" />
              <span>Globally Active Theme</span>
            </div>
            <h2 className="fc-active-theme-title">{currentActiveTheme.name}</h2>
            <p className="fc-active-theme-meta">
              Dual-palette theme applied application-wide. Users seamlessly switch between Dark Mode and Light Mode based on their preference.
            </p>
          </div>

          <div className="fc-active-theme-dual-swatches">
            <div className="fc-swatch-group">
              <span className="fc-swatch-group-label">🌙 Dark Mode Palette</span>
              <div className="fc-active-theme-swatches">
                {COLOR_ROLES.map(({ key, label }) => {
                  const hex = currentActiveTheme.colors?.dark?.[key] || currentActiveTheme.colors?.[key] || '#000000';
                  return (
                    <div key={key} className="fc-swatch-item" title={`Dark ${label}: ${hex}`}>
                      <span className="fc-swatch-chip" style={{ backgroundColor: hex }} />
                      <span className="fc-swatch-key">{label}</span>
                      <code className="fc-swatch-hex">{hex}</code>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="fc-swatch-group">
              <span className="fc-swatch-group-label">☀️ Light Mode Palette</span>
              <div className="fc-active-theme-swatches">
                {COLOR_ROLES.map(({ key, label }) => {
                  const hex = currentActiveTheme.colors?.light?.[key] || DEFAULT_THEME_PALETTES.light[key];
                  return (
                    <div key={key} className="fc-swatch-item" title={`Light ${label}: ${hex}`}>
                      <span className="fc-swatch-chip" style={{ backgroundColor: hex }} />
                      <span className="fc-swatch-key">{label}</span>
                      <code className="fc-swatch-hex">{hex}</code>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* ====================================================================
          Theme Customization Editor & Live Preview Panel (Progressive Disclosure)
          ==================================================================== */}
      {editingThemeId !== null ? (
        <section className="fc-theme-editor-section" aria-label="Theme editor and live preview">
          <div className="fc-editor-header">
            <div>
              <h2 className="fc-editor-title">
                {editingThemeId === 'new' ? 'Create New Theme' : `Editing Theme: ${draftName}`}
              </h2>
              <p className="fc-editor-subtitle">
                Customize 12 hexadecimal colors (6 for Dark Mode + 6 for Light Mode). Changes update immediately in the sandbox preview.
              </p>
            </div>
            <div className="fc-editor-header-actions">
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() =>
                  setDraftColors({
                    dark: { ...DEFAULT_THEME_PALETTES.dark },
                    light: { ...DEFAULT_THEME_PALETTES.light },
                  })
                }
                title="Reset to default Figma-inspired dual palettes"
              >
                Reset to Default Colors
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={handleCancelEdit}
              >
                Cancel
              </button>
            </div>
          </div>

          <div className="fc-editor-grid">
            {/* Left Column: Form & Color Inputs */}
            <div className="fc-editor-controls">
              <div className="fc-form-group">
                <label htmlFor="fc-theme-name-input" className="fc-form-label">
                  Theme Name <span className="fc-required">*</span>
                </label>
                <input
                  id="fc-theme-name-input"
                  type="text"
                  className="fc-input"
                  maxLength={80}
                  value={draftName}
                  onChange={(e) => {
                    setDraftName(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                  placeholder="e.g., Figma Modern, Midnight Obsidian"
                />
                <span className="fc-form-hint">{draftName.length} / 80 characters</span>
              </div>

              {/* Preset Shortcuts */}
              <div className="fc-presets-row">
                <span className="fc-presets-label">Quick Dual Presets:</span>
                <div className="fc-presets-btns">
                  {PRESET_THEMES.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="fc-preset-btn"
                      onClick={() => handleApplyPreset(preset.colors)}
                      title={`Load dual palettes from ${preset.name}`}
                    >
                      <span className="fc-preset-chip" style={{ backgroundColor: preset.colors.dark?.background }} />
                      <span className="fc-preset-chip" style={{ backgroundColor: preset.colors.light?.background }} />
                      <span className="fc-preset-chip" style={{ backgroundColor: preset.colors.dark?.primary }} />
                      <span>{preset.name.split(' ')[0]}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Dual-Palette Switcher Tabs */}
              <div className="fc-palette-tabs-wrap">
                <div className="fc-palette-tabs">
                  <button
                    type="button"
                    className={`fc-palette-tab${activePaletteTab === 'dark' ? ' active' : ''}`}
                    onClick={() => {
                      setActivePaletteTab('dark');
                      setSandboxPreviewMode('dark');
                    }}
                  >
                    <span>🌙 Dark Mode Palette (6 Colors)</span>
                  </button>
                  <button
                    type="button"
                    className={`fc-palette-tab${activePaletteTab === 'light' ? ' active' : ''}`}
                    onClick={() => {
                      setActivePaletteTab('light');
                      setSandboxPreviewMode('light');
                    }}
                  >
                    <span>☀️ Light Mode Palette (6 Colors)</span>
                  </button>
                </div>

                {/* WCAG Contrast Ratio Info Bar */}
                <div className="fc-contrast-bar">
                  <div className="fc-contrast-item" title="Text readability (Foreground vs Background)">
                    <span className="fc-contrast-label">Body Text Contrast:</span>
                    <strong className="fc-contrast-val">{textContrast}:1</strong>
                    <span className={`fc-contrast-badge rating-${textRating.rating.toLowerCase().replace(' ', '-')}`}>
                      {textRating.rating}
                    </span>
                  </div>
                  <div className="fc-contrast-item" title="Button text readability (Primary vs White)">
                    <span className="fc-contrast-label">Action Button Contrast:</span>
                    <strong className="fc-contrast-val">{primaryContrast}:1</strong>
                    <span className={`fc-contrast-badge rating-${primaryRating.rating.toLowerCase().replace(' ', '-')}`}>
                      {primaryRating.rating}
                    </span>
                  </div>
                </div>
              </div>

              {/* Color Fields for Active Palette */}
              <div className="fc-color-fields">
                {COLOR_ROLES.map(({ key, label, intendedRole }) => {
                  const currentColor = draftColors[activePaletteTab]?.[key] || '#000000';
                  const errorKey = `${activePaletteTab}_${key}`;
                  const error = colorErrors[errorKey];

                  return (
                    <div key={key} className={`fc-color-row${error ? ' has-error' : ''}`}>
                      <div className="fc-color-info">
                        <span className="fc-color-label">{label}</span>
                        <span className="fc-color-desc">{intendedRole}</span>
                      </div>

                      <div className="fc-color-pickers">
                        {/* Native Color Picker */}
                        <div className="fc-color-picker-wrap" title="Pick color">
                          <input
                            type="color"
                            className="fc-native-color-picker"
                            value={normalizeHexColor(currentColor)}
                            onChange={(e) => handleColorChange(key, e.target.value)}
                            aria-label={`Color picker for ${activePaletteTab} ${label}`}
                          />
                          <span
                            className="fc-color-swatch-preview"
                            style={{ backgroundColor: currentColor }}
                            aria-hidden="true"
                          />
                        </div>

                        {/* Editable HEX Text Input */}
                        <div className="fc-hex-input-wrap">
                          <input
                            type="text"
                            className="fc-hex-input"
                            maxLength={7}
                            value={currentColor}
                            onChange={(e) => handleColorChange(key, e.target.value)}
                            onBlur={() => {
                              if (isValidHexColor(currentColor)) {
                                handleColorChange(key, normalizeHexColor(currentColor));
                              }
                            }}
                            placeholder="#000000"
                            aria-label={`Hexadecimal value for ${activePaletteTab} ${label}`}
                          />
                        </div>
                      </div>

                      {error ? <div className="fc-color-error">{error}</div> : null}
                    </div>
                  );
                })}
              </div>

              {/* Editor Action Buttons */}
              <div className="fc-editor-actions">
                <div className="fc-editor-actions-left">
                  <button
                    type="button"
                    className={`fc-btn fc-btn-secondary${isAppPreviewActive ? ' is-active' : ''}`}
                    onClick={handleToggleAppPreview}
                    title="Temporarily preview this dual palette across all application pages"
                  >
                    {isAppPreviewActive ? 'Exit App Preview' : 'Preview Across Application'}
                  </button>
                </div>

                <div className="fc-editor-actions-right">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary"
                    onClick={handleCancelEdit}
                    disabled={actionInProgress}
                  >
                    Discard Changes
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary"
                    onClick={() => handleSaveTheme(false)}
                    disabled={actionInProgress || !hasUnsavedChanges}
                  >
                    {actionInProgress ? 'Saving…' : 'Save Theme'}
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-primary"
                    onClick={() => handleSaveTheme(true)}
                    disabled={actionInProgress}
                  >
                    {actionInProgress ? 'Saving…' : 'Save & Activate Globally'}
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Live Interactive Component Preview Area */}
            <div className="fc-editor-preview">
              <div className="fc-preview-header">
                <div className="fc-preview-title-wrap">
                  <span className="fc-preview-title">Sandbox Preview</span>
                  <span className="fc-preview-badge">Live Updates</span>
                </div>
                {/* Sandbox Viewport Mode Switcher */}
                <div className="fc-sandbox-mode-switch">
                  <button
                    type="button"
                    className={`fc-sandbox-mode-btn${sandboxPreviewMode === 'dark' ? ' active' : ''}`}
                    onClick={() => setSandboxPreviewMode('dark')}
                    title="Inspect Dark Mode appearance"
                  >
                    🌙 Dark
                  </button>
                  <button
                    type="button"
                    className={`fc-sandbox-mode-btn${sandboxPreviewMode === 'light' ? ' active' : ''}`}
                    onClick={() => setSandboxPreviewMode('light')}
                    title="Inspect Light Mode appearance"
                  >
                    ☀️ Light
                  </button>
                </div>
              </div>

              {/* Isolated preview sandbox card using CSS custom properties */}
              <div
                className={`fc-sandbox-container mode-${sandboxPreviewMode}`}
                style={{
                  '--sb-bg': sandboxPalette.background,
                  '--sb-primary': sandboxPalette.primary,
                  '--sb-secondary': sandboxPalette.secondary,
                  '--sb-accent': sandboxPalette.accent,
                  '--sb-accent-sec': sandboxPalette.accentSecondary,
                  '--sb-fg': sandboxPalette.foreground,
                  '--sb-card-bg': sandboxPreviewMode === 'dark' ? sandboxPalette.secondary : '#FFFFFF',
                  '--sb-input-bg': sandboxPreviewMode === 'dark' ? 'rgba(0,0,0,0.25)' : '#FFFFFF',
                  '--sb-border': sandboxPreviewMode === 'dark' ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)',
                }}
              >
                {/* Mini Top Header Representation */}
                <div className="fc-sb-header">
                  <div className="fc-sb-brand">
                    <span className="fc-sb-brand-mark" />
                    <span className="fc-sb-brand-name">FrameCheck</span>
                  </div>
                  <div className="fc-sb-nav">
                    <span className="fc-sb-nav-item active">Dashboard</span>
                    <span className="fc-sb-nav-item">Analytics</span>
                    <span className="fc-sb-nav-item">Review</span>
                  </div>
                  <div className="fc-sb-avatar" />
                </div>

                {/* Workspace Stage Preview */}
                <div className="fc-sb-stage">
                  <div className="fc-sb-card">
                    <div className="fc-sb-card-top">
                      <span className="fc-sb-badge">Batch #1042</span>
                      <div className="fc-sb-status-dots">
                        <span className="fc-dot-green" title="Approved (semantic green preserved)" />
                        <span className="fc-dot-orange" title="In Progress (semantic orange preserved)" />
                        <span className="fc-dot-red" title="Needs Revision (semantic red preserved)" />
                      </div>
                    </div>
                    <h4 className="fc-sb-card-title">Homepage Hero Redesign</h4>
                    <p className="fc-sb-card-text">
                      High-resolution visual review of banner assets and layout spacing.
                    </p>

                    {/* Interactive States Demonstration */}
                    <div className="fc-sb-actions">
                      <button type="button" className="fc-sb-btn-primary">
                        Primary Action
                      </button>
                      <button type="button" className="fc-sb-btn-secondary">
                        Secondary
                      </button>
                    </div>
                  </div>

                  {/* Settings Panel & Tool Rail Sample */}
                  <div className="fc-sb-panel">
                    <span className="fc-sb-panel-title">Settings &amp; Tools</span>
                    <div className="fc-sb-tool-row">
                      <span className="fc-sb-tool-btn active" title="Active Tool">Pen</span>
                      <span className="fc-sb-tool-btn" title="Selector">Arrow</span>
                      <span className="fc-sb-tool-btn" title="Box">Rect</span>
                    </div>
                    <div className="fc-sb-input-mock">
                      <span>Stroke: 4px</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* ====================================================================
          Saved Themes Management Grid
          ==================================================================== */}
      <section className="fc-saved-themes-section" aria-label="Saved themes list">
        <div className="fc-section-header">
          <div>
            <h2 className="fc-section-title">Saved Application Themes ({themes.length})</h2>
            <p className="fc-section-subtitle">
              Manage custom themes. Each theme contains Dark and Light mode palettes. Only one theme can be globally active.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="fc-table-state" aria-busy="true">
            <div className="fc-spinner-row">
              <span className="fc-spinner" aria-hidden="true" />
              <span>Loading saved themes…</span>
            </div>
          </div>
        ) : themes.length === 0 ? (
          <div className="fc-table-state">No themes found.</div>
        ) : (
          <div className="fc-themes-grid">
            {themes.map((theme) => {
              const isActive = Boolean(theme.is_active);
              const isDefault = Boolean(theme.is_default);
              const isSavingThis = actionInProgress && actionTargetId === theme.id;

              const darkPalette = theme.colors?.dark || { ...theme.colors };
              const lightPalette = theme.colors?.light || DEFAULT_THEME_PALETTES.light;

              return (
                <div
                  key={theme.id}
                  className={`fc-theme-card${isActive ? ' fc-theme-card-active' : ''}`}
                >
                  <div className="fc-theme-card-header">
                    <div className="fc-theme-card-title-wrap">
                      <h3 className="fc-theme-card-name">{theme.name}</h3>
                      <div className="fc-theme-badges">
                        {isActive ? (
                          <span className="fc-status-badge fc-status-badge-active">
                            <span className="fc-status-dot-pulse" aria-hidden="true" />
                            Active Globally
                          </span>
                        ) : (
                          <span className="fc-status-badge fc-status-badge-inactive">Inactive</span>
                        )}
                        {isDefault ? (
                          <span className="fc-default-badge" title="Built-in default theme">Default</span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Dual Palettes Swatches Grid */}
                  <div className="fc-theme-card-palettes">
                    {/* Dark Swatch Row */}
                    <div className="fc-card-palette-row">
                      <span className="fc-palette-row-tag">🌙 Dark</span>
                      <div className="fc-card-palette-chips">
                        {COLOR_ROLES.map(({ key, label }) => {
                          const hex = darkPalette[key] || '#000000';
                          return (
                            <span
                              key={key}
                              className="fc-card-chip"
                              style={{ backgroundColor: hex }}
                              title={`Dark ${label}: ${hex}`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {/* Light Swatch Row */}
                    <div className="fc-card-palette-row">
                      <span className="fc-palette-row-tag">☀️ Light</span>
                      <div className="fc-card-palette-chips">
                        {COLOR_ROLES.map(({ key, label }) => {
                          const hex = lightPalette[key] || '#FFFFFF';
                          return (
                            <span
                              key={key}
                              className="fc-card-chip"
                              style={{ backgroundColor: hex }}
                              title={`Light ${label}: ${hex}`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Theme Actions */}
                  <div className="fc-theme-card-actions">
                    <div className="fc-theme-actions-left">
                      {isActive ? (
                        <span className="fc-active-indicator-label">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                          Currently Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="fc-btn fc-btn-primary fc-btn-sm"
                          onClick={() => handleActivate(theme)}
                          disabled={actionInProgress}
                        >
                          {isSavingThis ? 'Activating…' : 'Activate Globally'}
                        </button>
                      )}
                    </div>

                    <div className="fc-theme-actions-right">
                      <button
                        type="button"
                        className="fc-action-icon-btn"
                        onClick={() => handleStartEdit(theme)}
                        title="Edit dual palette colors and name"
                        disabled={actionInProgress}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="fc-action-icon-btn"
                        onClick={() => handleDuplicate(theme)}
                        title="Duplicate this theme"
                        disabled={actionInProgress}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="fc-action-icon-btn"
                        onClick={() => setThemeToReset(theme)}
                        title="Reset colors to default dual palettes"
                        disabled={actionInProgress}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="1 4 1 10 7 10" />
                          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="fc-action-icon-btn fc-action-icon-danger"
                        onClick={() => setThemeToDelete(theme)}
                        title={isActive ? 'Active theme cannot be deleted' : 'Delete theme'}
                        disabled={actionInProgress || isActive || themes.length <= 1}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="3 6 5 6 21 6" />
                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ====================================================================
          Delete Theme Confirmation Modal
          ==================================================================== */}
      {themeToDelete ? (
        <div className="fc-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="fc-delete-modal-title">
          <div className="fc-confirm-modal-card">
            <h3 id="fc-delete-modal-title" className="fc-confirm-modal-title">
              Delete Theme &ldquo;{themeToDelete.name}&rdquo;?
            </h3>
            <p className="fc-confirm-modal-desc">
              Are you sure you want to delete this saved theme? This action permanently removes it from the database and cannot be undone.
            </p>
            <div className="fc-confirm-modal-actions">
              <button
                type="button"
                className="fc-btn fc-btn-secondary"
                onClick={() => setThemeToDelete(null)}
                disabled={actionInProgress}
              >
                Cancel
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-danger"
                onClick={handleConfirmDelete}
                disabled={actionInProgress}
              >
                {actionInProgress ? 'Deleting…' : 'Delete Theme'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ====================================================================
          Reset Theme Confirmation Modal
          ==================================================================== */}
      {themeToReset ? (
        <div className="fc-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="fc-reset-modal-title">
          <div className="fc-confirm-modal-card">
            <h3 id="fc-reset-modal-title" className="fc-confirm-modal-title">
              Reset Colors for &ldquo;{themeToReset.name}&rdquo;?
            </h3>
            <p className="fc-confirm-modal-desc">
              This will reset all 12 colors to FrameCheck&rsquo;s default Figma-inspired dual palettes.
            </p>
            <div className="fc-confirm-modal-actions">
              <button
                type="button"
                className="fc-btn fc-btn-secondary"
                onClick={() => setThemeToReset(null)}
                disabled={actionInProgress}
              >
                Cancel
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-primary"
                onClick={handleConfirmReset}
                disabled={actionInProgress}
              >
                {actionInProgress ? 'Resetting…' : 'Reset Colors'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
