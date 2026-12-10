import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectGlowRoi } from '../src/core/autoDetect.js';
import { computeRoiStats } from '../src/core/pixels.js';

/** Synthetic photo: dark grey background; `inside(x,y)` pixels glow blue [r,g,b]. */
function img(w: number, h: number, inside: (x: number, y: number) => boolean, glow: [number, number, number] = [30, 100, 230], bg: [number, number, number] = [25, 27, 30]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = inside(x, y) ? glow : bg, i = (y * w + x) * 4;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  return d;
}
const inBox = (r: { x: number; y: number; w: number; h: number }, x0: number, y0: number, x1: number, y1: number) => r.x >= x0 && r.y >= y0 && r.x + r.w <= x1 && r.y + r.h <= y1;

test('square paper: box lies inside the paper and reads only glowing pixels', () => {
  const d = img(800, 600, (x, y) => x >= 300 && x < 500 && y >= 200 && y < 400);
  const r = detectGlowRoi(d, 800, 600)!;
  assert.ok(r, 'found'); assert.equal(r.method, 'standard');
  assert.ok(inBox(r.roi, 300, 200, 500, 400), JSON.stringify(r.roi));
  assert.ok(r.roi.w >= 80 && r.roi.h >= 80, 'box is a useful size');
  const st = computeRoiStats(d, 800, 600, r.roi);
  assert.equal(st.meanB, 230); assert.equal(st.meanG, 100);
});

test('tilted square and circle: box stays on glowing pixels', () => {
  const t = (12 * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const tilt = img(800, 600, (x, y) => { const dx = x - 400, dy = y - 300; const u = dx * c + dy * s, v = -dx * s + dy * c; return Math.abs(u) < 110 && Math.abs(v) < 110; });
  const a = detectGlowRoi(tilt, 800, 600)!;
  assert.ok(a.coverage >= 0.97); assert.equal(computeRoiStats(tilt, 800, 600, a.roi).meanB, 230);
  const circ = img(800, 600, (x, y) => (x - 380) ** 2 + (y - 320) ** 2 < 120 ** 2);
  const b = detectGlowRoi(circ, 800, 600)!;
  assert.ok(b.coverage >= 0.97); assert.equal(computeRoiStats(circ, 800, 600, b.roi).meanB, 230);
});

test('two papers: the larger one is chosen; small specks and thin streaks are ignored', () => {
  const d = img(900, 600, (x, y) => (x >= 100 && x < 260 && y >= 200 && y < 360) || (x >= 500 && x < 760 && y >= 150 && y < 410) || (x >= 20 && x < 26 && y >= 20 && y < 26) || (y >= 560 && y < 566));
  const r = detectGlowRoi(d, 900, 600)!;
  assert.ok(inBox(r.roi, 500, 150, 760, 410), JSON.stringify(r.roi));
});

test('dim photo uses the adaptive fallback; empty photo returns null', () => {
  const dim = img(600, 400, (x, y) => x >= 200 && x < 380 && y >= 120 && y < 300, [20, 45, 80]);
  const r = detectGlowRoi(dim, 600, 400)!;
  assert.equal(r.method, 'adaptive'); assert.ok(inBox(r.roi, 200, 120, 380, 300));
  assert.equal(detectGlowRoi(img(600, 400, () => false), 600, 400), null);
});
