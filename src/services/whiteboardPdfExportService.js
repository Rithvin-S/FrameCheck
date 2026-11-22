/**
 * Whiteboard PDF Export Service
 *
 * Exports collaborative flowcharts and saved whiteboards to PDF format using
 * structured element vector data and jsPDF.
 *
 * Features:
 * - Exports exact structured flowchart content (NOT a low-res viewport screenshot).
 * - Renders all 7 flowchart shapes (rectangle, rounded rectangle, circle, diamond,
 *   parallelogram, document, cylinder), sticky notes, multiline text, connectors,
 *   orthogonal elbow arrows, curved bezier arrows, and freehand pencil paths.
 * - Respects the custom document dimensions chosen by the reviewer.
 * - Automatically computes content bounds to ensure elements placed across the infinite
 *   working canvas are never accidentally clipped or distorted.
 * - Scales and aligns content proportionally when needed.
 * - Generates PDF independently from the saved whiteboard's data.
 */

import {
  calculateConnectorCoordinates,
  calculateCurvedPath,
  calculateElbowPath,
  calculateWhiteboardArrowhead,
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  getWhiteboardElementsBoundingBox,
} from './whiteboardState.js';

/**
 * Sanitizes string for safe filename generation.
 */
function sanitizeFilename(raw, fallback = 'whiteboard') {
  if (!raw) return fallback;
  return String(raw)
    .trim()
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || fallback;
}

/**
 * Converts hex color string (#RRGGBB or #RGB) to rgba string with specified opacity.
 */
function hexToRgba(hex, alpha = 1) {
  if (!hex || typeof hex !== 'string') return `rgba(37, 99, 235, ${alpha})`;
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean.split('').map((c) => c + c).join('');
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

/**
 * Determines whether a color is dark or light to pick contrasting text.
 */
function isColorDark(hex) {
  if (!hex || typeof hex !== 'string') return true;
  const clean = hex.replace('#', '').trim();
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const yiq = (r * 299 + g * 587 + b * 114) / 1000;
    return yiq < 128;
  }
  return true;
}

/**
 * Wraps text into lines that fit within maxWidth.
 */
function wrapCanvasText(ctx, text, maxWidth) {
  if (!text) return [];
  const lines = [];
  const paragraphs = String(text).split('\n');

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(testLine).width <= maxWidth) {
        currentLine = testLine;
      } else {
        if (currentLine) {
          lines.push(currentLine);
        }
        currentLine = word;
      }
    }
    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines;
}

/**
 * Renders multiline inner text inside a shape boundary with proper alignment.
 */
function drawShapeInnerText(ctx, text, x, y, width, height, geom = {}, scale = 1, isTransparent = false, strokeColor = '#2563eb') {
  if (!text) return;

  const fontSize = Math.max(Math.round((geom.fontSize || 14) * scale), 9);
  const fontWeight = geom.fontWeight || 'normal';
  const textAlign = geom.textAlign || 'center';

  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = textAlign;
  ctx.textBaseline = 'middle';

  // Choose contrasting text color: if transparent background, use dark text or stroke color
  if (isTransparent) {
    ctx.fillStyle = strokeColor || '#0f172a';
  } else {
    ctx.fillStyle = '#ffffff';
  }

  const maxTextWidth = Math.max(width - 16 * scale, 20);
  const lines = wrapCanvasText(ctx, text, maxTextWidth);
  const lineHeight = fontSize * 1.35;
  const totalHeight = lines.length * lineHeight;

  let startY = y + (height - totalHeight) / 2 + lineHeight / 2;

  for (const line of lines) {
    let lineX = x + width / 2;
    if (textAlign === 'left') {
      lineX = x + 10 * scale;
    } else if (textAlign === 'right') {
      lineX = x + width - 10 * scale;
    }
    ctx.fillText(line, lineX, startY);
    startY += lineHeight;
  }

  ctx.restore();
}

/**
 * Renders a rounded rectangle path.
 */
function drawRoundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/**
 * Draws an arrowhead on canvas at tip (tipX, tipY).
 */
function drawArrowheadOnCanvas(ctx, prevX, prevY, tipX, tipY, color, lineWidth, length = 14, angleDeg = 28) {
  const head = calculateWhiteboardArrowhead(prevX, prevY, tipX, tipY, length, angleDeg);
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(head.tip.x, head.tip.y);
  ctx.lineTo(head.left.x, head.left.y);
  ctx.lineTo(head.right.x, head.right.y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Renders an offscreen canvas containing all whiteboard elements mapped to the target document dimensions.
 */
export function renderWhiteboardToCanvas({
  whiteboard,
  elements = [],
  batchName = 'Batch',
  targetWidth,
  targetHeight,
  targetX = 0,
  targetY = 0,
  scaleToFit = false,
  margin = 80,
  includeBackground = true,
}) {
  const docW = Number(targetWidth || whiteboard.width) || DEFAULT_CANVAS_WIDTH;
  const docH = Number(targetHeight || whiteboard.height) || DEFAULT_CANVAS_HEIGHT;
  const originX = Number(targetX) || 0;
  const originY = Number(targetY) || 0;

  const canvas = document.createElement('canvas');
  // High-resolution canvas capped at max 4096 to prevent memory overflow while maintaining sharp text
  const maxDimension = 4096;
  const rasterScale = Math.min(1, maxDimension / Math.max(docW, docH));

  canvas.width = Math.round(docW * rasterScale);
  canvas.height = Math.round(docH * rasterScale);

  const ctx = canvas.getContext('2d');
  ctx.scale(rasterScale, rasterScale);

  // 1. Render Background
  if (includeBackground) {
    // Pure clean white background suitable for crisp PDF documents and printing
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, docW, docH);

    // Subtle fine dot grid pattern
    ctx.fillStyle = '#e2e8f0';
    const gridStep = 40;
    for (let gx = gridStep; gx < docW; gx += gridStep) {
      for (let gy = gridStep; gy < docH; gy += gridStep) {
        ctx.beginPath();
        ctx.arc(gx, gy, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Outer document border
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0, 0, docW, docH);
  }

  // If there are no elements, draw an informative banner and return
  if (!elements || elements.length === 0) {
    ctx.save();
    ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${whiteboard.name || 'Whiteboard'} (No Elements)`, docW / 2, docH / 2);
    ctx.restore();
    return canvas;
  }

  // 2. Compute coordinate mapping: Ensure visual boundary export area is respected
  // Strictly clip rendering to the crop document rectangle so content outside the crop is never rendered or bleeding
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, docW, docH);
  ctx.clip();

  const bbox = getWhiteboardElementsBoundingBox(elements);
  let scale = 1;
  let offsetX = -originX;
  let offsetY = -originY;

  if (scaleToFit && bbox) {
    const availW = docW - margin * 2;
    const availH = docH - margin * 2;

    // Calculate scale to fit all elements proportionally without distortion
    const fitScale = Math.min(
      availW / Math.max(bbox.width, 10),
      availH / Math.max(bbox.height, 10),
      1
    );

    scale = fitScale;
    const contentW = bbox.width * scale;
    const contentH = bbox.height * scale;

    offsetX = margin + (availW - contentW) / 2 - bbox.minX * scale;
    offsetY = margin + (availH - contentH) / 2 - bbox.minY * scale;
  }

  // Helper coordinate mapper
  const toDocX = (worldX) => worldX * scale + offsetX;
  const toDocY = (worldY) => worldY * scale + offsetY;
  const toDocW = (worldW) => (worldW || 0) * scale;
  const toDocH = (worldH) => (worldH || 0) * scale;

  // Map elements by ID for instant connector port lookups
  const elementsMap = new Map();
  elements.forEach((el) => {
    if (el?.id) elementsMap.set(el.id, el);
  });

  // Sort elements by zIndex ascending so background shapes render before foreground notes/connectors
  const sortedElements = [...elements].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  // 3. Render Flowchart Shapes & Stickies
  for (const el of sortedElements) {
    const curX = toDocX(el.x);
    const curY = toDocY(el.y);
    const curW = toDocW(el.width);
    const curH = toDocH(el.height);
    const geom = el.geometry || {};

    const fillColor = geom.fillColor || el.color || '#2563eb';
    const strokeColor = geom.strokeColor || el.color || '#2563eb';
    const strokeWidth = Math.max(Math.round((geom.strokeWidth || 2) * scale), 1.5);
    const isTransparent = geom.fillTransparent === true;
    const fillOpacity = isTransparent ? 0 : 0.22;

    // A. RECTANGLE (Process)
    if (el.type === 'rectangle') {
      ctx.save();
      drawRoundedRectPath(ctx, curX, curY, curW, curH, 4 * scale);
      if (!isTransparent) {
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
        ctx.fill();
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
      drawShapeInnerText(ctx, el.text, curX, curY, curW, curH, geom, scale, isTransparent, strokeColor);
      ctx.restore();
    }

    // B. ROUNDED RECTANGLE (Terminal / Start / End)
    else if (el.type === 'rounded_rectangle') {
      ctx.save();
      drawRoundedRectPath(ctx, curX, curY, curW, curH, 20 * scale);
      if (!isTransparent) {
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
        ctx.fill();
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
      drawShapeInnerText(ctx, el.text, curX, curY, curW, curH, geom, scale, isTransparent, strokeColor);
      ctx.restore();
    }

    // C. CIRCLE / ELLIPSE (Junction / Connector)
    else if (el.type === 'circle') {
      ctx.save();
      const rx = curW / 2;
      const ry = curH / 2;
      const cx = curX + rx;
      const cy = curY + ry;

      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(rx, 1), Math.max(ry, 1), 0, 0, Math.PI * 2);
      if (!isTransparent) {
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
        ctx.fill();
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
      drawShapeInnerText(ctx, el.text, curX, curY, curW, curH, geom, scale, isTransparent, strokeColor);
      ctx.restore();
    }

    // D. DIAMOND (Decision)
    else if (el.type === 'diamond') {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(curX + curW / 2, curY);
      ctx.lineTo(curX + curW, curY + curH / 2);
      ctx.lineTo(curX + curW / 2, curY + curH);
      ctx.lineTo(curX, curY + curH / 2);
      ctx.closePath();
      if (!isTransparent) {
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
        ctx.fill();
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.lineJoin = 'round';
      ctx.stroke();

      drawShapeInnerText(
        ctx,
        el.text,
        curX + curW * 0.15,
        curY + curH * 0.15,
        curW * 0.7,
        curH * 0.7,
        geom,
        scale,
        isTransparent,
        strokeColor
      );
      ctx.restore();
    }

    // E. PARALLELOGRAM (Data / Input-Output)
    else if (el.type === 'parallelogram') {
      ctx.save();
      const skew = Math.min(curW * 0.22, 28 * scale);
      ctx.beginPath();
      ctx.moveTo(curX + skew, curY);
      ctx.lineTo(curX + curW, curY);
      ctx.lineTo(curX + curW - skew, curY + curH);
      ctx.lineTo(curX, curY + curH);
      ctx.closePath();
      if (!isTransparent) {
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
        ctx.fill();
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.lineJoin = 'round';
      ctx.stroke();

      drawShapeInnerText(
        ctx,
        el.text,
        curX + skew * 0.8,
        curY,
        curW - skew * 1.6,
        curH,
        geom,
        scale,
        isTransparent,
        strokeColor
      );
      ctx.restore();
    }

    // F. DOCUMENT (Report / Document Shape with Wavy Bottom)
    else if (el.type === 'document') {
      ctx.save();
      const waveH = 12 * scale;
      ctx.beginPath();
      ctx.moveTo(curX, curY);
      ctx.lineTo(curX + curW, curY);
      ctx.lineTo(curX + curW, curY + curH - waveH);
      ctx.quadraticCurveTo(curX + curW * 0.75, curY + curH + 4 * scale, curX + curW * 0.5, curY + curH - waveH);
      ctx.quadraticCurveTo(curX + curW * 0.25, curY + curH - waveH * 2 - 2 * scale, curX, curY + curH - waveH);
      ctx.closePath();
      if (!isTransparent) {
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
        ctx.fill();
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.lineJoin = 'round';
      ctx.stroke();

      drawShapeInnerText(ctx, el.text, curX, curY, curW, curH - waveH, geom, scale, isTransparent, strokeColor);
      ctx.restore();
    }

    // G. CYLINDER (Database / Storage)
    else if (el.type === 'cylinder') {
      ctx.save();
      const rh = Math.min(curH * 0.18, 22 * scale);

      // Cylinder Body
      ctx.beginPath();
      ctx.moveTo(curX, curY + rh);
      ctx.lineTo(curX, curY + curH - rh);
      ctx.bezierCurveTo(
        curX,
        curY + curH,
        curX + curW,
        curY + curH,
        curX + curW,
        curY + curH - rh
      );
      ctx.lineTo(curX + curW, curY + rh);
      ctx.bezierCurveTo(
        curX + curW,
        curY + rh * 2,
        curX,
        curY + rh * 2,
        curX,
        curY + rh
      );
      ctx.closePath();

      if (!isTransparent) {
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
        ctx.fill();
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();

      // Top Cap Ellipse
      ctx.beginPath();
      ctx.ellipse(curX + curW / 2, curY + rh, curW / 2, rh, 0, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(fillColor, Math.min(fillOpacity + 0.15, 0.45));
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();

      drawShapeInnerText(ctx, el.text, curX, curY + rh, curW, curH - rh * 2, geom, scale, isTransparent, strokeColor);
      ctx.restore();
    }

    // H. STICKY NOTES
    else if (el.type === 'sticky') {
      ctx.save();
      // Drop Shadow
      ctx.shadowColor = 'rgba(0, 0, 0, 0.12)';
      ctx.shadowBlur = 10 * scale;
      ctx.shadowOffsetY = 4 * scale;

      drawRoundedRectPath(ctx, curX, curY, curW, curH, 8 * scale);
      ctx.fillStyle = el.color || '#fef08a';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.shadowColor = 'transparent';

      // Multiline Note Text
      const noteFontSize = Math.max(Math.round(13 * scale), 9);
      ctx.font = `normal ${noteFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';

      const padding = 12 * scale;
      const lines = wrapCanvasText(ctx, el.text || '', curW - padding * 2);
      let textY = curY + padding;
      const lineHeight = noteFontSize * 1.35;

      for (const line of lines) {
        if (textY + lineHeight > curY + curH - 24 * scale) break;
        ctx.fillText(line, curX + padding, textY);
        textY += lineHeight;
      }

      // Author Footer Tag
      if (el.creatorName) {
        ctx.font = `600 ${Math.max(Math.round(10 * scale), 8)}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
        ctx.fillText(el.creatorName, curX + padding, curY + curH - 16 * scale);
      }

      ctx.restore();
    }

    // I. PLAIN TEXT BOX
    else if (el.type === 'text') {
      ctx.save();
      const fontSize = Math.max(Math.round((geom.fontSize || 16) * scale), 10);
      ctx.font = `${geom.fontWeight || 'normal'} ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = el.color || '#0f172a';
      ctx.textAlign = geom.textAlign || 'left';
      ctx.textBaseline = 'top';

      const lines = wrapCanvasText(ctx, el.text || '', curW || 240 * scale);
      let textY = curY;
      const lineHeight = fontSize * 1.35;

      for (const line of lines) {
        let lineX = curX;
        if (geom.textAlign === 'center') {
          lineX = curX + curW / 2;
        } else if (geom.textAlign === 'right') {
          lineX = curX + curW;
        }
        ctx.fillText(line, lineX, textY);
        textY += lineHeight;
      }

      ctx.restore();
    }

    // J. FREEHAND PENCIL
    else if (el.type === 'pencil') {
      const points = Array.isArray(geom?.points) ? geom.points : [];
      if (points.length >= 2) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(toDocX(points[0].x), toDocY(points[0].y));
        for (let i = 1; i < points.length - 1; i++) {
          const xc = (points[i].x + points[i + 1].x) / 2;
          const yc = (points[i].y + points[i + 1].y) / 2;
          ctx.quadraticCurveTo(toDocX(points[i].x), toDocY(points[i].y), toDocX(xc), toDocY(yc));
        }
        const last = points[points.length - 1];
        ctx.lineTo(toDocX(last.x), toDocY(last.y));

        ctx.strokeStyle = el.color || '#1e293b';
        ctx.lineWidth = Math.max(Math.round(3 * scale), 1.5);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 4. Render Connectors (Lines, Directional Arrows, Orthogonal Elbows, Curved Arrows)
  for (const el of sortedElements) {
    if (
      el.type !== 'arrow' &&
      el.type !== 'line' &&
      el.type !== 'elbow_arrow' &&
      el.type !== 'curved_arrow' &&
      el.type !== 'connector'
    ) {
      continue;
    }

    const coords = calculateConnectorCoordinates(el, elementsMap);
    const geom = el.geometry || {};

    const x1 = toDocX(coords.x1);
    const y1 = toDocY(coords.y1);
    const x2 = toDocX(coords.x2);
    const y2 = toDocY(coords.y2);

    const strokeColor = geom.strokeColor || el.color || '#2563eb';
    const strokeWidth = Math.max(Math.round((geom.strokeWidth || 2.5) * scale), 1.8);
    const hasArrowhead = el.type === 'arrow' || el.type === 'elbow_arrow' || el.type === 'curved_arrow';

    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // A. Orthogonal Elbow Arrow
    if (el.type === 'elbow_arrow') {
      const bendPt =
        geom.bendX !== undefined
          ? { x: toDocX(geom.bendX), y: toDocY(geom.bendY) }
          : { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(bendPt.x, y1);
      ctx.lineTo(bendPt.x, y2);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      if (hasArrowhead) {
        drawArrowheadOnCanvas(ctx, bendPt.x, y2, x2, y2, strokeColor, strokeWidth, 14 * scale);
      }
    }

    // B. Curved Bezier Arrow
    else if (el.type === 'curved_arrow') {
      const curveRes = calculateCurvedPath(
        x1,
        y1,
        x2,
        y2,
        geom.curveOffset ? geom.curveOffset * scale : null
      );
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(curveRes.controlPoint.x, curveRes.controlPoint.y, x2, y2);
      ctx.stroke();

      if (hasArrowhead) {
        drawArrowheadOnCanvas(
          ctx,
          curveRes.controlPoint.x,
          curveRes.controlPoint.y,
          x2,
          y2,
          strokeColor,
          strokeWidth,
          14 * scale
        );
      }
    }

    // C. Straight Arrow / Line / Connector
    else {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      if (hasArrowhead) {
        drawArrowheadOnCanvas(ctx, x1, y1, x2, y2, strokeColor, strokeWidth, 14 * scale);
      }
    }

    ctx.restore();
  }

  // 5. Running Document Footer Tag
  if (includeBackground) {
    ctx.save();
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      `${batchName} — ${whiteboard.name || 'Whiteboard'} (${docW} × ${docH} px) • FrameCheck Export`,
      docW - 24,
      docH - 16
    );
    ctx.restore();
  }

  // Restore clipping context
  ctx.restore();

  return canvas;
}

/**
 * Exports a saved whiteboard to a downloadable PDF file.
 */
export async function exportWhiteboardToPdf({
  whiteboard,
  elements = [],
  batchName = 'Batch',
  targetWidth,
  targetHeight,
  targetX = 0,
  targetY = 0,
  scaleToFit = false,
}) {
  if (!whiteboard) {
    throw new Error('Whiteboard object is required for PDF export.');
  }

  const docW = Number(targetWidth || whiteboard.width) || DEFAULT_CANVAS_WIDTH;
  const docH = Number(targetHeight || whiteboard.height) || DEFAULT_CANVAS_HEIGHT;

  // 1. Render structured content to high-resolution offscreen canvas
  const canvas = renderWhiteboardToCanvas({
    whiteboard,
    elements,
    batchName,
    targetWidth: docW,
    targetHeight: docH,
    targetX,
    targetY,
    scaleToFit,
    includeBackground: true,
  });

  // 2. Instantiate jsPDF with matching document dimensions
  const { jsPDF } = await import('jspdf');

  // Convert pixels to PDF points (1 px = 0.75 pt)
  const pdfWidthPt = docW * 0.75;
  const pdfHeightPt = docH * 0.75;
  const orientation = docW >= docH ? 'landscape' : 'portrait';

  const doc = new jsPDF({
    orientation,
    unit: 'pt',
    format: [pdfWidthPt, pdfHeightPt],
    compress: true,
  });

  // 3. Add canvas PNG raster image into the document
  const imgData = canvas.toDataURL('image/png');
  doc.addImage(imgData, 'PNG', 0, 0, pdfWidthPt, pdfHeightPt, undefined, 'FAST');

  // 4. Set document metadata
  const docTitle = `${batchName} - ${whiteboard.name || 'Whiteboard Flowchart'}`;
  doc.setProperties({
    title: docTitle,
    subject: `Collaborative flowchart for ${batchName}`,
    author: 'FrameCheck Reviewer Workspace',
    creator: 'FrameCheck PDF Engine',
  });

  // 5. Generate clean filename and save
  const safeBatch = sanitizeFilename(batchName, 'batch');
  const safeBoard = sanitizeFilename(whiteboard.name, 'whiteboard');
  const filename = `${safeBatch}-${safeBoard}-flowchart.pdf`;

  doc.save(filename);

  return {
    success: true,
    filename,
    width: docW,
    height: docH,
    elementCount: elements.length,
  };
}
