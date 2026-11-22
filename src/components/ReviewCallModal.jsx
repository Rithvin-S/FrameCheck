import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Track } from 'livekit-client';
import { useAuth } from '../context/AuthContext.jsx';
import { useLiveKitRoom } from '../hooks/useLiveKitRoom.js';
import { useReviewCallRecorder } from '../hooks/useReviewCallRecorder.js';
import { fetchReviewCallToken, touchReviewCall } from '../services/reviewCallService.js';
import { MeetingMinutesModal } from './MeetingMinutesModal.jsx';
import './ReviewCallModal.css';

/**
 * Extracts initials from a user's display name or email.
 */
function getInitials(name = '') {
  if (!name) return 'R';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

/**
 * Renders an individual participant video tile (Local or Remote).
 */
function ParticipantTile({
  participant,
  isLocal = false,
  isActiveSpeaker = false,
  tracksVersion = 0,
}) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);

  const identity = participant?.identity || (isLocal ? 'local-user' : 'remote-user');
  let displayName = participant?.name || (isLocal ? 'You' : 'Reviewer');
  if (isLocal && !displayName.includes('(You)')) {
    displayName = `${displayName} (You)`;
  }

  let role = 'reviewer';
  try {
    if (participant?.metadata) {
      const meta = JSON.parse(participant.metadata);
      if (meta.role) role = meta.role;
    }
  } catch {
    // Optional metadata
  }

  const cameraPublication = participant?.getTrackPublication?.(Track.Source.Camera);
  const micPublication = participant?.getTrackPublication?.(Track.Source.Microphone);

  const videoTrack = cameraPublication?.videoTrack || cameraPublication?.track;
  const audioTrack = micPublication?.audioTrack || micPublication?.track;

  const isCameraEnabled = cameraPublication && !cameraPublication.isMuted && !!videoTrack;
  const isMicMuted = !micPublication || micPublication.isMuted;

  useEffect(() => {
    const el = videoRef.current;
    if (el && videoTrack && isCameraEnabled) {
      videoTrack.attach(el);
      return () => {
        try {
          videoTrack.detach(el);
        } catch {
          // Safety
        }
      };
    }
  }, [videoTrack, isCameraEnabled, tracksVersion]);

  useEffect(() => {
    if (isLocal) return;
    const el = audioRef.current;
    if (el && audioTrack) {
      audioTrack.attach(el);
      return () => {
        try {
          audioTrack.detach(el);
        } catch {
          // Safety
        }
      };
    }
  }, [audioTrack, isLocal, tracksVersion]);

  return (
    <div
      className={`fc-call-tile ${isActiveSpeaker ? 'is-active-speaker' : ''} ${
        isLocal ? 'is-local-tile' : ''
      }`}
      data-identity={identity}
    >
      {!isLocal && <audio ref={audioRef} autoPlay playsInline />}

      {isCameraEnabled ? (
        <video
          ref={videoRef}
          className={`fc-call-video ${isLocal ? 'is-mirrored' : ''}`}
          autoPlay
          playsInline
          muted={isLocal}
        />
      ) : (
        <div className="fc-call-avatar-placeholder">
          <div className="fc-call-avatar-circle" title={displayName}>
            <span>{getInitials(displayName)}</span>
          </div>
          <span className="fc-call-cam-off-badge">Camera Off</span>
        </div>
      )}

      <div className="fc-call-tile-top-bar">
        {isActiveSpeaker && (
          <span className="fc-call-speaking-pill" title="Speaking">
            <span className="fc-call-wave-bar" />
            <span className="fc-call-wave-bar" />
            <span className="fc-call-wave-bar" />
          </span>
        )}
        <div className="fc-call-tile-status-icons">
          {isMicMuted ? (
            <span className="fc-call-mic-indicator is-muted" title="Microphone muted">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="1" y1="1" x2="23" y2="23" />
                <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            </span>
          ) : (
            <span className="fc-call-mic-indicator is-live" title="Microphone active">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            </span>
          )}
        </div>
      </div>

      <div className="fc-call-tile-bottom-bar">
        <span className="fc-call-participant-name" title={displayName}>
          {displayName}
        </span>
        {role && (
          <span className={`fc-call-role-badge fc-role-${role}`}>
            {role === 'admin' ? 'Admin' : 'Reviewer'}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * ReviewCallModal component with Floating Picture-in-Picture mode,
 * Draggable viewport positioning, Resizability, and Minimize capabilities.
 * Uninterrupted WebRTC media streams across whiteboard navigation and board switches.
 */
export function ReviewCallModal({
  isOpen,
  onClose,
  batchId,
  batchName = 'Batch Review',
  activeCallId = null,
  activeCall = null,
  onCallEnded = null,
  mode: controlledMode,
  onModeChange,
  initialMode = 'floating',
}) {
  const { user, profile } = useAuth();
  const [internalMode, setInternalMode] = useState(initialMode);
  const currentMode = controlledMode !== undefined ? controlledMode : internalMode;
  const setMode = onModeChange || setInternalMode;

  const containerRef = useRef(null);
  const [dragState, setDragState] = useState(null);
  const [floatingPos, setFloatingPos] = useState({
    x: typeof window !== 'undefined' ? Math.max(window.innerWidth - 480 - 24, 20) : 100,
    y: typeof window !== 'undefined' ? Math.max(window.innerHeight - 360 - 24, 20) : 100,
  });
  const [floatingSize, setFloatingSize] = useState({ width: 460, height: 340 });

  const {
    room,
    connectionState,
    isConnected,
    isConnecting,
    isReconnecting,
    participants,
    localParticipant,
    totalParticipants,
    isMicMuted,
    isCameraOff,
    activeSpeaker,
    tracksVersion,
    error,
    clearError,
    connect,
    disconnect,
    toggleMic,
    toggleCamera,
  } = useLiveKitRoom();

  const [isMomOpen, setIsMomOpen] = useState(false);

  const {
    recordingState,
    recordingId,
    isRecording,
    isPaused,
    isUploading,
    formattedDuration,
    errorMessage: recordingError,
    noticeMessage: recordingNotice,
    canControlRecording,
    consentPrompt,
    consentStatus,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    retryUpload,
    cancelConsentRequest,
    grantConsent,
    denyConsent,
    withdrawConsent,
    clearError: clearRecordingError,
    clearNotice: clearRecordingNotice,
  } = useReviewCallRecorder({
    room,
    activeCall: activeCall || (activeCallId ? { id: activeCallId, batchId } : null),
    batchId,
    user,
    profile,
  });

  const [tokenLoading, setTokenLoading] = useState(false);
  const [initError, setInitError] = useState(null);

  // Initialize LiveKit WebRTC session on mount/open
  useEffect(() => {
    if (!isOpen || !batchId) return;

    let isCancelled = false;

    async function initSession() {
      setTokenLoading(true);
      setInitError(null);

      try {
        const { token, serverUrl } = await fetchReviewCallToken(batchId);
        if (isCancelled) return;

        if (!serverUrl) {
          throw new Error('LiveKit server URL is missing. Please configure LIVEKIT_URL.');
        }

        await connect(serverUrl, token);
      } catch (err) {
        if (!isCancelled) {
          console.error('[ReviewCall] Failed to join call:', err);
          setInitError(err.message || 'Failed to initialize Review Call session.');
        }
      } finally {
        if (!isCancelled) {
          setTokenLoading(false);
        }
      }
    }

    initSession();

    return () => {
      isCancelled = true;
    };
  }, [isOpen, batchId, connect]);

  // Touch heartbeat
  useEffect(() => {
    if (isConnected && activeCallId && totalParticipants > 0) {
      touchReviewCall(activeCallId, totalParticipants);
      const interval = setInterval(() => {
        touchReviewCall(activeCallId, totalParticipants);
      }, 30000);
      return () => clearInterval(interval);
    }
  }, [isConnected, activeCallId, totalParticipants]);

  // Window unload cleanup
  useEffect(() => {
    if (!isOpen) return;

    const handleWindowUnload = () => {
      disconnect();
    };

    window.addEventListener('beforeunload', handleWindowUnload);
    window.addEventListener('pagehide', handleWindowUnload);
    return () => {
      window.removeEventListener('beforeunload', handleWindowUnload);
      window.removeEventListener('pagehide', handleWindowUnload);
    };
  }, [isOpen, disconnect]);

  // Synchronize floatingSize when user manually resizes floating call container
  useEffect(() => {
    if (currentMode !== 'floating' || !containerRef.current) return;
    const el = containerRef.current;
    let frameId = null;

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          if (width > 200 && height > 150) {
            if (frameId) cancelAnimationFrame(frameId);
            frameId = requestAnimationFrame(() => {
              setFloatingSize((prev) => {
                const roundedW = Math.round(width);
                const roundedH = Math.round(height);
                if (Math.abs(prev.width - roundedW) > 3 || Math.abs(prev.height - roundedH) > 3) {
                  return { width: roundedW, height: roundedH };
                }
                return prev;
              });
            });
          }
        }
      });
      ro.observe(el);
      return () => {
        ro.disconnect();
        if (frameId) cancelAnimationFrame(frameId);
      };
    }
  }, [currentMode]);

  // Dragging logic for Floating mode
  const handleHeaderPointerDown = (e) => {
    if (currentMode !== 'floating') return;
    if (e.target.tagName === 'BUTTON' || e.target.closest('button')) return;

    setDragState({
      startScreenX: e.clientX,
      startScreenY: e.clientY,
      startPosX: floatingPos.x,
      startPosY: floatingPos.y,
    });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleHeaderPointerMove = (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startScreenX;
    const dy = e.clientY - dragState.startScreenY;

    const maxX = Math.max(window.innerWidth - floatingSize.width - 10, 0);
    const maxY = Math.max(window.innerHeight - floatingSize.height - 10, 0);

    setFloatingPos({
      x: Math.min(Math.max(dragState.startPosX + dx, 10), maxX),
      y: Math.min(Math.max(dragState.startPosY + dy, 10), maxY),
    });
  };

  const handleHeaderPointerUp = (e) => {
    if (!dragState) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    setDragState(null);
  };

  // Leave call handler
  const handleLeaveCall = () => {
    disconnect();
    onClose?.();
    if (participants.length === 0 && onCallEnded) {
      onCallEnded();
    }
  };

  if (!isOpen) return null;

  // Grid layout class based on participant count
  let gridLayoutClass = 'fc-grid-single';
  if (totalParticipants === 2) gridLayoutClass = 'fc-grid-dual';
  else if (totalParticipants >= 3 && totalParticipants <= 4) gridLayoutClass = 'fc-grid-quad';
  else if (totalParticipants > 4) gridLayoutClass = 'fc-grid-many';

  // 1. MINIMIZED MODE: Compact floating pill in bottom-right
  if (currentMode === 'minimized') {
    const minContent = (
      <aside
        className="fc-call-minimized-pill"
        role="complementary"
        aria-label="Active Review Call (Minimized)"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fc-minimized-left">
          <span className="fc-call-pulse-dot" />
          <span className="fc-minimized-title" title={batchName}>
            Review Call ({totalParticipants})
          </span>
          {isRecording && (
            <span className={`fc-min-rec-badge ${isPaused ? 'is-paused' : ''}`} title="Recording active">
              <span className={`fc-rec-pulse-dot ${isPaused ? 'is-paused' : ''}`} />
              <span>{isPaused ? 'PAUSED' : `REC ${formattedDuration}`}</span>
            </span>
          )}
          {activeSpeaker && (
            <span className="fc-call-speaking-pill" title={`${activeSpeaker.name} is speaking`}>
              <span className="fc-call-wave-bar" />
              <span className="fc-call-wave-bar" />
              <span className="fc-call-wave-bar" />
            </span>
          )}
        </div>

        <div className="fc-minimized-controls">
          <button
            type="button"
            className={`fc-min-btn ${isMicMuted ? 'is-muted' : ''}`}
            onClick={toggleMic}
            title={isMicMuted ? 'Unmute microphone' : 'Mute microphone'}
          >
            {isMicMuted ? '🔇' : '🎙️'}
          </button>
          <button
            type="button"
            className="fc-min-btn"
            onClick={() => setMode('floating')}
            title="Restore floating window"
          >
            ⛶
          </button>
          <button
            type="button"
            className="fc-min-btn fc-min-leave"
            onClick={handleLeaveCall}
            title="Leave call"
          >
            ✕
          </button>
        </div>
      </aside>
    );

    if (typeof document !== 'undefined' && document.body) {
      return createPortal(minContent, document.body);
    }
    return minContent;
  }

  const isFloating = currentMode === 'floating';

  const windowContainer = (
    <div
      ref={containerRef}
      className={`fc-call-modal-container ${isFloating ? 'fc-call-window-floating' : ''}`}
      role={isFloating ? 'dialog' : undefined}
      aria-modal={isFloating ? false : undefined}
      aria-label={isFloating ? 'Review Call' : undefined}
      style={
        isFloating
          ? {
              left: `${floatingPos.x}px`,
              top: `${floatingPos.y}px`,
              width: `${floatingSize.width}px`,
              height: `${floatingSize.height}px`,
            }
          : undefined
      }
      onPointerDown={(e) => {
        if (isFloating) {
          e.stopPropagation();
        }
      }}
      onClick={(e) => {
        if (isFloating) {
          e.stopPropagation();
        }
      }}
    >
        {/* Header (Draggable handle when in Floating mode) */}
        <div
          className={`fc-call-modal-header ${isFloating ? 'is-draggable-header' : ''}`}
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onPointerCancel={handleHeaderPointerUp}
        >
          <div className="fc-call-header-left">
            <div className="fc-call-live-pill" title="Live Video/Audio Room">
              <span className="fc-call-pulse-dot" />
              <span>{isFloating ? 'CALL' : 'REVIEW CALL'}</span>
            </div>

            {/* Recording Active / Paused Pill */}
            {isRecording && (
              <div
                className={`fc-call-rec-pill ${isPaused ? 'is-paused' : ''}`}
                title={isPaused ? 'Recording paused' : 'Call audio recording active'}
              >
                <span className={`fc-rec-pulse-dot ${isPaused ? 'is-paused' : ''}`} />
                <span>{isPaused ? 'PAUSED' : `REC ${formattedDuration}`}</span>
              </div>
            )}

            {/* Host: Waiting for Participant Consent Pill */}
            {consentStatus.waiting && (
              <div className="fc-call-consent-pill" title="Awaiting participant recording consent">
                <span className="fc-consent-spinner-dot" />
                <span>Consent {consentStatus.consentedCount}/{consentStatus.requiredCount}</span>
              </div>
            )}

            <h2 className="fc-call-header-title" title={batchName}>
              {batchName}
            </h2>
          </div>

          <div className="fc-call-header-right">
            {/* Connection Status Badge */}
            {!isFloating && (
              <div className={`fc-call-status-pill status-${connectionState}`}>
                <span className="fc-status-dot" />
                <span>
                  {isConnecting || tokenLoading
                    ? 'Connecting...'
                    : isReconnecting
                    ? 'Reconnecting...'
                    : isConnected
                    ? 'Connected'
                    : 'Disconnected'}
                </span>
              </div>
            )}

            {/* Participant Count Pill */}
            <div className="fc-call-count-pill" title="Active participants in call">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              <span>{totalParticipants}</span>
            </div>

            {/* Mode Actions: Float, Minimize, Dock */}
            {isFloating ? (
              <>
                <button
                  type="button"
                  className="fc-call-header-action-btn"
                  onClick={() => setMode('minimized')}
                  title="Minimize call"
                  aria-label="Minimize call"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="fc-call-header-action-btn"
                  onClick={() => setMode('modal')}
                  title="Dock to full modal dialog"
                  aria-label="Dock to modal dialog"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                  </svg>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="fc-call-header-action-btn"
                onClick={() => setMode('floating')}
                title="Switch to Floating Window (allows simultaneous Whiteboard editing)"
                aria-label="Float call window"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <rect x="3" y="3" width="14" height="14" rx="2" />
                  <rect x="11" y="11" width="10" height="10" rx="1.5" />
                </svg>
              </button>
            )}

            {/* Leave / Close Button */}
            <button
              type="button"
              className="fc-call-close-btn"
              onClick={handleLeaveCall}
              title="Leave call"
              aria-label="Leave call"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Warning / Error Banner */}
        {(initError || error) && (
          <div className="fc-call-alert-banner">
            <span className="fc-call-alert-icon">⚠️</span>
            <span className="fc-call-alert-text">{initError || error}</span>
            {error && !initError && (
              <button
                type="button"
                className="fc-call-alert-dismiss"
                onClick={clearError}
                aria-label="Dismiss message"
              >
                ✕
              </button>
            )}
          </div>
        )}

        {/* Recording Notice Banner */}
        {recordingNotice && (
          <div className="fc-call-alert-banner is-notice">
            <span className="fc-call-alert-icon">ℹ️</span>
            <span className="fc-call-alert-text">{recordingNotice}</span>
            <button
              type="button"
              className="fc-call-alert-action-btn"
              onClick={() => setIsMomOpen(true)}
              title="Open AI Meeting Minutes"
            >
              View Minutes
            </button>
            <button
              type="button"
              className="fc-call-alert-dismiss"
              onClick={clearRecordingNotice}
              aria-label="Dismiss notice"
            >
              ✕
            </button>
          </div>
        )}

        {/* Recording Error Banner */}
        {recordingError && (
          <div className="fc-call-alert-banner is-error">
            <span className="fc-call-alert-icon">⚠️</span>
            <span className="fc-call-alert-text">{recordingError}</span>
            {recordingState === 'error' && (
              <button
                type="button"
                className="fc-call-alert-action-btn"
                onClick={retryUpload}
                title="Retry saving audio recording"
              >
                Retry Upload
              </button>
            )}
            <button
              type="button"
              className="fc-call-alert-dismiss"
              onClick={clearRecordingError}
              aria-label="Dismiss message"
            >
              ✕
            </button>
          </div>
        )}

        {/* Host: Waiting for Participant Consent Banner */}
        {consentStatus.waiting && (
          <div className="fc-call-alert-banner is-waiting-consent">
            <span className="fc-consent-spinner-sm" />
            <span className="fc-call-alert-text">
              Waiting for participants to consent... ({consentStatus.consentedCount} of {consentStatus.requiredCount} consented)
            </span>
            <button
              type="button"
              className="fc-call-alert-action-btn is-cancel"
              onClick={cancelConsentRequest}
              title="Cancel recording request"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Video Grid Canvas */}
        <div className="fc-call-grid-area">
          {tokenLoading || isConnecting ? (
            <div className="fc-call-loading-view">
              <div className="fc-call-spinner" />
              <p className="fc-call-loading-text">Connecting to LiveKit room...</p>
            </div>
          ) : initError ? (
            <div className="fc-call-error-view">
              <div className="fc-call-error-icon">✕</div>
              <h3 className="fc-call-error-title">Unable to join call</h3>
              <p className="fc-call-error-desc">{initError}</p>
              <button type="button" className="fc-call-btn fc-call-btn-leave" onClick={handleLeaveCall}>
                Close
              </button>
            </div>
          ) : (
            <div className={`fc-call-grid ${gridLayoutClass}`}>
              {localParticipant && (
                <ParticipantTile
                  participant={localParticipant}
                  isLocal={true}
                  isActiveSpeaker={activeSpeaker?.identity === localParticipant.identity}
                  tracksVersion={tracksVersion}
                />
              )}

              {participants.map((remote) => (
                <ParticipantTile
                  key={remote.identity}
                  participant={remote}
                  isLocal={false}
                  isActiveSpeaker={activeSpeaker?.identity === remote.identity}
                  tracksVersion={tracksVersion}
                />
              ))}

              {totalParticipants === 1 && !isFloating && (
                <div className="fc-call-waiting-tile">
                  <div className="fc-call-waiting-icon">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="4" />
                      <line x1="19" y1="8" x2="19" y2="14" />
                      <line x1="22" y1="11" x2="16" y2="11" />
                    </svg>
                  </div>
                  <p className="fc-call-waiting-text">Waiting for other reviewers...</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Control Bar */}
        <div className={`fc-call-bottom-bar ${isFloating ? 'is-compact-bar' : ''}`}>
          <div className="fc-call-controls-cluster">
            {/* Mic Toggle Button */}
            <button
              type="button"
              className={`fc-call-ctrl-btn ${isMicMuted ? 'is-off' : 'is-on'}`}
              onClick={toggleMic}
              title={isMicMuted ? 'Unmute microphone' : 'Mute microphone'}
              aria-label={isMicMuted ? 'Unmute microphone' : 'Mute microphone'}
              disabled={tokenLoading || isConnecting || !!initError}
            >
              {isMicMuted ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="1" y1="1" x2="23" y2="23" />
                  <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                  <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
                  <line x1="12" y1="19" x2="12" y2="23" />
                  <line x1="8" y1="23" x2="16" y2="23" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" y1="19" x2="12" y2="23" />
                  <line x1="8" y1="23" x2="16" y2="23" />
                </svg>
              )}
              {!isFloating && (
                <span className="fc-ctrl-label">{isMicMuted ? 'Unmute' : 'Mute'}</span>
              )}
            </button>

            {/* Camera Toggle Button */}
            <button
              type="button"
              className={`fc-call-ctrl-btn ${isCameraOff ? 'is-off' : 'is-on'}`}
              onClick={toggleCamera}
              title={isCameraOff ? 'Turn on camera' : 'Turn off camera'}
              aria-label={isCameraOff ? 'Turn on camera' : 'Turn off camera'}
              disabled={tokenLoading || isConnecting || !!initError}
            >
              {isCameraOff ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="1" y1="1" x2="23" y2="23" />
                  <path d="M21 21l-3.6-3.6M23 7l-7 5 7 5V7z" />
                  <path d="M16 16v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m4 0h5a2 2 0 0 1 2 2v3" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M23 7l-7 5 7 5V7z" />
                  <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                </svg>
              )}
              {!isFloating && (
                <span className="fc-ctrl-label">{isCameraOff ? 'Start Video' : 'Stop Video'}</span>
              )}
            </button>

            {/* Recording Controls */}
            {canControlRecording ? (
              <>
                {/* 1. Start Recording Button (Host/Admin) */}
                {(recordingState === 'idle' ||
                  recordingState === 'consent_denied' ||
                  recordingState === 'completed') && (
                  <button
                    type="button"
                    className="fc-call-ctrl-btn fc-call-record-btn"
                    onClick={startRecording}
                    title="Record Call for AI Meeting Minutes (requires participant consent)"
                    aria-label="Start Call Recording"
                    disabled={tokenLoading || isConnecting || !isConnected || isUploading}
                  >
                    <span className="fc-record-dot-icon" />
                    {!isFloating && <span className="fc-ctrl-label">Record</span>}
                  </button>
                )}

                {/* 2. Requesting Consent (Host waiting) */}
                {recordingState === 'requesting_consent' && (
                  <button
                    type="button"
                    className="fc-call-ctrl-btn fc-call-record-btn is-requesting"
                    onClick={cancelConsentRequest}
                    title="Cancel recording request"
                    aria-label="Cancel recording request"
                  >
                    <span className="fc-consent-spinner-sm" />
                    {!isFloating && <span className="fc-ctrl-label">Cancel</span>}
                  </button>
                )}

                {/* 3. Actively Recording or Paused -> Pause/Resume & Stop buttons */}
                {(isRecording || isPaused) && (
                  <>
                    <button
                      type="button"
                      className={`fc-call-ctrl-btn fc-call-pause-btn ${isPaused ? 'is-paused-state' : ''}`}
                      onClick={isPaused ? resumeRecording : pauseRecording}
                      title={isPaused ? 'Resume recording' : 'Pause recording'}
                      aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
                    >
                      {isPaused ? (
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                          <polygon points="5 3 19 12 5 21 5 3" />
                        </svg>
                      ) : (
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                          <rect x="6" y="4" width="4" height="16" />
                          <rect x="14" y="4" width="4" height="16" />
                        </svg>
                      )}
                      {!isFloating && (
                        <span className="fc-ctrl-label">{isPaused ? 'Resume' : 'Pause'}</span>
                      )}
                    </button>

                    <button
                      type="button"
                      className="fc-call-ctrl-btn fc-call-stop-btn"
                      onClick={stopRecording}
                      title="Stop recording and upload audio"
                      aria-label="Stop recording"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="4" y="4" width="16" height="16" rx="2" />
                      </svg>
                      {!isFloating && <span className="fc-ctrl-label">Stop Rec</span>}
                    </button>
                  </>
                )}

                {/* 4. Uploading State Pill */}
                {isUploading && (
                  <div className="fc-call-uploading-pill" title="Uploading audio recording">
                    <span className="fc-consent-spinner-sm" />
                    {!isFloating && <span className="fc-ctrl-label">Saving...</span>}
                  </div>
                )}
              </>
            ) : (
              /* Non-Host Reviewer: Option to withdraw consent if call is currently being recorded */
              isRecording && (
                <button
                  type="button"
                  className="fc-call-ctrl-btn fc-call-withdraw-btn"
                  onClick={withdrawConsent}
                  title="Withdraw your consent to be recorded (stops recording)"
                  aria-label="Withdraw recording consent"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="15" y1="9" x2="9" y2="15" />
                    <line x1="9" y1="9" x2="15" y2="15" />
                  </svg>
                  {!isFloating && <span className="fc-ctrl-label">Withdraw Consent</span>}
                </button>
              )
            )}

            {/* Meeting Minutes (M.O.M.) Button */}
            <button
              type="button"
              className="fc-call-ctrl-btn fc-call-mom-btn"
              onClick={() => setIsMomOpen(true)}
              title="Open Meeting Minutes (M.O.M.)"
              aria-label="Open Meeting Minutes"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
              {!isFloating && <span className="fc-ctrl-label">Minutes</span>}
            </button>

            {/* Leave Call Button */}
            <button
              type="button"
              className="fc-call-ctrl-btn fc-call-leave-btn"
              onClick={handleLeaveCall}
              title="Leave Review Call"
              aria-label="Leave Review Call"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                <line x1="23" y1="1" x2="1" y2="23" />
              </svg>
              {!isFloating && <span className="fc-ctrl-label">Leave Call</span>}
            </button>
          </div>
        </div>

        {/* Participant Recording Consent Dialog Overlay */}
        {consentPrompt?.isOpen && (
          <div className="fc-call-consent-overlay" role="dialog" aria-modal="true" aria-label="Recording Consent">
            <div className="fc-call-consent-dialog">
              <div className="fc-call-consent-badge">
                <span className="fc-rec-pulse-dot" />
                <span>RECORDING CONSENT REQUIRED</span>
              </div>
              <h3 className="fc-call-consent-title">Consent to Record Review Call?</h3>
              <p className="fc-call-consent-desc">
                <strong>{consentPrompt.requesterName}</strong> has requested to record this review call for
                <strong> AI Meeting Minutes (M.O.M.)</strong> generation.
              </p>
              <p className="fc-call-consent-subtext">
                Your microphone audio will be mixed, captured, and transcribed to document review discussions,
                agreements, and action items. You may withdraw consent at any time during the call.
              </p>
              <div className="fc-call-consent-actions">
                <button
                  type="button"
                  className="fc-call-btn fc-call-btn-deny"
                  onClick={denyConsent}
                  title="Decline recording consent"
                >
                  Decline
                </button>
                <button
                  type="button"
                  className="fc-call-btn fc-call-btn-allow"
                  onClick={grantConsent}
                  title="Grant recording consent"
                >
                  Consent & Allow
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  );

  // In floating mode, render window container directly without any overlay backdrop.
  // In modal mode, wrap inside centered modal overlay with standard backdrop.
  const modalContent = isFloating ? (
    windowContainer
  ) : (
    <div
      className="fc-call-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Review Call"
    >
      {windowContainer}
    </div>
  );

  const fullContent = (
    <>
      {modalContent}
      {isMomOpen && (
        <MeetingMinutesModal
          isOpen={isMomOpen}
          onClose={() => setIsMomOpen(false)}
          batchId={batchId}
          batchName={batchName}
          reviewCallId={activeCall?.id || activeCallId}
          recordingId={recordingId}
          user={user}
          profile={profile}
          initialCall={activeCall}
        />
      )}
    </>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(fullContent, document.body);
  }
  return fullContent;
}
