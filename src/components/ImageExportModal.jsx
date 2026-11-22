import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { exportAnnotatedImage, EXPORT_FORMATS } from '../services/imageExportService.js';
import './ImageExportModal.css';

/**
 * FrameCheck 2.0 — Export Image Modal Dialog
 *
 * Centered modal dialog for configuring and executing high-resolution image exports:
 * - Content: Image with annotations or clean original image
 * - Formats: PNG (Lossless), JPEG (Standard), WebP (Modern)
 * - Compression Quality: Configurable for JPEG and WebP
 * - Annotation Visibility: Option to include or exclude resolved markings
 * - Fully accessible: Backdrop click, Escape key handling, and blocking overlay
 */
export function ImageExportModal({
  isOpen,
  onClose,
  image,
  annotations = [],
  hiddenLayerIds = new Set(),
}) {
  const [exportType, setExportType] = useState('annotated'); // 'annotated' | 'clean'
  const [format, setFormat] = useState(EXPORT_FORMATS.PNG);
  const [quality, setQuality] = useState(0.92);
  const [includeResolved, setIncludeResolved] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [errorNotice, setErrorNotice] = useState('');
  const [successNotice, setSuccessNotice] = useState('');

  const modalRef = useRef(null);
  const closeBtnRef = useRef(null);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setErrorNotice('');
      setSuccessNotice('');
      setIsExporting(false);
    }
  }, [isOpen]);

  // Handle Escape key to close modal safely
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isExporting) {
        e.stopPropagation();
        onClose?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isExporting, onClose]);

  // Initial focus on modal dialog
  useEffect(() => {
    if (isOpen) {
      closeBtnRef.current?.focus();
    }
  }, [isOpen]);

  // Handle clicking outside modal card on the backdrop
  const handleOverlayClick = useCallback(
    (e) => {
      if (e.target === e.currentTarget && !isExporting) {
        onClose?.();
      }
    },
    [isExporting, onClose]
  );

  if (!isOpen || !image) return null;

  // Calculate live count of markings that will be drawn
  const visibleMarkingsCount = (annotations || []).filter((ann) => {
    if (!includeResolved && ann.status === 'resolved') return false;
    if (hiddenLayerIds.has(ann.layerId || 'default')) return false;
    return true;
  }).length;

  const handleExport = async (e) => {
    e.preventDefault();
    if (isExporting) return;

    setIsExporting(true);
    setErrorNotice('');
    setSuccessNotice('');

    try {
      // If "clean" original is selected, pass empty annotations so only the 1:1 image is drawn
      const targetAnnotations = exportType === 'clean' ? [] : annotations;

      const baseName = (image.original_filename || `image_${image.id || 'export'}`)
        .replace(/\.[^/.]+$/, '');
      const customFilename =
        exportType === 'clean'
          ? `${baseName}_original.${format}`
          : `${baseName}_annotated.${format}`;

      const result = await exportAnnotatedImage({
        image,
        annotations: targetAnnotations,
        options: {
          format,
          quality: Number(quality),
          includeResolved,
          hiddenLayerIds,
          customFilename,
        },
      });

      setSuccessNotice(`Successfully exported ${result.filename}!`);

      // Close modal gracefully after download initiates
      setTimeout(() => {
        onClose?.();
      }, 1200);
    } catch (err) {
      console.error('[ImageExportModal] Export failed:', err);
      setErrorNotice(err.message || 'Failed to export image. Please check network connection or permissions.');
    } finally {
      setIsExporting(false);
    }
  };

  const modalContent = (
    <div
      className="fc-modal-overlay fc-export-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fc-export-title"
      onClick={handleOverlayClick}
    >
      <div
        ref={modalRef}
        className="fc-export-modal"
        role="document"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="fc-export-header">
          <div className="fc-export-header-content">
            <div className="fc-export-title-row">
              <svg
                className="fc-export-title-icon"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
              <h2 id="fc-export-title" className="fc-export-title">
                Export Image
              </h2>
            </div>
            <p className="fc-export-subtitle">
              Export the reviewed image at native resolution with your annotations or as a clean original file.
            </p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className="fc-export-close-btn"
            onClick={onClose}
            aria-label="Close export dialog"
            title="Close export dialog (Escape)"
            disabled={isExporting}
          >
            ×
          </button>
        </div>

        {/* Content Body */}
        <form onSubmit={handleExport} className="fc-export-body">
          {/* Target image info card */}
          <div className="fc-export-info-card">
            <div className="fc-export-info-row">
              <span className="fc-export-info-filename" title={image.original_filename}>
                {image.original_filename || 'Selected Image'}
              </span>
              <span className="fc-export-version-badge">
                v{image.current_version_number || 1}
              </span>
            </div>
            <div className="fc-export-info-meta">
              <span>{annotations.length} Total Markings</span>
              <span>•</span>
              <span>
                {exportType === 'clean'
                  ? 'Clean (No Markings)'
                  : `${visibleMarkingsCount} Visible on Canvas`}
              </span>
            </div>
          </div>

          {/* Notices */}
          {successNotice ? (
            <div className="fc-export-notice fc-export-notice-success" role="status">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              <span>{successNotice}</span>
            </div>
          ) : null}

          {errorNotice ? (
            <div className="fc-export-notice fc-export-notice-error" role="alert">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span>{errorNotice}</span>
            </div>
          ) : null}

          {/* 1. Content: Image with annotations or clean original */}
          <div className="fc-export-form-group">
            <label className="fc-export-label">Export Content</label>
            <div className="fc-export-option-grid">
              <label
                className={`fc-export-card ${exportType === 'annotated' ? 'is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="exportType"
                  value="annotated"
                  checked={exportType === 'annotated'}
                  onChange={() => setExportType('annotated')}
                  disabled={isExporting}
                />
                <div className="fc-export-card-content">
                  <div className="fc-export-card-header">
                    <span className="fc-export-card-name">With Annotations</span>
                    <span className="fc-export-card-pill">Recommended</span>
                  </div>
                  <span className="fc-export-card-desc">
                    Renders visible review markings, numbers, and shapes onto the image.
                  </span>
                </div>
              </label>

              <label
                className={`fc-export-card ${exportType === 'clean' ? 'is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="exportType"
                  value="clean"
                  checked={exportType === 'clean'}
                  onChange={() => setExportType('clean')}
                  disabled={isExporting}
                />
                <div className="fc-export-card-content">
                  <span className="fc-export-card-name">Original Image</span>
                  <span className="fc-export-card-desc">
                    Exports the full-resolution clean source image without review markings.
                  </span>
                </div>
              </label>
            </div>
          </div>

          {/* 2. Annotation Visibility options (when With Annotations is selected) */}
          {exportType === 'annotated' && annotations.length > 0 ? (
            <div className="fc-export-annotation-options">
              <label className="fc-export-checkbox-label">
                <input
                  type="checkbox"
                  checked={includeResolved}
                  onChange={(e) => setIncludeResolved(e.target.checked)}
                  disabled={isExporting}
                />
                <span>Include resolved annotations</span>
              </label>
              <div className="fc-export-annotation-hint">
                {visibleMarkingsCount} marking{visibleMarkingsCount === 1 ? '' : 's'} will be drawn onto the exported file.
              </div>
            </div>
          ) : null}

          {/* 3. Format selection */}
          <div className="fc-export-form-group">
            <label className="fc-export-label">File Format</label>
            <div className="fc-export-format-options">
              <label
                className={`fc-export-card ${format === EXPORT_FORMATS.PNG ? 'is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="format"
                  value={EXPORT_FORMATS.PNG}
                  checked={format === EXPORT_FORMATS.PNG}
                  onChange={() => setFormat(EXPORT_FORMATS.PNG)}
                  disabled={isExporting}
                />
                <div className="fc-export-card-content">
                  <div className="fc-export-card-header">
                    <span className="fc-export-card-name">PNG (Lossless)</span>
                    <span className="fc-export-card-badge">PNG</span>
                  </div>
                  <span className="fc-export-card-desc">
                    Lossless compression, pixel-perfect vector markings, transparency.
                  </span>
                </div>
              </label>

              <label
                className={`fc-export-card ${format === EXPORT_FORMATS.JPEG ? 'is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="format"
                  value={EXPORT_FORMATS.JPEG}
                  checked={format === EXPORT_FORMATS.JPEG}
                  onChange={() => setFormat(EXPORT_FORMATS.JPEG)}
                  disabled={isExporting}
                />
                <div className="fc-export-card-content">
                  <div className="fc-export-card-header">
                    <span className="fc-export-card-name">JPEG (Standard)</span>
                    <span className="fc-export-card-badge">JPG</span>
                  </div>
                  <span className="fc-export-card-desc">
                    Smaller file size with opaque background, ideal for sharing and emails.
                  </span>
                </div>
              </label>

              <label
                className={`fc-export-card ${format === EXPORT_FORMATS.WEBP ? 'is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="format"
                  value={EXPORT_FORMATS.WEBP}
                  checked={format === EXPORT_FORMATS.WEBP}
                  onChange={() => setFormat(EXPORT_FORMATS.WEBP)}
                  disabled={isExporting}
                />
                <div className="fc-export-card-content">
                  <div className="fc-export-card-header">
                    <span className="fc-export-card-name">WebP (Modern)</span>
                    <span className="fc-export-card-badge">WEBP</span>
                  </div>
                  <span className="fc-export-card-desc">
                    Next-gen high compression efficiency with crisp clarity.
                  </span>
                </div>
              </label>
            </div>
          </div>

          {/* 4. Compression Quality slider (for JPEG or WebP) */}
          {format !== EXPORT_FORMATS.PNG ? (
            <div className="fc-export-form-group">
              <div className="fc-export-quality-header">
                <label className="fc-export-label" htmlFor="export-quality">
                  Compression Quality
                </label>
                <span className="fc-export-quality-val">{Math.round(quality * 100)}%</span>
              </div>
              <input
                id="export-quality"
                type="range"
                min="0.4"
                max="1.0"
                step="0.05"
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="fc-export-range"
                disabled={isExporting}
              />
              <div className="fc-export-quality-legend">
                <span>Smaller file (40%)</span>
                <span>Maximum quality (100%)</span>
              </div>
            </div>
          ) : null}

          {/* Footer Actions */}
          <div className="fc-export-footer">
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={onClose}
              disabled={isExporting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="fc-btn fc-btn-primary fc-btn-sm fc-export-submit-btn"
              disabled={isExporting}
            >
              {isExporting ? (
                <>
                  <span className="fc-export-spinner" aria-hidden="true" />
                  <span>Exporting Image…</span>
                </>
              ) : (
                <>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  <span>Export Image</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}

export default ImageExportModal;
