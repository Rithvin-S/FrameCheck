import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { downloadImageReviewReport } from '../services/imagePdfReportService.js';
import { downloadBatchReviewReport } from '../services/batchPdfReportService.js';
import './PdfExportModal.css';

/**
 * FrameCheck 2.0 — Export PDF Modal Dialog
 *
 * Modern dark-theme centered dialog for configuring and generating PDF review reports:
 * - Scope: Single image review report or complete multi-page batch audit
 * - Options: Include/exclude annotation markings on canvas drawing
 * - Options: Include/exclude detailed comments & review details table
 * - Options: Filter open vs. resolved annotations
 * - Live progress tracking during multi-image generation
 * - Blocking overlay with Escape key and backdrop dismissal
 */
export function PdfExportModal({
  isOpen,
  onClose,
  batch,
  selectedImage,
  images = [],
  currentAnnotations = [],
  allAnnotations = [],
}) {
  const [scope, setScope] = useState('image'); // 'image' | 'batch'
  const [includeAnnotations, setIncludeAnnotations] = useState(true);
  const [includeComments, setIncludeComments] = useState(true);
  const [includeResolved, setIncludeResolved] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [progressInfo, setProgressInfo] = useState({ current: 0, total: 0, filename: '' });
  const [errorNotice, setErrorNotice] = useState('');
  const [successNotice, setSuccessNotice] = useState('');

  const modalRef = useRef(null);
  const closeBtnRef = useRef(null);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setErrorNotice('');
      setSuccessNotice('');
      setIsGenerating(false);
      setProgressInfo({ current: 0, total: 0, filename: '' });
    }
  }, [isOpen]);

  // Handle Escape key to close modal safely
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isGenerating) {
        e.stopPropagation();
        onClose?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isGenerating, onClose]);

  // Initial focus on close button
  useEffect(() => {
    if (isOpen) {
      closeBtnRef.current?.focus();
    }
  }, [isOpen]);

  // Handle clicking outside modal card on the backdrop
  const handleOverlayClick = useCallback(
    (e) => {
      if (e.target === e.currentTarget && !isGenerating) {
        onClose?.();
      }
    },
    [isGenerating, onClose]
  );

  if (!isOpen || !batch) return null;

  // Active annotations stats based on scope & resolved toggle
  const relevantAnnotations = scope === 'image' ? currentAnnotations : allAnnotations;
  const filteredAnnotations = includeResolved
    ? relevantAnnotations
    : relevantAnnotations.filter((ann) => ann && ann.status !== 'resolved');

  const handleExport = async (e) => {
    e.preventDefault();
    if (isGenerating) return;

    setIsGenerating(true);
    setErrorNotice('');
    setSuccessNotice('');
    setProgressInfo({ current: 0, total: 0, filename: '' });

    try {
      const options = {
        includeAnnotations,
        includeAnnotationList: includeComments,
        includeResolved,
      };

      let result;

      if (scope === 'image') {
        if (!selectedImage) {
          throw new Error('Please select an image to generate an image review report.');
        }

        result = await downloadImageReviewReport({
          batch,
          image: selectedImage,
          annotations: currentAnnotations,
          options,
        });
      } else {
        result = await downloadBatchReviewReport({
          batch,
          images,
          annotations: allAnnotations,
          onProgress: (p) => setProgressInfo(p),
          options,
        });
      }

      setSuccessNotice(`Successfully exported ${result?.filename || 'PDF report'}!`);

      // Close modal gracefully after download initiates
      setTimeout(() => {
        onClose?.();
      }, 1200);
    } catch (err) {
      console.error('[PdfExportModal] PDF export failed:', err);
      setErrorNotice(err.message || 'Failed to generate PDF report. Please check storage permissions or try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  const modalContent = (
    <div
      className="fc-modal-overlay fc-export-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fc-pdf-export-title"
      onClick={handleOverlayClick}
    >
      <div
        ref={modalRef}
        className="fc-export-modal fc-pdf-modal"
        role="document"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="fc-export-header">
          <div className="fc-export-header-content">
            <div className="fc-export-title-row">
              <svg
                className="fc-export-title-icon fc-pdf-title-icon"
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
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
              </svg>
              <h2 id="fc-pdf-export-title" className="fc-export-title">
                Export PDF
              </h2>
            </div>
            <p className="fc-export-subtitle">
              Configure report layout and review details before generating the PDF document.
            </p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className="fc-export-close-btn"
            onClick={onClose}
            aria-label="Close export dialog"
            title="Close export dialog (Escape)"
            disabled={isGenerating}
          >
            ×
          </button>
        </div>

        {/* Content Body */}
        <form onSubmit={handleExport} className="fc-export-body">
          {/* Target Info Summary Card */}
          <div className="fc-export-info-card">
            <div className="fc-export-info-row">
              <span className="fc-export-info-filename" title={batch.name}>
                {batch.name || 'Current Batch'}
              </span>
              <span className="fc-export-version-badge">
                {images.length} Image{images.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="fc-export-info-meta">
              <span>{allAnnotations.length} Total Markings across Batch</span>
              {selectedImage ? (
                <>
                  <span>•</span>
                  <span>Active: {selectedImage.original_filename}</span>
                </>
              ) : null}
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

          {/* Progress Banner (for batch export) */}
          {isGenerating && progressInfo.total > 0 ? (
            <div className="fc-pdf-progress-card" role="status">
              <div className="fc-pdf-progress-header">
                <span>Generating multi-image batch PDF…</span>
                <span className="fc-pdf-progress-count">
                  {progressInfo.current} / {progressInfo.total}
                </span>
              </div>
              <div className="fc-pdf-progress-bar-track">
                <div
                  className="fc-pdf-progress-bar-fill"
                  style={{
                    width: `${Math.round((progressInfo.current / progressInfo.total) * 100)}%`,
                  }}
                />
              </div>
              {progressInfo.filename ? (
                <div className="fc-pdf-progress-sub">Processing: {progressInfo.filename}</div>
              ) : null}
            </div>
          ) : null}

          {/* 1. Report Scope / Selection */}
          <div className="fc-export-form-group">
            <label className="fc-export-label">Report Scope</label>
            <div className="fc-export-option-grid">
              <label
                className={`fc-export-card ${scope === 'image' ? 'is-selected' : ''} ${!selectedImage ? 'is-disabled' : ''}`}
              >
                <input
                  type="radio"
                  name="scope"
                  value="image"
                  checked={scope === 'image'}
                  onChange={() => setScope('image')}
                  disabled={isGenerating || !selectedImage}
                />
                <div className="fc-export-card-content">
                  <div className="fc-export-card-header">
                    <span className="fc-export-card-name">Current Image</span>
                    <span className="fc-export-card-pill">Single Image</span>
                  </div>
                  <span className="fc-export-card-desc">
                    Detailed review report for {selectedImage?.original_filename || 'active image'} with full markings breakdown.
                  </span>
                </div>
              </label>

              <label
                className={`fc-export-card ${scope === 'batch' ? 'is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="scope"
                  value="batch"
                  checked={scope === 'batch'}
                  onChange={() => setScope('batch')}
                  disabled={isGenerating}
                />
                <div className="fc-export-card-content">
                  <div className="fc-export-card-header">
                    <span className="fc-export-card-name">Complete Batch</span>
                    <span className="fc-export-card-badge">{images.length} Images</span>
                  </div>
                  <span className="fc-export-card-desc">
                    Comprehensive multi-page PDF with batch overview, review status, and every image.
                  </span>
                </div>
              </label>
            </div>
          </div>

          {/* 2. PDF Report Content Configuration */}
          <div className="fc-export-form-group">
            <label className="fc-export-label">Report Content & Details</label>
            <div className="fc-pdf-options-list">
              <label className="fc-export-checkbox-label">
                <input
                  type="checkbox"
                  checked={includeAnnotations}
                  onChange={(e) => setIncludeAnnotations(e.target.checked)}
                  disabled={isGenerating}
                />
                <div>
                  <span className="fc-pdf-option-title">Render annotation markings on images</span>
                  <span className="fc-pdf-option-desc">
                    Draws numbered vectors, callouts, and highlighted regions on the image drawings.
                  </span>
                </div>
              </label>

              <label className="fc-export-checkbox-label">
                <input
                  type="checkbox"
                  checked={includeComments}
                  onChange={(e) => setIncludeComments(e.target.checked)}
                  disabled={isGenerating}
                />
                <div>
                  <span className="fc-pdf-option-title">Include comments & review details table</span>
                  <span className="fc-pdf-option-desc">
                    Lists full explanation comments, author, priority tags, and reply discussions.
                  </span>
                </div>
              </label>

              <label className="fc-export-checkbox-label">
                <input
                  type="checkbox"
                  checked={includeResolved}
                  onChange={(e) => setIncludeResolved(e.target.checked)}
                  disabled={isGenerating}
                />
                <div>
                  <span className="fc-pdf-option-title">Include resolved annotations</span>
                  <span className="fc-pdf-option-desc">
                    {includeResolved
                      ? `Includes all ${filteredAnnotations.length} recorded annotations in the report.`
                      : 'Excludes resolved markings so report focuses solely on open items.'}
                  </span>
                </div>
              </label>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="fc-export-footer">
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={onClose}
              disabled={isGenerating}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="fc-btn fc-btn-primary fc-btn-sm fc-export-submit-btn"
              disabled={isGenerating}
            >
              {isGenerating ? (
                <>
                  <span className="fc-export-spinner" aria-hidden="true" />
                  <span>
                    {scope === 'batch' && progressInfo.total > 0
                      ? `Generating (${progressInfo.current}/${progressInfo.total})…`
                      : 'Generating PDF…'}
                  </span>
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
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="16" y1="13" x2="8" y2="13" />
                    <line x1="16" y1="17" x2="8" y2="17" />
                  </svg>
                  <span>Export PDF</span>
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

export default PdfExportModal;
