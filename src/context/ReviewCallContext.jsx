import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { ReviewCallModal } from '../components/ReviewCallModal.jsx';
import {
  getActiveReviewCall,
  startReviewCall,
  endReviewCall,
  subscribeToBatchReviewCall,
} from '../services/reviewCallService.js';

const ReviewCallContext = createContext(null);

/**
 * Global Review Call Provider maintaining active LiveKit WebRTC sessions
 * across workspace routing (Review Workspace <-> Batch Whiteboard),
 * saved whiteboard switches, and floating Picture-in-Picture window operations.
 */
export function ReviewCallProvider({ children }) {
  const [activeBatch, setActiveBatch] = useState(null); // { id, name }
  const [activeCall, setActiveCall] = useState(null);
  const [isCallOpen, setIsCallOpen] = useState(false);
  const [callMode, setCallMode] = useState('floating'); // 'floating' | 'modal' | 'minimized'

  // Subscribe to active review call updates if a batch is active
  useEffect(() => {
    if (!activeBatch?.id) return;

    let disposed = false;

    // Check active call
    getActiveReviewCall(activeBatch.id).then((call) => {
      if (!disposed && call) {
        setActiveCall(call);
      }
    });

    const unsubscribe = subscribeToBatchReviewCall(activeBatch.id, (call) => {
      if (!disposed) {
        setActiveCall(call);
        if (!call) {
          // If call ended remotely
          setIsCallOpen(false);
          setCallMode('floating');
        }
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [activeBatch?.id]);

  const openReviewCall = useCallback(async ({ batchId, batchName, float = true }) => {
    if (!batchId) return;
    setActiveBatch({ id: batchId, name: batchName || 'Batch Review' });

    try {
      const call = await startReviewCall(batchId);
      setActiveCall(call);
    } catch (err) {
      console.warn('[ReviewCallContext] Call start notice:', err.message);
    }

    setIsCallOpen(true);
    if (float !== false) {
      setCallMode('floating');
    }
  }, []);

  const closeReviewCall = useCallback(() => {
    setIsCallOpen(false);
    setCallMode('floating');
    setActiveBatch(null);
    setActiveCall(null);
  }, []);

  const handleCallEnded = useCallback(async () => {
    if (activeCall?.id) {
      await endReviewCall(activeCall.id);
    }
    closeReviewCall();
  }, [activeCall, closeReviewCall]);

  const value = {
    isCallOpen,
    activeBatch,
    activeCall,
    callMode,
    setCallMode,
    openReviewCall,
    closeReviewCall,
  };

  return (
    <ReviewCallContext.Provider value={value}>
      {children}
      {isCallOpen && activeBatch ? (
        <ReviewCallModal
          isOpen={isCallOpen}
          batchId={activeBatch.id}
          batchName={activeBatch.name}
          activeCallId={activeCall?.id}
          activeCall={activeCall}
          mode={callMode}
          onModeChange={setCallMode}
          onClose={closeReviewCall}
          onCallEnded={handleCallEnded}
        />
      ) : null}
    </ReviewCallContext.Provider>
  );
}

export function useReviewCall() {
  const ctx = useContext(ReviewCallContext);
  if (!ctx) {
    return {
      isCallOpen: false,
      activeBatch: null,
      activeCall: null,
      callMode: 'modal',
      setCallMode: () => {},
      openReviewCall: () => {},
      closeReviewCall: () => {},
    };
  }
  return ctx;
}
