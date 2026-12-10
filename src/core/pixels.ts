import type { Roi, RoiStats } from './types.js';
import { clampRoi } from './roi.js';

/** Running sums shared by every ROI shape, so all measurements use one accumulation. */
class Acc {
  n = 0; sumR = 0; sumG = 0; sumB = 0; sumB2 = 0; sumG2 = 0; clipped = 0; clippedG = 0;
  add(data: ArrayLike<number>, i: number): void {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    this.sumR += r;
    this.sumG += g;
    this.sumB += b;
    this.sumB2 += b * b;
    this.sumG2 += g * g;
    if (b >= 255) this.clipped++;
    if (g >= 255) this.clippedG++;
    this.n++;
  }
  stats(roi: Roi): RoiStats {
    const n = this.n;
    if (n === 0) {
      return { pixelCount: 0, meanR: NaN, meanG: NaN, meanB: NaN, sdB: NaN, clippedBluePct: NaN, sdG: NaN, clippedGreenPct: NaN, roi };
    }
    const meanB = this.sumB / n;
    const variance = Math.max(0, this.sumB2 / n - meanB * meanB);
    return {
      pixelCount: n,
      meanR: this.sumR / n,
      meanG: this.sumG / n,
      meanB,
      sdB: Math.sqrt(variance),
      clippedBluePct: (this.clipped / n) * 100,
      sdG: Math.sqrt(Math.max(0, this.sumG2 / n - (this.sumG / n) ** 2)),
      clippedGreenPct: (this.clippedG / n) * 100,
      roi,
    };
  }
}

function checkBuffer(data: ArrayLike<number>, width: number, height: number): void {
  if (data.length < width * height * 4) {
    throw new Error(`Pixel buffer too small: expected ${width * height * 4} bytes, got ${data.length}.`);
  }
}

/**
 * Compute ROI statistics from decoded 8-bit RGBA pixels (row-major, 4 bytes
 * per pixel, the layout of ImageData.data / Android Bitmap ARGB→RGBA copies).
 *
 * Values are "digital units, 0–255" of the decoded image. They are NOT
 * physical light units and JPEG values are generally not linear in light.
 * No contrast enhancement or normalisation is applied here.
 */
export function computeRoiStats(
  data: ArrayLike<number>,
  width: number,
  height: number,
  roiIn: Roi,
): RoiStats {
  checkBuffer(data, width, height);
  const roi = clampRoi(roiIn, width, height);
  const acc = new Acc();
  for (let y = roi.y; y < roi.y + roi.h; y++) {
    let i = (y * width + roi.x) * 4;
    for (let x = 0; x < roi.w; x++, i += 4) acc.add(data, i);
  }
  return acc.stats(roi);
}

/** A box turned by `angleDeg` (clockwise, image coordinates) about its centre, in original pixels. */
export interface RotatedRoi {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angleDeg: number;
}

/**
 * Same statistics for a tilted box. The image is NOT rotated or resampled: an original pixel is
 * selected when its centre lies inside the box, and its stored values are used unchanged.
 * `roi` in the result is the axis-aligned bounding box of the selection area (clamped).
 */
export function computeRotatedRoiStats(
  data: ArrayLike<number>,
  width: number,
  height: number,
  r: RotatedRoi,
): RoiStats {
  checkBuffer(data, width, height);
  const t = (r.angleDeg * Math.PI) / 180;
  const c = Math.cos(t), s = Math.sin(t);
  const hw = r.w / 2, hh = r.h / 2;
  const ex = Math.abs(hw * c) + Math.abs(hh * s), ey = Math.abs(hw * s) + Math.abs(hh * c);
  const bbox = clampRoi({ x: Math.floor(r.cx - ex), y: Math.floor(r.cy - ey), w: Math.ceil(2 * ex) + 2, h: Math.ceil(2 * ey) + 2 }, width, height);
  const acc = new Acc();
  for (let y = bbox.y; y < bbox.y + bbox.h; y++) {
    const dy = y + 0.5 - r.cy;
    for (let x = bbox.x; x < bbox.x + bbox.w; x++) {
      const dx = x + 0.5 - r.cx;
      // rotate the pixel centre into the box's own frame
      const u = dx * c + dy * s, v = -dx * s + dy * c;
      if (u >= -hw && u < hw && v >= -hh && v < hh) acc.add(data, (y * width + x) * 4);
    }
  }
  return acc.stats(bbox);
}
