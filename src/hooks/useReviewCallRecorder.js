import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomEvent, Track } from 'livekit-client';
import {
  createMeetingRecording,
  updateMeetingRecordingStatus,
  uploadRecordingAudioFile,
  getActiveMeetingRecording,
} from '../services/reviewCallService.js';
import {
  LiveKitAudioMixer,
  getBestSupportedAudioMimeType,
} from '../services/audioMixingService.js';
import {
  saveRecordingChunk,
  saveRecordingSession,
  getRecordingChunks,
  clearRecordingCache,
} from '../services/recordingRecoveryService.js';

/**
 * Formats a duration in seconds to standard MM:SS or HH:MM:SS format.
 *
 * @param {number} seconds
 * @returns {string}
 */
export function formatRecordingDuration(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');

  if (hrs > 0) {
    const hh = String(hrs).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  return `${mm}:${ss}`;
}

/**
 * Custom React hook for Review Call audio recording, participant consent management,
 * speaker timeline indexing, and secure chunk upload to Supabase Storage.
 *
 * @param {object} params
 * @param {object} params.room - LiveKit Room instance from useLiveKitRoom
 * @param {object} params.activeCall - Active batch_review_calls record
 * @param {string} params.batchId - Target batch UUID
 * @param {object} params.user - Authenticated Supabase user
 * @param {object} params.profile - User profile with authoritative role
 * @returns {object} Recording state and control functions
 */
export function useReviewCallRecorder({ room, activeCall, batchId, user, profile }) {
  // Recording lifecycle state:
  // 'idle' | 'requesting_consent' | 'consent_denied' | 'recording' | 'paused' | 'stopping' | 'uploading' | 'completed' | 'error'
  const [recordingState, setRecordingState] = useState('idle');
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState(null);
  const [noticeMessage, setNoticeMessage] = useState(null);
  const [activeRecordingId, setActiveRecordingId] = useState(null);

  // Consent state
  const [consentPrompt, setConsentPrompt] = useState(null); // { isOpen, requesterName, requesterId }
  const [consentStatus, setConsentStatus] = useState({
    waiting: false,
    consentedCount: 0,
    requiredCount: 0,
    deniedBy: null,
  });

  // Non-host remote recording sync indicator
  const [isRemoteRecording, setIsRemoteRecording] = useState(false);
  const [isRemotePaused, setIsRemotePaused] = useState(false);
  const [remoteDurationSeconds, setRemoteDurationSeconds] = useState(0);

  // Audio & WebRTC references
  const mixerRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const chunkIndexRef = useRef(0);
  const activeMimeRef = useRef(getBestSupportedAudioMimeType());
  const storagePathRef = useRef(null);

  // Timeline & timing references
  const timelineRef = useRef([]);
  const activeSpeakersRef = useRef(new Map()); // Map<userId, { userId, name, startMs }>
  const timerIntervalRef = useRef(null);
  const durationRef = useRef(0);
  const recordingStartTimeRef = useRef(0);
  const pausedAccumulatedMsRef = useRef(0);
  const pauseStartTimestampRef = useRef(0);

  // Consent tracking for Host
  const consentedParticipantsRef = useRef(new Set());

  // Cached blob for upload recovery
  const cachedBlobRef = useRef(null);

  // Synchronize existing active or uploaded recording for this review call
  useEffect(() => {
    if (!activeCall?.id) return;
    let disposed = false;

    getActiveMeetingRecording(activeCall.id)
      .then((rec) => {
        if (!disposed && rec?.id) {
          setActiveRecordingId(rec.id);
          if (rec.storagePath) {
            storagePathRef.current = rec.storagePath;
          }
          if (rec.status === 'uploaded' || rec.status === 'ready') {
            setRecordingState('completed');
          }
        }
      })
      .catch((err) => {
        console.warn('[ReviewCallRecorder] Error loading existing recording:', err);
      });

    return () => {
      disposed = true;
    };
  }, [activeCall?.id]);

  const isHost = activeCall?.hostId && user?.id && activeCall.hostId === user.id;
  const isAdmin = profile?.role === 'admin';
  const canControlRecording = Boolean(isHost || isAdmin);

  // Clear notice
  const clearNotice = useCallback(() => setNoticeMessage(null), []);
  const clearError = useCallback(() => setErrorMessage(null), []);

  /**
   * Helper: Calculates current audio elapsed time in milliseconds.
   * Accounts for paused duration so timeline strictly matches recorded audio track.
   */
  const getRecordedAudioElapsedMs = useCallback(() => {
    if (recordingState === 'paused' || pauseStartTimestampRef.current > 0) {
      return pausedAccumulatedMsRef.current;
    }
    if (recordingStartTimeRef.current === 0) return 0;
    return pausedAccumulatedMsRef.current + (performance.now() - recordingStartTimeRef.current);
  }, [recordingState]);

  /**
   * Publishes a data packet to all room participants via LiveKit reliable data channel.
   */
  const broadcastRoomMessage = useCallback(
    async (payload) => {
      if (!room?.localParticipant) return;
      try {
        const encoder = new TextEncoder();
        const data = encoder.encode(JSON.stringify(payload));
        await room.localParticipant.publishData(data, { reliable: true });
      } catch (err) {
        console.warn('[ReviewCallRecorder] Failed to broadcast room message:', err);
      }
    },
    [room]
  );

  /**
   * Finalizes an open speaker interval in the timeline.
   */
  const closeSpeakerInterval = useCallback((userId, endMs) => {
    const speaker = activeSpeakersRef.current.get(userId);
    if (!speaker) return;

    const roundedEnd = Math.round(endMs);
    const roundedStart = Math.round(speaker.startMs);

    if (roundedEnd > roundedStart) {
      timelineRef.current.push({
        userId: speaker.userId,
        name: speaker.name,
        startMs: roundedStart,
        endMs: roundedEnd,
      });
    }

    activeSpeakersRef.current.delete(userId);
  }, []);

  /**
   * Closes all active speaker intervals when recording pauses or stops.
   */
  const closeAllSpeakerIntervals = useCallback(
    (currentMs) => {
      for (const userId of Array.from(activeSpeakersRef.current.keys())) {
        closeSpeakerInterval(userId, currentMs);
      }
    },
    [closeSpeakerInterval]
  );

  /**
   * Handles LiveKit ActiveSpeakersChanged event.
   */
  const handleActiveSpeakersChanged = useCallback(
    (speakers) => {
      if (recordingState !== 'recording') return;

      const currentElapsedMs = getRecordedAudioElapsedMs();
      const currentSpeakerUserIds = new Set();

      if (speakers && speakers.length > 0) {
        for (const speaker of speakers) {
          const userId = speaker.identity;
          if (!userId) continue;

          currentSpeakerUserIds.add(userId);

          // If speaker wasn't already marked as actively speaking, start interval
          if (!activeSpeakersRef.current.has(userId)) {
            activeSpeakersRef.current.set(userId, {
              userId,
              name: speaker.name || 'Participant',
              startMs: Math.round(currentElapsedMs),
            });
          }
        }
      }

      // Close intervals for participants who stopped speaking
      for (const [userId] of activeSpeakersRef.current) {
        if (!currentSpeakerUserIds.has(userId)) {
          closeSpeakerInterval(userId, currentElapsedMs);
        }
      }
    },
    [recordingState, getRecordedAudioElapsedMs, closeSpeakerInterval]
  );

  /**
   * Listen to LiveKit active speakers during recording.
   */
  useEffect(() => {
    if (!room) return;

    room.on(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakersChanged);
    return () => {
      room.off(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakersChanged);
    };
  }, [room, handleActiveSpeakersChanged]);

  /**
   * Re-synchronizes audio mixer when room tracks or participants change.
   */
  const syncMixerTracks = useCallback(() => {
    if (mixerRef.current && room) {
      mixerRef.current.syncRoomTracks(room);
    }
  }, [room]);

  useEffect(() => {
    if (!room || recordingState !== 'recording') return;

    room.on(RoomEvent.TrackSubscribed, syncMixerTracks);
    room.on(RoomEvent.TrackUnsubscribed, syncMixerTracks);
    room.on(RoomEvent.TrackMuted, syncMixerTracks);
    room.on(RoomEvent.TrackUnmuted, syncMixerTracks);
    room.on(RoomEvent.ParticipantConnected, syncMixerTracks);
    room.on(RoomEvent.ParticipantDisconnected, syncMixerTracks);

    return () => {
      room.off(RoomEvent.TrackSubscribed, syncMixerTracks);
      room.off(RoomEvent.TrackUnsubscribed, syncMixerTracks);
      room.off(RoomEvent.TrackMuted, syncMixerTracks);
      room.off(RoomEvent.TrackUnmuted, syncMixerTracks);
      room.off(RoomEvent.ParticipantConnected, syncMixerTracks);
      room.off(RoomEvent.ParticipantDisconnected, syncMixerTracks);
    };
  }, [room, recordingState, syncMixerTracks]);

  /**
   * Internal executor to start MediaRecorder and audio capture once consent is satisfied.
   */
  const executeStartRecording = useCallback(async () => {
    if (!canControlRecording || !activeCall?.id || !batchId || !room) {
      return;
    }

    try {
      setErrorMessage(null);
      setNoticeMessage(null);

      // 1. Detect optimal MIME type
      const mimeInfo = getBestSupportedAudioMimeType();
      activeMimeRef.current = mimeInfo;

      // 2. Compute canonical storage path
      // batches/<batch_id>/calls/<call_id>/recordings/<filename>
      const filename = `recording_${Date.now()}.${mimeInfo.extension}`;
      const storagePath = `batches/${batchId}/calls/${activeCall.id}/recordings/${filename}`;
      storagePathRef.current = storagePath;

      // 3. Create database row via Migration 032 RPC
      const recordingRow = await createMeetingRecording({
        reviewCallId: activeCall.id,
        batchId,
        storagePath,
        mimeType: mimeInfo.mimeType,
      });

      setActiveRecordingId(recordingRow.id);

      // 4. Initialize Web Audio mixer
      const mixer = new LiveKitAudioMixer();
      await mixer.init();
      mixer.syncRoomTracks(room);
      mixerRef.current = mixer;

      const mixedStream = mixer.getMixedStream();
      if (!mixedStream) {
        throw new Error('Failed to obtain mixed audio stream from Web Audio mixer.');
      }

      // 5. Initialize MediaRecorder
      chunksRef.current = [];
      chunkIndexRef.current = 0;
      timelineRef.current = [];
      activeSpeakersRef.current.clear();
      cachedBlobRef.current = null;

      const mediaRecorder = new MediaRecorder(mixedStream, {
        mimeType: mimeInfo.mimeType,
      });
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = async (e) => {
        if (e.data && e.data.size > 0) {
          const idx = chunkIndexRef.current++;
          chunksRef.current.push(e.data);

          // Save chunk to local IndexedDB for interruption recovery
          await saveRecordingChunk(activeCall.id, idx, e.data);

          // Update recovery metadata
          await saveRecordingSession({
            callId: activeCall.id,
            batchId,
            recordingId: recordingRow.id,
            storagePath,
            mimeType: mimeInfo.mimeType,
            durationSeconds: durationRef.current,
            speakerTimeline: timelineRef.current,
            status: 'recording',
          });
        }
      };

      mediaRecorder.onerror = (recErr) => {
        console.error('[ReviewCallRecorder] MediaRecorder error:', recErr);
        setErrorMessage('Audio recording encountered an error: ' + (recErr.error?.message || 'Recorder failure'));
      };

      // 6. Start recording in 5-second intervals
      mediaRecorder.start(5000);

      // 7. Initialize timers
      recordingStartTimeRef.current = performance.now();
      pausedAccumulatedMsRef.current = 0;
      pauseStartTimestampRef.current = 0;
      durationRef.current = 0;
      setDurationSeconds(0);

      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = setInterval(() => {
        const elapsedSec = Math.floor(getRecordedAudioElapsedMs() / 1000);
        durationRef.current = elapsedSec;
        setDurationSeconds(elapsedSec);
      }, 500);

      setRecordingState('recording');
      setConsentStatus({ waiting: false, consentedCount: 0, requiredCount: 0, deniedBy: null });

      // 8. Broadcast RECORDING_STARTED so all participants see the recording indicator
      await broadcastRoomMessage({
        type: 'RECORDING_STARTED',
        recordingId: recordingRow.id,
        startedAt: Date.now(),
        hostName: profile?.display_name || 'Host',
      });
    } catch (err) {
      console.error('[ReviewCallRecorder] Failed to start recording:', err);
      setErrorMessage(err.message || 'Could not start call recording.');
      setRecordingState('error');

      if (mixerRef.current) {
        mixerRef.current.destroy();
        mixerRef.current = null;
      }
    }
  }, [
    canControlRecording,
    activeCall?.id,
    batchId,
    room,
    profile?.display_name,
    getRecordedAudioElapsedMs,
    broadcastRoomMessage,
  ]);

  /**
   * Action: Start Recording flow (Initiates participant consent).
   */
  const startRecording = useCallback(async () => {
    if (!canControlRecording) {
      setErrorMessage('Only the review call host or an administrator can start recording.');
      return;
    }

    if (recordingState === 'recording' || recordingState === 'uploading') {
      return;
    }

    if (!room || room.state !== 'connected') {
      setErrorMessage('Cannot record: LiveKit room is not connected.');
      return;
    }

    setErrorMessage(null);
    setNoticeMessage(null);

    const remoteCount = room.remoteParticipants ? room.remoteParticipants.size : 0;

    // Reset consent tracking
    consentedParticipantsRef.current.clear();
    // Host automatically grants own consent by initiating
    if (user?.id) {
      consentedParticipantsRef.current.add(user.id);
    }

    // If host is the only participant in the call, start recording directly
    if (remoteCount === 0) {
      await executeStartRecording();
      return;
    }

    // Otherwise, require explicit consent from all other call participants
    const totalRequired = remoteCount + 1; // All remotes + host
    setConsentStatus({
      waiting: true,
      consentedCount: 1, // Host has consented
      requiredCount: totalRequired,
      deniedBy: null,
    });
    setRecordingState('requesting_consent');

    // Broadcast consent request to all participants
    await broadcastRoomMessage({
      type: 'RECORDING_CONSENT_REQUEST',
      requestedBy: user?.id,
      requesterName: profile?.display_name || 'Host',
      callId: activeCall?.id,
      batchId,
    });
  }, [
    canControlRecording,
    recordingState,
    room,
    user?.id,
    profile?.display_name,
    activeCall?.id,
    batchId,
    executeStartRecording,
    broadcastRoomMessage,
  ]);

  /**
   * Action: Pause Recording.
   */
  const pauseRecording = useCallback(async () => {
    if (!canControlRecording || recordingState !== 'recording') return;

    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try {
        mediaRecorderRef.current.pause();
      } catch (err) {
        console.warn('[ReviewCallRecorder] MediaRecorder pause warning:', err);
      }
    }

    // Close any active speaker intervals at the pause boundary
    const elapsedMs = getRecordedAudioElapsedMs();
    pausedAccumulatedMsRef.current = elapsedMs;
    pauseStartTimestampRef.current = performance.now();
    closeAllSpeakerIntervals(elapsedMs);

    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }

    setRecordingState('paused');

    await broadcastRoomMessage({
      type: 'RECORDING_PAUSED',
      callId: activeCall?.id,
    });
  }, [
    canControlRecording,
    recordingState,
    getRecordedAudioElapsedMs,
    closeAllSpeakerIntervals,
    broadcastRoomMessage,
    activeCall?.id,
  ]);

  /**
   * Action: Resume Recording.
   */
  const resumeRecording = useCallback(async () => {
    if (!canControlRecording || recordingState !== 'paused') return;

    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'paused') {
      try {
        mediaRecorderRef.current.resume();
      } catch (err) {
        console.warn('[ReviewCallRecorder] MediaRecorder resume warning:', err);
      }
    }

    recordingStartTimeRef.current = performance.now();
    pauseStartTimestampRef.current = 0;

    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    timerIntervalRef.current = setInterval(() => {
      const elapsedSec = Math.floor(getRecordedAudioElapsedMs() / 1000);
      durationRef.current = elapsedSec;
      setDurationSeconds(elapsedSec);
    }, 500);

    setRecordingState('recording');

    await broadcastRoomMessage({
      type: 'RECORDING_RESUMED',
      callId: activeCall?.id,
    });
  }, [
    canControlRecording,
    recordingState,
    getRecordedAudioElapsedMs,
    broadcastRoomMessage,
    activeCall?.id,
  ]);

  /**
   * Action: Stop Recording and upload to Supabase Storage.
   */
  const stopRecording = useCallback(async () => {
    if (!canControlRecording || (recordingState !== 'recording' && recordingState !== 'paused')) {
      return;
    }

    setRecordingState('stopping');

    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }

    // Close all remaining speaker intervals
    const finalElapsedMs = getRecordedAudioElapsedMs();
    closeAllSpeakerIntervals(finalElapsedMs);

    const finalDurationSeconds = Math.max(1, Math.round(finalElapsedMs / 1000));
    durationRef.current = finalDurationSeconds;
    setDurationSeconds(finalDurationSeconds);

    // Stop MediaRecorder and await final chunks
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      await new Promise((resolve) => {
        recorder.onstop = () => resolve();
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });
    }

    // Teardown Web Audio mixer
    if (mixerRef.current) {
      mixerRef.current.destroy();
      mixerRef.current = null;
    }

    // Broadcast RECORDING_STOPPED to room participants
    await broadcastRoomMessage({
      type: 'RECORDING_STOPPED',
      callId: activeCall?.id,
      durationSeconds: finalDurationSeconds,
    });

    // 8. Assemble complete audio Blob
    const mimeType = activeMimeRef.current.mimeType;
    let finalBlob = new Blob(chunksRef.current, { type: mimeType });

    // Fallback: If memory chunks are empty, load from IndexedDB
    if (finalBlob.size === 0 && activeCall?.id) {
      const idbChunks = await getRecordingChunks(activeCall.id);
      if (idbChunks.length > 0) {
        finalBlob = new Blob(idbChunks, { type: mimeType });
      }
    }

    cachedBlobRef.current = finalBlob;

    if (finalBlob.size === 0) {
      setErrorMessage('Recording yielded no audio data. Capture aborted.');
      setRecordingState('error');
      if (activeRecordingId) {
        await updateMeetingRecordingStatus({
          recordingId: activeRecordingId,
          status: 'failed',
        }).catch(() => {});
      }
      return;
    }

    // 9. Upload to private Supabase Storage bucket ('review-recordings')
    setRecordingState('uploading');
    try {
      const storagePath = storagePathRef.current;
      await uploadRecordingAudioFile({
        storagePath,
        blob: finalBlob,
        mimeType,
      });

      // 10. Update recording row to 'uploaded' via Migration 032 RPC
      await updateMeetingRecordingStatus({
        recordingId: activeRecordingId,
        status: 'uploaded',
        fileSizeBytes: finalBlob.size,
        durationSeconds: finalDurationSeconds,
        speakerTimeline: timelineRef.current,
      });

      // 11. Clear local IndexedDB recovery cache upon successful upload
      if (activeCall?.id) {
        await clearRecordingCache(activeCall.id);
      }

      setRecordingState('completed');
      setNoticeMessage('Review call audio recording uploaded successfully.');
    } catch (uploadErr) {
      console.error('[ReviewCallRecorder] Recording upload error:', uploadErr);
      setErrorMessage(`Upload failed: ${uploadErr.message}. You can retry upload.`);
      setRecordingState('error');
      // Do NOT clear IndexedDB cache so retry is possible
    }
  }, [
    canControlRecording,
    recordingState,
    getRecordedAudioElapsedMs,
    closeAllSpeakerIntervals,
    broadcastRoomMessage,
    activeCall?.id,
    activeRecordingId,
  ]);

  /**
   * Action: Retry failed storage upload from cached audio.
   */
  const retryUpload = useCallback(async () => {
    if (!cachedBlobRef.current || !activeRecordingId || !storagePathRef.current) {
      setErrorMessage('No cached audio data available to retry.');
      return;
    }

    setErrorMessage(null);
    setRecordingState('uploading');

    try {
      const mimeType = activeMimeRef.current.mimeType;
      const storagePath = storagePathRef.current;
      const finalBlob = cachedBlobRef.current;

      await uploadRecordingAudioFile({
        storagePath,
        blob: finalBlob,
        mimeType,
      });

      await updateMeetingRecordingStatus({
        recordingId: activeRecordingId,
        status: 'uploaded',
        fileSizeBytes: finalBlob.size,
        durationSeconds: durationRef.current || 1,
        speakerTimeline: timelineRef.current,
      });

      if (activeCall?.id) {
        await clearRecordingCache(activeCall.id);
      }

      setRecordingState('completed');
      setNoticeMessage('Recording uploaded successfully on retry.');
    } catch (retryErr) {
      console.error('[ReviewCallRecorder] Retry upload error:', retryErr);
      setErrorMessage(`Retry upload failed: ${retryErr.message}`);
      setRecordingState('error');
    }
  }, [activeRecordingId, activeCall?.id]);

  /**
   * Action: Cancel pending consent request.
   */
  const cancelConsentRequest = useCallback(() => {
    if (recordingState === 'requesting_consent') {
      setRecordingState('idle');
      setConsentStatus({ waiting: false, consentedCount: 0, requiredCount: 0, deniedBy: null });
      consentedParticipantsRef.current.clear();
      broadcastRoomMessage({
        type: 'RECORDING_CONSENT_CANCELLED',
        callId: activeCall?.id,
      });
    }
  }, [recordingState, broadcastRoomMessage, activeCall?.id]);

  /**
   * Action: Participant grants consent when prompted.
   */
  const grantConsent = useCallback(async () => {
    setConsentPrompt(null);
    await broadcastRoomMessage({
      type: 'RECORDING_CONSENT_RESPONSE',
      participantId: user?.id,
      participantName: profile?.display_name || 'Participant',
      consented: true,
      callId: activeCall?.id,
    });
  }, [broadcastRoomMessage, user?.id, profile?.display_name, activeCall?.id]);

  /**
   * Action: Participant denies consent when prompted.
   */
  const denyConsent = useCallback(async () => {
    setConsentPrompt(null);
    await broadcastRoomMessage({
      type: 'RECORDING_CONSENT_RESPONSE',
      participantId: user?.id,
      participantName: profile?.display_name || 'Participant',
      consented: false,
      callId: activeCall?.id,
    });
  }, [broadcastRoomMessage, user?.id, profile?.display_name, activeCall?.id]);

  /**
   * Action: Participant withdraws consent during recording.
   */
  const withdrawConsent = useCallback(async () => {
    await broadcastRoomMessage({
      type: 'RECORDING_CONSENT_WITHDRAWN',
      participantId: user?.id,
      participantName: profile?.display_name || 'Participant',
      callId: activeCall?.id,
    });

    if (canControlRecording) {
      await stopRecording();
      setNoticeMessage('Recording stopped because recording consent was withdrawn.');
    }
  }, [broadcastRoomMessage, user?.id, profile?.display_name, activeCall?.id, canControlRecording, stopRecording]);

  /**
   * LiveKit Data Channel Message Handler
   */
  const handleRoomDataReceived = useCallback(
    async (payload) => {
      try {
        const text = new TextDecoder().decode(payload);
        const msg = JSON.parse(text);
        if (!msg || typeof msg !== 'object' || !msg.type) return;

        switch (msg.type) {
          case 'RECORDING_CONSENT_REQUEST': {
            // Remote participants receive host's consent prompt
            if (!isHost) {
              setConsentPrompt({
                isOpen: true,
                requesterId: msg.requestedBy,
                requesterName: msg.requesterName || 'Host',
              });
            }
            break;
          }

          case 'RECORDING_CONSENT_CANCELLED': {
            setConsentPrompt(null);
            break;
          }

          case 'RECORDING_CONSENT_RESPONSE': {
            // Host collects participant responses
            if (isHost && recordingState === 'requesting_consent') {
              if (msg.consented) {
                consentedParticipantsRef.current.add(msg.participantId);
                const currentCount = consentedParticipantsRef.current.size;
                const remoteCount = room.remoteParticipants ? room.remoteParticipants.size : 0;
                const required = remoteCount + 1; // Remotes + host

                setConsentStatus({
                  waiting: true,
                  consentedCount: currentCount,
                  requiredCount: required,
                  deniedBy: null,
                });

                // When every participant has consented, proceed to start recording
                if (currentCount >= required) {
                  await executeStartRecording();
                }
              } else {
                // Any participant denied consent -> abort recording
                const deniedName = msg.participantName || 'A reviewer';
                setRecordingState('consent_denied');
                setConsentStatus({
                  waiting: false,
                  consentedCount: consentedParticipantsRef.current.size,
                  requiredCount: (room.remoteParticipants?.size || 0) + 1,
                  deniedBy: deniedName,
                });
                setErrorMessage(`Call recording could not start: ${deniedName} declined consent.`);
              }
            }
            break;
          }

          case 'RECORDING_STARTED': {
            setIsRemoteRecording(true);
            setIsRemotePaused(false);
            setRemoteDurationSeconds(0);
            setNoticeMessage(`${msg.hostName || 'Host'} started recording for AI Meeting Minutes.`);
            break;
          }

          case 'RECORDING_PAUSED': {
            setIsRemotePaused(true);
            break;
          }

          case 'RECORDING_RESUMED': {
            setIsRemotePaused(false);
            break;
          }

          case 'RECORDING_STOPPED': {
            setIsRemoteRecording(false);
            setIsRemotePaused(false);
            setNoticeMessage('Call recording was stopped and saved.');
            break;
          }

          case 'RECORDING_CONSENT_WITHDRAWN': {
            const withdrawnName = msg.participantName || 'A participant';
            setNoticeMessage(`Recording stopped: ${withdrawnName} withdrew recording consent.`);
            if (isHost && (recordingState === 'recording' || recordingState === 'paused')) {
              await stopRecording();
            }
            break;
          }

          default:
            break;
        }
      } catch (parseErr) {
        console.warn('[ReviewCallRecorder] Error parsing room data packet:', parseErr);
      }
    },
    [isHost, recordingState, room, executeStartRecording, stopRecording]
  );

  /**
   * Subscribe to LiveKit DataReceived
   */
  useEffect(() => {
    if (!room) return;

    room.on(RoomEvent.DataReceived, handleRoomDataReceived);
    return () => {
      room.off(RoomEvent.DataReceived, handleRoomDataReceived);
    };
  }, [room, handleRoomDataReceived]);

  /**
   * Non-host timer to track elapsed recording duration for display
   */
  useEffect(() => {
    if (!isRemoteRecording || isRemotePaused || isHost) return;

    const interval = setInterval(() => {
      setRemoteDurationSeconds((s) => s + 1);
    }, 1000);

    return () => clearInterval(interval);
  }, [isRemoteRecording, isRemotePaused, isHost]);

  /**
   * Handle participants joining after recording is already in progress.
   * Prompts the new participant for consent to ensure no silent recording bypass occurs.
   */
  useEffect(() => {
    if (!room || !isHost || recordingState !== 'recording') return;

    const handleParticipantConnected = (participant) => {
      // Re-broadcast recording active notice with consent requirement
      broadcastRoomMessage({
        type: 'RECORDING_CONSENT_REQUEST',
        requestedBy: user?.id,
        requesterName: profile?.display_name || 'Host',
        callId: activeCall?.id,
        batchId,
        isMidCallJoin: true,
      });
    };

    room.on(RoomEvent.ParticipantConnected, handleParticipantConnected);
    return () => {
      room.off(RoomEvent.ParticipantConnected, handleParticipantConnected);
    };
  }, [room, isHost, recordingState, broadcastRoomMessage, user?.id, profile?.display_name, activeCall?.id, batchId]);

  /**
   * Cleanup on unmount
   */
  useEffect(() => {
    return () => {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      if (mixerRef.current) {
        mixerRef.current.destroy();
      }
    };
  }, []);

  // Display duration
  const activeDuration = isHost ? durationSeconds : remoteDurationSeconds;
  const isCurrentlyRecording = isHost
    ? recordingState === 'recording'
    : isRemoteRecording && !isRemotePaused;
  const isCurrentlyPaused = isHost
    ? recordingState === 'paused'
    : isRemoteRecording && isRemotePaused;

  return {
    recordingState,
    recordingId: activeRecordingId,
    isRecording: isCurrentlyRecording,
    isPaused: isCurrentlyPaused,
    isUploading: recordingState === 'uploading',
    durationSeconds: activeDuration,
    formattedDuration: formatRecordingDuration(activeDuration),
    errorMessage,
    noticeMessage,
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
    clearError,
    clearNotice,
  };
}
