import { Track } from 'livekit-client';

/**
 * FrameCheck 2.0 — Phase 3: Audio Mixing & Format Service
 *
 * Implements mixed client-side audio capture for Review Calls:
 * 1. Taps local and remote LiveKit microphone tracks non-destructively.
 * 2. Combines them through Web Audio API into a single destination MediaStream.
 * 3. Dynamically selects browser-supported MIME types compatible with Migration 032.
 * 4. Ensures zero audio playback interference, echo, or duplicate audio tracks.
 */

const SUPPORTED_MIME_CANDIDATES = [
  { mimeType: 'audio/webm;codecs=opus', extension: 'webm' },
  { mimeType: 'audio/webm', extension: 'webm' },
  { mimeType: 'audio/ogg;codecs=opus', extension: 'ogg' },
  { mimeType: 'audio/ogg', extension: 'ogg' },
  { mimeType: 'audio/mp4', extension: 'mp4' },
  { mimeType: 'audio/wav', extension: 'wav' },
];

/**
 * Dynamically detects the highest-fidelity audio format supported by the current browser
 * that is also registered and permitted in Supabase Storage and Migration 032.
 *
 * @returns {{ mimeType: string, extension: string }}
 */
export function getBestSupportedAudioMimeType() {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return { mimeType: 'audio/webm', extension: 'webm' };
  }

  for (const candidate of SUPPORTED_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // Continue searching
    }
  }

  return { mimeType: 'audio/webm', extension: 'webm' };
}

/**
 * LiveKitAudioMixer combines local and remote participant microphone tracks
 * into a single unified MediaStreamAudioDestinationNode for recording.
 */
export class LiveKitAudioMixer {
  constructor() {
    this.audioContext = null;
    this.destination = null;
    this.sources = new Map(); // Map<trackSidOrId, { sourceNode: MediaStreamAudioSourceNode, track: MediaStreamTrack }>
    this.room = null;
    this.isInitialized = false;
  }

  /**
   * Initializes the Web Audio context and mixed stream destination.
   */
  async init() {
    if (this.isInitialized && this.audioContext) {
      if (this.audioContext.state === 'suspended') {
        await this.audioContext.resume();
      }
      return this.destination.stream;
    }

    const AudioContextClass =
      window.AudioContext ||
      window.webkitAudioContext ||
      null;

    if (!AudioContextClass) {
      throw new Error('Web Audio API is not supported in this browser.');
    }

    this.audioContext = new AudioContextClass();

    if (this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
      } catch (err) {
        console.warn('[AudioMixer] Context resume pending user interaction:', err);
      }
    }

    // Destination node: records combined audio without routing to speakers (prevents echo)
    this.destination = this.audioContext.createMediaStreamDestination();
    this.isInitialized = true;

    return this.destination.stream;
  }

  /**
   * Attaches a single MediaStreamTrack to the Web Audio mixer.
   *
   * @param {string} trackKey - Unique track SID or participant identity
   * @param {MediaStreamTrack} mediaStreamTrack
   */
  attachMediaStreamTrack(trackKey, mediaStreamTrack) {
    if (!this.audioContext || !this.destination || !mediaStreamTrack) return;
    if (mediaStreamTrack.readyState === 'ended') return;

    // Avoid duplicate connections for the same track
    if (this.sources.has(trackKey)) {
      const existing = this.sources.get(trackKey);
      if (existing.track === mediaStreamTrack && mediaStreamTrack.readyState === 'live') {
        return;
      }
      this.detachMediaStreamTrack(trackKey);
    }

    try {
      const stream = new MediaStream([mediaStreamTrack]);
      const sourceNode = this.audioContext.createMediaStreamSource(stream);
      sourceNode.connect(this.destination);

      this.sources.set(trackKey, {
        sourceNode,
        track: mediaStreamTrack,
      });

      // Automatically detach when track ends
      mediaStreamTrack.addEventListener(
        'ended',
        () => {
          this.detachMediaStreamTrack(trackKey);
        },
        { once: true }
      );
    } catch (err) {
      console.warn(`[AudioMixer] Failed to attach track ${trackKey}:`, err);
    }
  }

  /**
   * Disconnects and detaches a track from the mixer.
   *
   * @param {string} trackKey
   */
  detachMediaStreamTrack(trackKey) {
    const entry = this.sources.get(trackKey);
    if (!entry) return;

    try {
      entry.sourceNode.disconnect();
    } catch {}

    this.sources.delete(trackKey);
  }

  /**
   * Synchronizes the mixer with all active participant tracks in the LiveKit room.
   * Attaches local and remote microphone tracks while safely purging departed tracks.
   *
   * @param {object} room - LiveKit Room instance
   */
  syncRoomTracks(room) {
    if (!room || !this.isInitialized) return;
    this.room = room;

    const currentTrackKeys = new Set();

    // 1. Local participant microphone
    if (room.localParticipant) {
      const localMicPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const localTrack =
        localMicPub?.audioTrack?.mediaStreamTrack ||
        localMicPub?.track?.mediaStreamTrack;

      if (localTrack && localTrack.readyState === 'live') {
        const key = `local_${room.localParticipant.identity || 'user'}`;
        currentTrackKeys.add(key);
        this.attachMediaStreamTrack(key, localTrack);
      }
    }

    // 2. Remote participants microphones
    if (room.remoteParticipants) {
      for (const remote of room.remoteParticipants.values()) {
        const remoteMicPub = remote.getTrackPublication(Track.Source.Microphone);
        const remoteTrack =
          remoteMicPub?.audioTrack?.mediaStreamTrack ||
          remoteMicPub?.track?.mediaStreamTrack;

        if (remoteTrack && remoteTrack.readyState === 'live') {
          const key = `remote_${remote.identity || remote.sid}`;
          currentTrackKeys.add(key);
          this.attachMediaStreamTrack(key, remoteTrack);
        }
      }
    }

    // 3. Purge disconnected or departed tracks
    for (const key of this.sources.keys()) {
      if (!currentTrackKeys.has(key)) {
        this.detachMediaStreamTrack(key);
      }
    }
  }

  /**
   * Returns the mixed destination MediaStream for MediaRecorder input.
   *
   * @returns {MediaStream | null}
   */
  getMixedStream() {
    return this.destination?.stream || null;
  }

  /**
   * Disconnects all connected audio tracks, closes the Web Audio context,
   * and releases all browser audio resources.
   */
  destroy() {
    for (const [key] of this.sources) {
      this.detachMediaStreamTrack(key);
    }
    this.sources.clear();

    if (this.audioContext) {
      try {
        if (this.audioContext.state !== 'closed') {
          this.audioContext.close();
        }
      } catch (err) {
        console.warn('[AudioMixer] Error closing AudioContext:', err);
      }
      this.audioContext = null;
    }

    this.destination = null;
    this.room = null;
    this.isInitialized = false;
  }
}
