import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CONTROL_0PPM_BYTES, CONTROL_0PPM_PNG_BASE64, CONTROL_0PPM_SHA256 } from '../src/ui/exampleAsset.js';

test('bundled example PNG is byte-for-byte the file in assets/ (not edited, resampled or recompressed)', () => {
  const bin = atob(CONTROL_0PPM_PNG_BASE64);
  const embedded = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const original = readFileSync(new URL('../../assets/soil-probe-control-0ppm.png', import.meta.url));
  assert.equal(embedded.length, CONTROL_0PPM_BYTES);
  assert.equal(original.length, embedded.length);
  assert.ok(embedded.every((b, i) => b === original[i]), 'embedded bytes differ from assets/soil-probe-control-0ppm.png');
  assert.equal(createHash('sha256').update(embedded).digest('hex'), CONTROL_0PPM_SHA256);
  assert.equal(createHash('sha256').update(original).digest('hex'), CONTROL_0PPM_SHA256);
  assert.deepEqual([...embedded.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature');
});

import { computeRoiStats, computeRotatedRoiStats } from '../src/core/pixels.js';

test('tilted box at 0° selects exactly the same pixels as the plain box', () => {
  const w = 30, h = 20, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = i % 7; d[i * 4 + 1] = (i * 3) % 251; d[i * 4 + 2] = (i * 5) % 256; d[i * 4 + 3] = 255; }
  const a = computeRoiStats(d, w, h, { x: 4, y: 3, w: 12, h: 9 });
  const b = computeRotatedRoiStats(d, w, h, { cx: 10, cy: 7.5, w: 12, h: 9, angleDeg: 0 });
  assert.equal(b.pixelCount, a.pixelCount);
  assert.equal(b.meanB, a.meanB);
  assert.equal(b.meanG, a.meanG);
});

test('tilted box keeps pixel values unchanged and selects about w × h pixels', () => {
  const w = 60, h = 60, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4 + 2] = 200; d[i * 4 + 1] = 90; d[i * 4 + 3] = 255; }
  const r = computeRotatedRoiStats(d, w, h, { cx: 30, cy: 30, w: 20, h: 10, angleDeg: 7.5 });
  assert.equal(r.meanB, 200);
  assert.equal(r.meanG, 90);
  assert.ok(Math.abs(r.pixelCount - 200) <= 8, `${r.pixelCount}`);
});
