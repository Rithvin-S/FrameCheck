import { supabase, isSupabaseConfigured } from './supabaseClient.js';

/**
 * Normalizes a meeting_minutes database row into standard camelCase.
 */
export function mapMeetingMinutesRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    reviewCallId: row.review_call_id,
    batchId: row.batch_id,
    recordingId: row.recording_id,
    overview: row.overview || '',
    discussions: Array.isArray(row.discussions) ? row.discussions : [],
    agreements: Array.isArray(row.agreements) ? row.agreements : [],
    disagreements: Array.isArray(row.disagreements) ? row.disagreements : [],
    actionItems: Array.isArray(row.action_items) ? row.action_items : [],
    unresolvedItems: Array.isArray(row.unresolved_items) ? row.unresolved_items : [],
    rawTranscript: Array.isArray(row.raw_transcript) ? row.raw_transcript : [],
    status: row.status || 'draft',
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    approver: row.approver || null,
    pdfStoragePath: row.pdf_storage_path || null,
    revisionNotes: row.revision_notes || null,
    revisionHistory: Array.isArray(row.revision_history) ? row.revision_history : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Retrieves the meeting minutes for a specific Review Call.
 *
 * @param {string} reviewCallId
 * @returns {Promise<object | null>}
 */
export async function fetchMeetingMinutes(reviewCallId) {
  if (!isSupabaseConfigured || !supabase || !reviewCallId) {
    return null;
  }

  const { data, error } = await supabase
    .from('meeting_minutes')
    .select('*, approver:profiles!approved_by(id, display_name, role)')
    .eq('review_call_id', reviewCallId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('[meetingMinutesService] Error fetching minutes:', error);
    throw new Error(error.message || 'Failed to fetch meeting minutes.');
  }

  return mapMeetingMinutesRow(data);
}

/**
 * Retrieves all meeting minutes associated with a batch.
 *
 * @param {string} batchId
 * @returns {Promise<Array<object>>}
 */
export async function fetchMeetingMinutesByBatch(batchId) {
  if (!isSupabaseConfigured || !supabase || !batchId) {
    return [];
  }

  const { data, error } = await supabase
    .from('meeting_minutes')
    .select('*, approver:profiles!approved_by(id, display_name, role), call:batch_review_calls!review_call_id(id, room_name, status, created_at, ended_at, host:profiles!host_id(id, display_name))')
    .eq('batch_id', batchId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[meetingMinutesService] Error fetching batch minutes:', error);
    throw new Error(error.message || 'Failed to fetch batch meeting minutes.');
  }

  return (data || []).map((row) => ({
    ...mapMeetingMinutesRow(row),
    call: row.call || null,
  }));
}

/**
 * Retrieves review calls with recordings and minutes for a batch.
 *
 * @param {string} batchId
 * @returns {Promise<Array<object>>}
 */
export async function fetchBatchCallsWithRecordings(batchId) {
  if (!isSupabaseConfigured || !supabase || !batchId) {
    return [];
  }

  const { data, error } = await supabase
    .from('batch_review_calls')
    .select(`
      *,
      host:profiles!host_id(id, display_name, role),
      recordings:meeting_recordings(*),
      minutes:meeting_minutes(*)
    `)
    .eq('batch_id', batchId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[meetingMinutesService] Error fetching calls with recordings:', error);
    throw new Error(error.message || 'Failed to load review calls.');
  }

  return (data || []).map((call) => ({
    id: call.id,
    batchId: call.batch_id,
    roomName: call.room_name,
    status: call.status,
    hostId: call.host_id,
    hostName: call.host?.display_name || 'Host',
    participantCount: call.participant_count || 1,
    createdAt: call.created_at,
    endedAt: call.ended_at,
    recordings: (call.recordings || []).map((r) => ({
      id: r.id,
      storagePath: r.storage_path,
      status: r.status,
      durationSeconds: r.duration_seconds,
      fileSizeBytes: r.file_size_bytes,
      mimeType: r.mime_type,
      speakerTimeline: r.speaker_timeline || [],
      createdAt: r.created_at,
    })),
    minutes: call.minutes?.[0] ? mapMeetingMinutesRow(call.minutes[0]) : null,
  }));
}

/**
 * Retrieves the latest valid uploaded recording for a review call from public.meeting_recordings.
 *
 * @param {string} reviewCallId
 * @param {string} [batchId]
 * @returns {Promise<object | null>}
 */
export async function fetchCallRecording(reviewCallId, batchId = null) {
  if (!isSupabaseConfigured || !supabase || !reviewCallId) {
    return null;
  }

  try {
    let query = supabase
      .from('meeting_recordings')
      .select('*')
      .eq('review_call_id', reviewCallId)
      .order('created_at', { ascending: false });

    if (batchId) {
      query = query.eq('batch_id', batchId);
    }

    const { data, error } = await query;
    if (error) {
      console.warn('[meetingMinutesService] Error fetching recording:', error.message);
      return null;
    }

    if (!data || data.length === 0) {
      return null;
    }

    // Select the best recording: prefer uploaded, ready, or processing status
    const preferred =
      data.find((r) => ['uploaded', 'ready', 'processing'].includes(r.status)) ||
      data[0];

    return {
      id: preferred.id,
      reviewCallId: preferred.review_call_id,
      batchId: preferred.batch_id,
      storagePath: preferred.storage_path,
      status: preferred.status,
      fileSizeBytes: preferred.file_size_bytes,
      durationSeconds: preferred.duration_seconds,
      mimeType: preferred.mime_type,
      speakerTimeline: preferred.speaker_timeline || [],
      createdAt: preferred.created_at,
      updatedAt: preferred.updated_at,
    };
  } catch (err) {
    console.warn('[meetingMinutesService] Exception fetching recording:', err);
    return null;
  }
}

/**
 * Initiates AI generation of meeting minutes via the backend serverless endpoint.
 *
 * @param {object} params
 * @param {string} params.reviewCallId
 * @param {string} [params.recordingId]
 * @param {string} params.batchId
 * @param {boolean} [params.forceRegenerate=false]
 * @returns {Promise<object>}
 */
export async function generateMeetingMinutes({
  reviewCallId,
  recordingId,
  batchId,
  forceRegenerate = false,
}) {
  if (!reviewCallId) {
    throw new Error('reviewCallId is required to generate meeting minutes.');
  }
  if (!batchId) {
    throw new Error('batchId is required to generate meeting minutes.');
  }
  if (!recordingId || typeof recordingId !== 'string' || !recordingId.trim()) {
    throw new Error('A valid recordingId is required to generate meeting minutes. Please ensure an uploaded recording exists.');
  }

  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !sessionData?.session?.access_token) {
    throw new Error('You must be signed in as a reviewer or admin to generate meeting minutes.');
  }

  const accessToken = sessionData.session.access_token;

  let response;
  try {
    response = await fetch('/api/generate-meeting-minutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        reviewCallId,
        recordingId: recordingId.trim(),
        batchId,
        forceRegenerate,
      }),
    });
  } catch (err) {
    throw new Error(
      `Network error connecting to AI Minutes service: ${err.message || 'Check your connection'}`
    );
  }

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorMsg =
      result.error ||
      (response.status === 403
        ? 'Access denied: only reviewers and administrators can generate meeting minutes.'
        : response.status === 404
        ? 'Review call or recording not found.'
        : response.status === 409
        ? 'Meeting minutes are currently generating or already approved.'
        : 'Failed to generate meeting minutes.');
    throw new Error(errorMsg);
  }

  return {
    success: true,
    minutes: mapMeetingMinutesRow(result.minutes),
    isGenerated: Boolean(result.isGenerated),
    provider: result.provider || 'gemini',
    model: result.model || 'gemini-3.8-flash',
  };
}

/**
 * Saves or updates draft meeting minutes via public.save_meeting_minutes RPC.
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function saveMeetingMinutesDraft({
  reviewCallId,
  batchId,
  recordingId = null,
  overview = null,
  discussions = null,
  agreements = null,
  disagreements = null,
  actionItems = null,
  unresolvedItems = null,
  rawTranscript = null,
  pdfStoragePath = null,
}) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { data, error } = await supabase.rpc('save_meeting_minutes', {
    p_review_call_id: reviewCallId,
    p_batch_id: batchId,
    p_recording_id: recordingId || null,
    p_overview: overview,
    p_discussions: Array.isArray(discussions) ? discussions : null,
    p_agreements: Array.isArray(agreements) ? agreements : null,
    p_disagreements: Array.isArray(disagreements) ? disagreements : null,
    p_action_items: Array.isArray(actionItems) ? actionItems : null,
    p_unresolved_items: Array.isArray(unresolvedItems) ? unresolvedItems : null,
    p_raw_transcript: Array.isArray(rawTranscript) ? rawTranscript : null,
    p_status: 'draft',
    p_pdf_storage_path: pdfStoragePath || null,
  });

  if (error) {
    console.error('[meetingMinutesService] Error saving draft:', error);
    throw new Error(error.message || 'Failed to save meeting minutes draft.');
  }

  return mapMeetingMinutesRow(data);
}

/**
 * Approves or rejects meeting minutes via public.approve_meeting_minutes RPC.
 *
 * @param {object} params
 * @param {string} params.minutesId
 * @param {'approved' | 'rejected'} params.action
 * @param {string} [params.pdfStoragePath]
 * @returns {Promise<object>}
 */
export async function approveMeetingMinutes({
  minutesId,
  action,
  pdfStoragePath = null,
}) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase client is not configured.');
  }

  if (!minutesId || !action || !['approved', 'rejected'].includes(action)) {
    throw new Error('Valid minutesId and action ("approved" | "rejected") are required.');
  }

  const { data, error } = await supabase.rpc('approve_meeting_minutes', {
    p_minutes_id: minutesId,
    p_action: action,
    p_pdf_storage_path: pdfStoragePath || null,
  });

  if (error) {
    console.error('[meetingMinutesService] Error approving/rejecting minutes:', error);
    throw new Error(error.message || `Failed to ${action} meeting minutes.`);
  }

  return mapMeetingMinutesRow(data);
}

/**
 * Reopens rejected meeting minutes as draft for revision via public.revise_meeting_minutes RPC.
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function reviseMeetingMinutes({
  minutesId,
  revisionNotes = '',
  overview = null,
  discussions = null,
  agreements = null,
  disagreements = null,
  actionItems = null,
  unresolvedItems = null,
}) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase client is not configured.');
  }

  if (!minutesId) {
    throw new Error('minutesId is required to revise meeting minutes.');
  }

  const { data, error } = await supabase.rpc('revise_meeting_minutes', {
    p_minutes_id: minutesId,
    p_revision_notes: revisionNotes || null,
    p_overview: overview,
    p_discussions: Array.isArray(discussions) ? discussions : null,
    p_agreements: Array.isArray(agreements) ? agreements : null,
    p_disagreements: Array.isArray(disagreements) ? disagreements : null,
    p_action_items: Array.isArray(actionItems) ? actionItems : null,
    p_unresolved_items: Array.isArray(unresolvedItems) ? unresolvedItems : null,
  });

  if (error) {
    console.error('[meetingMinutesService] Error revising minutes:', error);
    throw new Error(error.message || 'Failed to reopen minutes for revision.');
  }

  return mapMeetingMinutesRow(data);
}

/**
 * Creates a signed playback URL for a private recording audio file.
 *
 * @param {string} storagePath
 * @param {number} [expiresIn=3600]
 * @returns {Promise<string>}
 */
export async function getSignedRecordingUrl(storagePath, expiresIn = 3600) {
  if (!isSupabaseConfigured || !supabase || !storagePath) {
    return '';
  }

  const { data, error } = await supabase.storage
    .from('review-recordings')
    .createSignedUrl(storagePath, expiresIn);

  if (error || !data?.signedUrl) {
    console.error('[meetingMinutesService] Error generating signed URL:', error);
    throw new Error(error?.message || 'Failed to generate signed audio URL.');
  }

  return data.signedUrl;
}

/**
 * Creates a signed download URL for an approved minutes PDF.
 *
 * @param {string} pdfStoragePath
 * @param {number} [expiresIn=3600]
 * @returns {Promise<string>}
 */
export async function getSignedPdfUrl(pdfStoragePath, expiresIn = 3600) {
  if (!isSupabaseConfigured || !supabase || !pdfStoragePath) {
    return '';
  }

  const { data, error } = await supabase.storage
    .from('review-recordings')
    .createSignedUrl(pdfStoragePath, expiresIn, {
      download: true,
    });

  if (error || !data?.signedUrl) {
    console.error('[meetingMinutesService] Error generating signed PDF URL:', error);
    throw new Error(error?.message || 'Failed to generate signed PDF URL.');
  }

  return data.signedUrl;
}

/**
 * Subscribes to real-time changes on meeting_minutes for a given review call.
 *
 * @param {string} reviewCallId
 * @param {Function} onUpdate
 * @returns {Function} unsubscribe
 */
export function subscribeToMeetingMinutes(reviewCallId, onUpdate) {
  if (!isSupabaseConfigured || !supabase || !reviewCallId) {
    return () => {};
  }

  const channel = supabase
    .channel(`mom_${reviewCallId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'meeting_minutes',
        filter: `review_call_id=eq.${reviewCallId}`,
      },
      (payload) => {
        if (payload?.new) {
          onUpdate(mapMeetingMinutesRow(payload.new));
        }
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
