/**
 * State definitions, color palettes, geometry helpers, and flowchart/connector
 * models for the collaborative batch whiteboard and flowchart editor.
 */

export const WHITEBOARD_TOOL_MODES = {
  SELECT: 'select',
  PAN: 'pan',
  STICKY: 'sticky',
  TEXT: 'text',
  // Standard shapes
  RECTANGLE: 'rectangle',
  CIRCLE: 'circle',
  PENCIL: 'pencil',
  // Flowchart shapes
  ROUNDED_RECTANGLE: 'rounded_rectangle',
  DIAMOND: 'diamond',
  PARALLELOGRAM: 'parallelogram',
  DOCUMENT: 'document',
  CYLINDER: 'cylinder',
  // Connector tools
  LINE: 'line',
  ARROW: 'arrow',
  ELBOW_ARROW: 'elbow_arrow',
  CURVED_ARROW: 'curved_arrow',
  CONNECTOR: 'connector',
  // Visual Crop tool
  CROP: 'crop',
};

export const WHITEBOARD_STICKY_COLORS = [
  { label: 'Yellow', value: '#fef08a', textDark: true },
  { label: 'Green', value: '#bbf7d0', textDark: true },
  { label: 'Blue', value: '#bae6fd', textDark: true },
  { label: 'Pink', value: '#fbcfe8', textDark: true },
  { label: 'Orange', value: '#fed7aa', textDark: true },
  { label: 'Purple', value: '#e9d5ff', textDark: true },
  { label: 'White', value: '#ffffff', textDark: true },
];

export const WHITEBOARD_SHAPE_COLORS = [
  { label: 'Slate', value: '#1e293b' },
  { label: 'Blue', value: '#2563eb' },
  { label: 'Teal', value: '#0d9488' },
  { label: 'Green', value: '#16a34a' },
  { label: 'Orange', value: '#ea580c' },
  { label: 'Red', value: '#dc2626' },
  { label: 'Purple', value: '#7c3aed' },
  { label: 'Pink', value: '#db2777' },
  { label: 'Dark Charcoal', value: '#0f172a' },
  { label: 'Pure White', value: '#ffffff' },
];

export const WHITEBOARD_BORDER_COLORS = [
  { label: 'Slate', value: '#334155' },
  { label: 'Blue', value: '#2563eb' },
  { label: 'Teal', value: '#0d9488' },
  { label: 'Green', value: '#16a34a' },
  { label: 'Orange', value: '#ea580c' },
  { label: 'Red', value: '#dc2626' },
  { label: 'Purple', value: '#7c3aed' },
  { label: 'White', value: '#ffffff' },
];

export const WHITEBOARD_CANVAS_PRESETS = [
  { label: '4K UHD (3840 × 2160)', width: 3840, height: 2160, isDefault: true },
  { label: '2K QHD (2560 × 1440)', width: 2560, height: 1440 },
  { label: 'Full HD (1920 × 1080)', width: 1920, height: 1080 },
  { label: 'Ultrawide (3440 × 1440)', width: 3440, height: 1440 },
  { label: 'A4 Landscape (1754 × 1240)', width: 1754, height: 1240 },
  { label: 'A4 Portrait (1240 × 1754)', width: 1240, height: 1754 },
  { label: 'A3 Landscape (2480 × 1754)', width: 2480, height: 1754 },
  { label: 'Extended Diagram (5000 × 3000)', width: 5000, height: 3000 },
  { label: 'Square Canvas (3000 × 3000)', width: 3000, height: 3000 },
  { label: 'Custom Dimensions…', width: 0, height: 0, isCustom: true },
];

export const WHITEBOARD_DOCUMENT_PRESETS = [
  { label: 'A4 Landscape', width: 1754, height: 1240, orientation: 'landscape', description: '297 × 210 mm' },
  { label: 'A4 Portrait', width: 1240, height: 1754, orientation: 'portrait', description: '210 × 297 mm' },
  { label: 'A3 Landscape', width: 2480, height: 1754, orientation: 'landscape', description: '420 × 297 mm' },
  { label: 'A3 Portrait', width: 1754, height: 2480, orientation: 'portrait', description: '297 × 420 mm' },
  { label: 'A2 Landscape', width: 3508, height: 2480, orientation: 'landscape', description: '594 × 420 mm' },
  { label: 'A2 Portrait', width: 2480, height: 3508, orientation: 'portrait', description: '420 × 594 mm' },
  { label: 'Letter Landscape', width: 1650, height: 1275, orientation: 'landscape', description: '11 × 8.5 in' },
  { label: 'Letter Portrait', width: 1275, height: 1650, orientation: 'portrait', description: '8.5 × 11 in' },
  { label: '4K UHD', width: 3840, height: 2160, orientation: 'landscape', description: '16:9 4K', isDefault: true },
  { label: 'Full HD', width: 1920, height: 1080, orientation: 'landscape', description: '16:9 1080p' },
  { label: 'Custom', width: 0, height: 0, isCustom: true },
];

export const DEFAULT_DOCUMENT_BOUNDARY = {
  x: 0,
  y: 0,
  width: 1754,
  height: 1240,
  preset: 'A4 Landscape',
};

/**
 * Counts how many elements extend outside the defined document boundary.
 */
export function countElementsOutsideBoundary(elements, boundary) {
  if (!elements || elements.length === 0 || !boundary) return 0;
  const bLeft = Number(boundary.x) || 0;
  const bTop = Number(boundary.y) || 0;
  const bRight = bLeft + (Number(boundary.width) || DEFAULT_CANVAS_WIDTH);
  const bBottom = bTop + (Number(boundary.height) || DEFAULT_CANVAS_HEIGHT);

  let outsideCount = 0;
  for (const el of elements) {
    const elW = el.width || 100;
    const elH = el.height || 100;
    const elLeft = el.x;
    const elTop = el.y;
    const elRight = el.x + elW;
    const elBottom = el.y + elH;

    if (elLeft < bLeft || elTop < bTop || elRight > bRight || elBottom > bBottom) {
      outsideCount++;
    }
  }
  return outsideCount;
}

export const DEFAULT_CANVAS_WIDTH = 3840;
export const DEFAULT_CANVAS_HEIGHT = 2160;

export const DEFAULT_STICKY_COLOR = '#fef08a';
export const DEFAULT_SHAPE_COLOR = '#2563eb';
export const DEFAULT_PENCIL_COLOR = '#1e293b';
export const DEFAULT_TEXT_COLOR = '#0f172a';

export const MIN_STICKY_WIDTH = 120;
export const MIN_STICKY_HEIGHT = 100;
export const DEFAULT_STICKY_WIDTH = 200;
export const DEFAULT_STICKY_HEIGHT = 180;

export const MIN_SHAPE_SIZE = 20;
export const DEFAULT_SHAPE_WIDTH = 160;
export const DEFAULT_SHAPE_HEIGHT = 90;

/**
 * Transforms screen coordinates (relative to whiteboard container) into world coordinates.
 */
export function screenToWorld({ x, y }, { zoom = 1, pan = { x: 0, y: 0 } }) {
  const safeZoom = Math.max(zoom, 0.05);
  return {
    x: (x - pan.x) / safeZoom,
    y: (y - pan.y) / safeZoom,
  };
}

/**
 * Transforms world coordinates into screen coordinates.
 */
export function worldToScreen({ x, y }, { zoom = 1, pan = { x: 0, y: 0 } }) {
  return {
    x: x * zoom + pan.x,
    y: y * zoom + pan.y,
  };
}

/**
 * Calculates connection ports for any element (top, right, bottom, left, center).
 */
export function getElementPorts(element) {
  if (!element) return null;
  const { type, x, y, width, height, geometry } = element;

  if (type === 'circle') {
    const r = geometry?.r || Math.max(width || 100, height || 100) / 2;
    return {
      top: { x, y: y - r, port: 'top' },
      bottom: { x, y: y + r, port: 'bottom' },
      left: { x: x - r, y, port: 'left' },
      right: { x: x + r, y, port: 'right' },
      center: { x, y, port: 'center' },
    };
  }

  const w = Math.max(width || DEFAULT_SHAPE_WIDTH, 20);
  const h = Math.max(height || DEFAULT_SHAPE_HEIGHT, 20);

  return {
    top: { x: x + w / 2, y, port: 'top' },
    bottom: { x: x + w / 2, y: y + h, port: 'bottom' },
    left: { x, y: y + h / 2, port: 'left' },
    right: { x: x + w, y: y + h / 2, port: 'right' },
    center: { x: x + w / 2, y: y + h / 2, port: 'center' },
  };
}

/**
 * Finds the nearest connection port on an element to a given world coordinate.
 */
export function getNearestElementPort(element, worldPos, maxDistance = 35) {
  const ports = getElementPorts(element);
  if (!ports || !worldPos) return null;

  let nearest = null;
  let minDist = Infinity;

  for (const key of ['top', 'right', 'bottom', 'left']) {
    const p = ports[key];
    const dist = Math.hypot(p.x - worldPos.x, p.y - worldPos.y);
    if (dist < minDist && dist <= maxDistance) {
      minDist = dist;
      nearest = p;
    }
  }

  return nearest;
}

/**
 * Calculates world coordinates for a connector based on its attached elements and ports.
 */
export function calculateConnectorCoordinates(connector, elementsMap) {
  if (!connector) return { x1: 0, y1: 0, x2: 0, y2: 0 };

  const geom = connector.geometry || {};
  let x1 = geom.x1 ?? connector.x;
  let y1 = geom.y1 ?? connector.y;
  let x2 = geom.x2 ?? connector.x + (connector.width || 120);
  let y2 = geom.y2 ?? connector.y + (connector.height || 0);

  // Derive source position from start element port if attached
  if (geom.startElementId && elementsMap?.has(geom.startElementId)) {
    const startEl = elementsMap.get(geom.startElementId);
    const ports = getElementPorts(startEl);
    if (ports && geom.startPort && ports[geom.startPort]) {
      x1 = ports[geom.startPort].x;
      y1 = ports[geom.startPort].y;
    } else if (ports) {
      x1 = ports.center.x;
      y1 = ports.center.y;
    }
  }

  // Derive target position from end element port if attached
  if (geom.endElementId && elementsMap?.has(geom.endElementId)) {
    const endEl = elementsMap.get(geom.endElementId);
    const ports = getElementPorts(endEl);
    if (ports && geom.endPort && ports[geom.endPort]) {
      x2 = ports[geom.endPort].x;
      y2 = ports[geom.endPort].y;
    } else if (ports) {
      x2 = ports.center.x;
      y2 = ports.center.y;
    }
  }

  return { x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2) };
}

/**
 * Calculates orthogonal elbow path points and SVG path data.
 */
export function calculateElbowPath(x1, y1, x2, y2, bendPoint = null) {
  let bx, by;
  if (bendPoint && bendPoint.x !== undefined && bendPoint.y !== undefined) {
    bx = bendPoint.x;
    by = bendPoint.y;
  } else {
    // Default midpoint bend
    bx = (x1 + x2) / 2;
    by = (y1 + y2) / 2;
  }

  // Orthogonal route: (x1, y1) -> (bx, y1) -> (bx, y2) -> (x2, y2)
  const pathData = `M ${x1} ${y1} L ${bx} ${y1} L ${bx} ${y2} L ${x2} ${y2}`;
  return {
    pathData,
    bendHandle: { x: bx, y: by },
  };
}

/**
 * Calculates curved bezier arrow path data.
 */
export function calculateCurvedPath(x1, y1, x2, y2, curveOffset = null) {
  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);

  // Normal vector perpendicular to line
  const nx = dist > 0 ? -dy / dist : 0;
  const ny = dist > 0 ? dx / dist : 0;

  const offset = curveOffset ?? Math.min(dist * 0.2, 40);
  const cx = midX + nx * offset;
  const cy = midY + ny * offset;

  const pathData = `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;
  return {
    pathData,
    controlPoint: { x: cx, y: cy },
  };
}

/**
 * Calculates bounding box for an individual whiteboard element.
 */
export function getWhiteboardElementBounds(element) {
  if (!element) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }

  const { type, x, y, width, height, geometry } = element;

  switch (type) {
    case 'sticky':
    case 'text':
    case 'rectangle':
    case 'rounded_rectangle':
    case 'diamond':
    case 'parallelogram':
    case 'document':
    case 'cylinder': {
      const w = Math.max(width || DEFAULT_SHAPE_WIDTH, 10);
      const h = Math.max(height || DEFAULT_SHAPE_HEIGHT, 10);
      return {
        minX: x,
        minY: y,
        maxX: x + w,
        maxY: y + h,
        width: w,
        height: h,
      };
    }
    case 'circle': {
      const r = geometry?.r || Math.max(width || 100, height || 100) / 2;
      return {
        minX: x - r,
        minY: y - r,
        maxX: x + r,
        maxY: y + r,
        width: r * 2,
        height: r * 2,
      };
    }
    case 'line':
    case 'arrow':
    case 'elbow_arrow':
    case 'curved_arrow':
    case 'connector': {
      const x1 = geometry?.x1 ?? x;
      const y1 = geometry?.y1 ?? y;
      const x2 = geometry?.x2 ?? x + (width || 100);
      const y2 = geometry?.y2 ?? y + (height || 0);
      const minX = Math.min(x1, x2);
      const minY = Math.min(y1, y2);
      const maxX = Math.max(x1, x2);
      const maxY = Math.max(y1, y2);
      return {
        minX,
        minY,
        maxX,
        maxY,
        width: Math.max(maxX - minX, 10),
        height: Math.max(maxY - minY, 10),
      };
    }
    case 'pencil': {
      const points = Array.isArray(geometry?.points) ? geometry.points : [];
      if (points.length === 0) {
        return { minX: x, minY: y, maxX: x + 10, maxY: y + 10, width: 10, height: 10 };
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const pt of points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
      return {
        minX,
        minY,
        maxX,
        maxY,
        width: Math.max(maxX - minX, 10),
        height: Math.max(maxY - minY, 10),
      };
    }
    default:
      return { minX: x, minY: y, maxX: x + 50, maxY: y + 50, width: 50, height: 50 };
  }
}

/**
 * Calculates collective bounding box for an array of whiteboard elements.
 */
export function getWhiteboardElementsBoundingBox(elements) {
  if (!Array.isArray(elements) || elements.length === 0) {
    return null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of elements) {
    const b = getWhiteboardElementBounds(el);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  if (minX === Infinity) return null;

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  };
}

/**
 * Calculates arrowhead points for whiteboard arrow element.
 */
export function calculateWhiteboardArrowhead(x1, y1, x2, y2, headLength = 14, headAngleDeg = 28) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headAngleRad = (headAngleDeg * Math.PI) / 180;

  const leftX = x2 - headLength * Math.cos(angle - headAngleRad);
  const leftY = y2 - headLength * Math.sin(angle - headAngleRad);
  const rightX = x2 - headLength * Math.cos(angle + headAngleRad);
  const rightY = y2 - headLength * Math.sin(angle + headAngleRad);

  return {
    tip: { x: x2, y: y2 },
    left: { x: leftX, y: leftY },
    right: { x: rightX, y: rightY },
    pathData: `M ${x2} ${y2} L ${leftX} ${leftY} M ${x2} ${y2} L ${rightX} ${rightY}`,
  };
}

/**
 * Converts array of world points into a smooth SVG path.
 */
export function pointsToSmoothSvgPath(points) {
  if (!Array.isArray(points) || points.length === 0) return '';
  if (points.length === 1) {
    return `M ${points[0].x} ${points[0].y} L ${points[0].x + 0.1} ${points[0].y + 0.1}`;
  }
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const xc = (points[i].x + points[i + 1].x) / 2;
    const yc = (points[i].y + points[i + 1].y) / 2;
    d += ` Q ${points[i].x} ${points[i].y}, ${xc} ${yc}`;
  }
  const last = points[points.length - 1];
  const secondLast = points[points.length - 2];
  d += ` Q ${secondLast.x} ${secondLast.y}, ${last.x} ${last.y}`;
  return d;
}

/**
 * Calculates content bounding box with recommended document dimensions and padding.
 */
export function calculateContentBoundingBoxWithPadding(elements, padding = 120) {
  const bbox = getWhiteboardElementsBoundingBox(elements);
  if (!bbox) {
    return {
      hasElements: false,
      elementCount: 0,
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
      width: 0,
      height: 0,
      recommendedWidth: DEFAULT_CANVAS_WIDTH,
      recommendedHeight: DEFAULT_CANVAS_HEIGHT,
      hasNegativeCoordinates: false,
    };
  }

  const recommendedWidth = Math.max(Math.ceil(bbox.width + padding * 2), 600);
  const recommendedHeight = Math.max(Math.ceil(bbox.height + padding * 2), 400);

  return {
    hasElements: true,
    elementCount: elements.length,
    minX: bbox.minX,
    minY: bbox.minY,
    maxX: bbox.maxX,
    maxY: bbox.maxY,
    width: Math.round(bbox.width),
    height: Math.round(bbox.height),
    recommendedWidth,
    recommendedHeight,
    hasNegativeCoordinates: bbox.minX < 0 || bbox.minY < 0,
  };
}

/**
 * Calculates shifted elements so all content coordinates start positively at targetPadding.
 * Preserves all connections, relative positions, geometry, and paths without distortion.
 */
export function shiftElementsToPositiveBounds(elements, targetPadding = 80) {
  if (!Array.isArray(elements) || elements.length === 0) return [];
  const bbox = getWhiteboardElementsBoundingBox(elements);
  if (!bbox) return elements;

  const shiftX = Math.round(targetPadding - bbox.minX);
  const shiftY = Math.round(targetPadding - bbox.minY);

  if (shiftX === 0 && shiftY === 0) return elements;

  return elements.map((el) => {
    const updated = {
      ...el,
      x: el.x + shiftX,
      y: el.y + shiftY,
    };

    if (el.geometry) {
      const g = { ...el.geometry };
      if (g.x1 !== undefined) g.x1 += shiftX;
      if (g.y1 !== undefined) g.y1 += shiftY;
      if (g.x2 !== undefined) g.x2 += shiftX;
      if (g.y2 !== undefined) g.y2 += shiftY;
      if (g.bendX !== undefined) g.bendX += shiftX;
      if (g.bendY !== undefined) g.bendY += shiftY;
      if (Array.isArray(g.points)) {
        g.points = g.points.map((pt) => ({
          x: pt.x + shiftX,
          y: pt.y + shiftY,
        }));
      }
      updated.geometry = g;
    }

    return updated;
  });
}

