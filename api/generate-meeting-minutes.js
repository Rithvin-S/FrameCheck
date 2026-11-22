import { createClient } from '@supabase/supabase-js';

/**
 * Helper to parse request body across Vercel Serverless and Node/Vite dev environments.
 */
async function parseRequestBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

/**
 * Helper to respond with JSON across both Vercel Serverless and Node/Vite environments.
 */
function sendJson(res, statusCode, data) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(statusCode).json(data);
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

/**
 * Strips HTML and script tags to prevent stored XSS.
 */
function sanitizeText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}

/**
 * Converts milliseconds to MM:SS string.
 */
function formatMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '00:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Formats speaker timeline array into readable context for the Gemini prompt.
 */
function buildSpeakerTimelineContext(timeline = [], callParticipants = []) {
  const parts = [];

  // 1. Participant names and roles
  if (Array.isArray(callParticipants) && callParticipants.length > 0) {
    const participantList = callParticipants
      .map((p) => `- ${p.name || p.displayName || 'Reviewer'} (${p.role || 'reviewer'}, ID: ${p.id || p.userId || 'unknown'})`)
      .join('\n');
    parts.push(`Known Call Participants:\n${participantList}`);
  }

  // 2. Timeline interval list
  if (Array.isArray(timeline) && timeline.length > 0) {
    const timelineList = timeline
      .slice(0, 500) // Bound to prevent context overflow while covering long meetings
      .map((t) => `[${formatMs(t.startMs)} - ${formatMs(t.endMs)}]: ${t.name || 'Participant'} (${t.userId || 'unknown'})`)
      .join('\n');
    parts.push(`WebRTC Active Voice Activity Intervals (Ground Truth Timestamps):\n${timelineList}`);
  }

  return parts.join('\n\n');
}

/**
 * Uploads a large audio buffer to Gemini via Google Gemini Files API.
 */
async function uploadToGeminiFilesApi(apiKey, audioBuffer, mimeType) {
  const uploadUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`;

  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
  const response = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Command': 'start, upload, finalize',
      'X-Goog-Upload-Header-Content-Length': String(audioBuffer.length),
      'X-Goog-Upload-Header-Content-Type': cleanMime,
      'Content-Type': cleanMime,
    },
    body: audioBuffer,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini Files API upload failed (${response.status}): ${errText}`);
  }

  const result = await response.json();
  const fileUri = result?.file?.uri;
  const fileName = result?.file?.name;

  if (!fileUri) {
    throw new Error('Gemini Files API returned response without file URI.');
  }

  return { fileUri, fileName, mimeType: cleanMime };
}

/**
 * Deletes a temporary file from Gemini Files API.
 */
async function deleteGeminiFile(apiKey, fileName) {
  if (!fileName) return;
  try {
    const deleteUrl = `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${apiKey}`;
    await fetch(deleteUrl, { method: 'DELETE' });
  } catch {
    // Non-critical cleanup
  }
}

/**
 * Calls Gemini API to transcribe audio and extract structured M.O.M.
 */
async function callGeminiForMeetingMinutes({
  apiKey,
  audioBuffer,
  mimeType,
  callTitle,
  batchName,
  timelineContext,
  geminiModel,
}) {
  const defaultModel = 'gemini-3.8-flash';
  const configuredModel = (geminiModel || process.env.GEMINI_MODEL || defaultModel).trim();
  const primaryModel = configuredModel || defaultModel;
  // If custom model configured, prioritize it; otherwise default to gemini-3.8-flash with gemini-2.5-flash fallback
  const models = configuredModel
    ? [configuredModel, ...(configuredModel !== defaultModel ? [defaultModel] : [])]
    : [defaultModel, 'gemini-2.5-flash'];
  let lastError = null;

  const systemInstruction = `You are FrameCheck's expert AI Executive Transcription and Meeting Minutes (M.O.M.) system.
Your mission is to transcribe the review call audio with high precision, accurately attribute dialogue using the provided speaker timeline, and structure professional, actionable Meeting Minutes.

IMPORTANT GROUND RULES:
1. ACCURACY & FIDELITY: Transcribe spoken dialogue faithfully. Preserve the exact meaning of technical review feedback, creative decisions, and disagreements.
2. UNCERTAINTY: If an utterance is inaudible, noisy, or unintelligible, write "[unclear]" rather than hallucinating words. Do not fabricate statements.
3. SPEAKER ATTRIBUTION:
   - Use the provided WebRTC Voice Activity Intervals as strong supporting context to attribute dialogue.
   - Match dialogue to a participant only when the timing and conversational context reasonably support the match.
   - If speech occurs outside verified intervals or the speaker is ambiguous, attribute to "Unknown Speaker" or "Unidentified Participant".
   - Do NOT assume a person spoke solely because they were in the room. Avoid false attribution.
4. STRUCTURED SECTIONS:
   - "overview": A concise executive summary of the meeting's purpose, main discussions, and outcome.
   - "discussions": Array of topics discussed. Each topic must have "topic" (string), "speakerName" (string), "timestampFormatted" (MM:SS), "points" (array of strings), and "sentiment" ("neutral", "positive", "critical", or "constructive").
   - "agreements": Array of explicit decisions made. Each item has "topic" (string), "decision" (string), and "agreedBy" (array of participant names). Do NOT interpret tentative suggestions as decisions.
   - "disagreements": Array of conflicting perspectives or debates. Each item has "topic" (string), "perspectives" (array of { "speakerName": string, "stance": string }), and "outcome" (string).
   - "action_items": Array of actionable tasks. Each item has "description" (string), "assigneeName" (string or "Unassigned"), "deadline" (string or null), and "status" ("pending"). Do NOT invent an assignee or deadline if not stated.
   - "unresolved_items": Array of open questions, blockers, or dependencies requiring future resolution. Each item has "issue" (string) and "nextStep" (string).
   - "raw_transcript": Full chronological transcript. Each entry has:
     - "speakerName": string
     - "speakerId": string or null
     - "startMs": number (approximate millisecond offset)
     - "endMs": number (approximate millisecond offset)
     - "timestampFormatted": string ("MM:SS")
     - "text": string (the spoken words)
5. STRICT JSON ONLY: Return a single valid JSON object matching the requested schema without markdown code blocks, backticks, or commentary.`;

  const userPrompt = `Please transcribe and generate the Meeting Minutes for this Review Call.
Review Call: "${sanitizeText(callTitle || 'Review Call')}"
Batch: "${sanitizeText(batchName || 'Design Batch')}"

${timelineContext ? `\n--- SPEAKER CONTEXT & TIMELINE ---\n${timelineContext}\n` : ''}

Generate the complete JSON response including overview, discussions, agreements, disagreements, action_items, unresolved_items, and raw_transcript.`;

  // Choose inline base64 for audio <= 15MB, Files API for audio > 15MB
  const isLarge = audioBuffer.length > 15 * 1024 * 1024;
  let fileDataRef = null;
  let cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';

  if (isLarge) {
    fileDataRef = await uploadToGeminiFilesApi(apiKey, audioBuffer, cleanMime);
  }

  try {
    for (const model of models) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

        const parts = [];
        if (fileDataRef) {
          parts.push({
            file_data: {
              mime_type: fileDataRef.mimeType,
              file_uri: fileDataRef.fileUri,
            },
          });
        } else {
          parts.push({
            inline_data: {
              mime_type: cleanMime,
              data: audioBuffer.toString('base64'),
            },
          });
        }
        parts.push({ text: userPrompt });

        const requestBody = {
          system_instruction: {
            parts: [{ text: systemInstruction }],
          },
          contents: [
            {
              role: 'user',
              parts,
            },
          ],
          generationConfig: {
            temperature: 0.2,
            response_mime_type: 'application/json',
          },
        };

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 180000); // 3 minutes timeout

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (!res.ok) {
          const errorBody = await res.text().catch(() => '');
          console.warn(`[GenerateMinutes] Gemini ${model} error (${res.status}):`, errorBody);
          if (res.status === 404) {
            throw new Error(
              `Gemini model "${model}" was not found for API version v1beta (404). Please verify GEMINI_MODEL or API key model access. Details: ${errorBody.slice(0, 200)}`
            );
          }
          if (res.status === 429) {
            throw new Error('AI rate limit reached. Please wait a moment before retrying.');
          }
          if (res.status >= 500) {
            lastError = new Error(`Gemini provider temporarily unavailable (${res.status}).`);
            continue; // Try next model
          }
          throw new Error(`AI processing failed (${res.status}): ${errorBody.slice(0, 200)}`);
        }

        const data = await res.json();
        const candidate = data?.candidates?.[0];

        if (!candidate || !candidate.content?.parts?.[0]?.text) {
          throw new Error('AI returned an empty or incomplete response.');
        }

        const rawText = candidate.content.parts[0].text.trim();
        return { rawText, modelUsed: model };
      } catch (err) {
        lastError = err;
        if (err.name === 'AbortError') {
          throw new Error('AI transcription request timed out after 3 minutes. Please retry.');
        }
        // If it's a rate limit or 404 model-not-found, throw immediately without useless retry loops
        if (err.message.includes('rate limit') || err.message.includes('404') || err.message.includes('not found')) {
          throw err;
        }
      }
    }
  } finally {
    if (fileDataRef?.fileName) {
      deleteGeminiFile(apiKey, fileDataRef.fileName).catch(() => { });
    }
  }

  throw lastError || new Error('Failed to obtain response from AI transcription engine.');
}

/**
 * Validates and sanitizes the parsed AI output to match Migration 032 constraints.
 */
function validateAndSanitizeAiOutput(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid AI response: output must be a JSON object.');
  }

  // 1. Overview (String)
  const overview = sanitizeText(raw.overview || raw.executive_summary || raw.summary || '');
  if (!overview) {
    throw new Error('Invalid AI output: overview/executive summary is missing.');
  }

  // 2. Discussions (Array of { topic, points, speakerName, timestampFormatted, sentiment })
  const discussions = Array.isArray(raw.discussions || raw.chronological_discussions)
    ? (raw.discussions || raw.chronological_discussions)
      .map((d) => {
        if (!d || typeof d !== 'object') return null;
        return {
          topic: sanitizeText(d.topic || 'Discussion Topic'),
          speakerName: sanitizeText(d.speakerName || d.speaker_name || 'Participant'),
          timestampFormatted: sanitizeText(d.timestampFormatted || d.timestamp_formatted || '00:00'),
          points: Array.isArray(d.points)
            ? d.points.map((p) => sanitizeText(p)).filter(Boolean)
            : [sanitizeText(d.summary || d.point || '')].filter(Boolean),
          sentiment: ['neutral', 'positive', 'critical', 'constructive'].includes(d.sentiment)
            ? d.sentiment
            : 'neutral',
        };
      })
      .filter(Boolean)
    : [];

  // 3. Agreements / Decisions (Array of { topic, decision, agreedBy })
  const agreements = Array.isArray(raw.agreements || raw.decisions)
    ? (raw.agreements || raw.decisions)
      .map((a) => {
        if (!a || typeof a !== 'object') return null;
        return {
          topic: sanitizeText(a.topic || 'Decision'),
          decision: sanitizeText(a.decision || a.description || a.outcome || ''),
          agreedBy: Array.isArray(a.agreedBy || a.agreed_by)
            ? (a.agreedBy || a.agreed_by).map((name) => sanitizeText(name)).filter(Boolean)
            : [],
        };
      })
      .filter((a) => a.decision.length > 0)
    : [];

  // 4. Disagreements (Array of { topic, perspectives, outcome })
  const disagreements = Array.isArray(raw.disagreements)
    ? raw.disagreements
      .map((d) => {
        if (!d || typeof d !== 'object') return null;
        return {
          topic: sanitizeText(d.topic || 'Debate'),
          perspectives: Array.isArray(d.perspectives)
            ? d.perspectives
              .map((p) => ({
                speakerName: sanitizeText(p?.speakerName || p?.speaker_name || 'Participant'),
                stance: sanitizeText(p?.stance || p?.position || ''),
              }))
              .filter((p) => p.stance.length > 0)
            : [],
          outcome: sanitizeText(d.outcome || d.resolution || ''),
        };
      })
      .filter(Boolean)
    : [];

  // 5. Action Items (Array of { description, assigneeName, deadline, status })
  const actionItems = Array.isArray(raw.action_items || raw.actionItems)
    ? (raw.action_items || raw.actionItems)
      .map((ai) => {
        if (!ai || typeof ai !== 'object') return null;
        return {
          description: sanitizeText(ai.description || ai.task || ai.action || ''),
          assigneeName: sanitizeText(ai.assigneeName || ai.assignee_name || 'Unassigned'),
          deadline: ai.deadline ? sanitizeText(ai.deadline) : null,
          status: ['pending', 'in_progress', 'completed'].includes(ai.status)
            ? ai.status
            : 'pending',
        };
      })
      .filter((ai) => ai.description.length > 0)
    : [];

  // 6. Unresolved Items (Array of { issue, nextStep })
  const unresolvedItems = Array.isArray(raw.unresolved_items || raw.unresolvedItems)
    ? (raw.unresolved_items || raw.unresolvedItems)
      .map((ui) => {
        if (!ui || typeof ui !== 'object') return null;
        return {
          issue: sanitizeText(ui.issue || ui.question || ui.blocker || ''),
          nextStep: sanitizeText(ui.nextStep || ui.next_step || 'Follow up required'),
        };
      })
      .filter((ui) => ui.issue.length > 0)
    : [];

  // 7. Raw Transcript (Array of { speakerName, speakerId, startMs, endMs, timestampFormatted, text })
  const rawTranscript = Array.isArray(raw.raw_transcript || raw.transcript)
    ? (raw.raw_transcript || raw.transcript)
      .map((t) => {
        if (!t || typeof t !== 'object') return null;
        const text = sanitizeText(t.text || t.speech || t.content || '');
        if (!text) return null;
        const startMs = Number.isFinite(t.startMs) ? Math.max(0, Math.round(t.startMs)) : 0;
        const endMs = Number.isFinite(t.endMs) ? Math.max(startMs, Math.round(t.endMs)) : startMs + 2000;
        return {
          speakerName: sanitizeText(t.speakerName || t.speaker_name || t.speaker || 'Unknown Speaker'),
          speakerId: t.speakerId || t.speaker_id || null,
          startMs,
          endMs,
          timestampFormatted: t.timestampFormatted || t.timestamp_formatted || formatMs(startMs),
          text,
        };
      })
      .filter(Boolean)
    : [];

  return {
    overview,
    discussions,
    agreements,
    disagreements,
    action_items: actionItems,
    unresolved_items: unresolvedItems,
    raw_transcript: rawTranscript,
  };
}

/**
 * Main Serverless API Handler for AI Transcription and Meeting Minutes Generation.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Method not allowed. Only POST is supported.' });
  }

  try {
    // 1. Validate Authorization header
    const authHeader = req.headers.authorization || req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return sendJson(res, 401, {
        error: 'Missing or invalid Authorization header. A valid Supabase session is required.',
      });
    }

    const sessionJwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!sessionJwt) {
      return sendJson(res, 401, { error: 'Session token is empty.' });
    }

    // 2. Validate request payload
    const body = await parseRequestBody(req);
    let recordingId = body.recordingId || body.recording_id;
    const reviewCallId = body.reviewCallId || body.review_call_id;
    const batchId = body.batchId || body.batch_id;
    const forceRegenerate = Boolean(body.forceRegenerate || body.force_regenerate);

    if (!reviewCallId || typeof reviewCallId !== 'string' || !reviewCallId.trim()) {
      return sendJson(res, 400, { error: 'Valid reviewCallId is required.' });
    }
    if (!batchId || typeof batchId !== 'string' || !batchId.trim()) {
      return sendJson(res, 400, { error: 'Valid batchId is required.' });
    }

    // 3. Connect to Supabase using server configuration
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const supabaseAnonKey =
      process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || (!supabaseAnonKey && !supabaseServiceKey)) {
      return sendJson(res, 500, {
        error: 'Supabase credentials are not configured on the server.',
      });
    }

    // Authenticated client scoped strictly to the calling user's JWT
    const supabase = createClient(supabaseUrl, supabaseAnonKey || supabaseServiceKey, {
      auth: { persistSession: false },
      global: {
        headers: {
          Authorization: `Bearer ${sessionJwt}`,
        },
      },
    });

    // Elevated service-role client for storage downloads and admin RPCs if configured
    const supabaseAdmin = supabaseServiceKey
      ? createClient(supabaseUrl, supabaseServiceKey, { auth: { persistSession: false } })
      : supabase;

    // 4. Verify user authentication
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser(sessionJwt);

    if (userError || !user) {
      return sendJson(res, 401, {
        error: 'Invalid or expired user session. Please re-authenticate.',
      });
    }

    // 5. Verify reviewer/admin role
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, display_name, role')
      .eq('id', user.id)
      .single();

    if (profileError || !profile) {
      return sendJson(res, 403, { error: 'User profile not found. Access denied.' });
    }

    const isReviewerOrAdmin = profile.role === 'reviewer' || profile.role === 'admin';
    if (!isReviewerOrAdmin) {
      return sendJson(res, 403, {
        error: 'Access denied: Only reviewers and administrators can generate Meeting Minutes.',
      });
    }

    // 6. Verify batch access via canonical can_view_batch RPC
    const { data: canViewBatch, error: canViewError } = await supabase.rpc('can_view_batch', {
      target_batch_id: batchId,
    });

    if (canViewError || canViewBatch !== true) {
      return sendJson(res, 403, {
        error: 'Access denied: You do not have permission to access this batch.',
      });
    }

    // 7. Verify review call existence and metadata
    const { data: callRow, error: callError } = await supabase
      .from('batch_review_calls')
      .select('id, batch_id, room_name, status, host_id, created_at')
      .eq('id', reviewCallId)
      .eq('batch_id', batchId)
      .single();

    if (callError || !callRow) {
      return sendJson(res, 404, { error: 'Review call not found for this batch.' });
    }

    // 8. Verify or resolve recording record
    let recording = null;
    if (recordingId && typeof recordingId === 'string' && recordingId.trim()) {
      const { data: recData, error: recErr } = await supabase
        .from('meeting_recordings')
        .select('*')
        .eq('id', recordingId.trim())
        .eq('review_call_id', reviewCallId)
        .eq('batch_id', batchId)
        .maybeSingle();

      if (!recErr && recData) {
        recording = recData;
      }
    }

    // Fallback: If recordingId was omitted or not matched by exact ID,
    // look up the latest uploaded or ready recording for this call and batch
    if (!recording) {
      const { data: latestRec } = await supabase
        .from('meeting_recordings')
        .select('*')
        .eq('review_call_id', reviewCallId)
        .eq('batch_id', batchId)
        .in('status', ['uploaded', 'ready', 'processing'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestRec) {
        recording = latestRec;
        recordingId = latestRec.id;
      }
    }

    if (!recording) {
      return sendJson(res, 404, {
        error: 'No uploaded meeting recording found for this review call. Record and upload audio before generating minutes.',
      });
    }

    if (recording.status === 'recording') {
      return sendJson(res, 400, {
        error: 'Recording is still actively in progress. Please stop recording before generating minutes.',
      });
    }

    if (recording.status === 'failed') {
      return sendJson(res, 400, {
        error: 'The referenced audio recording failed during upload. Please retry uploading before generating minutes.',
      });
    }

    // 9. Check existing meeting minutes for immutability & deduplication
    const { data: existingMinutes } = await supabase
      .from('meeting_minutes')
      .select('*')
      .eq('review_call_id', reviewCallId)
      .maybeSingle();

    if (existingMinutes) {
      if (existingMinutes.status === 'approved') {
        return sendJson(res, 400, {
          error: 'Meeting minutes have already been approved and are immutable. Re-generation is not permitted.',
        });
      }

      // Concurrency check: If another process is currently generating
      if (
        existingMinutes.status === 'generating' &&
        existingMinutes.updated_at &&
        Date.now() - new Date(existingMinutes.updated_at).getTime() < 300000 // 5 minutes
      ) {
        return sendJson(res, 409, {
          error: 'Meeting minutes generation is currently in progress. Please wait for processing to complete.',
          status: 'generating',
        });
      }

      // Avoid unnecessary repeat generation if minutes already exist in draft, unless forced
      if (existingMinutes.status === 'draft' && !forceRegenerate) {
        return sendJson(res, 200, {
          success: true,
          message: 'Existing draft meeting minutes retrieved.',
          alreadyGenerated: true,
          minutes: existingMinutes,
        });
      }
    }

    // 10. Check Gemini credentials & model configuration
    const geminiApiKey =
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_GENAI_API_KEY ||
      process.env.GOOGLE_API_KEY;

    if (!geminiApiKey) {
      return sendJson(res, 500, {
        error:
          'GEMINI_API_KEY is not configured on the server. Please set GEMINI_API_KEY in your environment to enable AI transcription and Meeting Minutes generation.',
      });
    }

    const geminiModel = (process.env.GEMINI_MODEL || 'gemini-3.8-flash').trim();
    if (!geminiModel) {
      return sendJson(res, 500, {
        error:
          'GEMINI_MODEL is not configured on the server. Please set GEMINI_MODEL in your environment (e.g. GEMINI_MODEL=gemini-3.8-flash).',
      });
    }

    // 11. Set initial processing status
    try {
      await supabase.rpc('save_meeting_minutes', {
        p_review_call_id: reviewCallId,
        p_batch_id: batchId,
        p_recording_id: recordingId,
        p_overview: 'AI transcription and Meeting Minutes generation in progress...',
        p_status: 'generating',
      });
    } catch (lockErr) {
      console.warn('[GenerateMinutes] save_meeting_minutes initiating notice:', lockErr.message);
    }

    // 12. Fetch audio binary from private Supabase Storage bucket 'review-recordings'
    const { data: audioBlob, error: downloadError } = await supabaseAdmin.storage
      .from('review-recordings')
      .download(recording.storage_path);

    if (downloadError || !audioBlob) {
      console.error('[GenerateMinutes] Audio download error:', downloadError);
      return sendJson(res, 502, {
        error: `Could not retrieve audio recording file from storage: ${downloadError?.message || 'File missing'}`,
      });
    }

    const audioBuffer = Buffer.from(await audioBlob.arrayBuffer());
    if (audioBuffer.length === 0) {
      return sendJson(res, 422, {
        error: 'The recorded audio file is empty (0 bytes). Transcription aborted.',
      });
    }

    // 13. Prepare speaker context and timeline
    const timelineContext = buildSpeakerTimelineContext(recording.speaker_timeline || []);

    // 14. Execute AI transcription and structured extraction via Gemini
    console.info(
      `[GenerateMinutes] Initiating Gemini audio processing for call ${reviewCallId} using ${geminiModel} (${audioBuffer.length} bytes, duration: ${recording.duration_seconds}s)`
    );

    const { rawText: rawAiResponse, modelUsed } = await callGeminiForMeetingMinutes({
      apiKey: geminiApiKey,
      audioBuffer,
      mimeType: recording.mime_type || 'audio/webm',
      callTitle: callRow.room_name || 'Review Call',
      batchName: `Batch ${batchId.slice(0, 8)}`,
      timelineContext,
      geminiModel,
    });

    // 15. Parse and validate AI output
    let parsedJson;
    try {
      const cleaned = rawAiResponse
        .replace(/^```json\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      parsedJson = JSON.parse(cleaned);
    } catch (parseErr) {
      console.error('[GenerateMinutes] JSON parse error on AI response:', rawAiResponse.slice(0, 300));
      throw new Error('AI provider returned malformed JSON. Please retry generation.');
    }

    const validatedMom = validateAndSanitizeAiOutput(parsedJson);

    // 16. Persist structured Meeting Minutes to database via Migration 032 RPC save_meeting_minutes
    const { data: savedMinutes, error: saveError } = await supabase.rpc('save_meeting_minutes', {
      p_review_call_id: reviewCallId,
      p_batch_id: batchId,
      p_recording_id: recordingId,
      p_overview: validatedMom.overview,
      p_discussions: validatedMom.discussions,
      p_agreements: validatedMom.agreements,
      p_disagreements: validatedMom.disagreements,
      p_action_items: validatedMom.action_items,
      p_unresolved_items: validatedMom.unresolved_items,
      p_raw_transcript: validatedMom.raw_transcript,
      p_status: 'draft',
    });

    if (saveError) {
      console.error('[GenerateMinutes] save_meeting_minutes error:', saveError);
      throw new Error(`Failed to save Meeting Minutes to database: ${saveError.message}`);
    }

    // 17. Update meeting recording status to 'ready' via service-role RPC complete_meeting_recording_processing
    if (supabaseServiceKey) {
      await supabaseAdmin.rpc('complete_meeting_recording_processing', {
        p_recording_id: recordingId,
        p_status: 'ready',
      }).catch((statusErr) => {
        console.warn('[GenerateMinutes] complete_meeting_recording_processing warning:', statusErr.message);
      });
    }

    console.info(`[GenerateMinutes] Meeting Minutes successfully generated for call ${reviewCallId}`);

    return sendJson(res, 200, {
      success: true,
      message: 'Meeting Minutes successfully generated.',
      minutes: savedMinutes,
      model: modelUsed,
      provider: 'gemini',
    });
  } catch (err) {
    console.error('[GenerateMinutes] Execution error:', err);

    return sendJson(res, 500, {
      error: err.message || 'An unexpected error occurred during Meeting Minutes generation.',
    });
  }
}
