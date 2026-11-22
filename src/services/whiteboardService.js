/**
 * Supabase service layer for the collaborative batch whiteboard and flowchart editor.
 * Manages database persistence for multiple saved whiteboards per batch, customizable
 * canvas dimensions, elements CRUD, RLS operations, and Supabase Realtime synchronization.
 */

import { isSupabaseConfigured, supabase } from './supabaseClient.js';
import { getReviewerColor } from './annotationState.js';
import { DEFAULT_CANVAS_HEIGHT, DEFAULT_CANVAS_WIDTH } from './whiteboardState.js';

// In-memory fallback cache for saved boards if migration 028 is unapplied
const localWhiteboardsCache = new Map();

/**
 * Normalizes a batch_whiteboards row.
 */
export function mapBatchWhiteboardRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    batchId: row.batch_id,
    name: row.name || 'Main Whiteboard',
    width: Number(row.width) || DEFAULT_CANVAS_WIDTH,
    height: Number(row.height) || DEFAULT_CANVAS_HEIGHT,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at || null,
  };
}

/**
 * Normalizes a batch_whiteboard_elements row.
 */
export function mapWhiteboardElementRow(row, creatorNameFallback = 'Reviewer') {
  if (!row) return null;
  return {
    id: row.id,
    batchId: row.batch_id,
    whiteboardId: row.whiteboard_id || null,
    type: row.type,
    x: Number(row.x),
    y: Number(row.y),
    width: row.width != null ? Number(row.width) : null,
    height: row.height != null ? Number(row.height) : null,
    text: row.text || '',
    color: row.color,
    geometry: row.geometry || {},
    zIndex: Number(row.z_index || 0),
    createdBy: row.created_by,
    creatorName: creatorNameFallback,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Retrieves all saved whiteboards for a batch.
 * If migration 028 is not yet applied, gracefully falls back to a default board
 * and preserves in-memory created boards for this session.
 */
export async function listBatchWhiteboards(batchId) {
  if (!batchId) return [];

  const defaultBoard = {
    id: `default-${batchId}`,
    batchId,
    name: 'Main Whiteboard',
    width: DEFAULT_CANVAS_WIDTH,
    height: DEFAULT_CANVAS_HEIGHT,
    createdBy: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    isDefault: true,
  };

  if (!isSupabaseConfigured || !supabase) {
    const cached = localWhiteboardsCache.get(batchId) || [defaultBoard];
    return cached.filter((b) => !b.deletedAt);
  }

  try {
    const { data, error } = await supabase
      .from('batch_whiteboards')
      .select('id, batch_id, name, width, height, created_by, created_at, updated_at, deleted_at')
      .eq('batch_id', batchId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true });

    if (error) {
      // Table does not exist yet (code 42P01) or RLS error -> use graceful cache fallback
      console.warn('[Whiteboard] batch_whiteboards table query fallback:', error.message);
      const cached = localWhiteboardsCache.get(batchId) || [defaultBoard];
      return cached.filter((b) => !b.deletedAt);
    }

    if (!data || data.length === 0) {
      // If table exists but is empty, return default board and seed it in cache
      const cached = localWhiteboardsCache.get(batchId) || [defaultBoard];
      return cached.filter((b) => !b.deletedAt);
    }

    const mapped = data.map(mapBatchWhiteboardRow);
    localWhiteboardsCache.set(batchId, mapped);
    return mapped;
  } catch (err) {
    console.warn('[Whiteboard] listBatchWhiteboards exception fallback:', err);
    const cached = localWhiteboardsCache.get(batchId) || [defaultBoard];
    return cached.filter((b) => !b.deletedAt);
  }
}

/**
 * Creates a new saved whiteboard for a batch.
 */
export async function createBatchWhiteboard({
  batchId,
  name = 'Untitled Whiteboard',
  width = DEFAULT_CANVAS_WIDTH,
  height = DEFAULT_CANVAS_HEIGHT,
  createdBy,
}) {
  if (!batchId) throw new Error('batchId is required');

  const newBoardObj = {
    id: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    batchId,
    name: name.trim() || 'Untitled Whiteboard',
    width: Number(width) || DEFAULT_CANVAS_WIDTH,
    height: Number(height) || DEFAULT_CANVAS_HEIGHT,
    createdBy,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  };

  if (!isSupabaseConfigured || !supabase) {
    const current = localWhiteboardsCache.get(batchId) || [];
    localWhiteboardsCache.set(batchId, [...current, newBoardObj]);
    return newBoardObj;
  }

  try {
    const { data, error } = await supabase
      .from('batch_whiteboards')
      .insert({
        batch_id: batchId,
        name: newBoardObj.name,
        width: newBoardObj.width,
        height: newBoardObj.height,
        created_by: createdBy,
      })
      .select()
      .single();

    if (error) {
      console.warn('[Whiteboard] createBatchWhiteboard insert fallback:', error.message);
      // Fallback to local cache so user can work uninterrupted
      const current = localWhiteboardsCache.get(batchId) || [];
      localWhiteboardsCache.set(batchId, [...current, newBoardObj]);
      return newBoardObj;
    }

    const mapped = mapBatchWhiteboardRow(data);
    const current = localWhiteboardsCache.get(batchId) || [];
    localWhiteboardsCache.set(batchId, [...current, mapped]);
    return mapped;
  } catch (err) {
    console.warn('[Whiteboard] createBatchWhiteboard exception fallback:', err);
    const current = localWhiteboardsCache.get(batchId) || [];
    localWhiteboardsCache.set(batchId, [...current, newBoardObj]);
    return newBoardObj;
  }
}

/**
 * Updates a saved whiteboard's properties (name, dimensions).
 */
export async function updateBatchWhiteboard(whiteboardId, updates) {
  if (!whiteboardId) return null;

  const patch = {};
  if (updates.name !== undefined) patch.name = updates.name.trim();
  if (updates.width !== undefined) patch.width = Number(updates.width);
  if (updates.height !== undefined) patch.height = Number(updates.height);
  if (updates.deletedAt !== undefined) patch.deleted_at = updates.deletedAt;

  // Update in local cache
  for (const [bId, boards] of localWhiteboardsCache.entries()) {
    const idx = boards.findIndex((b) => b.id === whiteboardId);
    if (idx >= 0) {
      boards[idx] = { ...boards[idx], ...updates, updatedAt: new Date().toISOString() };
      localWhiteboardsCache.set(bId, [...boards]);
    }
  }

  if (!isSupabaseConfigured || !supabase || whiteboardId.startsWith('wb-') || whiteboardId.startsWith('default-')) {
    return { id: whiteboardId, ...updates };
  }

  try {
    const { data, error } = await supabase
      .from('batch_whiteboards')
      .update(patch)
      .eq('id', whiteboardId)
      .select()
      .single();

    if (error) {
      console.warn('[Whiteboard] updateBatchWhiteboard fallback:', error.message);
      return { id: whiteboardId, ...updates };
    }
    return mapBatchWhiteboardRow(data);
  } catch (err) {
    console.warn('[Whiteboard] updateBatchWhiteboard exception fallback:', err);
    return { id: whiteboardId, ...updates };
  }
}

/**
 * Soft deletes a saved whiteboard.
 */
export async function deleteBatchWhiteboard(whiteboardId) {
  if (!whiteboardId) return false;
  return updateBatchWhiteboard(whiteboardId, { deletedAt: new Date().toISOString() });
}

/**
 * Loads all whiteboard elements for a batch, optionally scoped to a specific whiteboardId.
 */
export async function listBatchWhiteboardElements(batchId, whiteboardId = null) {
  if (!isSupabaseConfigured || !supabase || !batchId) return [];

  let query = supabase
    .from('batch_whiteboard_elements')
    .select(`
      id,
      batch_id,
      whiteboard_id,
      type,
      x,
      y,
      width,
      height,
      text,
      color,
      geometry,
      z_index,
      created_by,
      created_at,
      updated_at
    `)
    .eq('batch_id', batchId)
    .order('z_index', { ascending: true })
    .order('created_at', { ascending: true });

  if (whiteboardId && !whiteboardId.startsWith('default-') && !whiteboardId.startsWith('wb-')) {
    query = query.eq('whiteboard_id', whiteboardId);
  }

  const { data, error } = await query;

  if (error) {
    // If whiteboard_id column does not exist yet (before migration 028), retry without whiteboard_id
    if (error.message?.includes('whiteboard_id') || error.code === '42703') {
      const fallbackQuery = await supabase
        .from('batch_whiteboard_elements')
        .select(`
          id,
          batch_id,
          type,
          x,
          y,
          width,
          height,
          text,
          color,
          geometry,
          z_index,
          created_by,
          created_at,
          updated_at
        `)
        .eq('batch_id', batchId)
        .order('z_index', { ascending: true })
        .order('created_at', { ascending: true });

      if (fallbackQuery.error) {
        throw new Error(fallbackQuery.error.message || 'Failed to load whiteboard elements.');
      }
      return processElementsProfiles(fallbackQuery.data || []);
    }
    throw new Error(error.message || 'Failed to load whiteboard elements.');
  }

  return processElementsProfiles(data || []);
}

async function processElementsProfiles(data) {
  const creatorIds = Array.from(
    new Set((data || []).map((el) => el.created_by).filter(Boolean))
  );
  const creatorNameMap = new Map();
  if (creatorIds.length > 0 && isSupabaseConfigured && supabase) {
    try {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, display_name')
        .in('id', creatorIds);
      if (profiles) {
        profiles.forEach((p) => {
          if (p.id && p.display_name) {
            creatorNameMap.set(p.id, p.display_name.trim());
          }
        });
      }
    } catch {
      // Graceful fallback to default creator name
    }
  }

  return (data || []).map((row) =>
    mapWhiteboardElementRow(row, creatorNameMap.get(row.created_by) || 'Reviewer')
  );
}

/**
 * Creates a new whiteboard element in the batch and associates it with whiteboardId.
 */
export async function createWhiteboardElement({
  batchId,
  whiteboardId = null,
  type,
  x,
  y,
  width = null,
  height = null,
  text = '',
  color = '#2563eb',
  geometry = {},
  zIndex = 0,
  createdBy,
  creatorNameFallback = 'Reviewer',
}) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }

  const payload = {
    batch_id: batchId,
    type,
    x,
    y,
    width,
    height,
    text,
    color,
    geometry,
    z_index: zIndex,
    created_by: createdBy,
  };

  // Only pass whiteboard_id if valid UUID and not synthetic fallback
  const isValidUuid =
    typeof whiteboardId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(whiteboardId);

  if (isValidUuid) {
    payload.whiteboard_id = whiteboardId;
  }

  let { data, error } = await supabase
    .from('batch_whiteboard_elements')
    .insert(payload)
    .select()
    .single();

  if (error && (error.message?.includes('whiteboard_id') || error.code === '42703')) {
    // If whiteboard_id column doesn't exist yet, retry without it
    delete payload.whiteboard_id;
    const retry = await supabase
      .from('batch_whiteboard_elements')
      .insert(payload)
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    throw new Error(error.message || 'Failed to create whiteboard element.');
  }

  return mapWhiteboardElementRow(data, creatorNameFallback);
}

/**
 * Updates an existing whiteboard element.
 */
export async function updateWhiteboardElement(
  elementId,
  updates,
  creatorNameFallback = 'Reviewer'
) {
  if (!isSupabaseConfigured || !supabase || !elementId) return null;

  const patch = {};
  if (updates.x !== undefined) patch.x = updates.x;
  if (updates.y !== undefined) patch.y = updates.y;
  if (updates.width !== undefined) patch.width = updates.width;
  if (updates.height !== undefined) patch.height = updates.height;
  if (updates.text !== undefined) patch.text = updates.text;
  if (updates.color !== undefined) patch.color = updates.color;
  if (updates.geometry !== undefined) patch.geometry = updates.geometry;
  if (updates.zIndex !== undefined) patch.z_index = updates.zIndex;

  const { data, error } = await supabase
    .from('batch_whiteboard_elements')
    .update(patch)
    .eq('id', elementId)
    .select()
    .single();

  if (error) {
    throw new Error(error.message || 'Failed to update whiteboard element.');
  }

  return mapWhiteboardElementRow(data, creatorNameFallback);
}

/**
 * Deletes a whiteboard element from PostgreSQL.
 */
export async function deleteWhiteboardElement(elementId) {
  if (!isSupabaseConfigured || !supabase || !elementId) return false;

  const { error } = await supabase
    .from('batch_whiteboard_elements')
    .delete()
    .eq('id', elementId);

  if (error) {
    throw new Error(error.message || 'Failed to delete whiteboard element.');
  }
  return true;
}

/**
 * Subscribes to live whiteboard events, presence, and live cursors for a batch
 * and specific whiteboard.
 */
export function subscribeToBatchWhiteboardRealtime({
  batchId,
  whiteboardId = null,
  presenceUser = null,
  onPresenceSync = null,
  onElementUpsert = null,
  onElementDelete = null,
  onWhiteboardChange = null,
  onCursorBroadcast = null,
  onCursorLeave = null,
  onStatusChange = null,
}) {
  if (!isSupabaseConfigured || !supabase || !batchId) {
    return () => {};
  }

  const channelConfig =
    presenceUser && presenceUser.user_id
      ? {
          config: {
            presence: {
              key: presenceUser.user_id,
            },
          },
        }
      : {};

  // Scope presence and cursors to board channel if whiteboardId is provided
  const channelKey = whiteboardId
    ? `batch-whiteboard-${batchId}-${whiteboardId}`
    : `batch-whiteboard-${batchId}`;

  const channel = supabase.channel(channelKey, channelConfig);

  const canTrack = Boolean(
    presenceUser &&
      presenceUser.user_id &&
      (presenceUser.role === 'reviewer' || presenceUser.role === 'admin')
  );

  let currentTrackedState = {
    user_id: presenceUser?.user_id,
    session_id: presenceUser?.sessionId || null,
    display_name: presenceUser?.display_name || 'Reviewer',
    role: presenceUser?.role,
    color:
      presenceUser?.color ||
      getReviewerColor(presenceUser?.user_id || presenceUser?.display_name),
  };

  const extractUniqueCollaborators = (presenceState) => {
    if (!presenceState || typeof presenceState !== 'object') {
      return [];
    }
    const userMap = new Map();

    Object.values(presenceState).forEach((presences) => {
      if (!Array.isArray(presences)) return;
      presences.forEach((p) => {
        if (!p || !p.user_id) return;
        userMap.set(p.user_id, {
          userId: p.user_id,
          sessionId: p.session_id || null,
          displayName: p.display_name || 'Reviewer',
          role: p.role,
          color: p.color || getReviewerColor(p.user_id || p.display_name),
        });
      });
    });

    return Array.from(userMap.values());
  };

  const notifyPresence = () => {
    if (typeof onPresenceSync === 'function') {
      const collaborators = extractUniqueCollaborators(channel.presenceState());
      onPresenceSync(collaborators);
    }
  };

  const trackPresence = async () => {
    if (!canTrack) return;
    try {
      await channel.track(currentTrackedState);
    } catch {
      // Gracefully ignore presence tracking errors
    }
  };

  const sendCursor = (payload) => {
    if (!canTrack) return;
    try {
      channel.send({
        type: 'broadcast',
        event: 'cursor',
        payload,
      });
    } catch {
      // Ignore
    }
  };

  const sendCursorLeave = (payload) => {
    if (!canTrack) return;
    try {
      channel.send({
        type: 'broadcast',
        event: 'cursor-leave',
        payload,
      });
    } catch {
      // Ignore
    }
  };

  channel
    .on('presence', { event: 'sync' }, notifyPresence)
    .on('presence', { event: 'join' }, notifyPresence)
    .on('presence', { event: 'leave' }, notifyPresence)
    .on('broadcast', { event: 'cursor' }, ({ payload }) => {
      if (payload && onCursorBroadcast) {
        onCursorBroadcast(payload);
      }
    })
    .on('broadcast', { event: 'cursor-leave' }, ({ payload }) => {
      if (payload && onCursorLeave) {
        onCursorLeave(payload);
      }
    })
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'batch_whiteboard_elements',
        filter: `batch_id=eq.${batchId}`,
      },
      (payload) => {
        if (payload?.new) {
          // If whiteboardId is scoped, only notify if matches or unassigned
          if (
            !whiteboardId ||
            !payload.new.whiteboard_id ||
            payload.new.whiteboard_id === whiteboardId
          ) {
            onElementUpsert?.(mapWhiteboardElementRow(payload.new));
          }
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'batch_whiteboard_elements',
        filter: `batch_id=eq.${batchId}`,
      },
      (payload) => {
        if (payload?.new) {
          if (
            !whiteboardId ||
            !payload.new.whiteboard_id ||
            payload.new.whiteboard_id === whiteboardId
          ) {
            onElementUpsert?.(mapWhiteboardElementRow(payload.new));
          }
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'batch_whiteboard_elements',
      },
      (payload) => {
        if (payload?.old?.id) {
          onElementDelete?.(payload.old.id);
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'batch_whiteboards',
        filter: `batch_id=eq.${batchId}`,
      },
      (payload) => {
        if (payload?.new && onWhiteboardChange) {
          onWhiteboardChange(mapBatchWhiteboardRow(payload.new));
        }
      }
    )
    .subscribe((status, error) => {
      if (status === 'SUBSCRIBED') {
        trackPresence();
      }
      onStatusChange?.(status, error);
    });

  const unsubscribe = () => {
    if (canTrack) {
      channel.untrack().catch(() => {});
    }
    onPresenceSync?.([]);
    supabase.removeChannel(channel);
  };

  unsubscribe.sendCursor = sendCursor;
  unsubscribe.sendCursorLeave = sendCursorLeave;

  return unsubscribe;
}
