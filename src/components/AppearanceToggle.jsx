import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext.jsx';
import './AppearanceToggle.css';

/**
 * Global Appearance Mode Toggle
 *
 * Placed in the persistent application header immediately beside the Notifications button.
 * Controls the user's personal appearance preference across all authenticated pages:
 * - Light Mode (☀️)
 * - Dark Mode (🌙)
 * - System Default (💻, mirrors OS prefers-color-scheme)
 *
 * Clicking the button cycles immediately through Dark -> Light -> System -> Dark.
 * Right-clicking or clicking the options dropdown allows direct selection.
 * Persists cross-session and cross-device via ThemeContext.
 */
export function AppearanceToggle() {
  const { appearanceMode, resolvedMode, setAppearanceMode } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef(null);

  // Close menu on click outside or Escape
  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDownOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDownOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  // Main button click: toggles directly between Light and Dark mode
  const handleToggleClick = (e) => {
    e.preventDefault();
    setAppearanceMode(resolvedMode === 'dark' ? 'light' : 'dark');
  };

  // Secondary context-menu or menu toggle for direct selection
  const handleContextMenu = (e) => {
    e.preventDefault();
    setMenuOpen((prev) => !prev);
  };

  const handleSelectMode = (mode) => {
    setAppearanceMode(mode);
    setMenuOpen(false);
  };

  const getModeLabel = (mode) => {
    switch (mode) {
      case 'dark':
        return 'Dark Mode';
      case 'light':
        return 'Light Mode';
      case 'system':
      default:
        return `System (${resolvedMode})`;
    }
  };

  return (
    <div className="fc-appearance-toggle-container" ref={containerRef}>
      <button
        type="button"
        className="fc-theme-toggle-btn"
        onClick={handleToggleClick}
        onContextMenu={handleContextMenu}
        title={`Current: ${getModeLabel(appearanceMode)} — Click to switch to ${resolvedMode === 'dark' ? 'Light' : 'Dark'} mode (right-click for options)`}
        aria-label={`Switch to ${resolvedMode === 'dark' ? 'light' : 'dark'} mode (currently ${resolvedMode})`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        {resolvedMode === 'dark' ? (
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="5" />
            <line x1="12" y1="1" x2="12" y2="3" />
            <line x1="12" y1="21" x2="12" y2="23" />
            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
            <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
            <line x1="1" y1="12" x2="3" y2="12" />
            <line x1="21" y1="12" x2="23" y2="12" />
            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
            <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
          </svg>
        ) : (
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
        )}
      </button>

      {/* Optional Direct Selection Dropdown Menu */}
      {menuOpen && (
        <div className="fc-appearance-menu" role="menu" aria-label="Choose appearance mode">
          <div className="fc-appearance-menu-header">
            <span>Appearance</span>
          </div>

          <button
            type="button"
            className={`fc-appearance-menu-item ${appearanceMode === 'light' ? 'active' : ''}`}
            onClick={() => handleSelectMode('light')}
            role="menuitem"
          >
            <span className="fc-appearance-item-icon">☀️</span>
            <span className="fc-appearance-item-label">Light Mode</span>
            {appearanceMode === 'light' && <span className="fc-appearance-item-check">✓</span>}
          </button>

          <button
            type="button"
            className={`fc-appearance-menu-item ${appearanceMode === 'dark' ? 'active' : ''}`}
            onClick={() => handleSelectMode('dark')}
            role="menuitem"
          >
            <span className="fc-appearance-item-icon">🌙</span>
            <span className="fc-appearance-item-label">Dark Mode</span>
            {appearanceMode === 'dark' && <span className="fc-appearance-item-check">✓</span>}
          </button>

          <button
            type="button"
            className={`fc-appearance-menu-item ${appearanceMode === 'system' ? 'active' : ''}`}
            onClick={() => handleSelectMode('system')}
            role="menuitem"
          >
            <span className="fc-appearance-item-icon">💻</span>
            <div className="fc-appearance-item-text">
              <span className="fc-appearance-item-label">System Default</span>
              <span className="fc-appearance-item-sub">Matches OS ({resolvedMode})</span>
            </div>
            {appearanceMode === 'system' && <span className="fc-appearance-item-check">✓</span>}
          </button>
        </div>
      )}
    </div>
  );
}
