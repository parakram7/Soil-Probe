import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assessCorrection, CC_LIMITS, innerRoi, interpolateBlue, layoutBoxes, renderSimulatedPhoto, SIMULATED_CARD, SIM_STRIP_TRUE, simulatedCamera, validateRef,
  type CardProfile, type CorrectionInput,
} from '../src/core/cameraCorrection.js';
import { computeRoiStats } from '../src/core/pixels.js';
import type { Roi, RoiStats } from '../src/core/types.js';
import { resultsCsv, type FarmerRecord } from '../src/farmer/store.js';
import { missingKeys } from '../src/farmer/i18n.js';
import { makeImage } from './helpers.js';

const LAB: [number, number, number] = [50, 100, 150];
const PHOTO: [number, number, number] = [60, 120, 180];

test('camera correction: spec example — lab [50,100,150], photo [60,120,180], strip 144 → 120', () => {
  const r = interpolateBlue(144, PHOTO, LAB);
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.value, 120); assert.equal(r.segment, 'medium-bright'); }
});

test('camera correction: dim-to-medium interval, decimals preserved', () => {
  const r = interpolateBlue(90, PHOTO, LAB);            // halfway between 60 and 120 → 75
  assert.ok(r.ok && r.value === 75 && r.segment === 'dim-medium');
  const r2 = interpolateBlue(61, PHOTO, LAB);           // 50 + 1 × 50/60
  assert.ok(r2.ok && Math.abs(r2.value - (50 + 50 / 60)) < 1e-12);
});

test('camera correction: exact endpoints map to the laboratory values', () => {
  for (let i = 0; i < 3; i++) {
    const r = interpolateBlue(PHOTO[i], PHOTO, LAB);
    assert.ok(r.ok, `endpoint ${PHOTO[i]}`);
    if (r.ok) assert.equal(r.value, LAB[i]);
  }
});

test('camera correction: no extrapolation outside Dim–Bright', () => {
  assert.deepEqual(interpolateBlue(59.99, PHOTO, LAB), { ok: false, side: 'below' });
  assert.deepEqual(interpolateBlue(180.01, PHOTO, LAB), { ok: false, side: 'above' });
  assert.deepEqual(interpolateBlue(NaN, PHOTO, LAB), { ok: false, side: 'below' });
});

test('camera correction: card profile validation', () => {
  assert.deepEqual(validateRef([50, 100, 150], 'CARD-1'), []);
  assert.match(validateRef([100, 50, 150], 'CARD-1').join(' '), /increase/);
  assert.match(validateRef([50, 52, 150], 'CARD-1').join(' '), /differ/);
  assert.match(validateRef([50, 100, 300], 'CARD-1').join(' '), /between 0 and 255/);
  assert.match(validateRef([50, NaN, 150], 'CARD-1').join(' '), /numbers/);
  assert.match(validateRef([50, 100, 150], '  ').join(' '), /card ID/);
});

const st = (meanB: number, extra: Partial<RoiStats> = {}): RoiStats => ({ pixelCount: 900, meanR: 20, meanG: meanB * 0.4, meanB, sdB: 1, clippedBluePct: 0, roi: { x: 0, y: 0, w: 30, h: 30 }, ...extra });
const BOXES = { strip: { x: 0, y: 0, w: 40, h: 40 }, dim: { x: 100, y: 0, w: 30, h: 20 }, medium: { x: 100, y: 40, w: 30, h: 20 }, bright: { x: 100, y: 80, w: 30, h: 20 } };
const CARD: CardProfile = { id: 'CARD-T', ref: LAB, source: 'measured', createdAt: '2026-11-21' };
const input = (strip: number, p: (RoiStats | null)[], boxes: CorrectionInput['boxes'] = BOXES): CorrectionInput => ({ strip: st(strip), patches: { dim: p[0], medium: p[1], bright: p[2] }, boxes });

test('assessCorrection: corrected value, raw values kept', () => {
  const r = assessCorrection(input(144, [st(60), st(120), st(180)]), CARD);
  assert.equal(r.status, 'corrected'); assert.equal(r.correctedBlue, 120); assert.equal(r.rawBlue, 144); assert.equal(r.cardId, 'CARD-T');
  assert.deepEqual(r.patchBlue, [60, 120, 180]);
});

test('assessCorrection: missing card patch → check boxes', () => {
  const none = assessCorrection(input(144, [st(60), null, st(180)]), CARD);
  assert.equal(none.status, 'check_boxes'); assert.equal(none.reason, 'patch_missing');
  const dark = assessCorrection(input(144, [st(4), st(5), st(6)]), CARD);   // boxes on the dark background
  assert.equal(dark.status, 'check_boxes'); assert.equal(dark.reason, 'patch_missing');
  assert.equal(dark.correctedBlue, null);
});

test('assessCorrection: overlap, order and too-close patches → check boxes', () => {
  const ov = assessCorrection(input(144, [st(60), st(120), st(180)], { ...BOXES, medium: { x: 105, y: 10, w: 30, h: 20 } }), CARD);
  assert.equal(ov.status, 'check_boxes'); assert.equal(ov.reason, 'boxes_overlap');
  const order = assessCorrection(input(144, [st(120), st(60), st(180)]), CARD);
  assert.equal(order.status, 'check_boxes'); assert.equal(order.reason, 'patch_order');
  const close = assessCorrection(input(144, [st(60), st(60 + CC_LIMITS.minPatchGap - 1), st(180)]), CARD);
  assert.equal(close.status, 'check_boxes'); assert.equal(close.reason, 'patch_close');
});

test('assessCorrection: washed-out patch → retake (takes priority)', () => {
  const r = assessCorrection(input(144, [st(60), st(120), st(250, { clippedBluePct: 30 })]), CARD);
  assert.equal(r.status, 'retake_clipped'); assert.equal(r.reason, 'patch_clipped'); assert.equal(r.correctedBlue, null);
  assert.equal(r.patchClippedPct[2], 30);
});

test('assessCorrection: strip outside the reference range → no value, no retake', () => {
  const lo = assessCorrection(input(40, [st(60), st(120), st(180)]), CARD);
  assert.equal(lo.status, 'outside_range'); assert.equal(lo.reason, 'strip_below'); assert.equal(lo.correctedBlue, null);
  const hi = assessCorrection(input(200, [st(60), st(120), st(180)]), CARD);
  assert.equal(hi.status, 'outside_range'); assert.equal(hi.reason, 'strip_above');
});

test('assessCorrection: no calibrated card → raw readings only (no_profile)', () => {
  const r = assessCorrection(input(144, [st(60), st(120), st(180)]), null);
  assert.equal(r.status, 'no_profile'); assert.equal(r.correctedBlue, null); assert.equal(r.rawBlue, 144);
});

test('inner sampling leaves out the box border', () => {
  // patch 60 px wide with a bright 3 px frame: the inner 70% sees only the patch body
  const w = 100, hgt = 100, img = makeImage(w, hgt, [255, 255, 255], { x: 23, y: 23, w: 54, h: 54, rgb: [10, 20, 100] });
  const box: Roi = { x: 20, y: 20, w: 60, h: 60 };
  assert.equal(computeRoiStats(img, w, hgt, innerRoi(box)).meanB, 100);
  assert.ok(computeRoiStats(img, w, hgt, box).meanB > 100);
});

test('demo: simulated camera — raw strip moves with exposure, corrected stays within ±1.5 of 120 while in range', () => {
  const measure = (e: number) => {
    const p = renderSimulatedPhoto(e);
    const m = (k: 'strip' | 'dim' | 'medium' | 'bright') => computeRoiStats(p.data, p.width, p.height, innerRoi(p.boxes[k]));
    return assessCorrection({ strip: m('strip'), patches: { dim: m('dim'), medium: m('medium'), bright: m('bright') }, boxes: p.boxes }, SIMULATED_CARD);
  };
  const a = measure(0.6), b = measure(1.0), c = measure(1.4);
  assert.ok(a.rawBlue < b.rawBlue && b.rawBlue < c.rawBlue);
  assert.ok(c.rawBlue - a.rawBlue > 50, 'raw reading moves a lot');
  for (const r of [a, b, c]) { assert.equal(r.status, 'corrected'); assert.ok(Math.abs(r.correctedBlue! - SIM_STRIP_TRUE) < 1.5, String(r.correctedBlue)); }
  const over = measure(1.9);       // bright patch clips in the simulated camera
  assert.equal(over.status, 'retake_clipped');
  assert.equal(simulatedCamera(150, 1.9), 255);
});

test('suggested boxes do not overlap and follow the guide (strip left, Dim/Medium/Bright top to bottom)', () => {
  const b = layoutBoxes(4032, 3024);
  assert.ok(b.strip.x + b.strip.w < b.dim.x);
  assert.ok(b.dim.y + b.dim.h <= b.medium.y && b.medium.y + b.medium.h <= b.bright.y);
});

test('simulated card is marked simulated and frozen (never a measured profile)', () => {
  assert.equal(SIMULATED_CARD.source, 'simulated');
  assert.ok(Object.isFrozen(SIMULATED_CARD));
});

test('results CSV: correction columns; old saved results (no correction field) still export', () => {
  const base: FarmerRecord = { id: 'a', date: '2026-11-21T00:00:00Z', field: 'F', district: '', state: '', status: 'checking', value: null, units: 'mg/L', profileId: 'p', profileVersion: '1', meanBlue: 144, meanGreen: 60, strips: 1 };
  const csv = resultsCsv([
    base,
    { ...base, id: 'b', correction: { status: 'corrected', cardId: 'CARD-T', rawBlue: 144, rawGreen: 60, patchBlue: [60, 120, 180], correctedBlue: 120, message: null } },
    { ...base, id: 'c', correction: { status: 'outside_range', cardId: 'CARD-T', rawBlue: 200, rawGreen: 70, patchBlue: [60, 120, 180], correctedBlue: null, message: 'strip_above' } },
  ]).trim().split('\n');
  assert.match(csv[0], /correction_status,card_id,patch_dim_blue,patch_medium_blue,patch_bright_blue,corrected_blue,correction_message$/);
  assert.match(csv[1], /,uncorrected,,,,,,$/);
  assert.match(csv[2], /,corrected,CARD-T,60\.00,120\.00,180\.00,120\.00,$/);
  assert.match(csv[3], /,outside_range,CARD-T,60\.00,120\.00,180\.00,,strip_above$/);
});

test('camera correction strings exist in English and Hindi', () => {
  const m = missingKeys();
  assert.deepEqual(m.hi.filter((k) => k.startsWith('cc')), []);
  assert.deepEqual(m.en.filter((k) => k.startsWith('cc')), []);
});
