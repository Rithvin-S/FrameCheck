import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AppearanceToggle } from '../components/AppearanceToggle.jsx';
import { NotificationBell } from '../components/NotificationBell.jsx';
import { WhiteboardBoundaryControls } from '../components/WhiteboardBoundaryControls.jsx';
import { WhiteboardCanvas } from '../components/WhiteboardCanvas.jsx';
import { WhiteboardToolbar } from '../components/WhiteboardToolbar.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useReviewCall } from '../context/ReviewCallContext.jsx';
import { getReviewerColor } from '../services/annotationState.js';
import { getBatchById } from '../services/batchService.js';
import { ROLES } from '../services/profileService.js';
import { exportWhiteboardToPdf } from '../services/whiteboardPdfExportService.js';
import {
  createBatchWhiteboard,
  createWhiteboardElement,
  deleteBatchWhiteboard,
  deleteWhiteboardElement,
  listBatchWhiteboardElements,
  listBatchWhiteboards,
  subscribeToBatchWhiteboardRealtime,
  updateBatchWhiteboard,
  updateWhiteboardElement,
} from '../services/whiteboardService.js';
import {
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  DEFAULT_DOCUMENT_BOUNDARY,
  DEFAULT_SHAPE_COLOR,
  DEFAULT_STICKY_COLOR,
  WHITEBOARD_TOOL_MODES,
  countElementsOutsideBoundary,
  getWhiteboardElementsBoundingBox,
} from '../services/whiteboardState.js';
import './BatchWhiteboardPage.css';

/**
 * Enhanced Miro/Figma-inspired Collaborative Batch Whiteboard & Flowchart Editor.
 * Supports:
 * 1. Multiple Saved Whiteboards per batch with customizable canvas dimensions.
 * 2. Independent Reviewer workspace board navigation with batch-level realtime sync.
 * 3. Flowchart diagramming tools, 7 flowchart shapes with inner text, 5 connector tools with port snapping.
 * 4. Draggable and floating Review Call integration with uninterrupted LiveKit audio/video.
 * 5. Undo/Redo history, element duplication, and z-index ordering.
 */
export function BatchWhiteboardPage() {
  const { batchId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const targetElementId = searchParams.get('element');
  const targetBoardId = searchParams.get('board');

  const { user, profile, loading: authLoading } = useAuth();
  const { openReviewCall, activeCall, isCallOpen } = useReviewCall();

  const currentUserId = user?.id ?? null;
  const canReview = Boolean(
    currentUserId &&
    (profile?.role === ROLES.REVIEWER || profile?.role === ROLES.ADMIN)
  );
  const isReadOnlyMode = !canReview;
  const creatorNameFallback =
    profile?.display_name || user?.email || 'Reviewer';

  // Batch & Saved Whiteboards state
  const [batch, setBatch] = useState(null);
  const [whiteboards, setWhiteboards] = useState([]);
  const [activeWhiteboardId, setActiveWhiteboardId] = useState(targetBoardId || null);
  const [boardSwitcherOpen, setBoardSwitcherOpen] = useState(false);

  // Sizing & PDF Export State
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportingBoardId, setExportingBoardId] = useState(null);

  // Visual Document Boundary Sizing State
  const [isBoundarySizingMode, setIsBoundarySizingMode] = useState(false);
  const [documentBoundary, setDocumentBoundary] = useState(() => ({
    ...DEFAULT_DOCUMENT_BOUNDARY,
  }));
  const boundaryBackupRef = useRef(null);

  // New Board & Rename Modals
  const [isNewBoardModalOpen, setIsNewBoardModalOpen] = useState(false);
  const [newBoardName, setNewBoardName] = useState('');

  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const [renameInput, setRenameInput] = useState('');

  // Canvas elements and state
  const [elements, setElements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [elementsLoading, setElementsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [realtimeNotice, setRealtimeNotice] = useState('');

  const [activeTool, setActiveTool] = useState(WHITEBOARD_TOOL_MODES.SELECT);
  const [activeColor, setActiveColor] = useState(DEFAULT_SHAPE_COLOR);
  const [selectedElementId, setSelectedElementId] = useState(null);

  // Undo / Redo history stacks
  const historyStackRef = useRef([]);
  const futureStackRef = useRef([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  // Zoom and pan
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 100, y: 100 });

  // Presence and live collaboration
  const [activeCollaborators, setActiveCollaborators] = useState([]);
  const [remoteCursors, setRemoteCursors] = useState({});

  const localSessionIdRef = useRef(
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2)
  );
  const realtimeSubRef = useRef(null);

  const userColor = useMemo(
    () => getReviewerColor(currentUserId || creatorNameFallback),
    [currentUserId, creatorNameFallback]
  );

  // Active Whiteboard object
  const activeWhiteboard = useMemo(() => {
    if (!whiteboards || whiteboards.length === 0) return null;
    return (
      whiteboards.find((b) => b.id === activeWhiteboardId) ||
      whiteboards[0]
    );
  }, [whiteboards, activeWhiteboardId]);

  const canvasWidth = activeWhiteboard?.width || DEFAULT_CANVAS_WIDTH;
  const canvasHeight = activeWhiteboard?.height || DEFAULT_CANVAS_HEIGHT;

  // Load saved boundary from localStorage whenever active board changes, or auto-fit content
  useEffect(() => {
    if (!activeWhiteboardId || !batchId) return;
    const storageKey = `fc_wb_boundary_${batchId}_${activeWhiteboardId}`;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.width === 'number' && typeof parsed.height === 'number') {
          setDocumentBoundary({
            x: Number(parsed.x) || 0,
            y: Number(parsed.y) || 0,
            width: Number(parsed.width) || DEFAULT_CANVAS_WIDTH,
            height: Number(parsed.height) || DEFAULT_CANVAS_HEIGHT,
            preset: parsed.preset || 'Custom',
          });
          return;
        }
      }
    } catch (err) {
      console.warn('Failed to parse cached whiteboard boundary:', err);
    }

    // Default: auto-frame around existing content if available
    if (elements && elements.length > 0) {
      const bbox = getWhiteboardElementsBoundingBox(elements);
      if (bbox) {
        const pad = 100;
        setDocumentBoundary({
          x: Math.round(Math.max(0, bbox.minX - pad)),
          y: Math.round(Math.max(0, bbox.minY - pad)),
          width: Math.round(Math.max(600, bbox.width + pad * 2)),
          height: Math.round(Math.max(400, bbox.height + pad * 2)),
          preset: 'Custom',
        });
        return;
      }
    }

    if (activeWhiteboard) {
      setDocumentBoundary({
        x: 0,
        y: 0,
        width: activeWhiteboard.width || DEFAULT_CANVAS_WIDTH,
        height: activeWhiteboard.height || DEFAULT_CANVAS_HEIGHT,
        preset: 'Custom',
      });
    }
  }, [activeWhiteboardId, batchId, activeWhiteboard?.width, activeWhiteboard?.height, elements]);

  const saveBoundaryToStorage = useCallback(
    (newBoundary) => {
      if (!activeWhiteboardId || !batchId) return;
      try {
        const storageKey = `fc_wb_boundary_${batchId}_${activeWhiteboardId}`;
        localStorage.setItem(storageKey, JSON.stringify(newBoundary));
      } catch (err) {
        console.warn('Failed to save boundary to localStorage:', err);
      }
    },
    [batchId, activeWhiteboardId]
  );

  // Tool selection handler
  const handleSelectTool = useCallback(
    (tool) => {
      if (tool === WHITEBOARD_TOOL_MODES.CROP) {
        if (!isBoundarySizingMode) {
          boundaryBackupRef.current = { ...documentBoundary };
          setIsBoundarySizingMode(true);
        }
        setActiveTool(WHITEBOARD_TOOL_MODES.CROP);
        setSelectedElementId(null);
      } else {
        if (isBoundarySizingMode) {
          saveBoundaryToStorage(documentBoundary);
          setIsBoundarySizingMode(false);
        }
        setActiveTool(tool);
      }
    },
    [isBoundarySizingMode, documentBoundary, saveBoundaryToStorage]
  );

  // Cancel Crop adjustments
  const handleCancelBoundary = useCallback(() => {
    if (boundaryBackupRef.current) {
      setDocumentBoundary(boundaryBackupRef.current);
    }
    setIsBoundarySizingMode(false);
    setActiveTool(WHITEBOARD_TOOL_MODES.SELECT);
  }, []);

  // Confirm Crop (sync to database & localStorage)
  const handleApplyBoundary = useCallback(async () => {
    setIsBoundarySizingMode(false);
    setActiveTool(WHITEBOARD_TOOL_MODES.SELECT);
    saveBoundaryToStorage(documentBoundary);

    if (canReview && activeWhiteboardId) {
      try {
        const roundedW = Math.round(documentBoundary.width);
        const roundedH = Math.round(documentBoundary.height);
        const updated = await updateBatchWhiteboard(activeWhiteboardId, {
          width: roundedW,
          height: roundedH,
        });
        setWhiteboards((prev) =>
          prev.map((b) =>
            b.id === activeWhiteboardId
              ? { ...b, width: updated.width, height: updated.height }
              : b
          )
        );
        setRealtimeNotice('Confirmed document export area.');
        setTimeout(() => setRealtimeNotice(''), 3000);
      } catch (err) {
        console.error('Failed to sync boundary to whiteboard:', err);
      }
    }
  }, [canReview, activeWhiteboardId, documentBoundary, saveBoundaryToStorage]);

  // Open / Toggle Visual Crop Mode
  const handleToggleBoundaryMode = useCallback(() => {
    if (isBoundarySizingMode) {
      handleApplyBoundary();
    } else {
      boundaryBackupRef.current = { ...documentBoundary };
      setIsBoundarySizingMode(true);
      setActiveTool(WHITEBOARD_TOOL_MODES.CROP);
      setSelectedElementId(null);
    }
  }, [isBoundarySizingMode, handleApplyBoundary, documentBoundary]);

  // Fit Boundary to Flowchart Content
  const handleFitBoundaryToContent = useCallback(() => {
    if (!elements || elements.length === 0) return;
    const bbox = getWhiteboardElementsBoundingBox(elements);
    if (!bbox) return;

    const padding = 100;
    const nextX = Math.round(Math.max(0, bbox.minX - padding));
    const nextY = Math.round(Math.max(0, bbox.minY - padding));
    const nextW = Math.round(Math.max(600, bbox.width + padding * 2));
    const nextH = Math.round(Math.max(400, bbox.height + padding * 2));

    setDocumentBoundary((prev) => {
      const next = {
        ...prev,
        x: nextX,
        y: nextY,
        width: nextW,
        height: nextH,
        preset: 'Custom',
      };
      saveBoundaryToStorage(next);
      return next;
    });

    setRealtimeNotice('Fitted crop area to flowchart content.');
    setTimeout(() => setRealtimeNotice(''), 3000);
  }, [elements, saveBoundaryToStorage]);

  // Reset Boundary
  const handleResetBoundary = useCallback(() => {
    if (elements && elements.length > 0) {
      const bbox = getWhiteboardElementsBoundingBox(elements);
      if (bbox) {
        const padding = 100;
        const next = {
          x: Math.round(Math.max(0, bbox.minX - padding)),
          y: Math.round(Math.max(0, bbox.minY - padding)),
          width: Math.round(Math.max(600, bbox.width + padding * 2)),
          height: Math.round(Math.max(400, bbox.height + padding * 2)),
          preset: 'Custom',
        };
        setDocumentBoundary(next);
        saveBoundaryToStorage(next);
        return;
      }
    }
    const next = {
      x: 0,
      y: 0,
      width: activeWhiteboard?.width || DEFAULT_CANVAS_WIDTH,
      height: activeWhiteboard?.height || DEFAULT_CANVAS_HEIGHT,
      preset: 'Custom',
    };
    setDocumentBoundary(next);
    saveBoundaryToStorage(next);
  }, [elements, activeWhiteboard, saveBoundaryToStorage]);

  // Update boundary while dragging handles or move bar
  const handleUpdateBoundary = useCallback(
    (newBounds) => {
      setDocumentBoundary(newBounds);
      saveBoundaryToStorage(newBounds);
    },
    [saveBoundaryToStorage]
  );

  // Count elements outside boundary
  const elementsOutsideCount = useMemo(() => {
    return countElementsOutsideBoundary(elements, documentBoundary);
  }, [elements, documentBoundary]);

  // Escape key cancels visual boundary sizing
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isBoundarySizingMode) {
        handleCancelBoundary();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isBoundarySizingMode, handleCancelBoundary]);

  // Record a history snapshot before modifying elements
  const pushHistorySnapshot = useCallback((prevElements) => {
    historyStackRef.current.push([...prevElements]);
    if (historyStackRef.current.length > 30) {
      historyStackRef.current.shift();
    }
    futureStackRef.current = [];
    setCanUndo(true);
    setCanRedo(false);
  }, []);

  // 1. Initial Load: Load Batch and Saved Whiteboards list
  useEffect(() => {
    let disposed = false;

    async function loadBatchAndBoards() {
      setLoading(true);
      setErrorMessage('');
      try {
        const [batchRow, boards] = await Promise.all([
          getBatchById(batchId),
          listBatchWhiteboards(batchId),
        ]);

        if (disposed) return;

        if (!batchRow) {
          setBatch(null);
          setErrorMessage('Batch not found or you do not have permission to access it.');
          return;
        }

        setBatch(batchRow);
        setWhiteboards(boards);

        // Select initial board: query param, or first board, or default
        const initialBoard =
          (targetBoardId && boards.find((b) => b.id === targetBoardId)) ||
          boards[0];

        if (initialBoard) {
          setActiveWhiteboardId(initialBoard.id);
        }
      } catch (err) {
        if (!disposed) {
          setErrorMessage(err?.message || 'Unable to load whiteboard workspace.');
        }
      } finally {
        if (!disposed) {
          setLoading(false);
        }
      }
    }

    loadBatchAndBoards();

    return () => {
      disposed = true;
    };
  }, [batchId, targetBoardId]);

  // 2. Load Elements whenever activeWhiteboardId changes
  useEffect(() => {
    if (!batchId || !activeWhiteboardId) return;

    let disposed = false;

    async function loadElements() {
      setElementsLoading(true);
      try {
        const boardElements = await listBatchWhiteboardElements(batchId, activeWhiteboardId);
        if (disposed) return;
        setElements(boardElements);

        // Center canvas on board or elements
        if (boardElements.length > 0) {
          const bbox = getWhiteboardElementsBoundingBox(boardElements);
          if (bbox && typeof window !== 'undefined') {
            const viewportW = window.innerWidth;
            const viewportH = window.innerHeight;
            setPan({
              x: viewportW / 2 - bbox.centerX,
              y: viewportH / 2 - bbox.centerY,
            });
          }
        } else if (typeof window !== 'undefined') {
          // Center clean artboard
          const viewportW = window.innerWidth;
          const viewportH = window.innerHeight;
          setPan({
            x: Math.max(viewportW / 2 - canvasWidth / 2, 40),
            y: Math.max(viewportH / 2 - canvasHeight / 2, 40),
          });
        }
      } catch (err) {
        if (!disposed) {
          console.error('[Whiteboard] Failed to load board elements:', err);
        }
      } finally {
        if (!disposed) {
          setElementsLoading(false);
        }
      }
    }

    loadElements();

    return () => {
      disposed = true;
    };
  }, [batchId, activeWhiteboardId, canvasWidth, canvasHeight]);

  // Focus and center element if requested via URL search param ?element=<elementId>
  useEffect(() => {
    if (!targetElementId || elements.length === 0) return;
    const target = elements.find((el) => el.id === targetElementId);
    if (target) {
      setSelectedElementId(target.id);
      const elW = target.width || 180;
      const elH = target.height || 140;
      const targetCenterX = target.x + elW / 2;
      const targetCenterY = target.y + elH / 2;
      const viewportW = window.innerWidth || 1200;
      const viewportH = window.innerHeight || 800;
      setPan({
        x: viewportW / 2 - targetCenterX * zoom,
        y: viewportH / 2 - targetCenterY * zoom,
      });
    }
  }, [targetElementId, elements, zoom]);

  // 3. Realtime Subscription scoped by active whiteboard
  useEffect(() => {
    if (!batchId || !batch || !activeWhiteboardId) return;

    let disposed = false;

    const presenceUser = canReview
      ? {
        user_id: currentUserId,
        sessionId: localSessionIdRef.current,
        display_name: creatorNameFallback,
        role: profile?.role,
        color: userColor,
      }
      : null;

    const unsubscribe = subscribeToBatchWhiteboardRealtime({
      batchId,
      whiteboardId: activeWhiteboardId,
      presenceUser,
      onPresenceSync: (collaborators) => {
        if (!disposed) {
          setActiveCollaborators(collaborators);
        }
      },
      onElementUpsert: (upsertedElement) => {
        if (disposed || !upsertedElement) return;
        setElements((prev) => {
          const index = prev.findIndex((el) => el.id === upsertedElement.id);
          if (index >= 0) {
            const next = [...prev];
            next[index] = { ...prev[index], ...upsertedElement };
            return next;
          }
          const tempIndex = prev.findIndex(
            (el) =>
              typeof el.id === 'string' &&
              el.id.startsWith('temp-') &&
              el.createdBy === upsertedElement.createdBy &&
              el.type === upsertedElement.type
          );
          if (tempIndex >= 0) {
            const next = [...prev];
            next[tempIndex] = upsertedElement;
            return next;
          }
          return [...prev, upsertedElement];
        });
      },
      onElementDelete: (deletedElementId) => {
        if (disposed || !deletedElementId) return;
        setElements((prev) => prev.filter((el) => el.id !== deletedElementId));
        setSelectedElementId((prevId) =>
          prevId === deletedElementId ? null : prevId
        );
      },
      onWhiteboardChange: (changedBoard) => {
        if (disposed || !changedBoard) return;
        setWhiteboards((prev) => {
          const idx = prev.findIndex((b) => b.id === changedBoard.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = changedBoard;
            return next;
          }
          return [...prev, changedBoard];
        });
      },
      onCursorBroadcast: (payload) => {
        if (disposed || !payload || !payload.userId) return;
        if (
          payload.userId === currentUserId &&
          payload.sessionId === localSessionIdRef.current
        ) {
          return;
        }
        setRemoteCursors((prev) => ({
          ...prev,
          [payload.sessionId || payload.userId]: {
            userId: payload.userId,
            sessionId: payload.sessionId,
            displayName: payload.displayName || 'Reviewer',
            color: payload.color || getReviewerColor(payload.userId || payload.displayName),
            x: payload.x,
            y: payload.y,
            timestamp: Date.now(),
          },
        }));
      },
      onCursorLeave: (payload) => {
        if (disposed || !payload) return;
        const key = payload.sessionId || payload.userId;
        if (!key) return;
        setRemoteCursors((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      },
      onStatusChange: (status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          setRealtimeNotice('');
        } else if (
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT' ||
          status === 'CLOSED'
        ) {
          setRealtimeNotice(
            'Live whiteboard connection interrupted. Attempting to reconnect…'
          );
        }
      },
    });

    realtimeSubRef.current = unsubscribe;

    return () => {
      disposed = true;
      realtimeSubRef.current = null;
      unsubscribe();
    };
  }, [batchId, batch, activeWhiteboardId, canReview, currentUserId, creatorNameFallback, profile?.role, userColor]);

  // Purge idle cursors
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setRemoteCursors((prev) => {
        let changed = false;
        const next = {};
        for (const [key, cursor] of Object.entries(prev)) {
          if (now - cursor.timestamp < 4500) {
            next[key] = cursor;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  // Board Switching Handler (Independent Reviewer Navigation)
  const handleSelectBoard = useCallback(
    (boardId) => {
      setActiveWhiteboardId(boardId);
      setSelectedElementId(null);
      setBoardSwitcherOpen(false);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('board', boardId);
        return next;
      });
    },
    [setSearchParams]
  );

  // Create New Saved Whiteboard
  const handleCreateNewBoard = async (e) => {
    e?.preventDefault();
    if (!canReview || !currentUserId) return;

    try {
      const name = newBoardName.trim() || `Whiteboard ${whiteboards.length + 1}`;
      // Open on infinite canvas with default dimensions that can be configured anytime
      const width = DEFAULT_CANVAS_WIDTH;
      const height = DEFAULT_CANVAS_HEIGHT;

      const created = await createBatchWhiteboard({
        batchId,
        name,
        width,
        height,
        createdBy: currentUserId,
      });

      setWhiteboards((prev) => [...prev, created]);
      handleSelectBoard(created.id);
      setIsNewBoardModalOpen(false);
      setNewBoardName('');
    } catch (err) {
      console.error('Failed to create whiteboard:', err);
    }
  };

  // Download PDF for the currently active whiteboard
  const handleDownloadCurrentPdf = async (options = {}) => {
    if (!activeWhiteboard) return;

    // Check if elements are outside the selected boundary and warn the reviewer before export
    if (elementsOutsideCount > 0 && !options.confirmed) {
      const proceed = window.confirm(
        `Notice: ${elementsOutsideCount} flowchart element(s) extend outside the current export boundary and will not appear in the PDF.\n\nClick "OK" to export the current boundary area anyway, or click "Cancel" to adjust the boundary or click "Fit to Content".`
      );
      if (!proceed) return;
    }

    setIsExportingPdf(true);
    try {
      await exportWhiteboardToPdf({
        whiteboard: activeWhiteboard,
        elements,
        batchName: batch?.name || 'Batch',
        targetWidth: options.targetWidth || documentBoundary?.width || canvasWidth,
        targetHeight: options.targetHeight || documentBoundary?.height || canvasHeight,
        targetX: options.targetX !== undefined ? options.targetX : (documentBoundary?.x || 0),
        targetY: options.targetY !== undefined ? options.targetY : (documentBoundary?.y || 0),
        scaleToFit: options.scaleToFit !== undefined ? options.scaleToFit : false,
      });
      setRealtimeNotice(`Downloaded PDF for "${activeWhiteboard.name}".`);
      setTimeout(() => setRealtimeNotice(''), 4000);
    } catch (err) {
      console.error('Failed to export PDF:', err);
      alert(`Could not export PDF: ${err.message || err}`);
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Download PDF for ANY saved whiteboard (loads its elements if not currently active)
  const handleDownloadBoardPdf = async (board) => {
    if (!board) return;
    if (board.id === activeWhiteboardId) {
      return handleDownloadCurrentPdf();
    }

    setExportingBoardId(board.id);
    try {
      const boardElements = await listBatchWhiteboardElements(batchId, board.id);
      await exportWhiteboardToPdf({
        whiteboard: board,
        elements: boardElements,
        batchName: batch?.name || 'Batch',
        targetWidth: board.width,
        targetHeight: board.height,
        scaleToFit: true,
      });
      setRealtimeNotice(`Downloaded PDF for "${board.name}".`);
      setTimeout(() => setRealtimeNotice(''), 4000);
    } catch (err) {
      console.error('Failed to export PDF for board:', err);
      alert(`Could not export PDF for "${board.name}": ${err.message || err}`);
    } finally {
      setExportingBoardId(null);
    }
  };

  // Rename Saved Whiteboard
  const handleRenameBoard = async (e) => {
    e?.preventDefault();
    if (!canReview || !activeWhiteboardId || !renameInput.trim()) return;

    try {
      const updated = await updateBatchWhiteboard(activeWhiteboardId, {
        name: renameInput.trim(),
      });
      setWhiteboards((prev) =>
        prev.map((b) => (b.id === activeWhiteboardId ? { ...b, name: updated.name } : b))
      );
      setIsRenameModalOpen(false);
    } catch (err) {
      console.error('Failed to rename whiteboard:', err);
    }
  };

  // Delete Saved Whiteboard
  const handleDeleteBoard = async (boardId) => {
    if (!canReview || whiteboards.length <= 1) {
      alert('Cannot delete the only whiteboard in this batch.');
      return;
    }

    const board = whiteboards.find((b) => b.id === boardId);
    const confirmed = window.confirm(
      `Are you sure you want to delete "${board?.name || 'this whiteboard'}"? All its elements will be removed.`
    );
    if (!confirmed) return;

    try {
      await deleteBatchWhiteboard(boardId);
      const remaining = whiteboards.filter((b) => b.id !== boardId);
      setWhiteboards(remaining);
      if (activeWhiteboardId === boardId) {
        handleSelectBoard(remaining[0].id);
      }
    } catch (err) {
      console.error('Failed to delete whiteboard:', err);
    }
  };

  // Whiteboard Element Mutations
  const handleCreateElement = useCallback(
    async (elementDraft) => {
      if (!canReview || !currentUserId) return;
      try {
        pushHistorySnapshot(elements);
        const optimisticId = `temp-${Date.now()}`;
        const optimisticElement = {
          ...elementDraft,
          id: optimisticId,
          batchId,
          whiteboardId: activeWhiteboardId,
          createdBy: currentUserId,
          creatorName: creatorNameFallback,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          zIndex: elements.length,
        };

        setElements((prev) => [...prev, optimisticElement]);
        setSelectedElementId(optimisticId);

        const saved = await createWhiteboardElement({
          ...elementDraft,
          batchId,
          whiteboardId: activeWhiteboardId,
          createdBy: currentUserId,
          creatorNameFallback,
          zIndex: elements.length,
        });

        setElements((prev) => {
          const alreadyAdded = prev.some((el) => el.id === saved.id);
          if (alreadyAdded) {
            return prev.filter((el) => el.id !== optimisticId);
          }
          return prev.map((el) => (el.id === optimisticId ? saved : el));
        });
        setSelectedElementId(saved.id);
      } catch (err) {
        console.error('Failed to create whiteboard element:', err);
      }
    },
    [activeWhiteboardId, batchId, canReview, creatorNameFallback, currentUserId, elements, pushHistorySnapshot]
  );

  const handleUpdateElement = useCallback(
    async (elementId, updates) => {
      if (!canReview || !elementId) return;

      pushHistorySnapshot(elements);

      // Optimistic update
      setElements((prev) =>
        prev.map((el) => (el.id === elementId ? { ...el, ...updates } : el))
      );

      if (typeof elementId === 'string' && elementId.startsWith('temp-')) {
        return;
      }

      try {
        await updateWhiteboardElement(elementId, updates, creatorNameFallback);
      } catch (err) {
        console.error('Failed to update whiteboard element:', err);
      }
    },
    [canReview, creatorNameFallback, elements, pushHistorySnapshot]
  );

  const handleDeleteElement = useCallback(
    async (elementId) => {
      if (!canReview || !elementId) return;

      pushHistorySnapshot(elements);

      setElements((prev) => prev.filter((el) => el.id !== elementId));
      if (selectedElementId === elementId) {
        setSelectedElementId(null);
      }

      if (typeof elementId === 'string' && elementId.startsWith('temp-')) {
        return;
      }

      try {
        await deleteWhiteboardElement(elementId);
      } catch (err) {
        console.error('Failed to delete whiteboard element:', err);
      }
    },
    [canReview, elements, pushHistorySnapshot, selectedElementId]
  );

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedElementId) return;
    const item = elements.find((el) => el.id === selectedElementId);
    if (!item) return;

    const copy = {
      ...item,
      x: item.x + 24,
      y: item.y + 24,
    };
    delete copy.id;
    delete copy.createdAt;
    delete copy.updatedAt;

    handleCreateElement(copy);
  }, [elements, handleCreateElement, selectedElementId]);

  const handleBringForward = useCallback(() => {
    if (!selectedElementId) return;
    const maxZ = Math.max(...elements.map((el) => el.zIndex || 0), 0);
    handleUpdateElement(selectedElementId, { zIndex: maxZ + 1 });
  }, [elements, handleUpdateElement, selectedElementId]);

  const handleSendBackward = useCallback(() => {
    if (!selectedElementId) return;
    const minZ = Math.min(...elements.map((el) => el.zIndex || 0), 0);
    handleUpdateElement(selectedElementId, { zIndex: Math.max(minZ - 1, 0) });
  }, [elements, handleUpdateElement, selectedElementId]);

  // Undo / Redo handlers
  const handleUndo = useCallback(() => {
    if (historyStackRef.current.length === 0) return;
    const prevSnapshot = historyStackRef.current.pop();
    futureStackRef.current.push([...elements]);
    setElements(prevSnapshot);
    setCanUndo(historyStackRef.current.length > 0);
    setCanRedo(true);
  }, [elements]);

  const handleRedo = useCallback(() => {
    if (futureStackRef.current.length === 0) return;
    const nextSnapshot = futureStackRef.current.pop();
    historyStackRef.current.push([...elements]);
    setElements(nextSnapshot);
    setCanUndo(true);
    setCanRedo(futureStackRef.current.length > 0);
  }, [elements]);

  // Keyboard shortcut listener
  useEffect(() => {
    if (isReadOnlyMode) return;

    const handleKeyDown = (e) => {
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }

      if (e.key === ']' && selectedElementId) {
        handleBringForward();
        return;
      }

      if (e.key === '[' && selectedElementId) {
        handleSendBackward();
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'v':
          setActiveTool(WHITEBOARD_TOOL_MODES.SELECT);
          break;
        case 'h':
          setActiveTool(WHITEBOARD_TOOL_MODES.PAN);
          break;
        case 's':
          setActiveTool(WHITEBOARD_TOOL_MODES.STICKY);
          break;
        case 't':
          setActiveTool(WHITEBOARD_TOOL_MODES.TEXT);
          break;
        case 'r':
          setActiveTool(WHITEBOARD_TOOL_MODES.RECTANGLE);
          break;
        case 'o':
          setActiveTool(WHITEBOARD_TOOL_MODES.CIRCLE);
          break;
        case 'a':
          setActiveTool(WHITEBOARD_TOOL_MODES.ARROW);
          break;
        case 'p':
          setActiveTool(WHITEBOARD_TOOL_MODES.PENCIL);
          break;
        case 'c':
          handleToggleBoundaryMode();
          break;
        case 'delete':
        case 'backspace':
          if (selectedElementId) {
            handleDeleteElement(selectedElementId);
          }
          break;
        case 'escape':
          setSelectedElementId(null);
          setBoardSwitcherOpen(false);
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    handleBringForward,
    handleDeleteElement,
    handleDuplicateSelected,
    handleRedo,
    handleSendBackward,
    handleToggleBoundaryMode,
    handleUndo,
    isReadOnlyMode,
    selectedElementId,
  ]);

  // Cursors
  const handleCursorMove = useCallback(
    ({ x, y }) => {
      if (!canReview || !realtimeSubRef.current) return;
      realtimeSubRef.current.sendCursor({
        userId: currentUserId,
        sessionId: localSessionIdRef.current,
        displayName: creatorNameFallback,
        color: userColor,
        x,
        y,
      });
    },
    [canReview, creatorNameFallback, currentUserId, userColor]
  );

  const handleCursorLeave = useCallback(() => {
    if (!canReview || !realtimeSubRef.current) return;
    realtimeSubRef.current.sendCursorLeave({
      userId: currentUserId,
      sessionId: localSessionIdRef.current,
    });
  }, [canReview, currentUserId]);

  // Zoom controls
  const handleZoomIn = () => setZoom((z) => Math.min(z * 1.25, 3.5));
  const handleZoomOut = () => setZoom((z) => Math.max(z * 0.8, 0.1));
  const handleResetZoom = () => {
    setZoom(1);
    setPan({ x: 100, y: 100 });
  };
  const handleFitElements = () => {
    if (elements.length === 0) {
      handleResetZoom();
      return;
    }
    const bbox = getWhiteboardElementsBoundingBox(elements);
    if (!bbox || typeof window === 'undefined') return;

    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const padding = 120;
    const scaleX = (viewportW - padding * 2) / Math.max(bbox.width, 100);
    const scaleY = (viewportH - padding * 2) / Math.max(bbox.height, 100);
    const nextZoom = Math.min(Math.max(Math.min(scaleX, scaleY), 0.15), 1.5);

    setZoom(nextZoom);
    setPan({
      x: viewportW / 2 - bbox.centerX * nextZoom,
      y: viewportH / 2 - bbox.centerY * nextZoom,
    });
  };

  const selectedElement = useMemo(
    () => elements.find((el) => el.id === selectedElementId) || null,
    [elements, selectedElementId]
  );

  if (loading || authLoading) {
    return (
      <div className="fc-whiteboard-page">
        <header className="fc-whiteboard-header">
          <div className="fc-wb-header-left">
            <Link to="/dashboard" className="fc-brand">
              <span className="fc-brand-name">FrameCheck</span>
            </Link>
          </div>
        </header>
        <main className="fc-whiteboard-state-container" aria-busy="true">
          <div className="fc-spinner-row">
            <span className="fc-spinner" aria-hidden="true" />
            <span>Loading collaborative whiteboard…</span>
          </div>
        </main>
      </div>
    );
  }

  if (errorMessage || !batch) {
    return (
      <div className="fc-whiteboard-page">
        <header className="fc-whiteboard-header">
          <div className="fc-wb-header-left">
            <Link to="/dashboard" className="fc-brand">
              <span className="fc-brand-name">FrameCheck</span>
            </Link>
          </div>
        </header>
        <main className="fc-whiteboard-state-container">
          <div className="fc-alert fc-alert-error" role="alert">
            {errorMessage || 'Batch not found.'}
          </div>
          <div style={{ marginTop: '16px' }}>
            <Link to="/dashboard" className="fc-btn fc-btn-primary">
              Back to Batches
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="fc-whiteboard-page">
      {/* Top Application Header */}
      <header className="fc-whiteboard-header">
        <div className="fc-wb-header-left">
          <Link to="/dashboard" className="fc-brand" title="Dashboard">
            <span className="fc-brand-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <rect x="3" y="3" width="18" height="18" rx="4" stroke="currentColor" strokeWidth="2" />
                <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="2" />
              </svg>
            </span>
            <span className="fc-brand-name">FrameCheck</span>
          </Link>

          <span className="fc-wb-header-divider" aria-hidden="true" />

          <Link
            to={`/batches/${batch.id}/review`}
            className="fc-btn fc-btn-secondary fc-btn-sm"
          >
            ← Review Workspace
          </Link>

          <span className="fc-wb-header-divider" aria-hidden="true" />

          {/* Multiple Saved Whiteboards Dropdown Switcher */}
          <div className="fc-wb-switcher-container">
            <button
              type="button"
              className="fc-wb-board-switcher-btn"
              onClick={() => setBoardSwitcherOpen((prev) => !prev)}
              title="Switch or manage saved whiteboards"
              aria-label="Saved whiteboards menu"
            >
              <span className="fc-wb-board-icon">📋</span>
              <span className="fc-wb-board-name">{activeWhiteboard?.name || 'Whiteboard'}</span>
              <span className="fc-wb-dimensions-pill">
                {canvasWidth} × {canvasHeight}
              </span>
              <span className="fc-wb-switcher-caret">▾</span>
            </button>

            {boardSwitcherOpen && (
              <div className="fc-wb-board-dropdown" role="menu">
                <div className="fc-wb-dropdown-header">
                  <span>Saved Whiteboards ({whiteboards.length})</span>
                  {!isReadOnlyMode && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-primary fc-btn-xs"
                      onClick={() => {
                        setBoardSwitcherOpen(false);
                        setIsNewBoardModalOpen(true);
                      }}
                    >
                      + New Board
                    </button>
                  )}
                </div>

                <div className="fc-wb-boards-list">
                  {whiteboards.map((b) => (
                    <div
                      key={b.id}
                      className={`fc-wb-board-item ${b.id === activeWhiteboardId ? 'active' : ''}`}
                    >
                      <button
                        type="button"
                        className="fc-wb-board-item-main"
                        onClick={() => handleSelectBoard(b.id)}
                      >
                        <span className="fc-wb-board-item-title">{b.name}</span>
                        <span className="fc-wb-board-item-dim">
                          {b.width} × {b.height} px
                        </span>
                      </button>

                      <div className="fc-wb-board-item-actions">
                        {/* Download PDF for each saved board */}
                        <button
                          type="button"
                          className="fc-wb-action-icon-btn fc-wb-pdf-action-btn"
                          title={`Download PDF for ${b.name}`}
                          disabled={exportingBoardId === b.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadBoardPdf(b);
                          }}
                        >
                          {exportingBoardId === b.id ? '⏳' : '⬇ PDF'}
                        </button>

                        {!isReadOnlyMode && (
                          <>
                            <button
                              type="button"
                              className="fc-wb-action-icon-btn"
                              title="Rename board"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveWhiteboardId(b.id);
                                setRenameInput(b.name);
                                setIsRenameModalOpen(true);
                                setBoardSwitcherOpen(false);
                              }}
                            >
                              ✎
                            </button>
                            {whiteboards.length > 1 && (
                              <button
                                type="button"
                                className="fc-wb-action-icon-btn fc-danger-icon"
                                title="Delete board"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteBoard(b.id);
                                }}
                              >
                                🗑
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <span className="fc-wb-header-divider" aria-hidden="true" />

          {/* Visual Crop Document Area Button */}
          {canReview && (
            <button
              type="button"
              className={`fc-wb-header-action-btn fc-wb-crop-btn ${isBoundarySizingMode ? 'active' : ''}`}
              onClick={handleToggleBoundaryMode}
              title={
                isBoundarySizingMode
                  ? 'Exit Crop mode (Esc)'
                  : 'Crop document export area on canvas (C)'
              }
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 2v14a2 2 0 0 0 2 2h14" />
                <path d="M18 22V8a2 2 0 0 0-2-2H2" />
              </svg>
              <span className="fc-wb-btn-text">{isBoundarySizingMode ? 'Cropping…' : 'Crop Area'}</span>
            </button>
          )}

          {/* PDF Download Button */}
          <button
            type="button"
            className="fc-wb-header-action-btn fc-wb-pdf-btn"
            onClick={() => handleDownloadCurrentPdf()}
            disabled={isExportingPdf}
            title="Download this saved whiteboard as a PDF document"
          >
            <span className="fc-wb-btn-icon">{isExportingPdf ? '⏳' : '⬇'}</span>
            <span className="fc-wb-btn-text">{isExportingPdf ? 'Exporting PDF…' : 'Download PDF'}</span>
          </button>
        </div>

        <div className="fc-wb-header-right">
          {/* Review Call Header Button */}
          {canReview && (
            <button
              type="button"
              className={`fc-wb-call-header-btn ${activeCall ? 'is-call-active' : ''}`}
              onClick={() => openReviewCall({ batchId: batch.id, batchName: batch.name, float: true })}
              title={activeCall ? 'Join active Review Call' : 'Start Review Call'}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
              </svg>
              <span>{activeCall ? `Review Call (${activeCall.participantCount || 1})` : 'Review Call'}</span>
              {activeCall && <span className="fc-wb-call-pulse" />}
            </button>
          )}

          <AppearanceToggle />
          <NotificationBell />

          {activeCollaborators.length > 0 && (
            <div
              className="fc-wb-collaborators-bar"
              title={`Collaborating now: ${activeCollaborators.map((c) => c.displayName).join(', ')}`}
            >
              <span className="fc-presence-dot" aria-hidden="true" />
              <div className="fc-wb-collaborator-avatars">
                {activeCollaborators.map((collab) => {
                  const isSelf = collab.userId === currentUserId;
                  const initials = (collab.displayName || 'R').slice(0, 2).toUpperCase();
                  return (
                    <span
                      key={collab.userId}
                      className="fc-wb-collab-avatar"
                      style={{ backgroundColor: collab.color }}
                      title={`${collab.displayName}${isSelf ? ' (You)' : ''}`}
                    >
                      {initials}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Disconnection Warning Banner */}
      {realtimeNotice && (
        <div className="fc-realtime-banner" role="status">
          {realtimeNotice}
        </div>
      )}

      {/* Main Workspace Canvas */}
      <main className="fc-whiteboard-main">
        <WhiteboardCanvas
          elements={elements}
          activeTool={activeTool}
          onSelectTool={handleSelectTool}
          activeColor={activeColor}
          selectedElementId={selectedElementId}
          onSelectElement={setSelectedElementId}
          onCreateElement={handleCreateElement}
          onUpdateElement={handleUpdateElement}
          onDeleteElement={handleDeleteElement}
          onDuplicateElement={handleDuplicateSelected}
          currentUserId={currentUserId}
          readOnly={isReadOnlyMode}
          liveCursors={Object.values(remoteCursors)}
          onCursorMove={handleCursorMove}
          onCursorLeave={handleCursorLeave}
          zoom={zoom}
          setZoom={setZoom}
          pan={pan}
          setPan={setPan}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          boardName={activeWhiteboard?.name || 'Main Whiteboard'}
          boundary={documentBoundary}
          onUpdateBoundary={handleUpdateBoundary}
          isBoundarySizingMode={isBoundarySizingMode}
          onToggleBoundarySizingMode={setIsBoundarySizingMode}
        />

        {/* Floating Visual Crop Controls Bar */}
        {isBoundarySizingMode && (
          <WhiteboardBoundaryControls
            boundary={documentBoundary}
            onFitToContent={handleFitBoundaryToContent}
            onResetBoundary={handleResetBoundary}
            onApply={handleApplyBoundary}
            onCancel={handleCancelBoundary}
            onDownloadPdf={() => handleDownloadCurrentPdf()}
            isExportingPdf={isExportingPdf}
            elementsOutsideCount={elementsOutsideCount}
          />
        )}

        {/* Read-Only Notice for Uploaders */}
        {isReadOnlyMode && (
          <div className="fc-wb-readonly-banner" role="status">
            <span>Viewing Mode — Reviewers and Admins collaborate here to discuss and plan feedback.</span>
          </div>
        )}

        {/* Floating Element Toolbar & Property Inspector */}
        <WhiteboardToolbar
          activeTool={activeTool}
          onSelectTool={handleSelectTool}
          activeColor={activeColor}
          onSelectColor={setActiveColor}
          selectedElement={selectedElement}
          canEditSelected={!isReadOnlyMode}
          onUpdateElement={handleUpdateElement}
          onDeleteSelected={() => selectedElementId && handleDeleteElement(selectedElementId)}
          onDuplicateSelected={handleDuplicateSelected}
          onBringForward={handleBringForward}
          onSendBackward={handleSendBackward}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={handleUndo}
          onRedo={handleRedo}
          readOnly={isReadOnlyMode}
        />

        {/* Floating Zoom Controls */}
        <div className="fc-wb-zoom-controls">
          <button
            type="button"
            className="fc-wb-zoom-btn"
            onClick={handleZoomIn}
            title="Zoom In"
            aria-label="Zoom in"
          >
            +
          </button>
          <span className="fc-wb-zoom-label">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="fc-wb-zoom-btn"
            onClick={handleZoomOut}
            title="Zoom Out"
            aria-label="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            className="fc-wb-zoom-btn fc-wb-zoom-btn-text"
            onClick={handleFitElements}
            title="Fit to Content"
          >
            Fit
          </button>
          <button
            type="button"
            className="fc-wb-zoom-btn fc-wb-zoom-btn-text"
            onClick={handleResetZoom}
            title="Reset Zoom (100%)"
          >
            100%
          </button>
        </div>
      </main>

      {/* Modal: Create New Saved Whiteboard */}
      {isNewBoardModalOpen && (
        <div className="fc-wb-modal-overlay" role="dialog" aria-modal="true" aria-label="Create New Whiteboard">
          <div className="fc-wb-modal-card fc-wb-modal-sm">
            <div className="fc-wb-modal-header">
              <h3>Create New Saved Whiteboard</h3>
              <button
                type="button"
                className="fc-wb-modal-close"
                onClick={() => setIsNewBoardModalOpen(false)}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateNewBoard} className="fc-wb-modal-form">
              <div className="fc-form-field">
                <label htmlFor="fc-new-board-name">Whiteboard Name</label>
                <input
                  id="fc-new-board-name"
                  type="text"
                  className="fc-input"
                  placeholder="e.g. Authentication Flowchart"
                  value={newBoardName}
                  onChange={(e) => setNewBoardName(e.target.value)}
                  autoFocus
                  required
                />
              </div>

              <div className="fc-wb-new-board-hint">
                <p>
                  ✨ Opens on an infinite working canvas. You can draw freely in any direction and
                  choose final document dimensions at any time after finishing your flowchart.
                </p>
              </div>

              <div className="fc-wb-modal-actions">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary"
                  onClick={() => setIsNewBoardModalOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="fc-btn fc-btn-primary">
                  Create Whiteboard
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Rename Saved Whiteboard */}
      {isRenameModalOpen && (
        <div className="fc-wb-modal-overlay" role="dialog" aria-modal="true" aria-label="Rename Whiteboard">
          <div className="fc-wb-modal-card fc-wb-modal-sm">
            <div className="fc-wb-modal-header">
              <h3>Rename Whiteboard</h3>
              <button
                type="button"
                className="fc-wb-modal-close"
                onClick={() => setIsRenameModalOpen(false)}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleRenameBoard} className="fc-wb-modal-form">
              <div className="fc-form-field">
                <label htmlFor="fc-rename-input">New Name</label>
                <input
                  id="fc-rename-input"
                  type="text"
                  className="fc-input"
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  autoFocus
                  required
                />
              </div>

              <div className="fc-wb-modal-actions">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary"
                  onClick={() => setIsRenameModalOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="fc-btn fc-btn-primary">
                  Save Name
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
