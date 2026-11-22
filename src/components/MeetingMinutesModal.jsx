import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  fetchMeetingMinutes,
  fetchCallRecording,
  fetchBatchCallsWithRecordings,
  generateMeetingMinutes,
  saveMeetingMinutesDraft,
  approveMeetingMinutes,
  reviseMeetingMinutes,
  getSignedRecordingUrl,
  getSignedPdfUrl,
  subscribeToMeetingMinutes,
} from '../services/meetingMinutesService.js';
import {
  downloadMeetingMinutesPdf,
  uploadAndApproveMeetingMinutesPdf,
} from '../services/meetingMinutesPdfService.js';
import './MeetingMinutesModal.css';

/**
 * Format milliseconds or seconds into MM:SS format.
 */
function formatTime(val) {
  if (val === null || val === undefined || isNaN(val)) return '00:00';
  let totalSecs = typeof val === 'number' ? Math.floor(val) : 0;
  if (totalSecs > 100000) {
    totalSecs = Math.floor(totalSecs / 1000);
  }
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Parses timestamp string "MM:SS" or seconds number to seconds.
 */
function parseTimestampToSeconds(ts) {
  if (typeof ts === 'number') return ts;
  if (!ts || typeof ts !== 'string') return 0;
  const parts = ts.replace(/[\[\]]/g, '').trim().split(':');
  if (parts.length === 2) {
    return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
  }
  if (parts.length === 3) {
    return (
      parseInt(parts[0], 10) * 3600 +
      parseInt(parts[1], 10) * 60 +
      parseInt(parts[2], 10)
    );
  }
  return 0;
}

export function MeetingMinutesModal({
  isOpen,
  onClose,
  batchId,
  batchName = 'Batch Review',
  reviewCallId,
  recordingId = null,
  user = null,
  profile = null,
  initialCall = null,
}) {
  const [activeTab, setActiveTab] = useState('overview');
  const [minutes, setMinutes] = useState(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [generationStage, setGenerationStage] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [noticeMessage, setNoticeMessage] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [revisionNotesInput, setRevisionNotesInput] = useState('');

  // Call & Recording hydration state
  const [activeCallState, setActiveCallState] = useState(initialCall || null);
  const [resolvedRecording, setResolvedRecording] = useState(null);
  const [loadingRecording, setLoadingRecording] = useState(false);

  useEffect(() => {
    if (initialCall) {
      setActiveCallState(initialCall);
    }
  }, [initialCall]);

  const effectiveCallId = reviewCallId || activeCallState?.id || null;

  // Editable Draft state
  const [draftOverview, setDraftOverview] = useState('');
  const [draftActionItems, setDraftActionItems] = useState([]);
  const [draftDiscussions, setDraftDiscussions] = useState([]);
  const [draftAgreements, setDraftAgreements] = useState([]);
  const [draftUnresolved, setDraftUnresolved] = useState([]);
  const [isDraftDirty, setIsDraftDirty] = useState(false);

  const audioRef = useRef(null);

  const isHostOrAdmin = Boolean(
    profile?.role === 'admin' ||
      (activeCallState?.hostId && activeCallState?.hostId === user?.id) ||
      (activeCallState?.host_id && activeCallState?.host_id === user?.id) ||
      (user?.id && activeCallState?.hostId === user?.id)
  );

  // Sync draft local fields whenever minutes changes from remote
  const syncDraftFromMinutes = useCallback((m) => {
    if (!m) return;
    setDraftOverview(m.overview || '');
    setDraftActionItems(Array.isArray(m.actionItems) ? JSON.parse(JSON.stringify(m.actionItems)) : []);
    setDraftDiscussions(Array.isArray(m.discussions) ? JSON.parse(JSON.stringify(m.discussions)) : []);
    setDraftAgreements(Array.isArray(m.agreements) ? JSON.parse(JSON.stringify(m.agreements)) : []);
    setDraftUnresolved(Array.isArray(m.unresolvedItems) ? JSON.parse(JSON.stringify(m.unresolvedItems)) : []);
    setIsDraftDirty(false);
  }, []);

  // Initial load: Hydrate call, minutes, and uploaded recording
  useEffect(() => {
    if (!isOpen) return;

    let disposed = false;
    setLoading(true);
    setErrorMessage(null);

    async function hydrateCallAndMinutes() {
      let callId = effectiveCallId;

      // 1. If call ID is not provided, look up latest call for this batch
      if (!callId && batchId) {
        try {
          const calls = await fetchBatchCallsWithRecordings(batchId);
          if (disposed) return;
          if (calls && calls.length > 0) {
            callId = calls[0].id;
            setActiveCallState(calls[0]);
          }
        } catch (callErr) {
          console.warn('[MeetingMinutesModal] Error loading batch calls:', callErr);
        }
      }

      if (!callId) {
        if (!disposed) {
          setLoading(false);
        }
        return;
      }

      // 2. Fetch existing minutes for this call
      try {
        const data = await fetchMeetingMinutes(callId);
        if (!disposed) {
          setMinutes(data);
          syncDraftFromMinutes(data);
        }
      } catch (err) {
        if (!disposed) setErrorMessage(err.message);
      } finally {
        if (!disposed) setLoading(false);
      }

      // 3. Resolve actual recording record from Supabase
      setLoadingRecording(true);
      try {
        const rec = await fetchCallRecording(callId, batchId);
        if (!disposed && rec) {
          setResolvedRecording(rec);
          if (rec.storagePath) {
            getSignedRecordingUrl(rec.storagePath)
              .then((url) => {
                if (!disposed && url) setAudioUrl(url);
              })
              .catch((audioErr) => {
                console.warn('[MeetingMinutesModal] Audio signed URL error:', audioErr.message);
              });
          }
        }
      } catch (recErr) {
        console.warn('[MeetingMinutesModal] Error resolving call recording:', recErr);
      } finally {
        if (!disposed) setLoadingRecording(false);
      }
    }

    hydrateCallAndMinutes();

    let unsubscribe = () => {};
    if (effectiveCallId) {
      unsubscribe = subscribeToMeetingMinutes(effectiveCallId, (updated) => {
        if (!disposed && updated) {
          setMinutes(updated);
          if (!isDraftDirty) {
            syncDraftFromMinutes(updated);
          }
        }
      });
    }

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [isOpen, effectiveCallId, batchId, syncDraftFromMinutes, isDraftDirty]);

  // Handle Trigger AI Generation
  const handleGenerate = async (forceRegenerate = false) => {
    const callId = effectiveCallId;
    if (!callId || !batchId) {
      setErrorMessage('A valid Review Call is required to generate meeting minutes.');
      return;
    }

    // Resolve target recording
    const targetRecording =
      resolvedRecording ||
      (recordingId ? { id: recordingId } : null) ||
      (minutes?.recordingId ? { id: minutes.recordingId } : null) ||
      activeCallState?.recordings?.find((r) => ['uploaded', 'ready', 'processing'].includes(r.status)) ||
      activeCallState?.recordings?.[0];

    const targetRecordingId = targetRecording?.id || recordingId || minutes?.recordingId;

    if (!targetRecordingId) {
      setErrorMessage(
        'No uploaded audio recording found for this review call. Please ensure audio has been recorded and uploaded before generating meeting minutes.'
      );
      return;
    }

    if (targetRecording?.status === 'recording') {
      setErrorMessage(
        'Call recording is still actively in progress. Please stop recording and wait for upload to complete before generating minutes.'
      );
      return;
    }

    if (targetRecording?.status === 'failed') {
      setErrorMessage(
        'The audio recording upload failed. Please retry uploading the audio before generating meeting minutes.'
      );
      return;
    }

    setGenerating(true);
    setGenerationStage('Extracting audio & submitting to Gemini 2.0...');
    setErrorMessage(null);
    setNoticeMessage(null);

    try {
      const result = await generateMeetingMinutes({
        reviewCallId: callId,
        recordingId: targetRecordingId,
        batchId,
        forceRegenerate,
      });

      if (result.minutes) {
        setMinutes(result.minutes);
        syncDraftFromMinutes(result.minutes);
        setNoticeMessage(
          forceRegenerate
            ? 'Meeting minutes regenerated successfully.'
            : 'AI Meeting Minutes generated successfully.'
        );
      }
    } catch (err) {
      setErrorMessage(err.message || 'Failed to generate meeting minutes.');
    } finally {
      setGenerating(false);
      setGenerationStage('');
    }
  };

  // Handle Save Draft
  const handleSaveDraft = async () => {
    const callId = effectiveCallId;
    if (!callId || !batchId) return;
    setSavingDraft(true);
    setErrorMessage(null);
    setNoticeMessage(null);

    try {
      const updated = await saveMeetingMinutesDraft({
        reviewCallId: callId,
        batchId,
        recordingId: resolvedRecording?.id || minutes?.recordingId || recordingId || null,
        overview: draftOverview,
        discussions: draftDiscussions,
        agreements: draftAgreements,
        actionItems: draftActionItems,
        unresolvedItems: draftUnresolved,
        rawTranscript: minutes?.rawTranscript,
      });

      setMinutes(updated);
      syncDraftFromMinutes(updated);
      setIsDraftDirty(false);
      setNoticeMessage('Draft changes saved successfully.');
    } catch (err) {
      setErrorMessage(err.message || 'Failed to save draft changes.');
    } finally {
      setSavingDraft(false);
    }
  };

  // Handle Approve & Finalize
  const handleApprove = async () => {
    const callId = effectiveCallId;
    if (!minutes?.id || !callId || !batchId) return;
    if (!window.confirm('Approve and finalize these Meeting Minutes? Once approved, minutes become immutable official records.')) {
      return;
    }

    setActionLoading(true);
    setErrorMessage(null);
    setNoticeMessage(null);

    try {
      // First save any unsaved draft edits
      if (isDraftDirty) {
        await saveMeetingMinutesDraft({
          reviewCallId: callId,
          batchId,
          recordingId: resolvedRecording?.id || minutes?.recordingId || recordingId || null,
          overview: draftOverview,
          discussions: draftDiscussions,
          agreements: draftAgreements,
          actionItems: draftActionItems,
          unresolvedItems: draftUnresolved,
          rawTranscript: minutes?.rawTranscript,
        });
      }

      // Upload PDF and approve
      const result = await uploadAndApproveMeetingMinutesPdf({
        batchId,
        callId,
        minutesId: minutes.id,
        batch: { name: batchName, id: batchId },
        call: activeCallState || { id: callId, hostName: 'Host' },
        minutes: {
          ...minutes,
          overview: draftOverview,
          discussions: draftDiscussions,
          agreements: draftAgreements,
          actionItems: draftActionItems,
          unresolvedItems: draftUnresolved,
        },
      });

      setMinutes(result.minutes);
      syncDraftFromMinutes(result.minutes);
      setIsDraftDirty(false);
      setNoticeMessage('Meeting minutes officially approved and signed off with generated PDF.');
    } catch (err) {
      setErrorMessage(err.message || 'Failed to approve meeting minutes.');
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Reject
  const handleReject = async () => {
    if (!minutes?.id) return;
    if (!window.confirm('Reject these meeting minutes? You can reopen them for revision with notes.')) {
      return;
    }

    setActionLoading(true);
    setErrorMessage(null);
    try {
      const updated = await approveMeetingMinutes({
        minutesId: minutes.id,
        action: 'rejected',
      });
      setMinutes(updated);
      setNoticeMessage('Minutes marked as rejected.');
    } catch (err) {
      setErrorMessage(err.message || 'Failed to reject minutes.');
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Revise / Reopen
  const handleRevise = async () => {
    if (!minutes?.id) return;
    setActionLoading(true);
    setErrorMessage(null);

    try {
      const updated = await reviseMeetingMinutes({
        minutesId: minutes.id,
        revisionNotes: revisionNotesInput,
        overview: draftOverview,
        discussions: draftDiscussions,
        agreements: draftAgreements,
        actionItems: draftActionItems,
        unresolvedItems: draftUnresolved,
      });

      setMinutes(updated);
      syncDraftFromMinutes(updated);
      setRevisionNotesInput('');
      setNoticeMessage('Minutes reopened as draft for revision.');
    } catch (err) {
      setErrorMessage(err.message || 'Failed to reopen minutes for revision.');
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Direct PDF Download
  const handleDownloadPdf = async () => {
    if (!minutes) return;
    setActionLoading(true);
    try {
      if (minutes.pdfStoragePath) {
        // Fetch signed download URL
        const signed = await getSignedPdfUrl(minutes.pdfStoragePath);
        window.open(signed, '_blank');
      } else {
        // Generate locally
        await downloadMeetingMinutesPdf({
          batch: { name: batchName, id: batchId },
          call: initialCall || { id: reviewCallId, hostName: 'Host' },
          minutes,
        });
      }
    } catch (err) {
      setErrorMessage(`PDF download error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // Jump Audio Player to Timestamp
  const handleJumpToTimestamp = (timestamp) => {
    const secs = parseTimestampToSeconds(timestamp);
    if (audioRef.current) {
      audioRef.current.currentTime = secs;
      audioRef.current.play().catch(() => {});
    }
  };

  // Filtered Raw Transcript
  const filteredTranscript = useMemo(() => {
    const list = Array.isArray(minutes?.rawTranscript) ? minutes.rawTranscript : [];
    if (!transcriptSearch.trim()) return list;
    const query = transcriptSearch.toLowerCase();
    return list.filter(
      (entry) =>
        (entry.text && entry.text.toLowerCase().includes(query)) ||
        (entry.speaker && entry.speaker.toLowerCase().includes(query))
    );
  }, [minutes?.rawTranscript, transcriptSearch]);

  if (!isOpen) return null;

  const isDraft = minutes?.status === 'draft' || !minutes?.status;
  const isApproved = minutes?.status === 'approved';
  const isRejected = minutes?.status === 'rejected';

  const modalElement = (
    <div
      className="fc-mom-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Meeting Minutes Dialog"
    >
      <div className="fc-mom-modal-container">
        {/* 1. Header */}
        <header className="fc-mom-header">
          <div className="fc-mom-header-title-group">
            <div className="fc-mom-icon-badge" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
              </svg>
            </div>
            <div>
              <h2 className="fc-mom-title">Meeting Minutes (M.O.M.)</h2>
              <p className="fc-mom-subtitle">
                {batchName} • {activeCallState?.roomName || (effectiveCallId ? `Call ${effectiveCallId.slice(0, 8)}` : 'Review Call')}
              </p>
            </div>
            {minutes?.status && (
              <span className={`fc-mom-status-badge is-${minutes.status}`}>
                {minutes.status === 'approved' && '✓ '}
                {minutes.status}
              </span>
            )}
          </div>

          <button
            type="button"
            className="fc-mom-close-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        {/* 2. Nav Tabs */}
        <nav className="fc-mom-nav-tabs" aria-label="Meeting Minutes sections">
          <button
            type="button"
            className={`fc-mom-tab-btn ${activeTab === 'overview' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            <span>Overview & Summary</span>
          </button>
          <button
            type="button"
            className={`fc-mom-tab-btn ${activeTab === 'discussions' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('discussions')}
          >
            <span>Discussion Topics</span>
            {draftDiscussions.length > 0 && (
              <span className="fc-mom-tab-badge">{draftDiscussions.length}</span>
            )}
          </button>
          <button
            type="button"
            className={`fc-mom-tab-btn ${activeTab === 'actions' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('actions')}
          >
            <span>Action Items</span>
            {draftActionItems.length > 0 && (
              <span className="fc-mom-tab-badge">{draftActionItems.length}</span>
            )}
          </button>
          <button
            type="button"
            className={`fc-mom-tab-btn ${activeTab === 'transcript' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('transcript')}
          >
            <span>Audio & Transcript</span>
          </button>
          <button
            type="button"
            className={`fc-mom-tab-btn ${activeTab === 'revisions' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('revisions')}
          >
            <span>Approval & History</span>
            {minutes?.revisionHistory?.length > 0 && (
              <span className="fc-mom-tab-badge">{minutes.revisionHistory.length}</span>
            )}
          </button>
        </nav>

        {/* 3. Modal Body */}
        <main className="fc-mom-body">
          {/* Alert Banners */}
          {errorMessage && (
            <div className="fc-mom-alert-error" role="alert">
              <span>⚠️ {errorMessage}</span>
              <button
                type="button"
                className="fc-mom-close-btn"
                onClick={() => setErrorMessage(null)}
              >
                ✕
              </button>
            </div>
          )}

          {noticeMessage && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: '8px',
                backgroundColor: 'rgba(34, 197, 94, 0.12)',
                border: '1px solid rgba(34, 197, 94, 0.3)',
                color: '#86efac',
                fontSize: '13px',
                display: 'flex',
                justifyContent: 'space-between',
              }}
            >
              <span>{noticeMessage}</span>
              <button
                type="button"
                className="fc-mom-close-btn"
                onClick={() => setNoticeMessage(null)}
              >
                ✕
              </button>
            </div>
          )}

          {/* Generating Loader Card */}
          {generating ? (
            <div className="fc-mom-generating-card">
              <div className="fc-mom-spinner-lg" aria-hidden="true" />
              <h3 className="fc-mom-generating-title">Generating AI Meeting Minutes</h3>
              <p className="fc-mom-generating-desc">
                {generationStage || 'Processing audio recording and speaker timeline with Google Gemini multimodal API...'}
              </p>
            </div>
          ) : loading ? (
            <div className="fc-mom-generating-card">
              <div className="fc-mom-spinner-lg" aria-hidden="true" />
              <p className="fc-mom-generating-desc">Loading meeting minutes...</p>
            </div>
          ) : !minutes ? (
            /* Empty State: No Minutes Generated Yet */
            <div className="fc-mom-generating-card">
              <div className="fc-mom-icon-badge" style={{ width: 48, height: 48 }}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 15h-2v-6h2zm0-8h-2V7h2z" />
                </svg>
              </div>
              <h3 className="fc-mom-generating-title">No Meeting Minutes Generated</h3>
              <p className="fc-mom-generating-desc">
                Automatically generate structured Meeting Minutes, decisions, action items, and time-coded transcript from the recorded review call audio.
              </p>
              {resolvedRecording ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#86efac', backgroundColor: 'rgba(34, 197, 94, 0.12)', border: '1px solid rgba(34, 197, 94, 0.3)', borderRadius: 6, padding: '8px 14px' }}>
                  <span>✓</span>
                  <span>Audio Recording Ready ({resolvedRecording.durationSeconds ? `${Math.floor(resolvedRecording.durationSeconds / 60)}m ${resolvedRecording.durationSeconds % 60}s` : 'Recorded'})</span>
                </div>
              ) : !loadingRecording ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#fca5a5', backgroundColor: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: 6, padding: '8px 14px' }}>
                  <span>⚠️</span>
                  <span>No uploaded recording found for this review call. Start a call and record audio first.</span>
                </div>
              ) : null}
              <button
                type="button"
                className="fc-mom-btn fc-mom-btn-primary"
                onClick={() => handleGenerate(false)}
                disabled={generating || (!resolvedRecording && !recordingId && !activeCallState?.recordings?.length && !loadingRecording)}
              >
                <span>Generate AI Meeting Minutes</span>
              </button>
            </div>
          ) : (
            <>
              {/* TAB 1: OVERVIEW & SUMMARY */}
              {activeTab === 'overview' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {/* High Level Stats */}
                  <div className="fc-mom-overview-stats">
                    <div className="fc-mom-stat-pill">
                      <span className="fc-mom-stat-label">Host</span>
                      <span className="fc-mom-stat-val">{initialCall?.hostName || 'Host'}</span>
                    </div>
                    <div className="fc-mom-stat-pill">
                      <span className="fc-mom-stat-label">Status</span>
                      <span className="fc-mom-stat-val" style={{ textTransform: 'capitalize' }}>
                        {minutes.status}
                      </span>
                    </div>
                    <div className="fc-mom-stat-pill">
                      <span className="fc-mom-stat-label">Action Items</span>
                      <span className="fc-mom-stat-val">{draftActionItems.length}</span>
                    </div>
                    <div className="fc-mom-stat-pill">
                      <span className="fc-mom-stat-label">Agreed Decisions</span>
                      <span className="fc-mom-stat-val">{draftAgreements.length}</span>
                    </div>
                  </div>

                  {/* Executive Overview Section */}
                  <div className="fc-mom-section-card">
                    <div className="fc-mom-section-header">
                      <h3 className="fc-mom-section-title">Executive Summary</h3>
                      {isDraft && (
                        <span style={{ fontSize: 11, color: '#94a3b8' }}>
                          Editable in draft mode
                        </span>
                      )}
                    </div>
                    {isDraft ? (
                      <textarea
                        className="fc-mom-textarea"
                        rows={5}
                        value={draftOverview}
                        onChange={(e) => {
                          setDraftOverview(e.target.value);
                          setIsDraftDirty(true);
                        }}
                        placeholder="Enter executive summary of the review call..."
                      />
                    ) : (
                      <p style={{ fontSize: 13.5, lineHeight: 1.6, color: '#e2e8f0', margin: 0 }}>
                        {minutes.overview || 'No executive summary available.'}
                      </p>
                    )}
                  </div>

                  {/* Key Agreements & Decisions */}
                  <div className="fc-mom-section-card">
                    <div className="fc-mom-section-header">
                      <h3 className="fc-mom-section-title">Key Decisions & Agreements</h3>
                    </div>
                    {draftAgreements.length === 0 ? (
                      <p style={{ fontSize: 13, color: '#94a3b8', margin: 0, fontStyle: 'italic' }}>
                        No agreed decisions recorded.
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {draftAgreements.map((item, idx) => {
                          const text = typeof item === 'string' ? item : item.decision || JSON.stringify(item);
                          return (
                            <div
                              key={idx}
                              style={{
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: 10,
                                fontSize: 13,
                                color: '#f1f5f9',
                              }}
                            >
                              <span style={{ color: '#4ade80', fontWeight: 'bold' }}>✓</span>
                              <span>{text}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Unresolved Items */}
                  {draftUnresolved.length > 0 && (
                    <div className="fc-mom-section-card">
                      <div className="fc-mom-section-header">
                        <h3 className="fc-mom-section-title" style={{ color: '#f59e0b' }}>
                          Unresolved Items & Inquiries
                        </h3>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {draftUnresolved.map((item, idx) => {
                          const text = typeof item === 'string' ? item : item.item || JSON.stringify(item);
                          return (
                            <div
                              key={idx}
                              style={{
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: 10,
                                fontSize: 13,
                                color: '#fbbf24',
                              }}
                            >
                              <span>❓</span>
                              <span>{text}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: DISCUSSION TOPICS */}
              {activeTab === 'discussions' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {draftDiscussions.length === 0 ? (
                    <div className="fc-mom-section-card">
                      <p style={{ fontSize: 13, color: '#94a3b8', margin: 0, fontStyle: 'italic' }}>
                        No discussion topics recorded.
                      </p>
                    </div>
                  ) : (
                    draftDiscussions.map((disc, idx) => (
                      <div key={idx} className="fc-mom-discussion-card">
                        <div className="fc-mom-discussion-header">
                          <h4 className="fc-mom-discussion-title">
                            {idx + 1}. {disc.topic || 'General Discussion'}
                          </h4>
                          {disc.timestamp && (
                            <span
                              className="fc-mom-timestamp-pill"
                              onClick={() => {
                                setActiveTab('transcript');
                                handleJumpToTimestamp(disc.timestamp);
                              }}
                              title="Jump to time in audio"
                            >
                              ⏱ {disc.timestamp}
                            </span>
                          )}
                        </div>

                        {isDraft ? (
                          <textarea
                            className="fc-mom-textarea"
                            rows={2}
                            value={disc.summary || ''}
                            onChange={(e) => {
                              const next = [...draftDiscussions];
                              next[idx] = { ...next[idx], summary: e.target.value };
                              setDraftDiscussions(next);
                              setIsDraftDirty(true);
                            }}
                          />
                        ) : (
                          <p className="fc-mom-discussion-summary">{disc.summary}</p>
                        )}

                        {Array.isArray(disc.key_points) && disc.key_points.length > 0 && (
                          <ul className="fc-mom-key-points">
                            {disc.key_points.map((kp, kIdx) => (
                              <li key={kIdx}>{kp}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 3: ACTION ITEMS */}
              {activeTab === 'actions' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="fc-mom-section-header">
                    <span style={{ fontSize: 13, color: '#94a3b8' }}>
                      Track follow-up items, deadlines, and assigned reviewers.
                    </span>
                    {isDraft && (
                      <button
                        type="button"
                        className="fc-mom-btn fc-mom-btn-secondary"
                        style={{ padding: '4px 10px', fontSize: 12 }}
                        onClick={() => {
                          setDraftActionItems([
                            ...draftActionItems,
                            {
                              task: 'New Action Item',
                              assignee: user?.email || 'Reviewer',
                              deadline: 'Next Review',
                              status: 'Pending',
                            },
                          ]);
                          setIsDraftDirty(true);
                        }}
                      >
                        + Add Action Item
                      </button>
                    )}
                  </div>

                  {draftActionItems.length === 0 ? (
                    <div className="fc-mom-section-card">
                      <p style={{ fontSize: 13, color: '#94a3b8', margin: 0, fontStyle: 'italic' }}>
                        No action items listed.
                      </p>
                    </div>
                  ) : (
                    draftActionItems.map((item, idx) => (
                      <div key={idx} className="fc-mom-action-item-card">
                        <div className="fc-mom-action-row">
                          {isDraft ? (
                            <input
                              type="text"
                              className="fc-mom-input-sm"
                              style={{ flex: 1 }}
                              value={item.task || item.description || ''}
                              onChange={(e) => {
                                const next = [...draftActionItems];
                                next[idx] = { ...next[idx], task: e.target.value };
                                setDraftActionItems(next);
                                setIsDraftDirty(true);
                              }}
                            />
                          ) : (
                            <span className="fc-mom-action-task">{item.task || item.description}</span>
                          )}

                          <div className="fc-mom-action-meta">
                            {isDraft ? (
                              <>
                                <input
                                  type="text"
                                  className="fc-mom-input-sm"
                                  style={{ width: 130 }}
                                  placeholder="Assignee"
                                  value={item.assignee || ''}
                                  onChange={(e) => {
                                    const next = [...draftActionItems];
                                    next[idx] = { ...next[idx], assignee: e.target.value };
                                    setDraftActionItems(next);
                                    setIsDraftDirty(true);
                                  }}
                                />
                                <input
                                  type="text"
                                  className="fc-mom-input-sm"
                                  style={{ width: 100 }}
                                  placeholder="Deadline"
                                  value={item.deadline || ''}
                                  onChange={(e) => {
                                    const next = [...draftActionItems];
                                    next[idx] = { ...next[idx], deadline: e.target.value };
                                    setDraftActionItems(next);
                                    setIsDraftDirty(true);
                                  }}
                                />
                                <button
                                  type="button"
                                  className="fc-mom-close-btn"
                                  title="Delete Action Item"
                                  onClick={() => {
                                    setDraftActionItems(draftActionItems.filter((_, i) => i !== idx));
                                    setIsDraftDirty(true);
                                  }}
                                >
                                  ✕
                                </button>
                              </>
                            ) : (
                              <>
                                <span>Assignee: <strong>{item.assignee || 'Unassigned'}</strong></span>
                                <span>•</span>
                                <span>Due: <strong>{item.deadline || '—'}</strong></span>
                              </>
                            )}

                            {/* Status toggle pill */}
                            <span
                              className={`fc-mom-status-badge ${
                                (item.status || 'pending').toLowerCase() === 'completed'
                                  ? 'is-approved'
                                  : 'is-draft'
                              }`}
                              style={{ cursor: isDraft ? 'pointer' : 'default' }}
                              onClick={() => {
                                if (!isDraft) return;
                                const cur = (item.status || 'Pending').toLowerCase();
                                const nextStatus = cur === 'completed' ? 'Pending' : 'Completed';
                                const next = [...draftActionItems];
                                next[idx] = { ...next[idx], status: nextStatus };
                                setDraftActionItems(next);
                                setIsDraftDirty(true);
                              }}
                            >
                              {item.status || 'Pending'}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 4: AUDIO & TRANSCRIPT */}
              {activeTab === 'transcript' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {/* Audio Player Bar */}
                  {audioUrl ? (
                    <div className="fc-mom-audio-bar">
                      <span style={{ fontSize: 13, fontWeight: 600 }}>Recording:</span>
                      <audio
                        ref={audioRef}
                        controls
                        src={audioUrl}
                        className="fc-mom-audio-player"
                        preload="metadata"
                      />
                    </div>
                  ) : (
                    <div className="fc-mom-audio-bar" style={{ opacity: 0.7 }}>
                      <span style={{ fontSize: 13, color: '#94a3b8' }}>
                        Audio playback loading or storage path not available for preview.
                      </span>
                    </div>
                  )}

                  {/* Transcript Search Bar */}
                  <div className="fc-mom-transcript-search">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                    <input
                      type="text"
                      placeholder="Search transcript dialogue and speaker..."
                      value={transcriptSearch}
                      onChange={(e) => setTranscriptSearch(e.target.value)}
                    />
                    {transcriptSearch && (
                      <button
                        type="button"
                        className="fc-mom-close-btn"
                        onClick={() => setTranscriptSearch('')}
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  {/* Transcript Dialogue List */}
                  <div className="fc-mom-transcript-stream">
                    {filteredTranscript.length === 0 ? (
                      <p style={{ fontSize: 13, color: '#94a3b8', margin: '20px 0', textAlign: 'center' }}>
                        {transcriptSearch ? 'No matching dialogue lines found.' : 'No transcript recorded.'}
                      </p>
                    ) : (
                      filteredTranscript.map((entry, idx) => (
                        <div key={idx} className="fc-mom-dialogue-row">
                          <span
                            className="fc-mom-timestamp-pill"
                            onClick={() => handleJumpToTimestamp(entry.timestamp)}
                            title="Click to jump audio here"
                          >
                            {entry.timestamp || '00:00'}
                          </span>
                          <span className="fc-mom-speaker-badge">
                            {entry.speaker || 'Speaker'}
                          </span>
                          <span className="fc-mom-dialogue-text">{entry.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* TAB 5: APPROVAL & REVISION HISTORY */}
              {activeTab === 'revisions' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {/* Status & Sign-off Details */}
                  <div className="fc-mom-section-card">
                    <h3 className="fc-mom-section-title">Sign-off & Approval State</h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13.5 }}>
                      <div>
                        Status: <strong>{(minutes.status || 'draft').toUpperCase()}</strong>
                      </div>
                      {minutes.approvedAt && (
                        <div>
                          Approved Date: <strong>{new Date(minutes.approvedAt).toLocaleString()}</strong>
                        </div>
                      )}
                      {minutes.approver && (
                        <div>
                          Approved By: <strong>{minutes.approver.display_name}</strong>
                        </div>
                      )}
                      {minutes.pdfStoragePath && (
                        <div style={{ marginTop: 6 }}>
                          <button
                            type="button"
                            className="fc-mom-btn fc-mom-btn-secondary"
                            onClick={handleDownloadPdf}
                            disabled={actionLoading}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                              <polyline points="7 10 12 15 17 10" />
                              <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                            <span>Download Official Approved PDF</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Reopen / Revise Box for Rejected Minutes */}
                  {isRejected && isHostOrAdmin && (
                    <div className="fc-mom-section-card" style={{ borderColor: 'rgba(239, 68, 68, 0.4)' }}>
                      <h3 className="fc-mom-section-title" style={{ color: '#f87171' }}>
                        Reopen Minutes for Revision
                      </h3>
                      <p style={{ fontSize: 13, color: '#cbd5e1', margin: 0 }}>
                        These minutes were rejected. Enter revision notes below to reopen them as an editable draft.
                      </p>
                      <textarea
                        className="fc-mom-textarea"
                        rows={3}
                        placeholder="State reason for revision and required updates..."
                        value={revisionNotesInput}
                        onChange={(e) => setRevisionNotesInput(e.target.value)}
                      />
                      <div>
                        <button
                          type="button"
                          className="fc-mom-btn fc-mom-btn-primary"
                          onClick={handleRevise}
                          disabled={actionLoading}
                        >
                          Reopen as Draft
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Revision History Log */}
                  <div className="fc-mom-section-card">
                    <h3 className="fc-mom-section-title">Audit Log & Revision History</h3>
                    {!minutes.revisionHistory || minutes.revisionHistory.length === 0 ? (
                      <p style={{ fontSize: 13, color: '#94a3b8', margin: 0, fontStyle: 'italic' }}>
                        No revisions logged.
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {minutes.revisionHistory.map((rev, idx) => (
                          <div
                            key={idx}
                            style={{
                              padding: '8px 12px',
                              backgroundColor: 'rgba(15, 23, 42, 0.5)',
                              borderRadius: 6,
                              fontSize: 12.5,
                              color: '#cbd5e1',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                              <strong>Revision #{idx + 1}</strong>
                              <span style={{ color: '#94a3b8' }}>
                                {rev.revised_at ? new Date(rev.revised_at).toLocaleString() : '—'}
                              </span>
                            </div>
                            <div>Notes: {rev.notes || 'No notes attached.'}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </main>

        {/* 4. Footer Actions */}
        <footer className="fc-mom-footer">
          <div className="fc-mom-footer-left">
            {isHostOrAdmin && minutes && !isApproved && (
              <button
                type="button"
                className="fc-mom-btn fc-mom-btn-secondary"
                onClick={() => handleGenerate(true)}
                disabled={generating || actionLoading}
                title="Re-run AI processing with Gemini"
              >
                <span>🔄 Regenerate AI Minutes</span>
              </button>
            )}

            {isDraft && isDraftDirty && (
              <button
                type="button"
                className="fc-mom-btn fc-mom-btn-primary"
                onClick={handleSaveDraft}
                disabled={savingDraft || actionLoading}
              >
                {savingDraft ? 'Saving Draft...' : '💾 Save Draft Changes'}
              </button>
            )}
          </div>

          <div className="fc-mom-footer-right">
            {minutes && (
              <button
                type="button"
                className="fc-mom-btn fc-mom-btn-secondary"
                onClick={handleDownloadPdf}
                disabled={actionLoading}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span>Download PDF</span>
              </button>
            )}

            {isDraft && isHostOrAdmin && (
              <>
                <button
                  type="button"
                  className="fc-mom-btn fc-mom-btn-danger"
                  onClick={handleReject}
                  disabled={actionLoading}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="fc-mom-btn fc-mom-btn-success"
                  onClick={handleApprove}
                  disabled={actionLoading}
                >
                  {actionLoading ? 'Approving & Finalizing...' : '✓ Approve & Finalize M.O.M.'}
                </button>
              </>
            )}

            <button
              type="button"
              className="fc-mom-btn fc-mom-btn-secondary"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </footer>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalElement, document.body);
  }
  return modalElement;
}
