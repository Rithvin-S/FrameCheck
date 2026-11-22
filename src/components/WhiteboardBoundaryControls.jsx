import React from 'react';
import './WhiteboardBoundaryControls.css';

/**
 * Floating Crop & Visual Document Boundary Control Bar
 *
 * Provides Fit to Content, Crop Reset, Cancel, Confirm Crop,
 * and immediate PDF Export directly over the Whiteboard canvas without
 * manual pixel entry or fixed presets.
 */
export function WhiteboardBoundaryControls({
  onFitToContent,
  onResetBoundary,
  onApply,
  onCancel,
  onDownloadPdf,
  isExportingPdf = false,
  elementsOutsideCount = 0,
}) {
  return (
    <div
      className="fc-wb-boundary-controls-bar"
      role="toolbar"
      aria-label="Crop Document Export Area Controls"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="fc-wb-bc-title-group">
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 2v14a2 2 0 0 0 2 2h14" />
          <path d="M18 22V8a2 2 0 0 0-2-2H2" />
        </svg>
        <span>Crop Document Area</span>
      </div>

      <button
        type="button"
        className="fc-wb-bc-btn fc-wb-bc-btn-fit"
        onClick={onFitToContent}
        title="Automatically frame all flowchart elements plus comfortable padding"
      >
        <span aria-hidden="true">⚡</span>
        <span>Fit to Content</span>
      </button>

      <button
        type="button"
        className="fc-wb-bc-btn"
        onClick={onResetBoundary}
        title="Reset crop selection to default view"
      >
        <span aria-hidden="true">🔄</span>
        <span>Reset</span>
      </button>

      {elementsOutsideCount > 0 && (
        <div
          className="fc-wb-bc-warning-pill"
          title={`${elementsOutsideCount} flowchart element(s) extend outside this crop selection and will be excluded from the PDF. Drag handles or click 'Fit to Content' to include them.`}
        >
          <span aria-hidden="true">⚠️</span>
          <span>{elementsOutsideCount} outside crop</span>
        </div>
      )}

      <div className="fc-wb-bc-divider" aria-hidden="true" />

      <button
        type="button"
        className="fc-wb-bc-btn fc-wb-bc-btn-cancel"
        onClick={onCancel}
        title="Discard crop adjustments and exit crop mode (Esc)"
      >
        Cancel
      </button>

      <button
        type="button"
        className="fc-wb-bc-btn fc-wb-bc-btn-primary"
        onClick={onApply}
        title="Confirm crop as document export area (Enter / C)"
      >
        ✓ Confirm Crop
      </button>

      {onDownloadPdf && (
        <button
          type="button"
          className="fc-wb-bc-btn fc-wb-bc-btn-export"
          onClick={onDownloadPdf}
          disabled={isExportingPdf}
          title="Download PDF formatted to this exact crop area"
        >
          <span>{isExportingPdf ? 'Exporting…' : '⬇ Export PDF'}</span>
        </button>
      )}
    </div>
  );
}
