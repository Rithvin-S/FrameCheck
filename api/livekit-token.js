import { AccessToken } from 'livekit-server-sdk';
import { createClient } from '@supabase/supabase-js';

/**
 * Helper to parse request body in both Vercel Serverless and Node/Vite dev environments.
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
 * Server-side LiveKit Token Generation Handler.
 * Validates Supabase session JWT, verifies reviewer/admin permissions for the batch,
 * and signs an isolated LiveKit AccessToken scoped strictly to `batch-${batchId}`.
 */
export default async function handler(req, res) {
  // Fix 1: Enforce POST only to protect authentication tokens and prevent query param leakage
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Method not allowed. Only POST is supported.' });
  }

  try {
    // 1. Extract and validate Bearer token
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

    // 2. Extract batchId strictly from request body
    const body = await parseRequestBody(req);
    const batchId = body.batchId || body.batch_id;

    if (!batchId || typeof batchId !== 'string') {
      return sendJson(res, 400, { error: 'Valid batchId parameter is required in request body.' });
    }

    // 3. Connect to Supabase using server configuration with authenticated user context
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return sendJson(res, 500, {
        error: 'Supabase credentials are not configured on the server.',
      });
    }

    // Pass the user's session JWT in the global headers so all PostgREST queries
    // execute under the authenticated user's context (role: authenticated, auth.uid: user.id)
    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
      global: {
        headers: {
          Authorization: `Bearer ${sessionJwt}`,
        },
      },
    });

    // 4. Verify Supabase authenticated user session
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser(sessionJwt);

    if (userError || !user) {
      if (userError) {
        console.error('[LiveKit Token] User authentication error:', userError.message);
      }
      return sendJson(res, 401, {
        error: 'Invalid or expired user session. Please re-authenticate.',
      });
    }

    // 5. Verify user profile and reviewer role
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, display_name, role')
      .eq('id', user.id)
      .single();

    if (profileError || !profile) {
      if (profileError) {
        console.error('[LiveKit Token] Profile query error:', profileError.message);
      }
      return sendJson(res, 403, {
        error: 'User profile not found. Access denied.',
      });
    }

    const isReviewerOrAdmin = profile.role === 'reviewer' || profile.role === 'admin';
    if (!isReviewerOrAdmin) {
      return sendJson(res, 403, {
        error: 'Access denied: Only reviewers and administrators can join Review Calls.',
      });
    }

    // 6. Verify batch access using FrameCheck canonical batch authorization
    // Call PostgreSQL public.can_view_batch to verify access
    const { data: canViewBatch, error: canViewError } = await supabase.rpc('can_view_batch', {
      target_batch_id: batchId,
    });

    if (canViewError || canViewBatch !== true) {
      if (canViewError) {
        console.error('[LiveKit Token] can_view_batch RPC error:', canViewError.message);
      }
      return sendJson(res, 403, {
        error: 'Access denied: You do not have permission to access this batch.',
      });
    }

    // Ensure the batch exists and fetch its metadata under the authenticated context.
    // Note: public.batches table schema has (id, owner_id, name, created_at, updated_at).
    // It does not have a 'status' column; selecting 'id, name' matches the actual schema.
    let batch = null;
    const { data: batchData, error: batchError } = await supabase
      .from('batches')
      .select('id, name')
      .eq('id', batchId)
      .maybeSingle();

    if (batchError) {
      console.error('[LiveKit Token] Authenticated batch query error:', batchError.message);

      // If service-role key is available, fallback to reading batch metadata
      // only after successful user authentication and explicit can_view_batch authorization.
      if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
        try {
          const serviceClient = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
            auth: { persistSession: false },
          });
          const { data: serviceBatch, error: serviceBatchError } = await serviceClient
            .from('batches')
            .select('id, name')
            .eq('id', batchId)
            .maybeSingle();

          if (serviceBatchError) {
            console.error('[LiveKit Token] Service-role batch query error:', serviceBatchError.message);
          } else {
            batch = serviceBatch;
          }
        } catch (serviceErr) {
          console.error('[LiveKit Token] Service-role client error:', serviceErr.message);
        }
      }
    } else {
      batch = batchData;
    }

    if (!batch) {
      return sendJson(res, 404, {
        error: 'Batch not found or inaccessible.',
      });
    }

    // 7. Verify LiveKit credentials
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const livekitUrl = process.env.LIVEKIT_URL || process.env.VITE_LIVEKIT_URL;

    if (!apiKey || !apiSecret || !livekitUrl) {
      return sendJson(res, 500, {
        error:
          'LiveKit server credentials are not configured on the server. Please check LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.',
      });
    }

    // 8. Generate scoped LiveKit AccessToken
    const roomName = `batch-${batchId}`;
    const displayName =
      profile.display_name?.trim() ||
      user.user_metadata?.full_name ||
      user.email?.split('@')[0] ||
      'Reviewer';

    const at = new AccessToken(apiKey, apiSecret, {
      identity: user.id,
      name: displayName,
      metadata: JSON.stringify({
        userId: user.id,
        displayName,
        role: profile.role,
        batchId,
      }),
      ttl: 4 * 60 * 60, // 4 hours
    });

    // Grant room access strictly to this batch's room
    at.addGrant({
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    const token = await at.toJwt();

    return sendJson(res, 200, {
      token,
      serverUrl: livekitUrl,
      roomName,
      participant: {
        identity: user.id,
        name: displayName,
        role: profile.role,
      },
      batch: {
        id: batch.id,
        name: batch.name,
      },
    });
  } catch (err) {
    console.error('[LiveKit Token Error]', err);
    return sendJson(res, 500, {
      error: 'An internal server error occurred while generating the LiveKit token.',
    });
  }
}
