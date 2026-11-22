import React, { useEffect, useMemo, useState } from 'react';
import {
  calculateContentBoundingBoxWithPadding,
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  WHITEBOARD_CANVAS_PRESETS,
} from '../services/whiteboardState.js';
import './WhiteboardDimensionModal.css';

/**
 * Document Sizing & Frame Setup Modal
 *
 * Allows reviewers to decide and customize the final whiteboard dimensions after
 * creating their flowchart on the unrestricted working canvas.
 *
 * Features:
 * - Content bounding box calculation (Width × Height of all diagram elements).
 * - 1-Click "Fit to Content" button (+ padding).
 * - Standard preset sizing (4K, 2K, 1080p, Ultrawide, A4, A3, Square).
 * - Custom Width and Height inputs with clear pixel unit indicators.
 * - Live miniature preview of document boundary and content layout.
 * - Overflow detection warning when elements exceed selected frame.
 * - Reposition / alignment action to normalize negative coordinates into the frame.
 * - Instant PDF download action using the selected dimensions.
 */
export function WhiteboardDimensionModal({
  isOpen,
  onClose,
  whiteboard,
  elements = [],
  onSaveDimensions,
  onAlignElements,
  onDownloadPdf,
  isExportingPdf = false,
  readOnly = false,
}) {
  const currentWidth = whiteboard?.width || DEFAULT_CANVAS_WIDTH;
  const currentHeight = whiteboard?.height || DEFAULT_CANVAS_HEIGHT;

  const [width, setWidth] = useState(currentWidth);
  const [height, setHeight] = useState(currentHeight);
  const [scaleToFitPdf, setScaleToFitPdf] = useState(true);
  const [selectedPresetLabel, setSelectedPresetLabel] = useState(null);

  // Synchronize state when opening or when whiteboard dimensions change
  useEffect(() => {
    if (isOpen) {
      setWidth(whiteboard?.width || DEFAULT_CANVAS_WIDTH);
      setHeight(whiteboard?.height || DEFAULT_CANVAS_HEIGHT);
      setSelectedPresetLabel(null);
    }
  }, [isOpen, whiteboard?.id, whiteboard?.width, whiteboard?.height]);

  // Handle Escape key to close modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Compute content bounding box
  const contentInfo = useMemo(() => {
    return calculateContentBoundingBoxWithPadding(elements, 120);
  }, [elements]);

  // Determine if content extends outside the chosen frame
  const isOverflowing = useMemo(() => {
    if (!contentInfo.hasElements) return false;
    const numW = Number(width) || DEFAULT_CANVAS_WIDTH;
    const numH = Number(height) || DEFAULT_CANVAS_HEIGHT;
    return (
      contentInfo.minX < 20 ||
      contentInfo.minY < 20 ||
      contentInfo.maxX > numW ||
      contentInfo.maxY > numH
    );
  }, [contentInfo, width, height]);

  // Safe early exit AFTER all hooks have executed unconditionally
  if (!isOpen) return null;

  // Safe numerical dimensions to guard against invalid or incomplete user inputs
  const safeWidth = Math.max(Number(width) || DEFAULT_CANVAS_WIDTH, 400);
  const safeHeight = Math.max(Number(height) || DEFAULT_CANVAS_HEIGHT, 400);

  // Handle Preset Selection
  const handleSelectPreset = (preset) => {
    setSelectedPresetLabel(preset.label);
    if (!preset.isCustom) {
      setWidth(preset.width);
      setHeight(preset.height);
    }
  };

  // 1-Click Fit to Content
  const handleFitToContent = () => {
    if (!contentInfo.hasElements) return;
    const recW = contentInfo.recommendedWidth;
    const recH = contentInfo.recommendedHeight;
    setWidth(recW);
    setHeight(recH);
    setSelectedPresetLabel('Auto-Fit to Content');
  };

  // Handle Form Submit
  const handleFormSubmit = (e) => {
    e.preventDefault();
    const finalW = Math.max(Math.min(safeWidth, 30000), 400);
    const finalH = Math.max(Math.min(safeHeight, 30000), 400);
    onSaveDimensions?.({ width: finalW, height: finalH });
    onClose?.();
  };

  // Handle Immediate PDF Export
  const handleExportClick = () => {
    const finalW = Math.max(Math.min(safeWidth, 30000), 400);
    const finalH = Math.max(Math.min(safeHeight, 30000), 400);
    onDownloadPdf?.({
      targetWidth: finalW,
      targetHeight: finalH,
      scaleToFit: scaleToFitPdf,
    });
  };

  // Physical size calculation at standard 96 DPI screen / 150 DPI print
  const widthMm = Math.round((safeWidth / 96) * 25.4);
  const heightMm = Math.round((safeHeight / 96) * 25.4);
  const widthIn = (safeWidth / 96).toFixed(1);
  const heightIn = (safeHeight / 96).toFixed(1);

  // SVG Preview Aspect Ratio Scaling (guaranteed strictly finite numbers)
  const previewBoxWidth = 320;
  const previewBoxHeight = 180;
  const aspectDoc = safeWidth / Math.max(safeHeight, 1);
  let docPreviewW;
  let docPreviewH;

  if (aspectDoc >= previewBoxWidth / previewBoxHeight) {
    docPreviewW = previewBoxWidth;
    docPreviewH = previewBoxWidth / aspectDoc;
  } else {
    docPreviewH = previewBoxHeight;
    docPreviewW = previewBoxHeight * aspectDoc;
  }

  // Ensure finite dimensions for preview
  if (!Number.isFinite(docPreviewW) || docPreviewW <= 0) docPreviewW = previewBoxWidth;
  if (!Number.isFinite(docPreviewH) || docPreviewH <= 0) docPreviewH = previewBoxHeight;

  // Miniature Content Box in Preview
  let contentPreviewX = 0;
  let contentPreviewY = 0;
  let contentPreviewW = 0;
  let contentPreviewH = 0;

  if (contentInfo.hasElements) {
    const scaleFactor = docPreviewW / safeWidth;
    contentPreviewX = Math.round(contentInfo.minX * scaleFactor);
    contentPreviewY = Math.round(contentInfo.minY * scaleFactor);
    contentPreviewW = Math.max(Math.round(contentInfo.width * scaleFactor), 6);
    contentPreviewH = Math.max(Math.round(contentInfo.height * scaleFactor), 6);
  }

  return (
    <div
      className="fc-wb-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Document Sizing & Frame Setup"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose?.();
        }
      }}
    >
      <div className="fc-wb-modal-card fc-wb-dimensions-card" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="fc-wb-modal-header">
          <div className="fc-wb-dim-title-group">
            <h3>Document Dimensions & Export Frame</h3>
            <span className="fc-wb-dim-badge">{whiteboard?.name || 'Whiteboard'}</span>
          </div>
          <button
            type="button"
            className="fc-wb-modal-close"
            onClick={onClose}
            title="Close dialog"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="fc-wb-dim-modal-content">
          <p className="fc-wb-dim-intro">
            Choose the final document dimensions for this whiteboard. The working canvas remains
            infinite while drawing; these dimensions define your saved document boundary and PDF export page.
          </p>

          <div className="fc-wb-dim-body-grid">
            {/* Left Column: Sizing Controls */}
            <div className="fc-wb-dim-controls-col">
              {/* Content Detection Stats Card */}
              <div className="fc-wb-content-stats-card">
                <div className="fc-wb-stat-row">
                  <span className="fc-stat-label">Flowchart Content:</span>
                  <strong className="fc-stat-val">
                    {contentInfo.hasElements
                      ? `${contentInfo.width} × ${contentInfo.height} px (${contentInfo.elementCount} elements)`
                      : 'Empty canvas (0 elements)'}
                  </strong>
                </div>

                {contentInfo.hasElements && (
                  <div className="fc-wb-stat-actions">
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-xs"
                      onClick={handleFitToContent}
                      title="Set width and height to tightly wrap all content plus padding"
                    >
                      ⚡ Auto-Fit Frame to Content
                    </button>
                    {contentInfo.hasNegativeCoordinates && onAlignElements && (
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-xs fc-btn-warn"
                        onClick={onAlignElements}
                        title="Shift elements from negative coordinates into positive frame"
                      >
                        📐 Align Elements into Frame
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Standard Dimension Presets */}
              <div className="fc-form-field">
                <label>Standard Presets</label>
                <div className="fc-wb-dim-preset-grid">
                  {WHITEBOARD_CANVAS_PRESETS.filter((p) => !p.isCustom).map((preset) => {
                    const isActive = Number(width) === preset.width && Number(height) === preset.height;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        className={`fc-wb-dim-chip ${isActive ? 'active' : ''}`}
                        onClick={() => handleSelectPreset(preset)}
                      >
                        <strong>{preset.label.split('(')[0].trim()}</strong>
                        <span>{preset.width} × {preset.height}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Width and Height Inputs */}
              <div className="fc-wb-custom-inputs-row">
                <div className="fc-form-field">
                  <label htmlFor="fc-dim-width">Width (Pixels)</label>
                  <div className="fc-input-with-unit">
                    <input
                      id="fc-dim-width"
                      type="number"
                      className="fc-input"
                      min={400}
                      max={30000}
                      step={50}
                      value={width ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setWidth(val === '' ? '' : Number(val));
                        setSelectedPresetLabel('Custom');
                      }}
                      required
                    />
                    <span className="fc-unit-tag">px</span>
                  </div>
                </div>

                <span className="fc-dim-separator">×</span>

                <div className="fc-form-field">
                  <label htmlFor="fc-dim-height">Height (Pixels)</label>
                  <div className="fc-input-with-unit">
                    <input
                      id="fc-dim-height"
                      type="number"
                      className="fc-input"
                      min={400}
                      max={30000}
                      step={50}
                      value={height ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setHeight(val === '' ? '' : Number(val));
                        setSelectedPresetLabel('Custom');
                      }}
                      required
                    />
                    <span className="fc-unit-tag">px</span>
                  </div>
                </div>
              </div>

              <div className="fc-wb-physical-dimensions">
                <span>Equivalent print size: </span>
                <strong>{widthMm} × {heightMm} mm</strong>
                <span> ({widthIn} × {heightIn} in @ 96 DPI)</span>
              </div>
            </div>

            {/* Right Column: Visual Miniature Preview */}
            <div className="fc-wb-dim-preview-col">
              <label>Document Layout Preview</label>
              <div className="fc-wb-preview-viewport">
                <svg
                  width={previewBoxWidth}
                  height={previewBoxHeight}
                  className="fc-wb-preview-svg"
                >
                  {/* Center the document rectangle */}
                  <g
                    transform={`translate(${
                      (previewBoxWidth - docPreviewW) / 2
                    }, ${(previewBoxHeight - docPreviewH) / 2})`}
                  >
                    {/* Document Page Box */}
                    <rect
                      x={0}
                      y={0}
                      width={docPreviewW}
                      height={docPreviewH}
                      fill="#ffffff"
                      stroke="#3b82f6"
                      strokeWidth="2"
                      rx="4"
                    />

                    {/* Content Bounding Box Preview */}
                    {contentInfo.hasElements && (
                      <rect
                        x={contentPreviewX}
                        y={contentPreviewY}
                        width={contentPreviewW}
                        height={contentPreviewH}
                        fill={isOverflowing ? 'rgba(239, 68, 68, 0.25)' : 'rgba(37, 99, 235, 0.22)'}
                        stroke={isOverflowing ? '#ef4444' : '#2563eb'}
                        strokeWidth="1.5"
                        strokeDasharray={isOverflowing ? '4 3' : 'none'}
                        rx="2"
                      />
                    )}

                    {/* Dimensions label in preview */}
                    <text
                      x={docPreviewW / 2}
                      y={Math.max(docPreviewH - 8, 12)}
                      textAnchor="middle"
                      fill="#64748b"
                      fontSize="10"
                      fontWeight="600"
                    >
                      {safeWidth} × {safeHeight} px
                    </text>
                  </g>
                </svg>
              </div>

              {/* Status or Overflow Warning */}
              {isOverflowing ? (
                <div className="fc-wb-overflow-alert" role="alert">
                  <span className="fc-alert-icon">⚠️</span>
                  <div className="fc-alert-text">
                    <strong>Content extends beyond document frame.</strong>
                    <span>
                      Elements exceed {safeWidth} × {safeHeight} px. You can Auto-Fit or keep proportional scaling enabled on PDF export.
                    </span>
                  </div>
                </div>
              ) : (
                <div className="fc-wb-fits-badge">
                  <span>✓ All flowchart elements fit cleanly inside document dimensions.</span>
                </div>
              )}

              {/* Scale to fit toggle */}
              <label className="fc-checkbox-label fc-scale-toggle">
                <input
                  type="checkbox"
                  checked={scaleToFitPdf}
                  onChange={(e) => setScaleToFitPdf(e.target.checked)}
                />
                <span>Scale content proportionally to fit page on PDF export</span>
              </label>
            </div>
          </div>

          {/* Modal Actions */}
          <div className="fc-wb-modal-actions fc-wb-dim-actions">
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              onClick={onClose}
            >
              Cancel
            </button>

            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-export-pdf"
              onClick={handleExportClick}
              disabled={isExportingPdf}
              title="Generate and download PDF with these dimensions immediately"
            >
              {isExportingPdf ? 'Exporting PDF…' : '⬇ Download PDF'}
            </button>

            {!readOnly && (
              <button type="submit" className="fc-btn fc-btn-primary">
                Save Dimensions
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
