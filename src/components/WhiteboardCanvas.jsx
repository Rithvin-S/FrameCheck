import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  DEFAULT_SHAPE_COLOR,
  DEFAULT_SHAPE_HEIGHT,
  DEFAULT_SHAPE_WIDTH,
  DEFAULT_STICKY_COLOR,
  DEFAULT_STICKY_HEIGHT,
  DEFAULT_STICKY_WIDTH,
  MIN_SHAPE_SIZE,
  MIN_STICKY_HEIGHT,
  MIN_STICKY_WIDTH,
  WHITEBOARD_TOOL_MODES,
  calculateConnectorCoordinates,
  calculateCurvedPath,
  calculateElbowPath,
  calculateWhiteboardArrowhead,
  getElementPorts,
  getNearestElementPort,
  pointsToSmoothSvgPath,
  screenToWorld,
} from '../services/whiteboardState.js';
import './WhiteboardCanvas.css';

/**
 * Collaborative Flowchart Canvas with Artboard Boundaries,
 * 7 Flowchart Shapes with inner text, 5 Connector tools with dynamic port tracking,
 * multiline text, sticky notes, freehand drawing, live collaborator cursors,
 * pan, zoom, and history undo/redo.
 */
export function WhiteboardCanvas({
  elements = [],
  activeTool = WHITEBOARD_TOOL_MODES.SELECT,
  onSelectTool,
  activeColor = DEFAULT_SHAPE_COLOR,
  selectedElementId = null,
  onSelectElement,
  onCreateElement,
  onUpdateElement,
  onDeleteElement,
  onDuplicateElement,
  currentUserId,
  readOnly = false,
  liveCursors = [],
  onCursorMove,
  onCursorLeave,
  zoom = 1,
  setZoom,
  pan = { x: 100, y: 100 },
  setPan,
  canvasWidth = DEFAULT_CANVAS_WIDTH,
  canvasHeight = DEFAULT_CANVAS_HEIGHT,
  boardName = 'Main Whiteboard',
  onOpenDimensionsModal,
  boundary = null,
  onUpdateBoundary,
  isBoundarySizingMode = false,
  onToggleBoundarySizingMode,
}) {
  const containerRef = useRef(null);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [activeGesture, setActiveGesture] = useState(null);
  const [editingTextElementId, setEditingTextElementId] = useState(null);
  const [hoveredPort, setHoveredPort] = useState(null); // { elementId, port: 'top'|'right'|'bottom'|'left', x, y }
  const lastCursorSentRef = useRef(0);
  const lastClickRef = useRef({ id: null, time: 0 });

  // Map elements by ID for instant O(1) port and coordinate lookups
  const elementsMap = useMemo(() => {
    const map = new Map();
    elements.forEach((el) => {
      if (el?.id) map.set(el.id, el);
    });
    return map;
  }, [elements]);

  // Spacebar panning hotkey
  useEffect(() => {
    const handleKeyDown = (e) => {
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        setIsSpacePressed(true);
      }
    };

    const handleKeyUp = (e) => {
      if (e.code === 'Space') {
        setIsSpacePressed(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  const selectedElement = useMemo(
    () => elements.find((el) => el.id === selectedElementId) || null,
    [elements, selectedElementId]
  );

  const canEditSelected = Boolean(
    !readOnly &&
      currentUserId &&
      selectedElement &&
      (selectedElement.createdBy === currentUserId || true)
  );

  // Wheel zoom handler centered around pointer position
  const handleWheel = useCallback(
    (e) => {
      e.preventDefault();
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;

      const zoomFactor = e.ctrlKey ? 0.05 : 0.0015;
      const delta = -e.deltaY * zoomFactor;
      const scaleMultiplier = Math.exp(delta);

      setZoom((prevZoom) => {
        const nextZoom = Math.min(Math.max(prevZoom * scaleMultiplier, 0.05), 5.0);
        if (nextZoom === prevZoom) return prevZoom;

        const worldX = (screenX - pan.x) / prevZoom;
        const worldY = (screenY - pan.y) / prevZoom;

        setPan({
          x: screenX - worldX * nextZoom,
          y: screenY - worldY * nextZoom,
        });

        return nextZoom;
      });
    },
    [pan.x, pan.y, setPan, setZoom]
  );

  const getWorldCoordinates = useCallback(
    (e) => {
      if (!containerRef.current) return { x: 0, y: 0 };
      const rect = containerRef.current.getBoundingClientRect();
      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;
      return screenToWorld({ x: screenX, y: screenY }, { zoom, pan });
    },
    [pan, zoom]
  );

  // Check if active tool is any connector mode
  const isConnectorTool = useMemo(
    () =>
      activeTool === WHITEBOARD_TOOL_MODES.ARROW ||
      activeTool === WHITEBOARD_TOOL_MODES.ELBOW_ARROW ||
      activeTool === WHITEBOARD_TOOL_MODES.CURVED_ARROW ||
      activeTool === WHITEBOARD_TOOL_MODES.LINE ||
      activeTool === WHITEBOARD_TOOL_MODES.CONNECTOR,
    [activeTool]
  );

  // Check if active tool is any shape mode
  const isShapeTool = useMemo(
    () =>
      activeTool === WHITEBOARD_TOOL_MODES.RECTANGLE ||
      activeTool === WHITEBOARD_TOOL_MODES.ROUNDED_RECTANGLE ||
      activeTool === WHITEBOARD_TOOL_MODES.CIRCLE ||
      activeTool === WHITEBOARD_TOOL_MODES.DIAMOND ||
      activeTool === WHITEBOARD_TOOL_MODES.PARALLELOGRAM ||
      activeTool === WHITEBOARD_TOOL_MODES.DOCUMENT ||
      activeTool === WHITEBOARD_TOOL_MODES.CYLINDER,
    [activeTool]
  );

  // Pointer Down
  const handlePointerDown = (e) => {
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') {
      return;
    }

    const isPanMode =
      activeTool === WHITEBOARD_TOOL_MODES.PAN ||
      isSpacePressed ||
      e.button === 1 ||
      readOnly;

    if (isPanMode) {
      setActiveGesture({
        type: 'pan',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      });
      containerRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    if (readOnly) return;

    const world = getWorldCoordinates(e);

    // Crop Mode: Click-and-drag on empty canvas to create a new crop selection
    if (isBoundarySizingMode || activeTool === WHITEBOARD_TOOL_MODES.CROP) {
      setActiveGesture({
        type: 'create_crop',
        startWorldX: world.x,
        startWorldY: world.y,
        currentWorldX: world.x,
        currentWorldY: world.y,
        currentX: Math.round(world.x),
        currentY: Math.round(world.y),
        currentW: 0,
        currentH: 0,
      });
      containerRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    // Creating Sticky Note
    if (activeTool === WHITEBOARD_TOOL_MODES.STICKY) {
      onCreateElement?.({
        type: 'sticky',
        x: Math.round(world.x - DEFAULT_STICKY_WIDTH / 2),
        y: Math.round(world.y - DEFAULT_STICKY_HEIGHT / 2),
        width: DEFAULT_STICKY_WIDTH,
        height: DEFAULT_STICKY_HEIGHT,
        color: activeColor || DEFAULT_STICKY_COLOR,
        text: '',
        geometry: {},
      });
      onSelectTool?.(WHITEBOARD_TOOL_MODES.SELECT);
      return;
    }

    // Creating Plain Text Box
    if (activeTool === WHITEBOARD_TOOL_MODES.TEXT) {
      onCreateElement?.({
        type: 'text',
        x: Math.round(world.x),
        y: Math.round(world.y),
        width: 240,
        height: 52,
        color: activeColor || '#0f172a',
        text: 'Text',
        geometry: { fontSize: 16, textAlign: 'left', fontWeight: 'normal' },
      });
      onSelectTool?.(WHITEBOARD_TOOL_MODES.SELECT);
      return;
    }

    // Creating Flowchart Shapes
    if (isShapeTool) {
      setActiveGesture({
        type: 'draw_shape',
        tool: activeTool,
        startX: world.x,
        startY: world.y,
        currentX: world.x,
        currentY: world.y,
        color: activeColor || DEFAULT_SHAPE_COLOR,
      });
      containerRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    // Creating Connectors (Arrow, Elbow, Curved, Line, Plain Connector)
    if (isConnectorTool) {
      let startElementId = null;
      let startPort = null;
      let startX = world.x;
      let startY = world.y;

      // Check if snapped to an element port
      if (hoveredPort) {
        startElementId = hoveredPort.elementId;
        startPort = hoveredPort.port;
        startX = hoveredPort.x;
        startY = hoveredPort.y;
      }

      setActiveGesture({
        type: 'draw_connector',
        tool: activeTool,
        startElementId,
        startPort,
        startX,
        startY,
        currentX: startX,
        currentY: startY,
        color: activeColor || '#2563eb',
      });
      containerRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    // Creating Pencil Stroke
    if (activeTool === WHITEBOARD_TOOL_MODES.PENCIL) {
      setActiveGesture({
        type: 'draw_pencil',
        startX: world.x,
        startY: world.y,
        points: [{ x: world.x, y: world.y }],
        color: activeColor || '#1e293b',
      });
      containerRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    // Clicked on empty canvas background in Select mode
    if (
      e.target === containerRef.current ||
      e.target?.classList?.contains('fc-whiteboard-canvas-viewport') ||
      e.target?.classList?.contains('fc-wb-svg-layer') ||
      e.target?.classList?.contains('fc-wb-artboard-bg')
    ) {
      onSelectElement?.(null);
      setEditingTextElementId(null);
    }
  };

  // Pointer Move
  const handlePointerMove = (e) => {
    const world = getWorldCoordinates(e);

    // Live cursor broadcast (throttled)
    const now = Date.now();
    if (now - lastCursorSentRef.current > 45 && onCursorMove) {
      lastCursorSentRef.current = now;
      onCursorMove({ x: world.x, y: world.y });
    }

    // Port snapping preview when using connector tool or drawing connector
    if (isConnectorTool || activeGesture?.type === 'draw_connector') {
      let foundPort = null;
      for (const el of elements) {
        if (el.type === 'line' || el.type === 'arrow' || el.type === 'pencil') continue;
        const port = getNearestElementPort(el, world, 35);
        if (port) {
          foundPort = { elementId: el.id, port: port.port, x: port.x, y: port.y };
          break;
        }
      }
      setHoveredPort(foundPort);
    } else if (hoveredPort) {
      setHoveredPort(null);
    }

    if (!activeGesture) return;

    if (activeGesture.type === 'pan') {
      const dx = e.clientX - activeGesture.startScreenX;
      const dy = e.clientY - activeGesture.startScreenY;
      setPan({
        x: activeGesture.startPanX + dx,
        y: activeGesture.startPanY + dy,
      });
      return;
    }

    if (activeGesture.type === 'draw_shape') {
      setActiveGesture((prev) => ({
        ...prev,
        currentX: world.x,
        currentY: world.y,
      }));
      return;
    }

    if (activeGesture.type === 'draw_connector') {
      const curX = hoveredPort ? hoveredPort.x : world.x;
      const curY = hoveredPort ? hoveredPort.y : world.y;
      setActiveGesture((prev) => ({
        ...prev,
        currentX: curX,
        currentY: curY,
        endElementId: hoveredPort ? hoveredPort.elementId : null,
        endPort: hoveredPort ? hoveredPort.port : null,
      }));
      return;
    }

    if (activeGesture.type === 'draw_pencil') {
      setActiveGesture((prev) => ({
        ...prev,
        points: [...prev.points, { x: world.x, y: world.y }],
      }));
      return;
    }

    if (activeGesture.type === 'move') {
      const dx = world.x - activeGesture.startWorldX;
      const dy = world.y - activeGesture.startWorldY;
      setActiveGesture((prev) => ({
        ...prev,
        currentX: activeGesture.origX + dx,
        currentY: activeGesture.origY + dy,
      }));
      return;
    }

    if (activeGesture.type === 'resize') {
      const dx = world.x - activeGesture.startWorldX;
      const dy = world.y - activeGesture.startWorldY;
      setActiveGesture((prev) => ({
        ...prev,
        currentW: Math.max(activeGesture.origW + dx, 30),
        currentH: Math.max(activeGesture.origH + dy, 30),
      }));
      return;
    }

    if (activeGesture.type === 'connector_endpoint') {
      const targetX = hoveredPort ? hoveredPort.x : world.x;
      const targetY = hoveredPort ? hoveredPort.y : world.y;
      setActiveGesture((prev) => ({
        ...prev,
        endpointX: targetX,
        endpointY: targetY,
        hoveredElementId: hoveredPort ? hoveredPort.elementId : null,
        hoveredPort: hoveredPort ? hoveredPort.port : null,
      }));
      return;
    }

    if (activeGesture.type === 'elbow_bend') {
      setActiveGesture((prev) => ({
        ...prev,
        bendX: world.x,
        bendY: world.y,
      }));
      return;
    }

    if (activeGesture.type === 'create_crop') {
      const minX = Math.min(activeGesture.startWorldX, world.x);
      const minY = Math.min(activeGesture.startWorldY, world.y);
      const w = Math.abs(world.x - activeGesture.startWorldX);
      const h = Math.abs(world.y - activeGesture.startWorldY);

      setActiveGesture((prev) => ({
        ...prev,
        currentWorldX: world.x,
        currentWorldY: world.y,
        currentX: Math.round(minX),
        currentY: Math.round(minY),
        currentW: Math.round(w),
        currentH: Math.round(h),
      }));

      if (w > 10 && h > 10) {
        onUpdateBoundary?.({
          x: Math.round(minX),
          y: Math.round(minY),
          width: Math.round(w),
          height: Math.round(h),
          preset: 'Custom',
        });
      }
      return;
    }

    if (activeGesture.type === 'resize_boundary') {
      const dx = world.x - activeGesture.startWorldX;
      const dy = world.y - activeGesture.startWorldY;
      let nextX = activeGesture.origX;
      let nextY = activeGesture.origY;
      let nextW = activeGesture.origW;
      let nextH = activeGesture.origH;

      const MIN_SIZE = 80;

      switch (activeGesture.handle) {
        case 'move':
          nextX = Math.round(activeGesture.origX + dx);
          nextY = Math.round(activeGesture.origY + dy);
          break;
        case 'nw':
          nextW = Math.max(MIN_SIZE, activeGesture.origW - dx);
          nextH = Math.max(MIN_SIZE, activeGesture.origH - dy);
          nextX = activeGesture.origX + (activeGesture.origW - nextW);
          nextY = activeGesture.origY + (activeGesture.origH - nextH);
          break;
        case 'n':
          nextH = Math.max(MIN_SIZE, activeGesture.origH - dy);
          nextY = activeGesture.origY + (activeGesture.origH - nextH);
          break;
        case 'ne':
          nextW = Math.max(MIN_SIZE, activeGesture.origW + dx);
          nextH = Math.max(MIN_SIZE, activeGesture.origH - dy);
          nextY = activeGesture.origY + (activeGesture.origH - nextH);
          break;
        case 'e':
          nextW = Math.max(MIN_SIZE, activeGesture.origW + dx);
          break;
        case 'se':
          nextW = Math.max(MIN_SIZE, activeGesture.origW + dx);
          nextH = Math.max(MIN_SIZE, activeGesture.origH + dy);
          break;
        case 's':
          nextH = Math.max(MIN_SIZE, activeGesture.origH + dy);
          break;
        case 'sw':
          nextW = Math.max(MIN_SIZE, activeGesture.origW - dx);
          nextH = Math.max(MIN_SIZE, activeGesture.origH + dy);
          nextX = activeGesture.origX + (activeGesture.origW - nextW);
          break;
        case 'w':
          nextW = Math.max(MIN_SIZE, activeGesture.origW - dx);
          nextX = activeGesture.origX + (activeGesture.origW - nextW);
          break;
        default:
          break;
      }

      nextX = Math.round(nextX);
      nextY = Math.round(nextY);
      nextW = Math.round(nextW);
      nextH = Math.round(nextH);

      setActiveGesture((prev) => ({
        ...prev,
        currentX: nextX,
        currentY: nextY,
        currentW: nextW,
        currentH: nextH,
      }));

      onUpdateBoundary?.({
        x: nextX,
        y: nextY,
        width: nextW,
        height: nextH,
        preset: 'Custom',
      });
      return;
    }
  };

  // Pointer Up
  const handlePointerUp = (e) => {
    if (!activeGesture) return;

    if (activeGesture.type === 'draw_shape') {
      const { tool, startX, startY, currentX, currentY, color } = activeGesture;
      const x = Math.min(startX, currentX);
      const y = Math.min(startY, currentY);
      const w = Math.max(Math.abs(currentX - startX), DEFAULT_SHAPE_WIDTH);
      const h = Math.max(Math.abs(currentY - startY), DEFAULT_SHAPE_HEIGHT);

      let text = '';
      if (tool === WHITEBOARD_TOOL_MODES.RECTANGLE) text = 'Process';
      else if (tool === WHITEBOARD_TOOL_MODES.ROUNDED_RECTANGLE) text = 'Start / End';
      else if (tool === WHITEBOARD_TOOL_MODES.DIAMOND) text = 'Decision?';
      else if (tool === WHITEBOARD_TOOL_MODES.PARALLELOGRAM) text = 'Input / Output';
      else if (tool === WHITEBOARD_TOOL_MODES.DOCUMENT) text = 'Document';
      else if (tool === WHITEBOARD_TOOL_MODES.CYLINDER) text = 'Database';
      else if (tool === WHITEBOARD_TOOL_MODES.CIRCLE) text = 'Connector';

      onCreateElement?.({
        type: tool,
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(w),
        height: Math.round(h),
        color,
        text,
        geometry: {
          fontSize: 14,
          fontWeight: 'normal',
          textAlign: 'center',
          strokeWidth: 2,
          strokeColor: color,
          fillColor: color,
          fillTransparent: false,
        },
      });

      onSelectTool?.(WHITEBOARD_TOOL_MODES.SELECT);
    } else if (activeGesture.type === 'draw_connector') {
      const {
        tool,
        startX,
        startY,
        currentX,
        currentY,
        startElementId,
        startPort,
        endElementId,
        endPort,
        color,
      } = activeGesture;

      const x1 = Math.round(startX);
      const y1 = Math.round(startY);
      const x2 = Math.round(currentX);
      const y2 = Math.round(currentY);

      onCreateElement?.({
        type: tool,
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1) || 120,
        height: Math.abs(y2 - y1) || 0,
        color,
        text: '',
        geometry: {
          x1,
          y1,
          x2,
          y2,
          startElementId,
          startPort,
          endElementId,
          endPort,
          strokeWidth: 2.5,
        },
      });

      onSelectTool?.(WHITEBOARD_TOOL_MODES.SELECT);
    } else if (activeGesture.type === 'draw_pencil') {
      const { points, color, startX, startY } = activeGesture;
      if (points && points.length >= 1) {
        const finalPoints =
          points.length === 1
            ? [points[0], { x: points[0].x + 1, y: points[0].y + 1 }]
            : points;
        onCreateElement?.({
          type: 'pencil',
          x: Math.round(startX),
          y: Math.round(startY),
          width: null,
          height: null,
          color,
          text: '',
          geometry: { points: finalPoints },
        });
      }
      onSelectTool?.(WHITEBOARD_TOOL_MODES.SELECT);
    } else if (activeGesture.type === 'move') {
      if (
        activeGesture.currentX !== undefined &&
        (activeGesture.currentX !== activeGesture.origX ||
          activeGesture.currentY !== activeGesture.origY)
      ) {
        const nextX = Math.round(activeGesture.currentX);
        const nextY = Math.round(activeGesture.currentY);
        const dx = nextX - activeGesture.origX;
        const dy = nextY - activeGesture.origY;
        const element = elementsMap.get(activeGesture.elementId);

        const updates = { x: nextX, y: nextY };
        if (element?.type === 'pencil' && Array.isArray(element.geometry?.points)) {
          updates.geometry = {
            ...element.geometry,
            points: element.geometry.points.map((pt) => ({
              x: Math.round(pt.x + dx),
              y: Math.round(pt.y + dy),
            })),
          };
        } else if (
          (element?.type === 'arrow' ||
            element?.type === 'line' ||
            element?.type === 'elbow_arrow' ||
            element?.type === 'curved_arrow' ||
            element?.type === 'connector') &&
          element.geometry
        ) {
          updates.geometry = {
            ...element.geometry,
            x1: Math.round((element.geometry.x1 ?? element.x) + dx),
            y1: Math.round((element.geometry.y1 ?? element.y) + dy),
            x2: Math.round((element.geometry.x2 ?? element.x + (element.width || 120)) + dx),
            y2: Math.round((element.geometry.y2 ?? element.y + (element.height || 0)) + dy),
          };
        }

        onUpdateElement?.(activeGesture.elementId, updates);
      }
    } else if (activeGesture.type === 'resize') {
      if (
        activeGesture.currentW !== undefined &&
        (activeGesture.currentW !== activeGesture.origW ||
          activeGesture.currentH !== activeGesture.origH)
      ) {
        const element = elementsMap.get(activeGesture.elementId);
        const updates = {
          width: Math.round(activeGesture.currentW),
          height: Math.round(activeGesture.currentH),
        };
        if (element?.type === 'circle') {
          updates.geometry = {
            ...element.geometry,
            r: Math.round(activeGesture.currentW / 2),
          };
        }
        onUpdateElement?.(activeGesture.elementId, updates);
      }
    } else if (activeGesture.type === 'connector_endpoint') {
      const { elementId, which, origGeometry, endpointX, endpointY, hoveredElementId, hoveredPort } =
        activeGesture;
      if (endpointX !== undefined && endpointY !== undefined) {
        const nextGeom = {
          ...origGeometry,
          [which === 'start' ? 'x1' : 'x2']: Math.round(endpointX),
          [which === 'start' ? 'y1' : 'y2']: Math.round(endpointY),
          [which === 'start' ? 'startElementId' : 'endElementId']: hoveredElementId || null,
          [which === 'start' ? 'startPort' : 'endPort']: hoveredPort || null,
        };
        onUpdateElement?.(elementId, { geometry: nextGeom });
      }
    } else if (activeGesture.type === 'elbow_bend') {
      const { elementId, origGeometry, bendX, bendY } = activeGesture;
      if (bendX !== undefined && bendY !== undefined) {
        const nextGeom = {
          ...origGeometry,
          bendX: Math.round(bendX),
          bendY: Math.round(bendY),
        };
        onUpdateElement?.(elementId, { geometry: nextGeom });
      }
    } else if (activeGesture.type === 'create_crop') {
      const w = activeGesture.currentW || 0;
      const h = activeGesture.currentH || 0;
      if (w >= 40 && h >= 40) {
        onUpdateBoundary?.({
          x: activeGesture.currentX,
          y: activeGesture.currentY,
          width: activeGesture.currentW,
          height: activeGesture.currentH,
          preset: 'Custom',
        });
      }
    }

    try {
      containerRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    setActiveGesture(null);
    setHoveredPort(null);
  };

  const handlePointerLeave = () => {
    onCursorLeave?.();
    setHoveredPort(null);
  };

  // Start moving an element
  const handleStartMoveElement = (e, element) => {
    if (
      readOnly ||
      activeTool === WHITEBOARD_TOOL_MODES.PAN ||
      isSpacePressed ||
      isBoundarySizingMode ||
      activeTool === WHITEBOARD_TOOL_MODES.CROP
    ) {
      return;
    }
    e.stopPropagation();
    onSelectElement?.(element.id);

    // Reliable double-click detection (triggers within 380ms on the same element)
    const now = Date.now();
    const isDoubleClick =
      lastClickRef.current.id === element.id &&
      now - lastClickRef.current.time < 380;
    lastClickRef.current = { id: element.id, time: now };

    if (isDoubleClick) {
      lastClickRef.current = { id: null, time: 0 };
      setEditingTextElementId(element.id);
      setActiveGesture(null);
      try {
        containerRef.current?.releasePointerCapture(e.pointerId);
      } catch (_) {}
      return;
    }

    const world = getWorldCoordinates(e);
    setActiveGesture({
      type: 'move',
      elementId: element.id,
      startWorldX: world.x,
      startWorldY: world.y,
      origX: element.x,
      origY: element.y,
      currentX: element.x,
      currentY: element.y,
    });
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  // Start resizing an element
  const handleStartResize = (e, element) => {
    if (isBoundarySizingMode || activeTool === WHITEBOARD_TOOL_MODES.CROP) return;
    e.stopPropagation();
    const world = getWorldCoordinates(e);
    setActiveGesture({
      type: 'resize',
      elementId: element.id,
      startWorldX: world.x,
      startWorldY: world.y,
      origW: element.width || DEFAULT_SHAPE_WIDTH,
      origH: element.height || DEFAULT_SHAPE_HEIGHT,
      currentW: element.width || DEFAULT_SHAPE_WIDTH,
      currentH: element.height || DEFAULT_SHAPE_HEIGHT,
    });
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  // Start dragging a connector endpoint
  const handleStartConnectorEndpointDrag = (e, element, which, coords) => {
    if (isBoundarySizingMode || activeTool === WHITEBOARD_TOOL_MODES.CROP) return;
    e.stopPropagation();
    setActiveGesture({
      type: 'connector_endpoint',
      elementId: element.id,
      which,
      origGeometry: element.geometry || {},
      endpointX: which === 'start' ? coords.x1 : coords.x2,
      endpointY: which === 'start' ? coords.y1 : coords.y2,
      hoveredElementId: null,
      hoveredPort: null,
    });
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  // Start dragging elbow bend handle
  const handleStartElbowBendDrag = (e, element, currentBend) => {
    if (isBoundarySizingMode || activeTool === WHITEBOARD_TOOL_MODES.CROP) return;
    e.stopPropagation();
    setActiveGesture({
      type: 'elbow_bend',
      elementId: element.id,
      origGeometry: element.geometry || {},
      bendX: currentBend.x,
      bendY: currentBend.y,
    });
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  // Cursor styling
  const cursorStyle = useMemo(() => {
    if (activeGesture?.type === 'pan') return 'grabbing';
    if (isSpacePressed || activeTool === WHITEBOARD_TOOL_MODES.PAN) return 'grab';
    if (isBoundarySizingMode || activeTool === WHITEBOARD_TOOL_MODES.CROP) {
      if (activeGesture?.type === 'create_crop') return 'crosshair';
      if (activeGesture?.type === 'resize_boundary' && activeGesture.handle === 'move') return 'grabbing';
      return 'crosshair';
    }
    if (isShapeTool || isConnectorTool || activeTool === WHITEBOARD_TOOL_MODES.PENCIL) {
      return 'crosshair';
    }
    return 'default';
  }, [
    activeGesture?.type,
    activeGesture?.handle,
    activeTool,
    isBoundarySizingMode,
    isConnectorTool,
    isShapeTool,
    isSpacePressed,
  ]);

  // Compute live element position (accounting for active move or resize gesture)
  const getLiveElement = useCallback(
    (el) => {
      if (!el) return null;
      if (activeGesture?.type === 'move' && activeGesture.elementId === el.id) {
        return {
          ...el,
          x: activeGesture.currentX,
          y: activeGesture.currentY,
        };
      }
      if (activeGesture?.type === 'resize' && activeGesture.elementId === el.id) {
        return {
          ...el,
          width: activeGesture.currentW,
          height: activeGesture.currentH,
        };
      }
      return el;
    },
    [activeGesture]
  );

  // Live element lookup map for realtime connector routing
  const liveElementsMap = useMemo(() => {
    const map = new Map();
    elements.forEach((el) => {
      map.set(el.id, getLiveElement(el));
    });
    return map;
  }, [elements, getLiveElement]);

  const displayBoundary = useMemo(() => {
    if (
      activeGesture?.type === 'create_crop' &&
      (activeGesture.currentW || 0) > 10 &&
      (activeGesture.currentH || 0) > 10
    ) {
      return {
        x: activeGesture.currentX,
        y: activeGesture.currentY,
        width: activeGesture.currentW,
        height: activeGesture.currentH,
        preset: 'Custom',
      };
    }
    if (activeGesture?.type === 'resize_boundary' && activeGesture.currentW !== undefined) {
      return {
        x: activeGesture.currentX,
        y: activeGesture.currentY,
        width: activeGesture.currentW,
        height: activeGesture.currentH,
        preset: boundary?.preset || 'Custom',
      };
    }
    return {
      x: boundary?.x ?? 0,
      y: boundary?.y ?? 0,
      width: boundary?.width ?? canvasWidth,
      height: boundary?.height ?? canvasHeight,
      preset: boundary?.preset || 'Custom',
    };
  }, [activeGesture, boundary, canvasWidth, canvasHeight]);

  // Check if any element extends beyond current document boundaries
  const hasElementsOutside = useMemo(() => {
    const bX = displayBoundary.x;
    const bY = displayBoundary.y;
    const bW = displayBoundary.width;
    const bH = displayBoundary.height;
    for (const el of elements) {
      const elW = el.width || DEFAULT_SHAPE_WIDTH;
      const elH = el.height || DEFAULT_SHAPE_HEIGHT;
      if (el.x < bX || el.y < bY || el.x + elW > bX + bW || el.y + elH > bY + bH) {
        return true;
      }
    }
    return false;
  }, [elements, displayBoundary]);

  const boundaryHandles = useMemo(() => {
    if (!isBoundarySizingMode) return [];
    const bx = displayBoundary.x;
    const by = displayBoundary.y;
    const bw = displayBoundary.width;
    const bh = displayBoundary.height;

    return [
      { key: 'nw', x: bx, y: by, cursor: 'nwse-resize' },
      { key: 'n', x: bx + bw / 2, y: by, cursor: 'ns-resize' },
      { key: 'ne', x: bx + bw, y: by, cursor: 'nesw-resize' },
      { key: 'e', x: bx + bw, y: by + bh / 2, cursor: 'ew-resize' },
      { key: 'se', x: bx + bw, y: by + bh, cursor: 'nwse-resize' },
      { key: 's', x: bx + bw / 2, y: by + bh, cursor: 'ns-resize' },
      { key: 'sw', x: bx, y: by + bh, cursor: 'nesw-resize' },
      { key: 'w', x: bx, y: by + bh / 2, cursor: 'ew-resize' },
    ];
  }, [isBoundarySizingMode, displayBoundary]);

  const handleStartBoundaryGesture = useCallback(
    (e, handleKey) => {
      e.stopPropagation();
      e.preventDefault();
      const world = getWorldCoordinates(e);
      setActiveGesture({
        type: 'resize_boundary',
        handle: handleKey,
        startWorldX: world.x,
        startWorldY: world.y,
        origX: displayBoundary.x,
        origY: displayBoundary.y,
        origW: displayBoundary.width,
        origH: displayBoundary.height,
        currentX: displayBoundary.x,
        currentY: displayBoundary.y,
        currentW: displayBoundary.width,
        currentH: displayBoundary.height,
      });
      containerRef.current?.setPointerCapture(e.pointerId);
    },
    [displayBoundary, getWorldCoordinates]
  );

  return (
    <div
      ref={containerRef}
      className="fc-whiteboard-canvas-viewport"
      style={{ cursor: cursorStyle }}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
    >
      {/* Infinite Pattern Background */}
      <svg className="fc-wb-grid-svg" width="100%" height="100%">
        <defs>
          <pattern
            id="fc-wb-dots-pattern"
            width={32}
            height={32}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
          >
            <circle cx="16" cy="16" r="1.3" fill="var(--fc-border-strong, #94a3b8)" opacity="0.4" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#fc-wb-dots-pattern)" />
      </svg>

      {/* SVG Vector Drawing Layer */}
      <svg className="fc-wb-svg-layer" width="100%" height="100%">
        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
          {/* Flowchart Shapes and Connectors Layer */}
          <g className="fc-wb-shapes-layer" style={{ pointerEvents: isBoundarySizingMode ? 'none' : 'auto' }}>
            {elements.map((el) => {
            const liveEl = getLiveElement(el);
            const isSelected = el.id === selectedElementId;
            const geom = el.geometry || {};

            const curX = liveEl.x;
            const curY = liveEl.y;
            const curW = Math.max(liveEl.width || DEFAULT_SHAPE_WIDTH, 20);
            const curH = Math.max(liveEl.height || DEFAULT_SHAPE_HEIGHT, 20);

            const fillColor = geom.fillColor || el.color;
            const strokeColor = geom.strokeColor || el.color;
            const strokeWidth = geom.strokeWidth || 2;
            const isTransparent = geom.fillTransparent === true;
            const fillOpacity = isTransparent ? 0 : 0.22;

            const fontSize = geom.fontSize || 14;
            const fontWeight = geom.fontWeight || 'normal';
            const textAlign = geom.textAlign || 'center';

            const isEditing = editingTextElementId === el.id;

            // 1. RECTANGLE (Process)
            if (el.type === 'rectangle') {
              const textBounds = getShapeTextBounds('rectangle', curX, curY, curW, curH);
              return (
                <g
                  key={el.id}
                  className="fc-wb-shape-group"
                  onDoubleClick={() => setEditingTextElementId(el.id)}
                >
                  <rect
                    x={curX}
                    y={curY}
                    width={curW}
                    height={curH}
                    rx="4"
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                    onDoubleClick={() => setEditingTextElementId(el.id)}
                  />
                  {renderShapeText(el, textBounds, geom, isEditing)}
                  {isSelected && renderShapeSelectionBox(curX, curY, curW, curH, el, handleStartResize, readOnly)}
                  {renderPorts(el, curX, curY, curW, curH)}
                </g>
              );
            }

            // 2. ROUNDED RECTANGLE (Terminal / Start / End)
            if (el.type === 'rounded_rectangle') {
              const textBounds = getShapeTextBounds('rounded_rectangle', curX, curY, curW, curH);
              return (
                <g
                  key={el.id}
                  className="fc-wb-shape-group"
                  onDoubleClick={() => setEditingTextElementId(el.id)}
                >
                  <rect
                    x={curX}
                    y={curY}
                    width={curW}
                    height={curH}
                    rx="20"
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                    onDoubleClick={() => setEditingTextElementId(el.id)}
                  />
                  {renderShapeText(el, textBounds, geom, isEditing)}
                  {isSelected && renderShapeSelectionBox(curX, curY, curW, curH, el, handleStartResize, readOnly)}
                  {renderPorts(el, curX, curY, curW, curH)}
                </g>
              );
            }

            // 3. CIRCLE / ELLIPSE (Junction / Connector)
            if (el.type === 'circle') {
              const rx = curW / 2;
              const ry = curH / 2;
              const cx = curX + rx;
              const cy = curY + ry;
              const textBounds = getShapeTextBounds('circle', curX, curY, curW, curH);
              return (
                <g
                  key={el.id}
                  className="fc-wb-shape-group"
                  onDoubleClick={() => setEditingTextElementId(el.id)}
                >
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx={rx}
                    ry={ry}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                    onDoubleClick={() => setEditingTextElementId(el.id)}
                  />
                  {renderShapeText(el, textBounds, geom, isEditing)}
                  {isSelected && renderShapeSelectionBox(curX, curY, curW, curH, el, handleStartResize, readOnly)}
                  {renderPorts(el, curX, curY, curW, curH)}
                </g>
              );
            }

            // 4. DIAMOND (Decision)
            if (el.type === 'diamond') {
              const points = `${curX + curW / 2},${curY} ${curX + curW},${curY + curH / 2} ${curX + curW / 2},${curY + curH} ${curX},${curY + curH / 2}`;
              const textBounds = getShapeTextBounds('diamond', curX, curY, curW, curH);
              return (
                <g
                  key={el.id}
                  className="fc-wb-shape-group"
                  onDoubleClick={() => setEditingTextElementId(el.id)}
                >
                  <polygon
                    points={points}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    strokeLinejoin="round"
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                    onDoubleClick={() => setEditingTextElementId(el.id)}
                  />
                  {renderShapeText(el, textBounds, geom, isEditing)}
                  {isSelected && renderShapeSelectionBox(curX, curY, curW, curH, el, handleStartResize, readOnly)}
                  {renderPorts(el, curX, curY, curW, curH)}
                </g>
              );
            }

            // 5. PARALLELOGRAM (Data / Input-Output)
            if (el.type === 'parallelogram') {
              const skew = Math.min(curW * 0.22, 28);
              const points = `${curX + skew},${curY} ${curX + curW},${curY} ${curX + curW - skew},${curY + curH} ${curX},${curY + curH}`;
              const textBounds = getShapeTextBounds('parallelogram', curX, curY, curW, curH);
              return (
                <g
                  key={el.id}
                  className="fc-wb-shape-group"
                  onDoubleClick={() => setEditingTextElementId(el.id)}
                >
                  <polygon
                    points={points}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    strokeLinejoin="round"
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                    onDoubleClick={() => setEditingTextElementId(el.id)}
                  />
                  {renderShapeText(el, textBounds, geom, isEditing)}
                  {isSelected && renderShapeSelectionBox(curX, curY, curW, curH, el, handleStartResize, readOnly)}
                  {renderPorts(el, curX, curY, curW, curH)}
                </g>
              );
            }

            // 6. DOCUMENT (Report / Document Shape with wavy bottom)
            if (el.type === 'document') {
              const waveH = 14;
              const path = `M ${curX} ${curY} H ${curX + curW} V ${curY + curH - waveH} Q ${curX + curW * 0.75} ${curY + curH + 4} ${curX + curW * 0.5} ${curY + curH - waveH} Q ${curX + curW * 0.25} ${curY + curH - waveH * 2 - 2} ${curX} ${curY + curH - waveH} Z`;
              const textBounds = getShapeTextBounds('document', curX, curY, curW, curH);
              return (
                <g
                  key={el.id}
                  className="fc-wb-shape-group"
                  onDoubleClick={() => setEditingTextElementId(el.id)}
                >
                  <path
                    d={path}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    strokeLinejoin="round"
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                    onDoubleClick={() => setEditingTextElementId(el.id)}
                  />
                  {renderShapeText(el, textBounds, geom, isEditing)}
                  {isSelected && renderShapeSelectionBox(curX, curY, curW, curH, el, handleStartResize, readOnly)}
                  {renderPorts(el, curX, curY, curW, curH)}
                </g>
              );
            }

            // 7. CYLINDER (Database / Storage)
            if (el.type === 'cylinder') {
              const rh = Math.min(curH * 0.18, 22);
              const topEllipse = `M ${curX} ${curY + rh} a ${curW / 2} ${rh} 0 0 1 ${curW} 0 a ${curW / 2} ${rh} 0 0 1 ${-curW} 0`;
              const bodyPath = `M ${curX} ${curY + rh} V ${curY + curH - rh} a ${curW / 2} ${rh} 0 0 0 ${curW} 0 V ${curY + rh}`;
              const textBounds = getShapeTextBounds('cylinder', curX, curY, curW, curH);
              return (
                <g
                  key={el.id}
                  className="fc-wb-shape-group"
                  onDoubleClick={() => setEditingTextElementId(el.id)}
                >
                  {/* Cylinder Body */}
                  <path
                    d={bodyPath}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                    onDoubleClick={() => setEditingTextElementId(el.id)}
                  />
                  {/* Cylinder Top Cap */}
                  <path
                    d={topEllipse}
                    fill={fillColor}
                    fillOpacity={Math.min(fillOpacity + 0.15, 0.45)}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    pointerEvents="none"
                  />
                  {renderShapeText(el, textBounds, geom, isEditing)}
                  {isSelected && renderShapeSelectionBox(curX, curY, curW, curH, el, handleStartResize, readOnly)}
                  {renderPorts(el, curX, curY, curW, curH)}
                </g>
              );
            }

            // 8. CONNECTORS (Straight Arrow, Elbow Arrow, Curved Arrow, Straight Line, Plain Connector)
            if (
              el.type === 'arrow' ||
              el.type === 'line' ||
              el.type === 'elbow_arrow' ||
              el.type === 'curved_arrow' ||
              el.type === 'connector'
            ) {
              const coords = calculateConnectorCoordinates(el, liveElementsMap);
              const isDraggingStart =
                activeGesture?.type === 'connector_endpoint' &&
                activeGesture.elementId === el.id &&
                activeGesture.which === 'start';
              const isDraggingEnd =
                activeGesture?.type === 'connector_endpoint' &&
                activeGesture.elementId === el.id &&
                activeGesture.which === 'end';

              const x1 = isDraggingStart ? activeGesture.endpointX : coords.x1;
              const y1 = isDraggingStart ? activeGesture.endpointY : coords.y1;
              const x2 = isDraggingEnd ? activeGesture.endpointX : coords.x2;
              const y2 = isDraggingEnd ? activeGesture.endpointY : coords.y2;

              const hasArrowhead = el.type === 'arrow' || el.type === 'elbow_arrow' || el.type === 'curved_arrow';

              let pathData = `M ${x1} ${y1} L ${x2} ${y2}`;
              let bendHandlePos = null;

              if (el.type === 'elbow_arrow') {
                const bendPt =
                  activeGesture?.type === 'elbow_bend' && activeGesture.elementId === el.id
                    ? { x: activeGesture.bendX, y: activeGesture.bendY }
                    : geom.bendX !== undefined
                    ? { x: geom.bendX, y: geom.bendY }
                    : null;
                const elbowRes = calculateElbowPath(x1, y1, x2, y2, bendPt);
                pathData = elbowRes.pathData;
                bendHandlePos = elbowRes.bendHandle;
              } else if (el.type === 'curved_arrow') {
                const curveRes = calculateCurvedPath(x1, y1, x2, y2, geom.curveOffset);
                pathData = curveRes.pathData;
              }

              // Arrowhead
              let headPath = '';
              if (hasArrowhead) {
                // If elbow, angle from bend handle to (x2, y2)
                let prevX = x1;
                let prevY = y1;
                if (el.type === 'elbow_arrow' && bendHandlePos) {
                  prevX = bendHandlePos.x;
                  prevY = y2;
                }
                const head = calculateWhiteboardArrowhead(prevX, prevY, x2, y2, 14, 28);
                headPath = head.pathData;
              }

              return (
                <g key={el.id} className="fc-wb-connector-group">
                  {/* Thick Invisible Hover Hit-box */}
                  <path
                    d={pathData}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="18"
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                  />
                  {/* Visual Connector Path */}
                  <path
                    d={pathData}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={strokeWidth || 2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    pointerEvents="none"
                  />
                  {hasArrowhead && (
                    <path
                      d={headPath}
                      stroke={strokeColor}
                      strokeWidth={strokeWidth || 2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                      pointerEvents="none"
                    />
                  )}

                  {/* Drag Handles when Selected */}
                  {isSelected && !readOnly && (
                    <>
                      {/* Start Endpoint Handle */}
                      <circle
                        cx={x1}
                        cy={y1}
                        r={6}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth="2"
                        className="fc-wb-handle"
                        onPointerDown={(e) => handleStartConnectorEndpointDrag(e, el, 'start', { x1, y1, x2, y2 })}
                        title="Drag start connection point"
                      />
                      {/* End Endpoint Handle */}
                      <circle
                        cx={x2}
                        cy={y2}
                        r={6}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth="2"
                        className="fc-wb-handle"
                        onPointerDown={(e) => handleStartConnectorEndpointDrag(e, el, 'end', { x1, y1, x2, y2 })}
                        title="Drag end connection point"
                      />
                      {/* Elbow Bend Handle */}
                      {el.type === 'elbow_arrow' && bendHandlePos && (
                        <circle
                          cx={bendHandlePos.x}
                          cy={bendHandlePos.y}
                          r={5}
                          fill="#f59e0b"
                          stroke="#ffffff"
                          strokeWidth="2"
                          className="fc-wb-handle"
                          onPointerDown={(e) => handleStartElbowBendDrag(e, el, bendHandlePos)}
                          title="Adjust elbow bend"
                        />
                      )}
                    </>
                  )}
                </g>
              );
            }

            // 9. PENCIL (Freehand Drawings)
            if (el.type === 'pencil') {
              const points = Array.isArray(geom?.points) ? geom.points : [];
              const pathData = pointsToSmoothSvgPath(points);
              return (
                <g key={el.id} className="fc-wb-pencil-group">
                  <path
                    d={pathData}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="18"
                    className="fc-wb-interactive-shape"
                    onPointerDown={(e) => handleStartMoveElement(e, el)}
                  />
                  <path
                    d={pathData}
                    fill="none"
                    stroke={el.color}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    pointerEvents="none"
                  />
                  {isSelected && (
                    <path
                      d={pathData}
                      fill="none"
                      stroke="#2563eb"
                      strokeWidth="1.5"
                      strokeDasharray="4 4"
                      pointerEvents="none"
                    />
                  )}
                </g>
              );
            }

            return null;
          })}
          </g>

          {/* Active Drawing Previews */}
          {activeGesture?.type === 'draw_shape' && renderShapeDrawPreview(activeGesture)}
          {activeGesture?.type === 'draw_connector' && renderConnectorDrawPreview(activeGesture)}
          {activeGesture?.type === 'draw_pencil' && (
            <path
              d={pointsToSmoothSvgPath(activeGesture.points)}
              fill="none"
              stroke={activeGesture.color}
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              pointerEvents="none"
            />
          )}

          {/* Snapped Port Highlight Indicator */}
          {hoveredPort && (
            <g className="fc-wb-port-highlight" pointerEvents="none">
              <circle cx={hoveredPort.x} cy={hoveredPort.y} r={8} fill="#22c55e" fillOpacity="0.4" />
              <circle cx={hoveredPort.x} cy={hoveredPort.y} r={4.5} fill="#ffffff" stroke="#22c55e" strokeWidth="2" />
            </g>
          )}

          {/* Live Collaborator Cursors */}
          {liveCursors.map((cursor) => {
            const invScale = zoom > 0 ? 1 / zoom : 1;
            return (
              <g
                key={cursor.sessionId || cursor.userId}
                transform={`translate(${cursor.x}, ${cursor.y})`}
                pointerEvents="none"
              >
                <g transform={`scale(${invScale})`}>
                  <path
                    d="M0,0 L0,18 L4.5,14 L8.5,22 L11.5,20.5 L7.5,12.5 L13,12.5 Z"
                    fill={cursor.color || '#2563eb'}
                    stroke="#ffffff"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                  <g transform="translate(14, 14)">
                    <rect
                      x="0"
                      y="-12"
                      width={Math.max((cursor.displayName || 'Reviewer').length * 7.5 + 12, 40)}
                      height="20"
                      rx="4"
                      fill={cursor.color || '#2563eb'}
                    />
                    <text
                      x="6"
                      y="2"
                      fill="#ffffff"
                      fontSize="11"
                      fontWeight="600"
                      fontFamily="system-ui, -apple-system, sans-serif"
                    >
                      {cursor.displayName || 'Reviewer'}
                    </text>
                  </g>
                </g>
              </g>
            );
          })}
        </g>
      </svg>

      {/* HTML Layer: Sticky Notes, Text boxes, and In-place Text Editing */}
      <div
        className="fc-wb-world"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          pointerEvents: isBoundarySizingMode ? 'none' : 'auto',
        }}
      >
        {elements.map((el) => {
          const liveEl = getLiveElement(el);
          const isSelected = el.id === selectedElementId;
          const curX = liveEl.x;
          const curY = liveEl.y;
          const curW = liveEl.width || DEFAULT_STICKY_WIDTH;
          const curH = liveEl.height || DEFAULT_STICKY_HEIGHT;
          const geom = el.geometry || {};

          // Sticky Note
          if (el.type === 'sticky') {
            return (
              <div
                key={el.id}
                className={`fc-wb-sticky-note ${isSelected ? 'selected' : ''}`}
                style={{
                  transform: `translate(${curX}px, ${curY}px)`,
                  width: `${curW}px`,
                  height: `${curH}px`,
                  backgroundColor: el.color || DEFAULT_STICKY_COLOR,
                }}
                onPointerDown={(e) => handleStartMoveElement(e, el)}
              >
                <textarea
                  className="fc-wb-sticky-textarea"
                  value={el.text || ''}
                  placeholder="Take a note…"
                  readOnly={readOnly}
                  onChange={(e) => onUpdateElement?.(el.id, { text: e.target.value })}
                  onFocus={() => onSelectElement?.(el.id)}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectElement?.(el.id);
                  }}
                />
                <div className="fc-wb-sticky-footer">
                  <span className="fc-wb-creator-tag">{el.creatorName || 'Reviewer'}</span>
                </div>
                {isSelected && !readOnly && (
                  <div
                    className="fc-wb-resize-handle"
                    onPointerDown={(e) => handleStartResize(e, el)}
                    title="Resize note"
                  />
                )}
              </div>
            );
          }

          // Plain Multiline Text Box
          if (el.type === 'text') {
            return (
              <div
                key={el.id}
                className={`fc-wb-text-box ${isSelected ? 'selected' : ''}`}
                style={{
                  transform: `translate(${curX}px, ${curY}px)`,
                  width: `${curW}px`,
                  minHeight: `${curH}px`,
                }}
                onPointerDown={(e) => handleStartMoveElement(e, el)}
              >
                <textarea
                  className="fc-wb-plain-textarea"
                  style={{
                    color: el.color || '#0f172a',
                    fontSize: `${geom.fontSize || 16}px`,
                    fontWeight: geom.fontWeight || 'normal',
                    textAlign: geom.textAlign || 'left',
                  }}
                  value={el.text || ''}
                  placeholder="Type text…"
                  readOnly={readOnly}
                  rows={Math.max((el.text || '').split('\n').length, 1)}
                  onChange={(e) => onUpdateElement?.(el.id, { text: e.target.value })}
                  onFocus={() => onSelectElement?.(el.id)}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectElement?.(el.id);
                  }}
                />
                {isSelected && !readOnly && (
                  <div
                    className="fc-wb-resize-handle"
                    onPointerDown={(e) => handleStartResize(e, el)}
                  />
                )}
              </div>
            );
          }

          // In-Place Text Editor for Active Shape
          const isFlowchartShape =
            el.type === 'rectangle' ||
            el.type === 'rounded_rectangle' ||
            el.type === 'circle' ||
            el.type === 'diamond' ||
            el.type === 'parallelogram' ||
            el.type === 'document' ||
            el.type === 'cylinder';

          if (isFlowchartShape && editingTextElementId === el.id && !readOnly) {
            const textBounds = getShapeTextBounds(el.type, curX, curY, curW, curH);
            const isTransparent = geom.fillTransparent === true;
            return (
              <div
                key={`editor-${el.id}`}
                className="fc-wb-shape-text-editor"
                style={{
                  transform: `translate(${textBounds.x}px, ${textBounds.y}px)`,
                  width: `${textBounds.width}px`,
                  height: `${textBounds.height}px`,
                }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <textarea
                  ref={(textarea) => {
                    if (textarea) {
                      textarea.focus();
                      if (textarea.dataset.focused !== 'true') {
                        textarea.dataset.focused = 'true';
                        const len = textarea.value.length;
                        textarea.setSelectionRange(len, len);
                      }
                    }
                  }}
                  className="fc-wb-shape-textarea"
                  style={{
                    fontSize: `${geom.fontSize || 14}px`,
                    fontWeight: geom.fontWeight || 'normal',
                    textAlign: geom.textAlign || 'center',
                    color: isTransparent ? (geom.strokeColor || '#0f172a') : '#ffffff',
                    background: isTransparent ? 'rgba(255, 255, 255, 0.96)' : 'rgba(15, 23, 42, 0.88)',
                  }}
                  value={el.text || ''}
                  placeholder="Type text…"
                  onChange={(e) => onUpdateElement?.(el.id, { text: e.target.value })}
                  onBlur={() => setEditingTextElementId(null)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                      setEditingTextElementId(null);
                    } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      setEditingTextElementId(null);
                    }
                  }}
                />
              </div>
            );
          }

          return null;
        })}
      </div>

      {/* Visual Crop & Export Boundary Overlay Layer (scrim, rule-of-thirds grid, move area, and 8 handles) - ONLY rendered in Crop Mode */}
      {isBoundarySizingMode && (
        <svg
          className="fc-wb-crop-overlay-svg"
          width="100%"
          height="100%"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            pointerEvents: 'none',
          }}
        >
          <defs>
            <mask id="fc-wb-crop-mask">
              <rect x={-500000} y={-500000} width={1000000} height={1000000} fill="white" />
              <rect
                x={displayBoundary.x}
                y={displayBoundary.y}
                width={displayBoundary.width}
                height={displayBoundary.height}
                fill="black"
              />
            </mask>
          </defs>

          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Dimmed background scrim over everything outside the crop rectangle */}
            <rect
              x={-500000}
              y={-500000}
              width={1000000}
              height={1000000}
              fill="rgba(15, 23, 42, 0.65)"
              mask="url(#fc-wb-crop-mask)"
              style={{ pointerEvents: 'none' }}
            />

            {/* Defined Document Export Frame Boundary */}
            <g className="fc-wb-artboard-boundary">
              {/* Boundary frame */}
              <rect
                className="fc-wb-artboard-bg fc-wb-boundary-active"
                x={displayBoundary.x}
                y={displayBoundary.y}
                width={displayBoundary.width}
                height={displayBoundary.height}
                fill="rgba(59, 130, 246, 0.02)"
                stroke="#3b82f6"
                strokeWidth={Math.max(2.5 / zoom, 2)}
                rx={4 / zoom}
                style={{ pointerEvents: 'none' }}
              />

              {/* Interactive Move Area inside crop boundary */}
              <rect
                className="fc-wb-crop-move-area"
                x={displayBoundary.x}
                y={displayBoundary.y}
                width={displayBoundary.width}
                height={displayBoundary.height}
                fill="transparent"
                style={{
                  cursor: activeGesture?.handle === 'move' ? 'grabbing' : 'grab',
                  pointerEvents: 'auto',
                }}
                onPointerDown={(e) => handleStartBoundaryGesture(e, 'move')}
              />

              {/* Rule-of-thirds grid lines (3x3 grid) */}
              <g className="fc-wb-crop-rule-of-thirds" style={{ pointerEvents: 'none' }}>
                <line
                  x1={displayBoundary.x + displayBoundary.width / 3}
                  y1={displayBoundary.y}
                  x2={displayBoundary.x + displayBoundary.width / 3}
                  y2={displayBoundary.y + displayBoundary.height}
                  stroke="rgba(255, 255, 255, 0.35)"
                  strokeWidth={1 / zoom}
                  strokeDasharray={`${5 / zoom} ${5 / zoom}`}
                />
                <line
                  x1={displayBoundary.x + (displayBoundary.width * 2) / 3}
                  y1={displayBoundary.y}
                  x2={displayBoundary.x + (displayBoundary.width * 2) / 3}
                  y2={displayBoundary.y + displayBoundary.height}
                  stroke="rgba(255, 255, 255, 0.35)"
                  strokeWidth={1 / zoom}
                  strokeDasharray={`${5 / zoom} ${5 / zoom}`}
                />
                <line
                  x1={displayBoundary.x}
                  y1={displayBoundary.y + displayBoundary.height / 3}
                  x2={displayBoundary.x + displayBoundary.width}
                  y2={displayBoundary.y + displayBoundary.height / 3}
                  stroke="rgba(255, 255, 255, 0.35)"
                  strokeWidth={1 / zoom}
                  strokeDasharray={`${5 / zoom} ${5 / zoom}`}
                />
                <line
                  x1={displayBoundary.x}
                  y1={displayBoundary.y + (displayBoundary.height * 2) / 3}
                  x2={displayBoundary.x + displayBoundary.width}
                  y2={displayBoundary.y + (displayBoundary.height * 2) / 3}
                  stroke="rgba(255, 255, 255, 0.35)"
                  strokeWidth={1 / zoom}
                  strokeDasharray={`${5 / zoom} ${5 / zoom}`}
                />
              </g>

              {/* Drag-to-Move Header Pill in Boundary Sizing Mode */}
              <g
                className="fc-wb-boundary-move-header"
                transform={`translate(${displayBoundary.x}, ${displayBoundary.y - 32 / zoom})`}
                style={{ cursor: 'move', pointerEvents: 'auto' }}
                onPointerDown={(e) => handleStartBoundaryGesture(e, 'move')}
              >
                <rect
                  x={0}
                  y={0}
                  width={Math.min(Math.max(displayBoundary.width, 140 / zoom), 180 / zoom)}
                  height={24 / zoom}
                  rx={5 / zoom}
                  fill="var(--fc-bg-surface, #1e293b)"
                  stroke="#3b82f6"
                  strokeWidth={1.5 / zoom}
                />
                <text
                  x={10 / zoom}
                  y={16 / zoom}
                  fill="#ffffff"
                  fontSize={11 / zoom}
                  fontWeight="600"
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  ⠿ Drag to Reposition
                </text>
              </g>

              {/* 8 Visual Resize Handles (Corners and Edges) */}
              {boundaryHandles.map((h) => {
                const handleR = Math.max(6 / zoom, 5);
                const hitR = Math.max(16 / zoom, 12);
                return (
                  <g
                    key={h.key}
                    className={`fc-wb-bhandle fc-wb-bhandle-${h.key}`}
                    style={{ cursor: h.cursor, pointerEvents: 'auto' }}
                  >
                    <circle
                      cx={h.x}
                      cy={h.y}
                      r={hitR}
                      fill="transparent"
                      onPointerDown={(e) => handleStartBoundaryGesture(e, h.key)}
                    />
                    <rect
                      x={h.x - handleR}
                      y={h.y - handleR}
                      width={handleR * 2}
                      height={handleR * 2}
                      rx={2 / zoom}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth={2 / zoom}
                      onPointerDown={(e) => handleStartBoundaryGesture(e, h.key)}
                    />
                  </g>
                );
              })}
            </g>
          </g>
        </svg>
      )}
    </div>
  );
}

/**
 * Calculates inner usable bounding box for text within each of the 7 flowchart shapes.
 */
export function getShapeTextBounds(shapeType, x, y, width, height) {
  switch (shapeType) {
    case 'rectangle':
      return {
        x: x + 8,
        y: y + 8,
        width: Math.max(width - 16, 20),
        height: Math.max(height - 16, 20),
      };
    case 'rounded_rectangle':
      return {
        x: x + 12,
        y: y + 8,
        width: Math.max(width - 24, 20),
        height: Math.max(height - 16, 20),
      };
    case 'circle': {
      const padW = width * 0.15;
      const padH = height * 0.15;
      return {
        x: x + padW,
        y: y + padH,
        width: Math.max(width - padW * 2, 20),
        height: Math.max(height - padH * 2, 20),
      };
    }
    case 'diamond': {
      const padW = width * 0.19;
      const padH = height * 0.19;
      return {
        x: x + padW,
        y: y + padH,
        width: Math.max(width - padW * 2, 20),
        height: Math.max(height - padH * 2, 20),
      };
    }
    case 'parallelogram': {
      const skew = Math.min(width * 0.22, 28);
      return {
        x: x + skew + 4,
        y: y + 8,
        width: Math.max(width - (skew * 2 + 8), 20),
        height: Math.max(height - 16, 20),
      };
    }
    case 'document': {
      const waveH = 14;
      return {
        x: x + 8,
        y: y + 8,
        width: Math.max(width - 16, 20),
        height: Math.max(height - waveH - 16, 20),
      };
    }
    case 'cylinder': {
      const rh = Math.min(height * 0.18, 22);
      return {
        x: x + 10,
        y: y + rh + 4,
        width: Math.max(width - 20, 20),
        height: Math.max(height - (rh * 2 + 8), 20),
      };
    }
    default:
      return {
        x: x + 8,
        y: y + 8,
        width: Math.max(width - 16, 20),
        height: Math.max(height - 16, 20),
      };
  }
}

/**
 * Helper to render editable shape inner text.
 */
function renderShapeText(el, bounds, geom = {}, isEditing = false) {
  if (!el.text || isEditing) return null;
  const fontSize = geom.fontSize || 14;
  const fontWeight = geom.fontWeight || 'normal';
  const textAlign = geom.textAlign || 'center';
  const isTransparent = geom.fillTransparent === true;
  const textColor = isTransparent ? (geom.strokeColor || '#0f172a') : '#ffffff';

  return (
    <foreignObject
      x={bounds.x}
      y={bounds.y}
      width={bounds.width}
      height={bounds.height}
      pointerEvents="none"
    >
      <div
        className="fc-wb-inner-text-container"
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent:
            textAlign === 'left' ? 'flex-start' : textAlign === 'right' ? 'flex-end' : 'center',
          textAlign,
          fontSize: `${fontSize}px`,
          fontWeight,
          color: textColor,
          lineHeight: 1.3,
          userSelect: 'none',
          wordBreak: 'break-word',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'break-word',
          overflow: 'hidden',
          padding: '2px 4px',
        }}
      >
        {el.text}
      </div>
    </foreignObject>
  );
}

/**
 * Helper to render shape selection bounding dashed box and corner resize handle.
 */
function renderShapeSelectionBox(x, y, w, h, el, handleStartResize, readOnly) {
  return (
    <g className="fc-wb-selection-box" pointerEvents="none">
      <rect
        x={x - 4}
        y={y - 4}
        width={w + 8}
        height={h + 8}
        rx="4"
        fill="none"
        stroke="#2563eb"
        strokeWidth="1.5"
        strokeDasharray="4 4"
      />
      {!readOnly && (
        <circle
          cx={x + w}
          cy={y + h}
          r={6}
          fill="#ffffff"
          stroke="#2563eb"
          strokeWidth="2"
          className="fc-wb-handle"
          pointerEvents="auto"
          onPointerDown={(e) => handleStartResize(e, el)}
          title="Resize shape"
        />
      )}
    </g>
  );
}

/**
 * Helper to render connection anchor ports (top, right, bottom, left) on hover.
 */
function renderPorts(el, x, y, w, h) {
  const ports = getElementPorts({ ...el, x, y, width: w, height: h });
  if (!ports) return null;

  return (
    <g className="fc-wb-shape-ports" pointerEvents="none">
      {['top', 'right', 'bottom', 'left'].map((key) => {
        const pt = ports[key];
        return (
          <circle
            key={key}
            cx={pt.x}
            cy={pt.y}
            r={3.5}
            fill="#ffffff"
            stroke="#475569"
            strokeWidth="1.5"
            opacity="0.65"
          />
        );
      })}
    </g>
  );
}

/**
 * Helper to render shape drawing preview.
 */
function renderShapeDrawPreview(gesture) {
  const { tool, startX, startY, currentX, currentY, color } = gesture;
  const x = Math.min(startX, currentX);
  const y = Math.min(startY, currentY);
  const w = Math.max(Math.abs(currentX - startX), 10);
  const h = Math.max(Math.abs(currentY - startY), 10);

  if (tool === WHITEBOARD_TOOL_MODES.CIRCLE) {
    return (
      <ellipse
        cx={x + w / 2}
        cy={y + h / 2}
        rx={w / 2}
        ry={h / 2}
        fill={color}
        fillOpacity="0.15"
        stroke={color}
        strokeWidth="2"
        strokeDasharray="4 4"
        pointerEvents="none"
      />
    );
  }

  if (tool === WHITEBOARD_TOOL_MODES.DIAMOND) {
    const points = `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`;
    return (
      <polygon
        points={points}
        fill={color}
        fillOpacity="0.15"
        stroke={color}
        strokeWidth="2"
        strokeDasharray="4 4"
        pointerEvents="none"
      />
    );
  }

  if (tool === WHITEBOARD_TOOL_MODES.PARALLELOGRAM) {
    const skew = Math.min(w * 0.22, 28);
    const points = `${x + skew},${y} ${x + w},${y} ${x + w - skew},${y + h} ${x},${y + h}`;
    return (
      <polygon
        points={points}
        fill={color}
        fillOpacity="0.15"
        stroke={color}
        strokeWidth="2"
        strokeDasharray="4 4"
        pointerEvents="none"
      />
    );
  }

  return (
    <rect
      x={x}
      y={y}
      width={w}
      height={h}
      rx={tool === WHITEBOARD_TOOL_MODES.ROUNDED_RECTANGLE ? 16 : 4}
      fill={color}
      fillOpacity="0.15"
      stroke={color}
      strokeWidth="2"
      strokeDasharray="4 4"
      pointerEvents="none"
    />
  );
}

/**
 * Helper to render connector drawing preview.
 */
function renderConnectorDrawPreview(gesture) {
  const { tool, startX, startY, currentX, currentY, color } = gesture;
  let path = `M ${startX} ${startY} L ${currentX} ${currentY}`;

  if (tool === WHITEBOARD_TOOL_MODES.ELBOW_ARROW) {
    path = calculateElbowPath(startX, startY, currentX, currentY).pathData;
  } else if (tool === WHITEBOARD_TOOL_MODES.CURVED_ARROW) {
    path = calculateCurvedPath(startX, startY, currentX, currentY).pathData;
  }

  return (
    <g className="fc-wb-connector-preview" pointerEvents="none">
      <path d={path} fill="none" stroke={color} strokeWidth="2.5" strokeDasharray="4 4" />
      <circle cx={startX} cy={startY} r={4} fill={color} />
      <circle cx={currentX} cy={currentY} r={4} fill={color} />
    </g>
  );
}
