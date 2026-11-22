import React, { useState } from 'react';
import {
  WHITEBOARD_SHAPE_COLORS,
  WHITEBOARD_STICKY_COLORS,
  WHITEBOARD_TOOL_MODES,
} from '../services/whiteboardState.js';
import './WhiteboardToolbar.css';

/**
 * Enhanced floating toolbar for collaborative flowchart diagramming,
 * shape selection, connector tools, property customization, undo/redo, and element actions.
 */
export function WhiteboardToolbar({
  activeTool,
  onSelectTool,
  activeColor,
  onSelectColor,
  selectedElement,
  canEditSelected,
  onUpdateElement,
  onDeleteSelected,
  onDuplicateSelected,
  onBringForward,
  onSendBackward,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  readOnly = false,
}) {
  const [shapesMenuOpen, setShapesMenuOpen] = useState(false);
  const [connectorsMenuOpen, setConnectorsMenuOpen] = useState(false);

  const isStickyOrText =
    selectedElement?.type === 'sticky' ||
    selectedElement?.type === 'text' ||
    activeTool === WHITEBOARD_TOOL_MODES.STICKY ||
    activeTool === WHITEBOARD_TOOL_MODES.TEXT;

  const isConnector =
    selectedElement?.type === 'line' ||
    selectedElement?.type === 'arrow' ||
    selectedElement?.type === 'elbow_arrow' ||
    selectedElement?.type === 'curved_arrow' ||
    selectedElement?.type === 'connector' ||
    activeTool === WHITEBOARD_TOOL_MODES.LINE ||
    activeTool === WHITEBOARD_TOOL_MODES.ARROW ||
    activeTool === WHITEBOARD_TOOL_MODES.ELBOW_ARROW ||
    activeTool === WHITEBOARD_TOOL_MODES.CURVED_ARROW ||
    activeTool === WHITEBOARD_TOOL_MODES.CONNECTOR;

  const colorPalette = isStickyOrText ? WHITEBOARD_STICKY_COLORS : WHITEBOARD_SHAPE_COLORS;

  const isShapeActive =
    activeTool === WHITEBOARD_TOOL_MODES.RECTANGLE ||
    activeTool === WHITEBOARD_TOOL_MODES.ROUNDED_RECTANGLE ||
    activeTool === WHITEBOARD_TOOL_MODES.CIRCLE ||
    activeTool === WHITEBOARD_TOOL_MODES.DIAMOND ||
    activeTool === WHITEBOARD_TOOL_MODES.PARALLELOGRAM ||
    activeTool === WHITEBOARD_TOOL_MODES.DOCUMENT ||
    activeTool === WHITEBOARD_TOOL_MODES.CYLINDER;

  const isConnectorActive =
    activeTool === WHITEBOARD_TOOL_MODES.ARROW ||
    activeTool === WHITEBOARD_TOOL_MODES.ELBOW_ARROW ||
    activeTool === WHITEBOARD_TOOL_MODES.CURVED_ARROW ||
    activeTool === WHITEBOARD_TOOL_MODES.LINE ||
    activeTool === WHITEBOARD_TOOL_MODES.CONNECTOR;

  // Selected element geometry/style props
  const elemGeom = selectedElement?.geometry || {};
  const currentFontSize = elemGeom.fontSize || 14;
  const currentFontWeight = elemGeom.fontWeight || 'normal';
  const currentTextAlign = elemGeom.textAlign || 'center';
  const currentStrokeWidth = elemGeom.strokeWidth || 2;
  const currentStrokeColor = elemGeom.strokeColor || selectedElement?.color || '#2563eb';
  const currentFillColor = elemGeom.fillColor || (selectedElement ? selectedElement.color : '#2563eb');
  const isFillTransparent = elemGeom.fillTransparent === true;

  const handleUpdateGeom = (key, val) => {
    if (!selectedElement || !canEditSelected) return;
    onUpdateElement?.(selectedElement.id, {
      geometry: { ...elemGeom, [key]: val },
    });
  };

  return (
    <aside
      className="fc-whiteboard-toolbar-container"
      role="toolbar"
      aria-label="Flowchart & Whiteboard tools"
    >
      {/* Contextual Properties Inspector Bar (Shown when an element is selected) */}
      {selectedElement && canEditSelected && !readOnly && (
        <div className="fc-wb-property-inspector" aria-label="Element properties">
          {/* Fill / Primary Color */}
          <div className="fc-prop-group" title="Fill Color">
            <span className="fc-prop-label">Fill:</span>
            <button
              type="button"
              className={`fc-prop-btn-swatch ${isFillTransparent ? 'active-transparent' : ''}`}
              title="Transparent Fill"
              onClick={() => handleUpdateGeom('fillTransparent', !isFillTransparent)}
            >
              ⊘
            </button>
            <div className="fc-prop-swatches">
              {colorPalette.slice(0, 6).map((col) => (
                <button
                  key={col.value}
                  type="button"
                  className={`fc-wb-color-swatch-sm ${
                    !isFillTransparent && (selectedElement.color === col.value || currentFillColor === col.value)
                      ? 'active'
                      : ''
                  }`}
                  style={{ backgroundColor: col.value }}
                  onClick={() => {
                    handleUpdateGeom('fillTransparent', false);
                    handleUpdateGeom('fillColor', col.value);
                    onSelectColor(col.value);
                  }}
                  title={col.label}
                />
              ))}
            </div>
          </div>

          <span className="fc-wb-divider-sm" aria-hidden="true" />

          {/* Stroke / Border Width */}
          <div className="fc-prop-group" title="Border / Line Thickness">
            <span className="fc-prop-label">Line:</span>
            {[1, 2, 4].map((width) => (
              <button
                key={width}
                type="button"
                className={`fc-prop-btn ${currentStrokeWidth === width ? 'active' : ''}`}
                onClick={() => handleUpdateGeom('strokeWidth', width)}
                title={`${width}px width`}
              >
                <span
                  style={{
                    display: 'inline-block',
                    width: '16px',
                    height: `${width}px`,
                    backgroundColor: 'currentColor',
                    borderRadius: '1px',
                  }}
                />
              </button>
            ))}
          </div>

          {/* Text Formatting for Shapes, Text boxes, and Sticky notes */}
          {selectedElement.type !== 'pencil' && !isConnector && (
            <>
              <span className="fc-wb-divider-sm" aria-hidden="true" />
              <div className="fc-prop-group" title="Text Formatting">
                <button
                  type="button"
                  className={`fc-prop-btn ${currentFontWeight === 'bold' ? 'active' : ''}`}
                  onClick={() =>
                    handleUpdateGeom('fontWeight', currentFontWeight === 'bold' ? 'normal' : 'bold')
                  }
                  title="Bold (B)"
                >
                  <strong>B</strong>
                </button>

                <select
                  className="fc-prop-select"
                  value={currentFontSize}
                  onChange={(e) => handleUpdateGeom('fontSize', Number(e.target.value))}
                  title="Font Size"
                >
                  <option value={12}>12px</option>
                  <option value={14}>14px</option>
                  <option value={16}>16px</option>
                  <option value={20}>20px</option>
                  <option value={24}>24px</option>
                  <option value={32}>32px</option>
                </select>

                <button
                  type="button"
                  className={`fc-prop-btn ${currentTextAlign === 'left' ? 'active' : ''}`}
                  onClick={() => handleUpdateGeom('textAlign', 'left')}
                  title="Align Left"
                >
                  ≡
                </button>
                <button
                  type="button"
                  className={`fc-prop-btn ${currentTextAlign === 'center' ? 'active' : ''}`}
                  onClick={() => handleUpdateGeom('textAlign', 'center')}
                  title="Align Center"
                >
                  ≂
                </button>
                <button
                  type="button"
                  className={`fc-prop-btn ${currentTextAlign === 'right' ? 'active' : ''}`}
                  onClick={() => handleUpdateGeom('textAlign', 'right')}
                  title="Align Right"
                >
                  ≣
                </button>
              </div>
            </>
          )}

          <span className="fc-wb-divider-sm" aria-hidden="true" />

          {/* Layer Order & Duplication */}
          <div className="fc-prop-group">
            <button
              type="button"
              className="fc-prop-btn"
              onClick={onBringForward}
              title="Bring Forward (])"
            >
              ↑
            </button>
            <button
              type="button"
              className="fc-prop-btn"
              onClick={onSendBackward}
              title="Send Backward ([)"
            >
              ↓
            </button>
            <button
              type="button"
              className="fc-prop-btn"
              onClick={onDuplicateSelected}
              title="Duplicate (Ctrl+D)"
            >
              ❐
            </button>
          </div>
        </div>
      )}

      {/* Main Tool Dock */}
      <div className="fc-whiteboard-toolbar">
        {/* Undo / Redo */}
        {!readOnly && (
          <>
            <div className="fc-toolbar-btn-group">
              <button
                type="button"
                className="fc-wb-tool-btn"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 7v6h6M21 17a9 9 0 00-9-9 9 9 0 00-6 2.3L3 13" />
                </svg>
              </button>
              <button
                type="button"
                className="fc-wb-tool-btn"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Y)"
                aria-label="Redo"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 7v6h-6M3 17a9 9 0 019-9 9 9 0 016 2.3L21 13" />
                </svg>
              </button>
            </div>
            <span className="fc-wb-divider" aria-hidden="true" />
          </>
        )}

        {/* Navigation & Selection Tools */}
        <div className="fc-toolbar-btn-group">
          <button
            type="button"
            className={`fc-wb-tool-btn ${
              activeTool === WHITEBOARD_TOOL_MODES.SELECT ? 'active' : ''
            }`}
            onClick={() => onSelectTool(WHITEBOARD_TOOL_MODES.SELECT)}
            title="Select tool (V)"
            aria-label="Select tool"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M4 4l7 17 2.5-6.5L20 12 4 4z"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className={`fc-wb-tool-btn ${
              activeTool === WHITEBOARD_TOOL_MODES.PAN ? 'active' : ''
            }`}
            onClick={() => onSelectTool(WHITEBOARD_TOOL_MODES.PAN)}
            title="Pan / Hand tool (H or Spacebar)"
            aria-label="Pan tool"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M8 13V6a2 2 0 114 0v5m0-3a2 2 0 114 0v3m0-1a2 2 0 114 0v6a7 7 0 11-14 0v-4a2 2 0 114 0v2"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          {!readOnly && (
            <button
              type="button"
              className={`fc-wb-tool-btn ${
                activeTool === WHITEBOARD_TOOL_MODES.CROP ? 'active' : ''
              }`}
              onClick={() => onSelectTool(WHITEBOARD_TOOL_MODES.CROP)}
              title="Crop / Document Export Boundary (C)"
              aria-label="Crop tool"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 2v14a2 2 0 0 0 2 2h14" />
                <path d="M18 22V8a2 2 0 0 0-2-2H2" />
              </svg>
            </button>
          )}
        </div>

        {!readOnly ? (
          <>
            <span className="fc-wb-divider" aria-hidden="true" />

            {/* Basic Content Tools: Sticky Note, Text Box */}
            <div className="fc-toolbar-btn-group">
              <button
                type="button"
                className={`fc-wb-tool-btn ${
                  activeTool === WHITEBOARD_TOOL_MODES.STICKY ? 'active' : ''
                }`}
                onClick={() => onSelectTool(WHITEBOARD_TOOL_MODES.STICKY)}
                title="Sticky Note (S)"
                aria-label="Sticky note tool"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M19 3H5a2 2 0 00-2 2v14a2 2 0 002 2h9l6-6V5a2 2 0 00-2-2z"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M14 21v-5a1 1 0 011-1h5"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>

              <button
                type="button"
                className={`fc-wb-tool-btn ${
                  activeTool === WHITEBOARD_TOOL_MODES.TEXT ? 'active' : ''
                }`}
                onClick={() => onSelectTool(WHITEBOARD_TOOL_MODES.TEXT)}
                title="Text box (T)"
                aria-label="Text tool"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M4 7V4h16v3M12 4v16m-3 0h6"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>

            <span className="fc-wb-divider" aria-hidden="true" />

            {/* Flowchart Shapes Dropdown/Menu */}
            <div className="fc-toolbar-popover-anchor">
              <button
                type="button"
                className={`fc-wb-tool-btn ${isShapeActive ? 'active' : ''}`}
                onClick={() => {
                  setShapesMenuOpen((prev) => !prev);
                  setConnectorsMenuOpen(false);
                }}
                title="Flowchart Shapes (Rectangle, Diamond, Cylinder, etc.)"
                aria-label="Flowchart shapes menu"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <rect x="3" y="3" width="18" height="18" rx="2" stroke="currentColor" strokeWidth="2" />
                </svg>
                <span className="fc-wb-dropdown-caret">▾</span>
              </button>

              {shapesMenuOpen && (
                <div className="fc-wb-tools-dropdown-menu" role="menu">
                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.RECTANGLE ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.RECTANGLE);
                      setShapesMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="5" width="18" height="14" rx="1" />
                    </svg>
                    <span>Rectangle (Process)</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.ROUNDED_RECTANGLE ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.ROUNDED_RECTANGLE);
                      setShapesMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="5" width="18" height="14" rx="6" />
                    </svg>
                    <span>Rounded Rectangle (Terminal)</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.CIRCLE ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.CIRCLE);
                      setShapesMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="9" />
                    </svg>
                    <span>Circle / Ellipse (Connector)</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.DIAMOND ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.DIAMOND);
                      setShapesMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polygon points="12,2 22,12 12,22 2,12" />
                    </svg>
                    <span>Diamond (Decision)</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.PARALLELOGRAM ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.PARALLELOGRAM);
                      setShapesMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polygon points="6,4 22,4 18,20 2,20" />
                    </svg>
                    <span>Parallelogram (Input / Output)</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.DOCUMENT ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.DOCUMENT);
                      setShapesMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M4 4h16v12c-4 4-8-4-16 0V4z" />
                    </svg>
                    <span>Document Shape</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.CYLINDER ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.CYLINDER);
                      setShapesMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <ellipse cx="12" cy="5" rx="8" ry="3" />
                      <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
                    </svg>
                    <span>Cylinder (Database / Storage)</span>
                  </button>
                </div>
              )}
            </div>

            {/* Connectors Dropdown/Menu */}
            <div className="fc-toolbar-popover-anchor">
              <button
                type="button"
                className={`fc-wb-tool-btn ${isConnectorActive ? 'active' : ''}`}
                onClick={() => {
                  setConnectorsMenuOpen((prev) => !prev);
                  setShapesMenuOpen(false);
                }}
                title="Connectors & Arrows (Elbow, Curved, Straight)"
                aria-label="Connectors menu"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M5 19L19 5M9 5h10v10"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="fc-wb-dropdown-caret">▾</span>
              </button>

              {connectorsMenuOpen && (
                <div className="fc-wb-tools-dropdown-menu" role="menu">
                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.ARROW ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.ARROW);
                      setConnectorsMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M5 19L19 5M9 5h10v10" />
                    </svg>
                    <span>Straight Arrow</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.ELBOW_ARROW ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.ELBOW_ARROW);
                      setConnectorsMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M4 20v-8h14v-6M14 6l4-4 4 4" />
                    </svg>
                    <span>Elbow / Orthogonal Arrow</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.CURVED_ARROW ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.CURVED_ARROW);
                      setConnectorsMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M4 20c4-12 12-14 16-14M16 6h4v4" />
                    </svg>
                    <span>Curved Arrow</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.LINE ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.LINE);
                      setConnectorsMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="4" y1="20" x2="20" y2="4" />
                    </svg>
                    <span>Straight Line</span>
                  </button>

                  <button
                    type="button"
                    className={`fc-dropdown-item ${
                      activeTool === WHITEBOARD_TOOL_MODES.CONNECTOR ? 'active' : ''
                    }`}
                    onClick={() => {
                      onSelectTool(WHITEBOARD_TOOL_MODES.CONNECTOR);
                      setConnectorsMenuOpen(false);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="4" cy="20" r="2" />
                      <line x1="4" y1="20" x2="20" y2="4" />
                      <circle cx="20" cy="4" r="2" />
                    </svg>
                    <span>Plain Connector</span>
                  </button>
                </div>
              )}
            </div>

            {/* Pencil / Freehand Draw */}
            <button
              type="button"
              className={`fc-wb-tool-btn ${
                activeTool === WHITEBOARD_TOOL_MODES.PENCIL ? 'active' : ''
              }`}
              onClick={() => onSelectTool(WHITEBOARD_TOOL_MODES.PENCIL)}
              title="Pencil / Draw (P)"
              aria-label="Pencil tool"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <path
                  d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            <span className="fc-wb-divider" aria-hidden="true" />

            {/* Color Palette Selector */}
            <div className="fc-wb-color-chips" role="radiogroup" aria-label="Color options">
              {colorPalette.map((col) => (
                <button
                  key={col.value}
                  type="button"
                  className={`fc-wb-color-swatch ${
                    activeColor === col.value ? 'active' : ''
                  }`}
                  style={{ backgroundColor: col.value }}
                  onClick={() => onSelectColor(col.value)}
                  title={col.label}
                  aria-label={col.label}
                />
              ))}
            </div>

            {selectedElement && canEditSelected ? (
              <>
                <span className="fc-wb-divider" aria-hidden="true" />
                <button
                  type="button"
                  className="fc-wb-tool-btn fc-wb-tool-delete"
                  onClick={onDeleteSelected}
                  title="Delete element (Del / Backspace)"
                  aria-label="Delete selected element"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M3 6h18m-2 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2M10 11v6m4-6v6"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </>
            ) : null}
          </>
        ) : (
          <span className="fc-wb-readonly-badge">View Only</span>
        )}
      </div>
    </aside>
  );
}
