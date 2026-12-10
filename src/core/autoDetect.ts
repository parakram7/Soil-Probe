/**
 * Automatic selection of the blue-glowing paper (square, circle or any blob) in a photo.
 *
 * Same idea and thresholds as the analysis that produced the calibration graphs (grid.py):
 *   1. blue-fluorescence mask  B > 90, B − R > 60, B − G > 15   (an adaptive fallback is used only
 *      when that finds nothing, e.g. a darker photo);
 *   2. 4-connected regions on a downsampled grid; the largest plausible region is the paper;
 *   3. the region is eroded inward by 20 % of its smaller side to stay away from the edges;
 *   4. the measurement box is the bounding box of that eroded core, shrunk until at least 97 % of the
 *      pixels inside it are glowing pixels, so the box holds (almost) only the luminescent paper.
 * The returned box is then measured with the normal pixel code (computeRoiStats). Pure function: no DOM.
 */
import type { Roi } from './types.js';

export interface GlowDetection {
  /** Measurement box inside the glowing region (original pixels). */
  roi: Roi;
  /** Bounding box of the whole glowing region. */
  region: Roi;
  /** Fraction of pixels inside `roi` that pass the glow mask. */
  coverage: number;
  /** Which mask found it. */
  method: 'standard' | 'adaptive';
  /** Number of plausible glowing regions in the photo (the largest is used). */
  regions: number;
}

type Px = ArrayLike<number>;

function standardMask(d: Px, i: number): boolean {
  const r = d[i], g = d[i + 1], b = d[i + 2];
  return b > 90 && b - r > 60 && b - g > 15;
}

/** Adaptive threshold from the brightest blue-dominant pixels (fallback for dim photos). */
function adaptiveThreshold(d: Px, w: number, h: number, s: number): number | null {
  const vals: number[] = [];
  for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) {
    const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
    if (b - Math.max(r, g) > 15) vals.push(b);
  }
  if (vals.length < 20) return null;
  vals.sort((a, c) => a - c);
  const p99 = vals[Math.floor(vals.length * 0.99)];
  return Math.max(35, 0.45 * p99);
}

function gridMask(d: Px, w: number, h: number, s: number, test: (i: number) => boolean): { m: Uint8Array; gw: number; gh: number } {
  const gw = Math.ceil(w / s), gh = Math.ceil(h / s);
  const m = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const x = Math.min(w - 1, gx * s), y = Math.min(h - 1, gy * s);
    if (test((y * w + x) * 4)) m[gy * gw + gx] = 1;
  }
  return { m, gw, gh };
}

interface Comp { cells: number[]; x0: number; y0: number; x1: number; y1: number }

function components(m: Uint8Array, gw: number, gh: number): Comp[] {
  const lab = new Int32Array(gw * gh);
  const out: Comp[] = [];
  const q: number[] = [];
  for (let start = 0; start < m.length; start++) {
    if (!m[start] || lab[start]) continue;
    const id = out.length + 1;
    const c: Comp = { cells: [], x0: gw, y0: gh, x1: -1, y1: -1 };
    lab[start] = id; q.length = 0; q.push(start);
    while (q.length) {
      const k = q.pop()!;
      c.cells.push(k);
      const x = k % gw, y = (k - x) / gw;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      if (x > 0 && m[k - 1] && !lab[k - 1]) { lab[k - 1] = id; q.push(k - 1); }
      if (x < gw - 1 && m[k + 1] && !lab[k + 1]) { lab[k + 1] = id; q.push(k + 1); }
      if (y > 0 && m[k - gw] && !lab[k - gw]) { lab[k - gw] = id; q.push(k - gw); }
      if (y < gh - 1 && m[k + gw] && !lab[k + gw]) { lab[k + gw] = id; q.push(k + gw); }
    }
    out.push(c);
  }
  return out;
}

function detectWith(d: Px, w: number, h: number, s: number, test: (i: number) => boolean, method: GlowDetection['method']): GlowDetection | null {
  const { m, gw, gh } = gridMask(d, w, h, s, test);
  const minCells = Math.max(30, Math.round(gw * gh * 0.002));
  const comps = components(m, gw, gh).filter((c) => {
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    return c.cells.length >= minCells && Math.max(bw, bh) / Math.min(bw, bh) <= 2.5 && c.cells.length / (bw * bh) >= 0.35;
  });
  if (!comps.length) return null;
  const c = comps.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
  // Erode the region inward by 20 % of its smaller side (in grid cells).
  const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
  const pad = 1;
  const lw = bw + 2 * pad, lh = bh + 2 * pad;
  let cur = new Uint8Array(lw * lh);
  for (const k of c.cells) { const x = k % gw, y = (k - x) / gw; cur[(y - c.y0 + pad) * lw + (x - c.x0 + pad)] = 1; }
  const steps = Math.max(1, Math.round(0.2 * Math.min(bw, bh)));
  for (let it = 0; it < steps; it++) {
    const nx = new Uint8Array(lw * lh);
    for (let y = 1; y < lh - 1; y++) for (let x = 1; x < lw - 1; x++) {
      const k = y * lw + x;
      nx[k] = cur[k] & cur[k - 1] & cur[k + 1] & cur[k - lw] & cur[k + lw];
    }
    cur = nx;
  }
  let ex0 = lw, ey0 = lh, ex1 = -1, ey1 = -1;
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) if (cur[y * lw + x]) { if (x < ex0) ex0 = x; if (x > ex1) ex1 = x; if (y < ey0) ey0 = y; if (y > ey1) ey1 = y; }
  const region: Roi = { x: c.x0 * s, y: c.y0 * s, w: Math.min(w - c.x0 * s, bw * s), h: Math.min(h - c.y0 * s, bh * s) };
  // Core box in full-resolution pixels (fall back to the region's central 40 % if erosion removed everything).
  let box: Roi = ex1 >= ex0
    ? { x: (c.x0 + ex0 - pad) * s, y: (c.y0 + ey0 - pad) * s, w: (ex1 - ex0 + 1) * s, h: (ey1 - ey0 + 1) * s }
    : { x: region.x + Math.round(region.w * 0.3), y: region.y + Math.round(region.h * 0.3), w: Math.round(region.w * 0.4), h: Math.round(region.h * 0.4) };
  const coverageOf = (b: Roi) => {
    let n = 0, ok = 0;
    const st = Math.max(1, Math.floor(Math.min(b.w, b.h) / 60));
    for (let y = b.y; y < b.y + b.h; y += st) for (let x = b.x; x < b.x + b.w; x += st) { n++; if (test((Math.min(h - 1, y) * w + Math.min(w - 1, x)) * 4)) ok++; }
    return n ? ok / n : 0;
  };
  let cov = coverageOf(box);
  for (let k = 0; k < 12 && cov < 0.97 && box.w > 8 && box.h > 8; k++) {
    const dx = Math.max(1, Math.round(box.w * 0.05)), dy = Math.max(1, Math.round(box.h * 0.05));
    box = { x: box.x + dx, y: box.y + dy, w: box.w - 2 * dx, h: box.h - 2 * dy };
    cov = coverageOf(box);
  }
  box = { x: Math.max(0, Math.round(box.x)), y: Math.max(0, Math.round(box.y)), w: Math.max(1, Math.min(w - box.x, Math.round(box.w))), h: Math.max(1, Math.min(h - box.y, Math.round(box.h))) };
  return { roi: box, region, coverage: cov, method, regions: comps.length };
}

/** Find the glowing paper and return a measurement box inside it, or null if none is found. */
export function detectGlowRoi(data: Px, width: number, height: number): GlowDetection | null {
  if (data.length < width * height * 4 || width < 8 || height < 8) return null;
  const s = Math.max(1, Math.round(Math.max(width, height) / 500));
  const std = detectWith(data, width, height, s, (i) => standardMask(data, i), 'standard');
  if (std) return std;
  const thr = adaptiveThreshold(data, width, height, s);
  if (thr === null) return null;
  return detectWith(data, width, height, s, (i) => {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    return b > thr && b - Math.max(r, g) > 0.25 * thr;
  }, 'adaptive');
}
