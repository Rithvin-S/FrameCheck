import { supabase, isSupabaseConfigured } from './supabaseClient.js';

/**
 * Normalizes a batch_review_calls row.
 */
export function mapReviewCallRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    batchId: row.batch_id,
    roomName: row.room_name || `batch-${row.batch_id}`,
    status: row.status || 'active',
    hostId: row.host_id,
    hostName: row.host?.display_name || row.host_name || 'Host',
    participantCount: typeof row.participant_count === 'number' ? row.participant_count : 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
  };
}

/**
 * Requests a LiveKit token from the secure server-side token generation endpoint.
 *
 * @param {string} batchId - The target batch ID
 * @returns {Promise<{ token: string, serverUrl: string, roomName: string, participant: object, batch: object }>}
 */
export async function fetchReviewCallToken(batchId) {
  if (!batchId) {
    throw new Error('Batch ID is required to request a Review Call token.');
  }

  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured. Review Calls require authenticated reviewer access.');
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !sessionData?.session?.access_token) {
    throw new Error('You must be signed in to start or join a Review Call.');
  }

  const accessToken = sessionData.session.access_token;

  let response;
  try {
    response = await fetch('/api/livekit-token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ batchId }),
    });
  } catch (netErr) {
    throw new Error(
      'Network error connecting to Review Call token service. Please check your connection.'
    );
  }

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorMsg =
      result.error ||
      (response.status === 403
        ? 'Access denied: only reviewers and administrators can join Review Calls.'
        : response.status === 404
        ? 'Batch not found or inaccessible.'
        : 'Failed to obtain Review Call access token.');
    throw new Error(errorMsg);
  }

  if (!result.token) {
    throw new Error('Received invalid token from Review Call service.');
  }

  return {
    token: result.token,
    serverUrl: result.serverUrl || import.meta.env.VITE_LIVEKIT_URL || '',
    roomName: result.roomName || `batch-${batchId}`,
    participant: result.participant || {},
    batch: result.batch || {},
  };
}

/**
 * Retrieves the currently active Review Call for a batch, if one exists.
 *
 * @param {string} batchId
 * @returns {Promise<object | null>}
 */
export async function getActiveReviewCall(batchId) {
  if (!isSupabaseConfigured || !supabase || !batchId) {
    return null;
  }

  try {
    const { data, error } = await supabase
      .from('batch_review_calls')
      .select('*, host:profiles!host_id(id, display_name, role)')
      .eq('batch_id', batchId)
      .eq('status', 'active')
      .maybeSingle();

    if (error) {
      // If table doesn't exist yet (before migration 025 is run), fail gracefully
      if (error.code === '42P01') {
        console.warn(
          '[ReviewCall] Table public.batch_review_calls does not exist yet. Please run migration 025.'
        );
        return null;
      }
      console.warn('[ReviewCall] Failed to fetch active review call:', error.message);
      return null;
    }

    if (!data) return null;

    return mapReviewCallRow(data);
  } catch (err) {
    console.warn('[ReviewCall] Error checking active call:', err);
    return null;
  }
}

/**
 * Atomically starts or joins an active Review Call for a batch via the secure database RPC.
 *
 * @param {string} batchId
 * @returns {Promise<object>}
 */
export async function startReviewCall(batchId) {
  if (!isSupabaseConfigured || !supabase || !batchId) {
    throw new Error('Cannot start call without Supabase connection and batch ID.');
  }

  const { data, error } = await supabase.rpc('get_or_create_active_review_call', {
    p_batch_id: batchId,
  });

  if (error) {
    console.warn('[ReviewCall] RPC get_or_create_active_review_call error:', error.message);
    throw new Error(error.message || 'Failed to start or join Review Call session.');
  }

  if (!data) {
    throw new Error('Review Call session could not be established.');
  }

  return mapReviewCallRow(data);
}

/**
 * Marks a Review Call as ended via the secure end_review_call RPC.
 *
 * @param {string} callId
 * @returns {Promise<boolean>}
 */
export async function endReviewCall(callId) {
  if (!isSupabaseConfigured || !supabase || !callId) {
    return false;
  }

  try {
    const { error: rpcError } = await supabase.rpc('end_review_call', {
      p_call_id: callId,
    });

    if (rpcError) {
      console.warn('[ReviewCall] RPC end_review_call error:', rpcError.message);
      return false;
    }

    return true;
  } catch (rpcErr) {
    console.warn('[ReviewCall] RPC end_review_call exception:', rpcErr);
    return false;
  }
}

/**
 * Updates the participant count and heartbeat for an active call.
 * Clamps participant count to a minimum of 1 and normalizes invalid/null inputs.
 *
 * @param {string} callId
 * @param {number} participantCount
 */
export async function touchReviewCall(callId, participantCount) {
  if (!isSupabaseConfigured || !supabase || !callId) return;

  const validCount = Number.isFinite(participantCount)
    ? Math.max(1, Math.floor(participantCount))
    : 1;

  try {
    await supabase.rpc('touch_review_call', {
      p_call_id: callId,
      p_participant_count: validCount,
    });
  } catch {
    // Non-critical background heartbeat
  }
}

/**
 * Subscribes to real-time status updates for a batch's Review Call.
 *
 * @param {string} batchId
 * @param {(call: object | null) => void} onCallChange
 * @returns {() => void} Unsubscribe function
 */
export function subscribeToBatchReviewCall(batchId, onCallChange) {
  if (!isSupabaseConfigured || !supabase || !batchId) {
    return () => {};
  }

  const channelName = `batch_review_call_${batchId}_${Date.now()}`;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'batch_review_calls',
        filter: `batch_id=eq.${batchId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE' || payload.new?.status === 'ended') {
          onCallChange(null);
        } else if (payload.new && payload.new.status === 'active') {
          onCallChange(mapReviewCallRow(payload.new));
        }
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Normalizes a meeting_recordings row.
 */
export function mapMeetingRecordingRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    reviewCallId: row.review_call_id,
    batchId: row.batch_id,
    storagePath: row.storage_path,
    fileSizeBytes: typeof row.file_size_bytes === 'number' ? row.file_size_bytes : 0,
    durationSeconds: typeof row.duration_seconds === 'number' ? row.duration_seconds : 0,
    mimeType: row.mime_type || 'audio/webm',
    speakerTimeline: Array.isArray(row.speaker_timeline) ? row.speaker_timeline : [],
    status: row.status || 'recording',
    recordedBy: row.recorded_by,
    consentRecorded: row.consent_recorded ?? true,
    consentRecordedAt: row.consent_recorded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Initializes a new meeting recording session via Migration 032 RPC create_meeting_recording.
 *
 * @param {object} params
 * @param {string} params.reviewCallId
 * @param {string} params.batchId
 * @param {string} params.storagePath
 * @param {string} [params.mimeType='audio/webm']
 * @returns {Promise<object>} Normalized meeting_recordings record
 */
export async function createMeetingRecording({ reviewCallId, batchId, storagePath, mimeType = 'audio/webm' }) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { data, error } = await supabase.rpc('create_meeting_recording', {
    p_review_call_id: reviewCallId,
    p_batch_id: batchId,
    p_storage_path: storagePath,
    p_mime_type: mimeType,
  });

  if (error) {
    console.error('[ReviewCall] RPC create_meeting_recording error:', error.message);
    throw new Error(error.message || 'Failed to initiate meeting recording session.');
  }

  return mapMeetingRecordingRow(data);
}

/**
 * Updates meeting recording status, file size, duration, and speaker timeline
 * via Migration 032 RPC update_meeting_recording_status.
 *
 * @param {object} params
 * @param {string} params.recordingId
 * @param {'uploaded' | 'failed'} params.status
 * @param {number} [params.fileSizeBytes]
 * @param {number} [params.durationSeconds]
 * @param {Array} [params.speakerTimeline]
 * @returns {Promise<object>} Normalized meeting_recordings record
 */
export async function updateMeetingRecordingStatus({
  recordingId,
  status,
  fileSizeBytes = null,
  durationSeconds = null,
  speakerTimeline = null,
}) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { data, error } = await supabase.rpc('update_meeting_recording_status', {
    p_recording_id: recordingId,
    p_status: status,
    p_file_size_bytes: fileSizeBytes,
    p_duration_seconds: durationSeconds,
    p_speaker_timeline: speakerTimeline,
  });

  if (error) {
    console.error('[ReviewCall] RPC update_meeting_recording_status error:', error.message);
    throw new Error(error.message || 'Failed to update meeting recording status.');
  }

  return mapMeetingRecordingRow(data);
}

/**
 * Retrieves the current active recording for a review call, if one exists.
 *
 * @param {string} reviewCallId
 * @returns {Promise<object | null>}
 */
export async function getActiveMeetingRecording(reviewCallId) {
  if (!isSupabaseConfigured || !supabase || !reviewCallId) return null;

  try {
    const { data, error } = await supabase
      .from('meeting_recordings')
      .select('*')
      .eq('review_call_id', reviewCallId)
      .neq('status', 'failed')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.warn('[ReviewCall] Failed to fetch active recording:', error.message);
      return null;
    }

    return mapMeetingRecordingRow(data);
  } catch (err) {
    console.warn('[ReviewCall] Error checking active recording:', err);
    return null;
  }
}

/**
 * Uploads recorded audio binary to the private 'review-recordings' Supabase Storage bucket.
 * Enforces authenticated user token and path structure matching Migration 032 RLS policies.
 *
 * @param {object} params
 * @param {string} params.storagePath - Exact storage path (batches/<batchId>/calls/<callId>/recordings/<filename>)
 * @param {Blob} params.blob - Audio binary
 * @param {string} params.mimeType - Standard MIME type
 * @returns {Promise<{ path: string }>}
 */
export async function uploadRecordingAudioFile({ storagePath, blob, mimeType }) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase client is not configured.');
  }

  if (!storagePath || !blob) {
    throw new Error('Storage path and audio blob are required for upload.');
  }

  const { data, error } = await supabase.storage
    .from('review-recordings')
    .upload(storagePath, blob, {
      contentType: mimeType || 'audio/webm',
      cacheControl: '3600',
      upsert: true,
    });

  if (error) {
    console.error('[ReviewCall] Recording storage upload error:', error.message);
    throw new Error(`Failed to upload recording to storage: ${error.message}`);
  }

  return data;
}

/**
 * Obtains a short-lived signed URL to securely play or preview a recording
 * from the private 'review-recordings' bucket.
 *
 * @param {string} storagePath
 * @param {number} [expiresInSeconds=3600]
 * @returns {Promise<string>}
 */
export async function getRecordingSignedUrl(storagePath, expiresInSeconds = 3600) {
  if (!isSupabaseConfigured || !supabase || !storagePath) {
    throw new Error('Supabase client and storage path are required.');
  }

  const { data, error } = await supabase.storage
    .from('review-recordings')
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Failed to generate signed URL for recording.');
  }

  return data.signedUrl;
}

/**
 * Subscribes to real-time status updates for a review call's recording.
 *
 * @param {string} reviewCallId
 * @param {(recording: object | null) => void} onRecordingChange
 * @returns {() => void} Unsubscribe function
 */
export function subscribeToMeetingRecording(reviewCallId, onRecordingChange) {
  if (!isSupabaseConfigured || !supabase || !reviewCallId) {
    return () => {};
  }

  const channelName = `meeting_recording_${reviewCallId}_${Date.now()}`;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'meeting_recordings',
        filter: `review_call_id=eq.${reviewCallId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          onRecordingChange(null);
        } else if (payload.new) {
          onRecordingChange(mapMeetingRecordingRow(payload.new));
        }
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

