import { useCallback, useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, ConnectionState, Track } from 'livekit-client';

/**
 * Custom React hook for managing LiveKit Room lifecycle, audio/video tracks,
 * participant presence, and device mute states.
 *
 * @returns {object} Room state and controls
 */
export function useLiveKitRoom() {
  const roomRef = useRef(null);
  const [roomInstance, setRoomInstance] = useState(null);

  const [connectionState, setConnectionState] = useState('idle');
  const [participants, setParticipants] = useState([]);
  const [localParticipant, setLocalParticipant] = useState(null);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [activeSpeaker, setActiveSpeaker] = useState(null);
  const [error, setError] = useState(null);
  const [tracksVersion, setTracksVersion] = useState(0);

  const bumpTracks = useCallback(() => {
    setTracksVersion((v) => v + 1);
  }, []);

  const updateParticipantsList = useCallback((room) => {
    if (!room) {
      setParticipants([]);
      setLocalParticipant(null);
      return;
    }
    const remotes = Array.from(room.remoteParticipants.values());
    setParticipants(remotes);
    setLocalParticipant(room.localParticipant);
  }, []);

  const disconnect = useCallback(() => {
    const room = roomRef.current;
    roomRef.current = null; // Invalidate room reference immediately to cancel in-flight connects

    if (room) {
      try {
        // Unpublish and stop all local tracks immediately
        if (room.localParticipant) {
          room.localParticipant.trackPublications?.forEach((publication) => {
            const track = publication.track || publication.videoTrack || publication.audioTrack;
            if (track) {
              try {
                track.stop();
              } catch {
                // Ignore track stop errors
              }
            }
          });
        }
        room.disconnect();
      } catch (err) {
        console.warn('[LiveKit] Error during disconnect:', err);
      }
    }
    setConnectionState('disconnected');
    setParticipants([]);
    setLocalParticipant(null);
    setActiveSpeaker(null);
    setRoomInstance(null);
  }, []);

  const connect = useCallback(
    async (serverUrl, token) => {
      if (!serverUrl || !token) {
        setError('LiveKit server URL and access token are required.');
        return;
      }

      // Clean up previous room if any
      disconnect();

      setError(null);
      setConnectionState('connecting');

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
      });
      roomRef.current = room;
      setRoomInstance(room);

      // Register room events
      room.on(RoomEvent.ConnectionStateChanged, (state) => {
        setConnectionState(state.toLowerCase());
      });

      room.on(RoomEvent.Connected, () => {
        setConnectionState('connected');
        updateParticipantsList(room);
        bumpTracks();
      });

      room.on(RoomEvent.Disconnected, () => {
        setConnectionState('disconnected');
        setParticipants([]);
        setLocalParticipant(null);
      });

      room.on(RoomEvent.Reconnecting, () => {
        setConnectionState('reconnecting');
      });

      room.on(RoomEvent.Reconnected, () => {
        setConnectionState('connected');
        updateParticipantsList(room);
        bumpTracks();
      });

      room.on(RoomEvent.ParticipantConnected, () => {
        updateParticipantsList(room);
        bumpTracks();
      });

      room.on(RoomEvent.ParticipantDisconnected, () => {
        updateParticipantsList(room);
        bumpTracks();
      });

      room.on(RoomEvent.TrackSubscribed, () => {
        bumpTracks();
      });

      room.on(RoomEvent.TrackUnsubscribed, () => {
        bumpTracks();
      });

      room.on(RoomEvent.TrackMuted, () => {
        bumpTracks();
      });

      room.on(RoomEvent.TrackUnmuted, () => {
        bumpTracks();
      });

      room.on(RoomEvent.LocalTrackPublished, () => {
        bumpTracks();
      });

      room.on(RoomEvent.LocalTrackUnpublished, () => {
        bumpTracks();
      });

      room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        if (speakers && speakers.length > 0) {
          const speaker = speakers[0];
          setActiveSpeaker({
            identity: speaker.identity,
            name: speaker.name || speaker.identity,
          });
        } else {
          setActiveSpeaker(null);
        }
      });

      try {
        await room.connect(serverUrl, token);

        // Fix 3: Post-await connection lifecycle verification
        // If modal unmounted, user cancelled, or disconnect was invoked during connect:
        if (roomRef.current !== room || room.state === ConnectionState.Disconnected) {
          try {
            room.disconnect();
          } catch {}
          return;
        }

        updateParticipantsList(room);

        // Attempt to enable microphone only if connection is still active and valid
        try {
          if (roomRef.current === room && room.state === ConnectionState.Connected) {
            await room.localParticipant.setMicrophoneEnabled(true);
            setIsMicMuted(false);
          }
        } catch (micErr) {
          console.warn('[LiveKit] Microphone access blocked or unavailable:', micErr);
          setIsMicMuted(true);
          // Set informative notice but don't prevent call entry
          setError((prev) =>
            prev
              ? prev
              : 'Microphone permission was denied or no microphone found. You are joined as muted.'
          );
        }

        // Attempt to enable camera only if connection is still active and valid
        try {
          if (roomRef.current === room && room.state === ConnectionState.Connected) {
            await room.localParticipant.setCameraEnabled(true);
            setIsCameraOff(false);
          }
        } catch (camErr) {
          console.warn('[LiveKit] Camera access blocked or unavailable:', camErr);
          setIsCameraOff(true);
          setError((prev) =>
            prev
              ? prev
              : 'Camera permission was denied or no camera found. You are joined with audio only.'
          );
        }

        if (roomRef.current === room) {
          bumpTracks();
        }
      } catch (connErr) {
        // If aborted while connecting, clean up quietly without surfacing false error
        if (roomRef.current !== room) {
          try {
            room.disconnect();
          } catch {}
          return;
        }
        console.error('[LiveKit] Room connection error:', connErr);
        setError(connErr.message || 'Failed to connect to Review Call.');
        setConnectionState('disconnected');
        disconnect();
      }
    },
    [disconnect, updateParticipantsList, bumpTracks]
  );

  const toggleMic = useCallback(async () => {
    const room = roomRef.current;
    if (!room?.localParticipant) return;

    const nextEnable = isMicMuted;
    try {
      await room.localParticipant.setMicrophoneEnabled(nextEnable);
      setIsMicMuted(!nextEnable);
      bumpTracks();
    } catch (err) {
      console.error('[LiveKit] Failed to toggle microphone:', err);
      setError('Could not access microphone: ' + (err.message || 'Permission denied'));
    }
  }, [isMicMuted, bumpTracks]);

  const toggleCamera = useCallback(async () => {
    const room = roomRef.current;
    if (!room?.localParticipant) return;

    const nextEnable = isCameraOff;
    try {
      await room.localParticipant.setCameraEnabled(nextEnable);
      setIsCameraOff(!nextEnable);
      bumpTracks();
    } catch (err) {
      console.error('[LiveKit] Failed to toggle camera:', err);
      setError('Could not access camera: ' + (err.message || 'Permission denied'));
    }
  }, [isCameraOff, bumpTracks]);

  // Teardown cleanup on unmount
  useEffect(() => {
    return () => {
      disconnect();
    };
  }, [disconnect]);

  const totalParticipants = participants.length + (localParticipant ? 1 : 0);

  return {
    room: roomInstance || roomRef.current,
    connectionState,
    isConnected: connectionState === 'connected',
    isConnecting: connectionState === 'connecting',
    isReconnecting: connectionState === 'reconnecting',
    participants,
    localParticipant,
    totalParticipants,
    isMicMuted,
    isCameraOff,
    activeSpeaker,
    tracksVersion,
    error,
    clearError: () => setError(null),
    connect,
    disconnect,
    toggleMic,
    toggleCamera,
  };
}
