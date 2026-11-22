import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ANNOTATION_COLORS,
  ANNOTATION_MARKERS,
  ANNOTATION_PRIORITIES,
  ANNOTATION_STAMPS,
  ARROW_HEAD_STYLES,
  DEFAULT_ANNOTATION_STYLE,
  FONT_FAMILY_OPTIONS,
  FONT_SIZE_OPTIONS,
  LINE_STYLES,
  PRIORITY_CONFIG,
  STROKE_WIDTH_OPTIONS,
  getReviewerColor,
} from '../services/annotationState.js';
import './AnnotationToolbar.css';

function getInitials(name) {
  if (!name) return 'R';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * 14 annotation tools supported by FrameCheck 2.0.
 * Preserves all tool IDs, shortcuts, and default labels.
 */
export const ANNOTATION_TOOLS = [
  // --- Group A: Selection & Navigation ---
  {
    id: 'select',
    label: 'Select',
    shortcut: 'V',
    title: 'Select / Move (V)',
    group: 'select',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M3 2l10 6-5.5 1.5L6 14.5 3 2z" />
      </svg>
    ),
  },
  {
    id: 'pan',
    label: 'Pan',
    shortcut: 'H',
    title: 'Pan View (H or hold Space)',
    group: 'select',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4.5 7.5V3a1 1 0 0 1 2 0v4m0-3a1 1 0 0 1 2 0v3.5m0-3a1 1 0 0 1 2 0v4.5m0-1a1 1 0 0 1 2 0V11a4 4 0 0 1-4 4H7.5A4.5 4.5 0 0 1 3 10.5V7a1 1 0 0 1 1.5-.86" />
      </svg>
    ),
  },

  // --- Group B: Drawing Tools ---
  {
    id: 'rectangle',
    label: 'Rect',
    shortcut: 'R',
    title: 'Draw Rectangle (R)',
    group: 'draw',
    hint: 'Click & drag on image to draw a rectangle',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="2.5" y="3.5" width="11" height="9" rx="1.5" />
      </svg>
    ),
  },
  {
    id: 'circle',
    label: 'Circle',
    shortcut: 'C',
    title: 'Draw Circle (C)',
    group: 'draw',
    hint: 'Click & drag on image to draw a circle',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="8" cy="8" r="6" />
      </svg>
    ),
  },
  {
    id: 'arrow',
    label: 'Arrow',
    shortcut: 'A',
    title: 'Draw Arrow (A)',
    group: 'draw',
    hint: 'Click & drag from start to point an arrow',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <line x1="3" y1="13" x2="13" y2="3" />
        <polyline points="6 3 13 3 13 10" />
      </svg>
    ),
  },
  {
    id: 'line',
    label: 'Line',
    shortcut: 'L',
    title: 'Straight Line (L)',
    group: 'draw',
    hint: 'Click & drag to draw a straight line',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <line x1="3" y1="13" x2="13" y2="3" />
      </svg>
    ),
  },
  {
    id: 'pencil',
    label: 'Pencil',
    shortcut: 'P',
    title: 'Freehand Pencil (P)',
    group: 'draw',
    hint: 'Drag freely on the image to sketch',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11.5 2.5a1.414 1.414 0 0 1 2 2L5 13H2.5v-2.5l8.5-8.5z" />
      </svg>
    ),
  },
  {
    id: 'highlighter',
    label: 'Highlight',
    shortcut: 'I',
    title: 'Freehand Highlighter (I)',
    group: 'draw',
    hint: 'Drag across content to apply transparent highlight',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9.5 2.5l4 4L6 14H2v-4L9.5 2.5z" />
        <line x1="2" y1="14" x2="8" y2="14" strokeWidth="2.5" />
      </svg>
    ),
  },
  {
    id: 'polygon',
    label: 'Polygon',
    shortcut: 'G',
    title: 'Draw Polygon (G)',
    group: 'draw',
    hint: 'Click points to create boundary, double-click to close',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polygon points="8 2 14 6 12 13 4 13 2 6" />
      </svg>
    ),
  },
  {
    id: 'cloud',
    label: 'Cloud',
    shortcut: 'U',
    title: 'Revision Cloud (U)',
    group: 'draw',
    hint: 'Click & drag to mark an area with revision arcs',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4.5 13h8a3.5 3.5 0 0 0 1.2-6.8A4.5 4.5 0 0 0 5 5a3.5 3.5 0 0 0-.5 8z" />
      </svg>
    ),
  },
  {
    id: 'callout',
    label: 'Callout',
    shortcut: 'T',
    title: 'Text Callout (T)',
    group: 'draw',
    hint: 'Click on image to place a callout bubble',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 3h12a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6l-3.5 3v-3H2a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      </svg>
    ),
  },
  {
    id: 'textbox',
    label: 'Text',
    shortcut: 'X',
    title: 'Text Box (X)',
    group: 'draw',
    hint: 'Click & drag or click to insert text box',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2" y="2" width="12" height="12" rx="2" strokeDasharray="3 2" />
        <path d="M5.5 5.5h5M8 5.5v6" />
      </svg>
    ),
  },
  {
    id: 'marker',
    label: 'Marker',
    shortcut: 'M',
    title: 'Numbered Marker Pin (M)',
    group: 'draw',
    hint: 'Click on image to drop a numbered feedback pin',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M8 1a4.5 4.5 0 0 0-4.5 4.5c0 3.2 4.5 9.5 4.5 9.5s4.5-6.3 4.5-9.5A4.5 4.5 0 0 0 8 1zm0 6a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z" />
      </svg>
    ),
  },
  {
    id: 'blur',
    label: 'Blur',
    shortcut: 'B',
    title: 'Blur / Redact Area (B)',
    group: 'draw',
    hint: 'Click & drag over sensitive text or private regions',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2" y="2" width="12" height="12" rx="2" />
        <circle cx="5.5" cy="5.5" r="1" fill="currentColor" />
        <circle cx="10.5" cy="5.5" r="1" fill="currentColor" />
        <circle cx="5.5" cy="10.5" r="1" fill="currentColor" />
        <circle cx="10.5" cy="10.5" r="1" fill="currentColor" />
        <circle cx="8" cy="8" r="1" fill="currentColor" />
      </svg>
    ),
  },
];

export const SELECTION_TOOLS = ANNOTATION_TOOLS.filter((t) => t.group === 'select');
export const DRAWING_TOOLS = ANNOTATION_TOOLS.filter((t) => t.group === 'draw');

export const SHAPE_TOOLS = DRAWING_TOOLS.filter((t) => ['rectangle', 'circle', 'polygon', 'cloud'].includes(t.id));
export const LINE_TOOLS = DRAWING_TOOLS.filter((t) => ['arrow', 'line'].includes(t.id));
export const FREEHAND_TOOLS = DRAWING_TOOLS.filter((t) => ['pencil', 'highlighter'].includes(t.id));
export const TEXT_TOOLS = DRAWING_TOOLS.filter((t) => ['callout', 'textbox'].includes(t.id));
export const PIN_TOOLS = DRAWING_TOOLS.filter((t) => ['marker', 'blur'].includes(t.id));

export const QUICK_SWATCH_COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6'];

/**
 * Built-in style presets for rapid reviewer styling.
 */
export const ANNOTATION_STYLE_PRESETS = [
  {
    id: 'default',
    label: 'Default',
    title: 'Standard 3px solid line',
    style: { strokeWidth: 3, lineStyle: 'solid', strokeOpacity: 1, fillEnabled: false },
  },
  {
    id: 'subtle',
    label: 'Subtle',
    title: 'Light 1.5px outline',
    style: { strokeWidth: 1.5, lineStyle: 'solid', strokeOpacity: 0.7, fillEnabled: false },
  },
  {
    id: 'highlight',
    label: 'Filled',
    title: '2px border with 20% transparent color fill',
    style: { strokeWidth: 2, lineStyle: 'solid', strokeOpacity: 1, fillEnabled: true, fillOpacity: 0.2 },
  },
  {
    id: 'dashed',
    label: 'Dashed',
    title: '2.5px dashed border for revisions',
    style: { strokeWidth: 2.5, lineStyle: 'dashed', strokeOpacity: 1, fillEnabled: false },
  },
];

/**
 * Figma-style Left Vertical Toolbar and Fixed Settings Panel for FrameCheck 2.0.
 */
export function AnnotationToolbar({
  toolMode,
  onToolModeChange,
  activeDrawColor,
  onColorSelect,
  selectedAnnotation,
  canEditSelected = false,
  hasDraft = false,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onDeleteSelected,
  isSyncing = false,
  readOnly = false,
  disabled = false,
  zoom = 1,
  zoomPercent = 100,
  onZoomIn,
  onZoomOut,
  onFitToScreen,
  onActualSize,
  onResetView,
  isAtMinZoom = false,
  isAtMaxZoom = false,
  isFocusMode = false,
  onToggleFocusMode = null,
  activeDrawStyle = DEFAULT_ANNOTATION_STYLE,
  onStyleChange = null,
  activeLayerId = 'default',
  onActiveLayerChange = null,
  layers = [],
  lockedLayerIds = new Set(),
  selectedAnnotationIds = [],
  onOpenLayerManager = null,
  onOpenPropertiesModal = null,
  isPropertiesOpen = false,
  onMoveAnnotationLayer = null,
  onBulkMoveLayer = null,
  onBulkDelete = null,
  onUpdateAnnotationAssignment = null,
  onUpdateAnnotationPriority = null,
  mentionableUsers = [],
  toolbarPosition = 'top',
  toolbarDensity = 'comfortable',
  rotation = 0,
  onRotateCW = null,
  onRotateCCW = null,
  onResetRotation = null,
  isMagnifierActive = false,
  onToggleMagnifier = null,
  autosaveStatus = 'saved',
  onRetryAutosave = null,
  onOpenTemplates = null,
  onOpenShortcuts = null,
  shortcuts = {},
}) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(true);

  // Keyboard shortcut (Alt+T) to toggle toolbar collapse/expand
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        setIsCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const effectiveColor = selectedAnnotation ? selectedAnnotation.color : activeDrawColor;
  const isSelectedResolved = selectedAnnotation?.status === 'resolved';
  const isSelectedLayerLocked = selectedAnnotation
    ? lockedLayerIds.has(selectedAnnotation.layerId || 'default')
    : false;
  const isMultiSelected = selectedAnnotationIds.length > 1;

  const tbEligibleReviewers = useMemo(() => {
    return (mentionableUsers || []).filter(
      (u) => u.role === 'reviewer' || u.role === 'admin'
    );
  }, [mentionableUsers]);

  const selectedAssignee = tbEligibleReviewers.find(
    (u) => u.id === selectedAnnotation?.assignedTo
  );
  const selectedAssigneeName =
    selectedAssignee?.displayName ||
    selectedAnnotation?.assigneeName ||
    (selectedAnnotation?.assignedTo ? 'Reviewer' : 'Unassigned');

  const colorLocked =
    disabled ||
    isSyncing ||
    Boolean(selectedAnnotation && (!canEditSelected || isSelectedResolved || isSelectedLayerLocked));
  const deleteLocked = isMultiSelected
    ? disabled || isSyncing
    : disabled || isSyncing || !selectedAnnotation || !canEditSelected || isSelectedLayerLocked;

  const currentToolType = useMemo(() => {
    if (selectedAnnotation) {
      return (
        selectedAnnotation.type ||
        selectedAnnotation.geometry?.type ||
        selectedAnnotation.geometry?.tool ||
        'circle'
      );
    }
    return toolMode === 'draw' ? 'circle' : toolMode;
  }, [selectedAnnotation, toolMode]);

  const activeToolDef = useMemo(() => {
    return ANNOTATION_TOOLS.find((t) => t.id === toolMode) || ANNOTATION_TOOLS[0];
  }, [toolMode]);

  const supportsLineStyle = currentToolType !== 'highlighter';
  const supportsFill = [
    'circle',
    'rectangle',
    'polygon',
    'cloud',
    'textbox',
    'callout',
  ].includes(currentToolType);
  const supportsArrowHead = currentToolType === 'arrow';
  const supportsTypography =
    currentToolType === 'textbox' || currentToolType === 'callout';

  const effectiveLayerId = selectedAnnotation ? selectedAnnotation.layerId || 'default' : activeLayerId;

  // If collapsed, display floating restore pill at left edge
  if (isCollapsed) {
    return (
      <div className="fc-figma-collapsed-wrapper">
        <button
          type="button"
          className="fc-figma-expand-pill"
          onClick={() => setIsCollapsed(false)}
          title="Show Annotation Toolbar (Alt+T)"
          aria-label="Expand Annotation Toolbar"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M5 2.5l6 5.5-6 5.5V2.5z" />
          </svg>
          <span>Tools</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      className="fc-figma-toolbar-container"
      aria-label="Annotation and Drawing Tools"
    >
      {/* ===================================================================
          1. LEFT VERTICAL TOOL RAIL (Width: 48px)
          =================================================================== */}
      <nav className="fc-figma-tool-rail" aria-label="Tools Rail">
        {/* Rail Header: Collapse Toolbar Button */}
        <button
          type="button"
          className="fc-figma-rail-btn fc-figma-collapse-btn"
          onClick={() => setIsCollapsed(true)}
          title="Hide Toolbar (Alt+T)"
          aria-label="Hide Toolbar"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="10 3 5 8 10 13" />
          </svg>
        </button>

        <span className="fc-figma-rail-divider" aria-hidden="true" />

        {/* Navigation Group (Select, Pan) */}
        <div className="fc-figma-rail-group" role="group" aria-label="Navigation tools">
          {SELECTION_TOOLS.map((tool) => {
            const isActive = toolMode === tool.id && !selectedAnnotation;
            return (
              <button
                key={tool.id}
                type="button"
                className={`fc-figma-rail-btn${isActive ? ' fc-figma-rail-btn-active' : ''}`}
                onClick={() => onToolModeChange?.(tool.id)}
                disabled={disabled}
                title={tool.title}
                aria-pressed={isActive}
                aria-label={tool.label}
              >
                {tool.icon}
                <span className="fc-figma-rail-shortcut">{tool.shortcut}</span>
              </button>
            );
          })}
        </div>

        <span className="fc-figma-rail-divider" aria-hidden="true" />

        {/* Primary Shapes & Lines (Rect, Circle, Arrow, Line) */}
        <div className="fc-figma-rail-group" role="group" aria-label="Basic shape tools">
          {[ANNOTATION_TOOLS[2], ANNOTATION_TOOLS[3], ANNOTATION_TOOLS[4], ANNOTATION_TOOLS[5]].map((tool) => {
            const isActive = toolMode === tool.id && !selectedAnnotation;
            return (
              <button
                key={tool.id}
                type="button"
                className={`fc-figma-rail-btn${isActive ? ' fc-figma-rail-btn-active' : ''}`}
                onClick={() => onToolModeChange?.(tool.id)}
                disabled={disabled || readOnly}
                title={tool.title}
                aria-pressed={isActive}
                aria-label={tool.label}
              >
                {tool.icon}
                <span className="fc-figma-rail-shortcut">{tool.shortcut}</span>
              </button>
            );
          })}
        </div>

        <span className="fc-figma-rail-divider" aria-hidden="true" />

        {/* Freehand Tools (Pencil, Highlighter) */}
        <div className="fc-figma-rail-group" role="group" aria-label="Freehand tools">
          {[ANNOTATION_TOOLS[6], ANNOTATION_TOOLS[7]].map((tool) => {
            const isActive = toolMode === tool.id && !selectedAnnotation;
            return (
              <button
                key={tool.id}
                type="button"
                className={`fc-figma-rail-btn${isActive ? ' fc-figma-rail-btn-active' : ''}`}
                onClick={() => onToolModeChange?.(tool.id)}
                disabled={disabled || readOnly}
                title={tool.title}
                aria-pressed={isActive}
                aria-label={tool.label}
              >
                {tool.icon}
                <span className="fc-figma-rail-shortcut">{tool.shortcut}</span>
              </button>
            );
          })}
        </div>

        <span className="fc-figma-rail-divider" aria-hidden="true" />

        {/* Advanced & Review Tools (Polygon, Cloud, Callout, Text, Marker, Blur) */}
        <div className="fc-figma-rail-group" role="group" aria-label="Review and markup tools">
          {[
            ANNOTATION_TOOLS[8],
            ANNOTATION_TOOLS[9],
            ANNOTATION_TOOLS[10],
            ANNOTATION_TOOLS[11],
            ANNOTATION_TOOLS[12],
            ANNOTATION_TOOLS[13],
          ].map((tool) => {
            const isActive = toolMode === tool.id && !selectedAnnotation;
            return (
              <button
                key={tool.id}
                type="button"
                className={`fc-figma-rail-btn${isActive ? ' fc-figma-rail-btn-active' : ''}`}
                onClick={() => onToolModeChange?.(tool.id)}
                disabled={disabled || readOnly}
                title={tool.title}
                aria-pressed={isActive}
                aria-label={tool.label}
              >
                {tool.icon}
                <span className="fc-figma-rail-shortcut">{tool.shortcut}</span>
              </button>
            );
          })}
        </div>

        <span className="fc-figma-rail-divider" aria-hidden="true" />

        {/* History Actions (Undo, Redo, Delete) */}
        <div className="fc-figma-rail-group" role="group" aria-label="History and actions">
          <button
            type="button"
            className="fc-figma-rail-btn"
            onClick={onUndo}
            disabled={disabled || isSyncing || !canUndo}
            title="Undo last action (Ctrl+Z)"
            aria-label="Undo"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="4 7 1 4 4 1" />
              <path d="M1 4h9a4 4 0 0 1 4 4v2" />
            </svg>
          </button>
          <button
            type="button"
            className="fc-figma-rail-btn"
            onClick={onRedo}
            disabled={disabled || isSyncing || !canRedo}
            title="Redo last undone action (Ctrl+Y)"
            aria-label="Redo"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="12 7 15 4 12 1" />
              <path d="M15 4H6a4 4 0 0 0-4 4v2" />
            </svg>
          </button>
          {(selectedAnnotation || isMultiSelected) ? (
            <button
              type="button"
              className="fc-figma-rail-btn fc-figma-rail-btn-danger"
              onClick={() => {
                if (isMultiSelected) {
                  onBulkDelete?.(selectedAnnotationIds);
                } else {
                  onDeleteSelected?.();
                }
              }}
              disabled={deleteLocked}
              title={
                isMultiSelected
                  ? `Delete ${selectedAnnotationIds.length} annotations (Del)`
                  : `Delete #${selectedAnnotation?.displayNumber} (Del)`
              }
              aria-label="Delete selected annotation"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="2 4 14 4" />
                <path d="M5 4V2.5A1.5 1.5 0 0 1 6.5 1h3A1.5 1.5 0 0 1 11 2.5V4" />
                <path d="M13 4v9.5A1.5 1.5 0 0 1 11.5 15h-7A1.5 1.5 0 0 1 3 13.5V4" />
              </svg>
            </button>
          ) : null}
        </div>

        {/* Spacer to push utilities to bottom */}
        <div className="fc-figma-rail-spacer" />

        {/* Bottom Utility Controls */}
        <div className="fc-figma-rail-group fc-figma-rail-bottom" role="group" aria-label="Utilities">
          {onOpenTemplates ? (
            <button
              type="button"
              className="fc-figma-rail-btn"
              onClick={(e) => onOpenTemplates(e.currentTarget)}
              title="Annotation Templates"
              aria-label="Templates"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M3 9h18M9 21V9" />
              </svg>
            </button>
          ) : null}

          {onOpenShortcuts ? (
            <button
              type="button"
              className="fc-figma-rail-btn"
              onClick={(e) => onOpenShortcuts(e.currentTarget)}
              title="Keyboard Shortcuts"
              aria-label="Shortcuts"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="4" width="20" height="16" rx="2" />
                <path d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M8 12h.001M12 12h.001M16 12h.001M6 16h12" />
              </svg>
            </button>
          ) : null}

          {onToggleFocusMode && !isFocusMode ? (
            <button
              type="button"
              className="fc-figma-rail-btn"
              onClick={onToggleFocusMode}
              title={`Focus Mode (${shortcuts.view_focus_mode || 'F'})`}
              aria-label="Focus Mode"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 6V2h4m8 4V2h-4M2 10v4h4m8-4v4h-4" />
              </svg>
            </button>
          ) : null}

          {/* Settings Panel Toggle */}
          <button
            type="button"
            className={`fc-figma-rail-btn${isSettingsOpen ? ' fc-figma-rail-btn-active' : ''}`}
            onClick={() => setIsSettingsOpen(!isSettingsOpen)}
            title={isSettingsOpen ? 'Hide Tool Settings' : 'Show Tool Settings'}
            aria-pressed={isSettingsOpen}
            aria-label="Toggle Settings Panel"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="4" y1="21" x2="4" y2="14" />
              <line x1="4" y1="10" x2="4" y2="3" />
              <line x1="12" y1="21" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12" y2="3" />
              <line x1="20" y1="21" x2="20" y2="16" />
              <line x1="20" y1="12" x2="20" y2="3" />
              <line x1="1" y1="14" x2="7" y2="14" />
              <line x1="9" y1="8" x2="15" y2="8" />
              <line x1="17" y1="16" x2="23" y2="16" />
            </svg>
          </button>
        </div>
      </nav>

      {/* ===================================================================
          2. COMPACT FIXED SETTINGS PANEL (Width: 232px)
          =================================================================== */}
      {isSettingsOpen ? (
        <section
          className="fc-figma-settings-panel"
          aria-label="Annotation and Tool Settings"
        >
          {/* -------------------------------------------------------------
              CONTEXT A: Annotation Selected
              ------------------------------------------------------------- */}
          {selectedAnnotation || isMultiSelected ? (
            <div className="fc-figma-settings-content">
              {/* Header */}
              <div className="fc-figma-panel-header">
                <div className="fc-figma-header-title-row">
                  <span
                    className="fc-figma-selected-badge"
                    style={{ '--fc-selected-color': selectedAnnotation?.color || '#3b82f6' }}
                  >
                    {isMultiSelected
                      ? `Selected: ${selectedAnnotationIds.length}`
                      : `#${selectedAnnotation?.displayNumber || ''} ${currentToolType.toUpperCase()}`}
                  </span>
                  <button
                    type="button"
                    className="fc-figma-close-btn"
                    onClick={() => onToolModeChange?.(toolMode)}
                    title="Deselect annotation (Esc)"
                    aria-label="Deselect annotation"
                  >
                    ✕
                  </button>
                </div>
                {isSelectedLayerLocked ? (
                  <span className="fc-figma-status-tag is-locked">🔒 Layer Locked</span>
                ) : !canEditSelected ? (
                  <span className="fc-figma-status-tag is-readonly">Read-only</span>
                ) : isSelectedResolved ? (
                  <span className="fc-figma-status-tag is-resolved">✓ Resolved</span>
                ) : null}
              </div>

              {/* Reviewer Color (Read-only, derived automatically from reviewer identity) */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">
                  <span>Reviewer Color</span>
                  <span className="fc-figma-sec-val" style={{ textTransform: 'uppercase' }}>
                    {effectiveColor || '#3b82f6'}
                  </span>
                </div>
                <div className="fc-figma-color-row" style={{ alignItems: 'center' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '4px 10px',
                      backgroundColor: 'rgba(255, 255, 255, 0.05)',
                      borderRadius: '6px',
                      border: '1px solid rgba(255, 255, 255, 0.1)',
                      width: '100%',
                    }}
                  >
                    <span
                      style={{
                        width: '14px',
                        height: '14px',
                        borderRadius: '50%',
                        backgroundColor: effectiveColor || '#3b82f6',
                        border: '1.5px solid #ffffff',
                        flexShrink: 0,
                      }}
                      aria-hidden="true"
                    />
                    <span style={{ fontSize: '11px', color: '#cbd5e1', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {selectedAnnotation?.creatorName || 'Reviewer'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Stroke Width & Opacity */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">
                  <span>Stroke Width</span>
                  <span className="fc-figma-sec-val">
                    {selectedAnnotation?.style?.strokeWidth ?? activeDrawStyle.strokeWidth ?? 3}px
                  </span>
                </div>
                <div className="fc-figma-btn-group">
                  {STROKE_WIDTH_OPTIONS.map((w) => {
                    const currentW = selectedAnnotation?.style?.strokeWidth ?? activeDrawStyle.strokeWidth ?? 3;
                    return (
                      <button
                        key={w}
                        type="button"
                        className={`fc-figma-pill-btn${currentW === w ? ' is-active' : ''}`}
                        onClick={() => {
                          const changes = { strokeWidth: w };
                          if (canEditSelected && !isSelectedResolved) {
                            onStyleChange?.(changes, selectedAnnotation?.id);
                          } else {
                            onStyleChange?.(changes, null);
                          }
                        }}
                      >
                        {w}px
                      </button>
                    );
                  })}
                </div>

                <div className="fc-figma-sec-label" style={{ marginTop: '10px' }}>
                  <span>Stroke Opacity</span>
                  <span className="fc-figma-sec-val">
                    {Math.round((selectedAnnotation?.style?.strokeOpacity ?? activeDrawStyle.strokeOpacity ?? 1) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.1"
                  max="1.0"
                  step="0.05"
                  className="fc-figma-range"
                  value={selectedAnnotation?.style?.strokeOpacity ?? activeDrawStyle.strokeOpacity ?? 1}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    const changes = { strokeOpacity: val };
                    if (canEditSelected && !isSelectedResolved) {
                      onStyleChange?.(changes, selectedAnnotation?.id);
                    } else {
                      onStyleChange?.(changes, null);
                    }
                  }}
                />
              </div>

              {/* Line Style */}
              {supportsLineStyle ? (
                <div className="fc-figma-section">
                  <div className="fc-figma-sec-label">Line Style</div>
                  <div className="fc-figma-btn-group">
                    {LINE_STYLES.map((ls) => {
                      const currentLS = selectedAnnotation?.style?.lineStyle ?? activeDrawStyle.lineStyle ?? 'solid';
                      return (
                        <button
                          key={ls.id}
                          type="button"
                          className={`fc-figma-pill-btn${currentLS === ls.id ? ' is-active' : ''}`}
                          onClick={() => {
                            const changes = { lineStyle: ls.id };
                            if (canEditSelected && !isSelectedResolved) {
                              onStyleChange?.(changes, selectedAnnotation?.id);
                            } else {
                              onStyleChange?.(changes, null);
                            }
                          }}
                        >
                          {ls.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Fill Customization */}
              {supportsFill ? (
                <div className="fc-figma-section">
                  <div className="fc-figma-sec-label">
                    <label className="fc-figma-checkbox-label">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedAnnotation?.style?.fillEnabled ?? activeDrawStyle.fillEnabled)}
                        onChange={(e) => {
                          const changes = { fillEnabled: e.target.checked };
                          if (canEditSelected && !isSelectedResolved) {
                            onStyleChange?.(changes, selectedAnnotation?.id);
                          } else {
                            onStyleChange?.(changes, null);
                          }
                        }}
                      />
                      <span>Fill Area</span>
                    </label>
                  </div>
                  {(selectedAnnotation?.style?.fillEnabled ?? activeDrawStyle.fillEnabled) ? (
                    <div className="fc-figma-sub-slider">
                      <div className="fc-figma-sec-label">
                        <span>Fill Opacity</span>
                        <span className="fc-figma-sec-val">
                          {Math.round(
                            (selectedAnnotation?.style?.fillOpacity ?? activeDrawStyle.fillOpacity ?? 0.2) * 100
                          )}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.05"
                        max="1.0"
                        step="0.05"
                        className="fc-figma-range"
                        value={selectedAnnotation?.style?.fillOpacity ?? activeDrawStyle.fillOpacity ?? 0.2}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          const changes = { fillOpacity: val };
                          if (canEditSelected && !isSelectedResolved) {
                            onStyleChange?.(changes, selectedAnnotation?.id);
                          } else {
                            onStyleChange?.(changes, null);
                          }
                        }}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Arrowheads */}
              {supportsArrowHead ? (
                <div className="fc-figma-section">
                  <div className="fc-figma-sec-label">Arrowhead</div>
                  <div className="fc-figma-btn-group">
                    {ARROW_HEAD_STYLES.map((ah) => {
                      const currentAH = selectedAnnotation?.style?.arrowHead ?? activeDrawStyle.arrowHead ?? 'standard';
                      return (
                        <button
                          key={ah.id}
                          type="button"
                          className={`fc-figma-pill-btn${currentAH === ah.id ? ' is-active' : ''}`}
                          onClick={() => {
                            const changes = { arrowHead: ah.id };
                            if (canEditSelected && !isSelectedResolved) {
                              onStyleChange?.(changes, selectedAnnotation?.id);
                            } else {
                              onStyleChange?.(changes, null);
                            }
                          }}
                        >
                          {ah.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Typography */}
              {supportsTypography ? (
                <div className="fc-figma-section">
                  <div className="fc-figma-sec-label">
                    <span>Typography</span>
                    <span className="fc-figma-sec-val">
                      {selectedAnnotation?.style?.fontSize ?? activeDrawStyle.fontSize ?? 14}px
                    </span>
                  </div>
                  <div className="fc-figma-btn-group">
                    {FONT_SIZE_OPTIONS.map((sz) => {
                      const currentSz = selectedAnnotation?.style?.fontSize ?? activeDrawStyle.fontSize ?? 14;
                      return (
                        <button
                          key={sz}
                          type="button"
                          className={`fc-figma-pill-btn${currentSz === sz ? ' is-active' : ''}`}
                          onClick={() => {
                            const changes = { fontSize: sz };
                            if (canEditSelected && !isSelectedResolved) {
                              onStyleChange?.(changes, selectedAnnotation?.id);
                            } else {
                              onStyleChange?.(changes, null);
                            }
                          }}
                        >
                          {sz}
                        </button>
                      );
                    })}
                  </div>
                  <div className="fc-figma-typography-modifiers" style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                    <button
                      type="button"
                      className={`fc-figma-pill-btn${(selectedAnnotation?.style?.fontWeight ?? activeDrawStyle.fontWeight) === 'bold' ? ' is-active' : ''}`}
                      style={{ fontWeight: 'bold', width: '32px' }}
                      onClick={() => {
                        const isBold = (selectedAnnotation?.style?.fontWeight ?? activeDrawStyle.fontWeight) === 'bold';
                        const changes = { fontWeight: isBold ? 'normal' : 'bold' };
                        if (canEditSelected && !isSelectedResolved) {
                          onStyleChange?.(changes, selectedAnnotation?.id);
                        } else {
                          onStyleChange?.(changes, null);
                        }
                      }}
                    >
                      B
                    </button>
                    <button
                      type="button"
                      className={`fc-figma-pill-btn${(selectedAnnotation?.style?.fontStyle ?? activeDrawStyle.fontStyle) === 'italic' ? ' is-active' : ''}`}
                      style={{ fontStyle: 'italic', width: '32px' }}
                      onClick={() => {
                        const isItalic = (selectedAnnotation?.style?.fontStyle ?? activeDrawStyle.fontStyle) === 'italic';
                        const changes = { fontStyle: isItalic ? 'normal' : 'italic' };
                        if (canEditSelected && !isSelectedResolved) {
                          onStyleChange?.(changes, selectedAnnotation?.id);
                        } else {
                          onStyleChange?.(changes, null);
                        }
                      }}
                    >
                      I
                    </button>
                    <div style={{ display: 'flex', gap: '4px', flex: 1 }}>
                      {FONT_FAMILY_OPTIONS.map((fam) => {
                        const currentFam = selectedAnnotation?.style?.fontFamily ?? activeDrawStyle.fontFamily ?? 'sans-serif';
                        return (
                          <button
                            key={fam.id}
                            type="button"
                            className={`fc-figma-pill-btn${currentFam === fam.id ? ' is-active' : ''}`}
                            style={{ flex: 1, fontSize: '11px' }}
                            onClick={() => {
                              const changes = { fontFamily: fam.id };
                              if (canEditSelected && !isSelectedResolved) {
                                onStyleChange?.(changes, selectedAnnotation?.id);
                              } else {
                                onStyleChange?.(changes, null);
                              }
                            }}
                          >
                            {fam.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Layer Assignment */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">
                  <span>Layer</span>
                  {onOpenLayerManager ? (
                    <button
                      type="button"
                      className="fc-figma-link-btn"
                      onClick={onOpenLayerManager}
                    >
                      Manage…
                    </button>
                  ) : null}
                </div>
                <select
                  className="fc-figma-select"
                  value={effectiveLayerId}
                  onChange={(e) => {
                    const nextLid = e.target.value;
                    if (isMultiSelected) {
                      onBulkMoveLayer?.(selectedAnnotationIds, nextLid);
                    } else if (canEditSelected && !isSelectedResolved && !isSelectedLayerLocked) {
                      onMoveAnnotationLayer?.(selectedAnnotation.id, nextLid);
                    } else {
                      onActiveLayerChange?.(nextLid);
                    }
                  }}
                  disabled={isSelectedLayerLocked || disabled}
                >
                  {layers.map((l) => (
                    <option key={l.id} value={l.id} disabled={lockedLayerIds.has(l.id)}>
                      {l.name} {lockedLayerIds.has(l.id) ? '(Locked 🔒)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Priority & Assignee (if single annotation selected) */}
              {selectedAnnotation ? (
                <>
                  <div className="fc-figma-section">
                    <div className="fc-figma-sec-label">Priority</div>
                    <select
                      className="fc-figma-select"
                      value={selectedAnnotation.priority || 'medium'}
                      onChange={(e) => onUpdateAnnotationPriority?.(selectedAnnotation.id, e.target.value)}
                      disabled={!canEditSelected || isSelectedResolved || isSelectedLayerLocked || disabled}
                    >
                      {ANNOTATION_PRIORITIES.map((pId) => (
                        <option key={pId} value={pId}>
                          {PRIORITY_CONFIG[pId]?.icon} {PRIORITY_CONFIG[pId]?.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="fc-figma-section">
                    <div className="fc-figma-sec-label">Assignee</div>
                    <select
                      className="fc-figma-select"
                      value={selectedAnnotation.assignedTo || ''}
                      onChange={(e) => onUpdateAnnotationAssignment?.(selectedAnnotation.id, e.target.value || null)}
                      disabled={!canEditSelected || isSelectedResolved || isSelectedLayerLocked || disabled}
                    >
                      <option value="">👤 Unassigned</option>
                      {tbEligibleReviewers.map((rev) => (
                        <option key={rev.id} value={rev.id}>
                          {rev.displayName}
                        </option>
                      ))}
                    </select>
                  </div>

                  {onOpenPropertiesModal ? (
                    <div className="fc-figma-section">
                      <button
                        type="button"
                        className={`fc-btn fc-btn-secondary fc-btn-sm fc-structured-props-btn${isPropertiesOpen ? ' is-active' : ''}`}
                        style={{ width: '100%' }}
                        onClick={(e) => onOpenPropertiesModal(selectedAnnotation, e.currentTarget)}
                        title={isPropertiesOpen ? 'Close Structured Properties' : 'Open Structured Properties'}
                        aria-expanded={isPropertiesOpen}
                      >
                        📋 Structured Properties ({selectedAnnotation.customProperties?.length || 0})
                      </button>
                    </div>
                  ) : null}
                </>
              ) : null}

              {/* Delete Action */}
              <div className="fc-figma-section fc-figma-delete-section">
                <button
                  type="button"
                  className="fc-btn fc-btn-danger fc-btn-sm"
                  style={{ width: '100%' }}
                  onClick={() => {
                    if (isMultiSelected) {
                      onBulkDelete?.(selectedAnnotationIds);
                    } else {
                      onDeleteSelected?.();
                    }
                  }}
                  disabled={deleteLocked}
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="2 4 14 4" />
                    <path d="M5 4V2.5A1.5 1.5 0 0 1 6.5 1h3A1.5 1.5 0 0 1 11 2.5V4" />
                    <path d="M13 4v9.5A1.5 1.5 0 0 1 11.5 15h-7A1.5 1.5 0 0 1 3 13.5V4" />
                  </svg>
                  <span>
                    {isMultiSelected
                      ? `Delete (${selectedAnnotationIds.length}) Annotations`
                      : `Delete #${selectedAnnotation?.displayNumber || ''}`}
                  </span>
                </button>
              </div>
            </div>
          ) : toolMode !== 'select' && toolMode !== 'pan' ? (
            /* -------------------------------------------------------------
               CONTEXT B: Drawing Tool Active
               ------------------------------------------------------------- */
            <div className="fc-figma-settings-content">
              {/* Header */}
              <div className="fc-figma-panel-header">
                <div className="fc-figma-tool-header">
                  <span className="fc-figma-tool-title">{activeToolDef.label} Tool</span>
                  <kbd className="fc-figma-kbd">{activeToolDef.shortcut}</kbd>
                </div>
                <p className="fc-figma-tool-hint">{activeToolDef.hint}</p>
              </div>

              {/* Style Presets */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">Style Presets</div>
                <div className="fc-figma-presets-grid">
                  {ANNOTATION_STYLE_PRESETS.map((p) => {
                    const isActive =
                      activeDrawStyle.strokeWidth === p.style.strokeWidth &&
                      activeDrawStyle.lineStyle === p.style.lineStyle &&
                      Boolean(activeDrawStyle.fillEnabled) === Boolean(p.style.fillEnabled);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`fc-figma-pill-btn${isActive ? ' is-active' : ''}`}
                        onClick={() => onStyleChange?.(p.style, null)}
                        title={p.title}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Reviewer Color (Read-only, derived automatically from reviewer identity) */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">
                  <span>Your Reviewer Color</span>
                  <span className="fc-figma-sec-val" style={{ textTransform: 'uppercase' }}>
                    {activeDrawColor || '#3b82f6'}
                  </span>
                </div>
                <div className="fc-figma-color-row" style={{ alignItems: 'center' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '4px 10px',
                      backgroundColor: 'rgba(255, 255, 255, 0.05)',
                      borderRadius: '6px',
                      border: '1px solid rgba(255, 255, 255, 0.1)',
                      width: '100%',
                    }}
                  >
                    <span
                      style={{
                        width: '14px',
                        height: '14px',
                        borderRadius: '50%',
                        backgroundColor: activeDrawColor || '#3b82f6',
                        border: '1.5px solid #ffffff',
                        flexShrink: 0,
                      }}
                      aria-hidden="true"
                    />
                    <span style={{ fontSize: '11px', color: '#cbd5e1' }}>
                      Auto-assigned by reviewer identity
                    </span>
                  </div>
                </div>
              </div>

              {/* Stroke Width & Opacity */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">
                  <span>Stroke Width</span>
                  <span className="fc-figma-sec-val">{activeDrawStyle.strokeWidth || 3}px</span>
                </div>
                <div className="fc-figma-btn-group">
                  {STROKE_WIDTH_OPTIONS.map((w) => {
                    const currentW = activeDrawStyle.strokeWidth || 3;
                    return (
                      <button
                        key={w}
                        type="button"
                        className={`fc-figma-pill-btn${currentW === w ? ' is-active' : ''}`}
                        onClick={() => onStyleChange?.({ strokeWidth: w }, null)}
                      >
                        {w}px
                      </button>
                    );
                  })}
                </div>

                <div className="fc-figma-sec-label" style={{ marginTop: '10px' }}>
                  <span>Opacity</span>
                  <span className="fc-figma-sec-val">
                    {Math.round((activeDrawStyle.strokeOpacity ?? 1) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.1"
                  max="1.0"
                  step="0.05"
                  className="fc-figma-range"
                  value={activeDrawStyle.strokeOpacity ?? 1}
                  onChange={(e) => onStyleChange?.({ strokeOpacity: Number(e.target.value) }, null)}
                />
              </div>

              {/* Line Style */}
              {supportsLineStyle ? (
                <div className="fc-figma-section">
                  <div className="fc-figma-sec-label">Line Style</div>
                  <div className="fc-figma-btn-group">
                    {LINE_STYLES.map((ls) => {
                      const currentLS = activeDrawStyle.lineStyle || 'solid';
                      return (
                        <button
                          key={ls.id}
                          type="button"
                          className={`fc-figma-pill-btn${currentLS === ls.id ? ' is-active' : ''}`}
                          onClick={() => onStyleChange?.({ lineStyle: ls.id }, null)}
                        >
                          {ls.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Fill Controls */}
              {supportsFill ? (
                <div className="fc-figma-section">
                  <div className="fc-figma-sec-label">
                    <label className="fc-figma-checkbox-label">
                      <input
                        type="checkbox"
                        checked={Boolean(activeDrawStyle.fillEnabled)}
                        onChange={(e) => onStyleChange?.({ fillEnabled: e.target.checked }, null)}
                      />
                      <span>Fill Area</span>
                    </label>
                  </div>
                  {activeDrawStyle.fillEnabled ? (
                    <div className="fc-figma-sub-slider">
                      <div className="fc-figma-sec-label">
                        <span>Fill Opacity</span>
                        <span className="fc-figma-sec-val">
                          {Math.round((activeDrawStyle.fillOpacity ?? 0.2) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.05"
                        max="1.0"
                        step="0.05"
                        className="fc-figma-range"
                        value={activeDrawStyle.fillOpacity ?? 0.2}
                        onChange={(e) => onStyleChange?.({ fillOpacity: Number(e.target.value) }, null)}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Arrowhead options */}
              {supportsArrowHead ? (
                <div className="fc-figma-section">
                  <div className="fc-figma-sec-label">Arrowhead</div>
                  <div className="fc-figma-btn-group">
                    {ARROW_HEAD_STYLES.map((ah) => {
                      const currentAH = activeDrawStyle.arrowHead || 'standard';
                      return (
                        <button
                          key={ah.id}
                          type="button"
                          className={`fc-figma-pill-btn${currentAH === ah.id ? ' is-active' : ''}`}
                          onClick={() => onStyleChange?.({ arrowHead: ah.id }, null)}
                        >
                          {ah.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Target Drawing Layer */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">
                  <span>Drawing Layer</span>
                  {onOpenLayerManager ? (
                    <button
                      type="button"
                      className="fc-figma-link-btn"
                      onClick={onOpenLayerManager}
                    >
                      Manage…
                    </button>
                  ) : null}
                </div>
                <select
                  className="fc-figma-select"
                  value={activeLayerId}
                  onChange={(e) => onActiveLayerChange?.(e.target.value)}
                >
                  {layers.map((l) => (
                    <option key={l.id} value={l.id} disabled={lockedLayerIds.has(l.id)}>
                      {l.name} {lockedLayerIds.has(l.id) ? '(Locked 🔒)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            /* -------------------------------------------------------------
               CONTEXT C: Select or Pan Active (No Annotation Selected)
               ------------------------------------------------------------- */
            <div className="fc-figma-settings-content">
              {/* Header */}
              <div className="fc-figma-panel-header">
                <div className="fc-figma-tool-header">
                  <span className="fc-figma-tool-title">Canvas View</span>
                </div>
                <p className="fc-figma-tool-hint">Image navigation and view controls</p>
              </div>

              {/* Zoom & Fit Controls */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">
                  <span>Zoom Level</span>
                  <span className="fc-figma-sec-val">{zoomPercent}%</span>
                </div>
                <div className="fc-figma-zoom-actions">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-xs"
                    onClick={onZoomOut}
                    disabled={isAtMinZoom || !onZoomOut}
                    title="Zoom Out (-)"
                  >
                    – Zoom
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-xs"
                    onClick={onZoomIn}
                    disabled={isAtMaxZoom || !onZoomIn}
                    title="Zoom In (+)"
                  >
                    + Zoom
                  </button>
                </div>
                <div className="fc-figma-zoom-presets" style={{ display: 'flex', gap: '4px', marginTop: '6px' }}>
                  {onFitToScreen ? (
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-xs"
                      style={{ flex: 1 }}
                      onClick={onFitToScreen}
                      title="Fit to Screen"
                    >
                      Fit
                    </button>
                  ) : null}
                  {onActualSize ? (
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-xs"
                      style={{ flex: 1 }}
                      onClick={onActualSize}
                      title="Actual Size 100%"
                    >
                      100%
                    </button>
                  ) : null}
                  {onResetView ? (
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-xs"
                      style={{ flex: 1 }}
                      onClick={onResetView}
                      title="Reset View"
                    >
                      Reset
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Loupe & Rotation */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">Inspection & Orientation</div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {onToggleMagnifier ? (
                    <button
                      type="button"
                      className={`fc-btn fc-btn-xs ${
                        isMagnifierActive ? 'fc-btn-primary' : 'fc-btn-secondary'
                      }`}
                      style={{ flex: 1 }}
                      onClick={onToggleMagnifier}
                      title="Toggle Magnifier Loupe (Z)"
                    >
                      🔍 Loupe
                    </button>
                  ) : null}
                  {onRotateCCW ? (
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-xs"
                      onClick={onRotateCCW}
                      title="Rotate 90° CCW ([)"
                    >
                      ↺ 90°
                    </button>
                  ) : null}
                  {onRotateCW ? (
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-xs"
                      onClick={onRotateCW}
                      title="Rotate 90° CW (])"
                    >
                      ↻ 90°
                    </button>
                  ) : null}
                </div>
                {rotation % 360 !== 0 && onResetRotation ? (
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-xs"
                    style={{ width: '100%', marginTop: '6px' }}
                    onClick={onResetRotation}
                  >
                    Reset Rotation ({rotation}°)
                  </button>
                ) : null}
              </div>

              {/* Drawing Layer Selection */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">
                  <span>Active Layer</span>
                  {onOpenLayerManager ? (
                    <button
                      type="button"
                      className="fc-figma-link-btn"
                      onClick={onOpenLayerManager}
                    >
                      Manage…
                    </button>
                  ) : null}
                </div>
                <select
                  className="fc-figma-select"
                  value={activeLayerId}
                  onChange={(e) => onActiveLayerChange?.(e.target.value)}
                >
                  {layers.map((l) => (
                    <option key={l.id} value={l.id} disabled={lockedLayerIds.has(l.id)}>
                      {l.name} {lockedLayerIds.has(l.id) ? '(Locked 🔒)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Cloud Autosave Status */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">Autosave Status</div>
                <div className="fc-figma-status-row">
                  {autosaveStatus === 'saving' || isSyncing ? (
                    <span className="fc-figma-autosave-badge is-saving">
                      <span className="fc-figma-spinner" aria-hidden="true" />
                      <span>Saving changes…</span>
                    </span>
                  ) : autosaveStatus === 'failed' ? (
                    <span className="fc-figma-autosave-badge is-failed">
                      <span>⚠️ Save Failed</span>
                      {onRetryAutosave ? (
                        <button
                          type="button"
                          className="fc-figma-retry-btn"
                          onClick={onRetryAutosave}
                        >
                          Retry
                        </button>
                      ) : null}
                    </span>
                  ) : (
                    <span className="fc-figma-autosave-badge is-saved">
                      <span>✓ All changes saved</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Shortcuts Reference Guide */}
              <div className="fc-figma-section">
                <div className="fc-figma-sec-label">Quick Keybindings</div>
                <div className="fc-figma-shortcuts-grid">
                  <div className="fc-figma-shortcut-row"><kbd>V</kbd><span>Select</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>H / Space</kbd><span>Pan</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>R</kbd><span>Rectangle</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>C</kbd><span>Circle</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>A</kbd><span>Arrow</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>P</kbd><span>Pencil</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>M</kbd><span>Marker Pin</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>Ctrl+Z</kbd><span>Undo</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>Del</kbd><span>Delete</span></div>
                  <div className="fc-figma-shortcut-row"><kbd>F</kbd><span>Focus Mode</span></div>
                </div>
              </div>
            </div>
          )}
        </section>
      ) : null}
    </aside>
  );
}
