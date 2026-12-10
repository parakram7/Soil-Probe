import type { Roi } from './types.js';

/** Rectangle in any coordinate space; w/h may be negative while dragging. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Make width/height positive. */
export function normalizeRect(r: Rect): Rect {
  const x = r.w < 0 ? r.x + r.w : r.x;
  const y = r.h < 0 ? r.y + r.h : r.y;
  return { x, y, w: Math.abs(r.w), h: Math.abs(r.h) };
}

/**
 * Map a rectangle drawn on a scaled preview back to ORIGINAL image pixels.
 * previewWidth/Height are the displayed size of the whole image; original
 * sizes are the decoded image dimensions. Result is integer and clamped.
 */
export function previewToOriginal(
  r: Rect,
  previewWidth: number,
  previewHeight: number,
  originalWidth: number,
  originalHeight: number,
): Roi {
  const n = normalizeRect(r);
  const sx = originalWidth / previewWidth;
  const sy = originalHeight / previewHeight;
  const x0 = Math.floor(n.x * sx);
  const y0 = Math.floor(n.y * sy);
  const x1 = Math.ceil((n.x + n.w) * sx);
  const y1 = Math.ceil((n.y + n.h) * sy);
  return clampRoi({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, originalWidth, originalHeight);
}

/** Map an original-pixel ROI to preview coordinates for drawing. */
export function originalToPreview(
  roi: Roi,
  previewWidth: number,
  previewHeight: number,
  originalWidth: number,
  originalHeight: number,
): Rect {
  const sx = previewWidth / originalWidth;
  const sy = previewHeight / originalHeight;
  return { x: roi.x * sx, y: roi.y * sy, w: roi.w * sx, h: roi.h * sy };
}

/** Clamp an ROI to the image and round to whole pixels. */
export function clampRoi(roi: Roi, width: number, height: number): Roi {
  const n = normalizeRect(roi);
  const x0 = Math.max(0, Math.min(width, Math.round(n.x)));
  const y0 = Math.max(0, Math.min(height, Math.round(n.y)));
  const x1 = Math.max(0, Math.min(width, Math.round(n.x + n.w)));
  const y1 = Math.max(0, Math.min(height, Math.round(n.y + n.h)));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** Default ROI: a centred rectangle covering a fraction of the image. */
export function defaultRoi(width: number, height: number, fraction = 0.2): Roi {
  const w = Math.max(1, Math.round(width * fraction));
  const h = Math.max(1, Math.round(height * fraction));
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h };
}

export function roisOverlap(a: Roi, b: Roi): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
