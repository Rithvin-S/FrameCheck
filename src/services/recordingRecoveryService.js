/**
 * FrameCheck 2.0 — Phase 3: Recording Recovery Service
 *
 * Provides client-side chunk caching and recovery in browser IndexedDB.
 * Accumulates MediaRecorder audio chunks as they are generated and caches
 * active recording metadata, preventing audio loss if a network timeout occurs
 * during final upload or if a temporary browser interruption happens.
 */

const DB_NAME = 'framecheck_recording_cache_v1';
const DB_VERSION = 1;
const STORE_CHUNKS = 'recording_chunks';
const STORE_SESSIONS = 'recording_sessions';

// In-memory fallback if IndexedDB is blocked or unsupported in the current context
const memoryChunks = new Map();
const memorySessions = new Map();

/**
 * Opens or initializes the IndexedDB database.
 * @returns {Promise<IDBDatabase | null>}
 */
function openDatabase() {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
          const chunkStore = db.createObjectStore(STORE_CHUNKS, { keyPath: 'id' });
          chunkStore.createIndex('callId', 'callId', { unique: false });
          chunkStore.createIndex('timestamp', 'timestamp', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          db.createObjectStore(STORE_SESSIONS, { keyPath: 'callId' });
        }
      };

      request.onsuccess = (event) => {
        resolve(event.target.result);
      };

      request.onerror = (err) => {
        console.warn('[RecordingRecovery] IndexedDB open error, falling back to memory:', err);
        resolve(null);
      };

      request.onblocked = () => {
        console.warn('[RecordingRecovery] IndexedDB open blocked.');
        resolve(null);
      };
    } catch (err) {
      console.warn('[RecordingRecovery] Exception opening IndexedDB:', err);
      resolve(null);
    }
  });
}

/**
 * Saves a single audio chunk to local recovery storage.
 *
 * @param {string} callId - Review Call UUID
 * @param {number} chunkIndex - Zero-based chunk sequence index
 * @param {Blob} chunkBlob - Recorded audio chunk
 * @returns {Promise<boolean>}
 */
export async function saveRecordingChunk(callId, chunkIndex, chunkBlob) {
  if (!callId || !chunkBlob) return false;

  const id = `${callId}_chunk_${String(chunkIndex).padStart(6, '0')}`;
  const record = {
    id,
    callId,
    chunkIndex,
    blob: chunkBlob,
    size: chunkBlob.size,
    timestamp: Date.now(),
  };

  const db = await openDatabase();
  if (!db) {
    if (!memoryChunks.has(callId)) memoryChunks.set(callId, []);
    memoryChunks.get(callId).push(record);
    return true;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_CHUNKS], 'readwrite');
      const store = tx.objectStore(STORE_CHUNKS);
      const req = store.put(record);

      req.onsuccess = () => resolve(true);
      req.onerror = () => {
        // Fallback to memory
        if (!memoryChunks.has(callId)) memoryChunks.set(callId, []);
        memoryChunks.get(callId).push(record);
        resolve(true);
      };
    } catch {
      resolve(false);
    }
  });
}

/**
 * Saves or updates recording session metadata (timeline, status, paths).
 *
 * @param {object} session
 * @param {string} session.callId
 * @param {string} session.batchId
 * @param {string} [session.recordingId]
 * @param {string} [session.storagePath]
 * @param {string} [session.mimeType]
 * @param {number} [session.durationSeconds]
 * @param {Array} [session.speakerTimeline]
 * @param {string} [session.status]
 * @returns {Promise<boolean>}
 */
export async function saveRecordingSession(session) {
  if (!session?.callId) return false;

  const record = {
    ...session,
    updatedAt: Date.now(),
  };

  const db = await openDatabase();
  if (!db) {
    memorySessions.set(session.callId, record);
    return true;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_SESSIONS], 'readwrite');
      const store = tx.objectStore(STORE_SESSIONS);
      const req = store.put(record);

      req.onsuccess = () => resolve(true);
      req.onerror = () => {
        memorySessions.set(session.callId, record);
        resolve(true);
      };
    } catch {
      resolve(false);
    }
  });
}

/**
 * Retrieves all cached audio chunks for a call, sorted in sequential order.
 *
 * @param {string} callId
 * @returns {Promise<Blob[]>}
 */
export async function getRecordingChunks(callId) {
  if (!callId) return [];

  const db = await openDatabase();
  if (!db) {
    const memList = memoryChunks.get(callId) || [];
    return memList
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .map((item) => item.blob);
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_CHUNKS], 'readonly');
      const store = tx.objectStore(STORE_CHUNKS);
      const index = store.index('callId');
      const req = index.getAll(IDBKeyRange.only(callId));

      req.onsuccess = (event) => {
        const records = event.target.result || [];
        records.sort((a, b) => a.chunkIndex - b.chunkIndex);
        resolve(records.map((r) => r.blob));
      };

      req.onerror = () => {
        const memList = memoryChunks.get(callId) || [];
        resolve(
          memList
            .sort((a, b) => a.chunkIndex - b.chunkIndex)
            .map((item) => item.blob)
        );
      };
    } catch {
      resolve([]);
    }
  });
}

/**
 * Retrieves saved session metadata for a call.
 *
 * @param {string} callId
 * @returns {Promise<object | null>}
 */
export async function getRecordingSession(callId) {
  if (!callId) return null;

  const db = await openDatabase();
  if (!db) {
    return memorySessions.get(callId) || null;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_SESSIONS], 'readonly');
      const store = tx.objectStore(STORE_SESSIONS);
      const req = store.get(callId);

      req.onsuccess = (event) => {
        resolve(event.target.result || memorySessions.get(callId) || null);
      };

      req.onerror = () => {
        resolve(memorySessions.get(callId) || null);
      };
    } catch {
      resolve(null);
    }
  });
}

/**
 * Clears cached audio chunks and session metadata after successful upload.
 *
 * @param {string} callId
 * @returns {Promise<void>}
 */
export async function clearRecordingCache(callId) {
  if (!callId) return;

  memoryChunks.delete(callId);
  memorySessions.delete(callId);

  const db = await openDatabase();
  if (!db) return;

  try {
    const tx = db.transaction([STORE_CHUNKS, STORE_SESSIONS], 'readwrite');
    const chunkStore = tx.objectStore(STORE_CHUNKS);
    const sessionStore = tx.objectStore(STORE_SESSIONS);

    // Delete session
    sessionStore.delete(callId);

    // Delete chunks via index cursor
    const index = chunkStore.index('callId');
    const req = index.openKeyCursor(IDBKeyRange.only(callId));

    req.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        chunkStore.delete(cursor.primaryKey);
        cursor.continue();
      }
    };
  } catch (err) {
    console.warn('[RecordingRecovery] Cache cleanup warning:', err);
  }
}
