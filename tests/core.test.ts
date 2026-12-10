import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRoiStats } from '../src/core/pixels.js';
import { clampRoi, normalizeRect, originalToPreview, previewToOriginal } from '../src/core/roi.js';
import { backgroundCorrect, blankNormalise, photoSignal } from '../src/core/response.js';
import { linearRegression } from '../src/core/stats.js';
import { aggregatePreparations, computeCalibration, makeSnapshot, provisionalLimits } from '../src/core/calibration.js';
import { analyseSample, applyDilution, estimateFlags, inversePredict, limitsFor } from '../src/core/predict.js';
import { detectImageFormat, unsupportedFormatMessage } from '../src/core/fileFormat.js';
import { validationMetrics } from '../src/core/validation.js';
import { acquisitionWarnings, roiWarnings } from '../src/core/quality.js';
import { setExcluded } from '../src/core/session.js';
import { DEFAULT_THRESHOLDS } from '../src/core/types.js';
import { close, makeImage, photo, sessionWith, stdRow } from './helpers.js';

/* ---------- Blue-channel extraction ---------- */

test('ROI stats on a known pixel array', () => {
  // 4x2 image, blue values 0..7 left-to-right, top-to-bottom
  const w = 4, h = 2;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = 100; d[i * 4 + 1] = 50; d[i * 4 + 2] = i; d[i * 4 + 3] = 255; }
  const s = computeRoiStats(d, w, h, { x: 1, y: 0, w: 2, h: 2 }); // blues 1,2,5,6
  assert.equal(s.pixelCount, 4);
  assert.equal(s.meanR, 100);
  assert.equal(s.meanG, 50);
  assert.equal(s.meanB, 3.5);
  assert.ok(close(s.sdB, Math.sqrt(((2.5 ** 2) * 2 + (1.5 ** 2) * 2) / 4)));
  assert.equal(s.clippedBluePct, 0);
});

test('ROI stats read only the ROI and count blue clipping at 255', () => {
  const d = makeImage(20, 10, [0, 0, 10], { x: 5, y: 2, w: 4, h: 5, rgb: [30, 60, 255] });
  const inside = computeRoiStats(d, 20, 10, { x: 5, y: 2, w: 4, h: 5 });
  assert.equal(inside.meanB, 255);
  assert.equal(inside.clippedBluePct, 100);
  assert.equal(inside.meanR, 30);
  const half = computeRoiStats(d, 20, 10, { x: 3, y: 2, w: 4, h: 5 }); // 2 cols outside, 2 inside
  assert.equal(half.meanB, (10 + 255) / 2);
  assert.equal(half.clippedBluePct, 50);
});

test('ROI outside the image is clamped; empty ROI gives NaN, not zero', () => {
  const d = makeImage(10, 10, [1, 2, 3]);
  const s = computeRoiStats(d, 10, 10, { x: 8, y: 8, w: 10, h: 10 });
  assert.equal(s.pixelCount, 4);
  const e = computeRoiStats(d, 10, 10, { x: 20, y: 20, w: 5, h: 5 });
  assert.equal(e.pixelCount, 0);
  assert.ok(Number.isNaN(e.meanB));
  assert.throws(() => computeRoiStats(new Uint8ClampedArray(10), 10, 10, { x: 0, y: 0, w: 1, h: 1 }));
});

/* ---------- ROI mapping ---------- */

test('preview → original mapping scales and rounds outward', () => {
  // 4000x3000 original shown at 800x600 (scale 5)
  const r = previewToOriginal({ x: 100, y: 50, w: 200, h: 100 }, 800, 600, 4000, 3000);
  assert.deepEqual(r, { x: 500, y: 250, w: 1000, h: 500 });
  const back = originalToPreview(r, 800, 600, 4000, 3000);
  assert.deepEqual(back, { x: 100, y: 50, w: 200, h: 100 });
});

test('mapping handles reversed drags, non-uniform scale and clamping', () => {
  assert.deepEqual(normalizeRect({ x: 10, y: 10, w: -5, h: -4 }), { x: 5, y: 6, w: 5, h: 4 });
  const r = previewToOriginal({ x: 300, y: 300, w: -100, h: -100 }, 400, 300, 1000, 900);
  assert.deepEqual(r, { x: 500, y: 600, w: 250, h: 300 });
  const c = previewToOriginal({ x: 350, y: 250, w: 100, h: 100 }, 400, 300, 1000, 900);
  assert.equal(c.x + c.w, 1000);
  assert.equal(c.y + c.h, 900);
  assert.deepEqual(clampRoi({ x: -5, y: -5, w: 10, h: 10 }, 100, 100), { x: 0, y: 0, w: 5, h: 5 });
});

/* ---------- Background correction and blank normalisation ---------- */

test('background correction subtracts background ROI mean blue', () => {
  assert.equal(backgroundCorrect(180, 12.5), 167.5);
  const method = { backgroundCorrection: true, responseMode: 'mean_blue' as const };
  assert.equal(photoSignal(photo(180, 12.5), method).value, 167.5);
  const missing = photoSignal(photo(180), method);
  assert.equal(missing.ok, false);
  assert.match(missing.error!, /background ROI/);
  assert.equal(photoSignal(photo(180, 12.5), { ...method, backgroundCorrection: false }).value, 180);
});

test('blank normalisation divides by the blank and refuses near-zero blanks', () => {
  assert.equal(blankNormalise(150, 200, 5).value, 0.75);
  assert.equal(blankNormalise(150, 3, 5).ok, false);
  assert.equal(blankNormalise(150, 0, 5).ok, false);
  assert.equal(blankNormalise(150, -20, 5).ok, false);
  assert.equal(blankNormalise(150, null, 5).ok, false);
  // non-positive sample signal is kept, not replaced
  assert.equal(blankNormalise(-10, 200, 5).value, -0.05);
});

test('normalised calibration uses mean of blank preparations as B0', () => {
  const rows = [
    stdRow(0, 'A', 210, { bgB: 10 }), stdRow(0, 'B', 190, { bgB: 10 }),
    stdRow(2, 'A', 170, { bgB: 10 }), stdRow(4, 'A', 130, { bgB: 10 }), stdRow(6, 'A', 90, { bgB: 10 }),
  ];
  const s = sessionWith(rows, { backgroundCorrection: true, responseMode: 'blank_normalised' });
  const cal = computeCalibration(s);
  assert.equal(cal.ok, true);
  assert.equal(cal.blankSignal, 190);
  const p2 = cal.points.find((p) => p.prep.concentration === 2)!;
  assert.ok(close(p2.response, 160 / 190));
});

/* ---------- Regression and inverse prediction ---------- */

test('OLS regression on exact and noisy data', () => {
  const f = linearRegression([0, 1, 2, 3], [10, 8, 6, 4]);
  assert.ok(close(f.slope, -2));
  assert.ok(close(f.intercept, 10));
  assert.ok(close(f.r2, 1));
  assert.ok(close(f.residualSd!, 0));
  const g = linearRegression([0, 1, 2, 3, 4], [1, 3, 2, 5, 4]);
  // hand-computed: slope 0.8, intercept 1.4, SSE 3.6, SST 10
  assert.ok(close(g.slope, 0.8));
  assert.ok(close(g.intercept, 1.4));
  assert.ok(close(g.r2, 1 - 3.6 / 10));
  assert.ok(close(g.residualSd!, Math.sqrt(3.6 / 3)));
  assert.throws(() => linearRegression([1, 1, 1], [1, 2, 3]));
});

test('inverse prediction x = (y − b)/m', () => {
  const p = inversePredict(155, -10, 200, 9);
  assert.equal(p.ok, true);
  assert.ok(close(p.x!, 4.5));
});

/* ---------- Invalid / zero slope ---------- */

test('zero and effectively zero slopes are rejected', () => {
  assert.equal(inversePredict(100, 0, 100).ok, false);
  assert.equal(inversePredict(100, 1e-12, 100, 10).ok, false);
  assert.equal(inversePredict(100, NaN, 100).ok, false);
  assert.equal(inversePredict(NaN, -1, 100).ok, false);
  const flat = sessionWith([stdRow(0, 'A', 100), stdRow(1, 'A', 100), stdRow(2, 'A', 100)]);
  const cal = computeCalibration(flat);
  assert.equal(cal.ok, false);
  assert.match(cal.errors.join(' '), /identical|no response variation/);
});

test('calibration needs three distinct levels', () => {
  const s = sessionWith([stdRow(0, 'A', 200), stdRow(0, 'B', 198), stdRow(5, 'A', 150), stdRow(5, 'B', 152)]);
  const cal = computeCalibration(s);
  assert.equal(cal.ok, false);
  assert.match(cal.errors[0], /3 distinct/);
});

test('increasing response is fitted as-is with a warning, not forced', () => {
  const s = sessionWith([stdRow(0, 'A', 100), stdRow(1, 'A', 110), stdRow(2, 'A', 121)]);
  const cal = computeCalibration(s);
  assert.equal(cal.ok, true);
  assert.ok(cal.slope > 0);
  assert.ok(cal.warnings.some((w) => /not decreasing/.test(w)));
});

test('non-positive corrected signals are flagged, not replaced', () => {
  const s = sessionWith([stdRow(0, 'A', 50, { bgB: 20 }), stdRow(1, 'A', 30, { bgB: 20 }), stdRow(2, 'A', 15, { bgB: 20 })],
    { backgroundCorrection: true, responseMode: 'mean_blue' });
  const cal = computeCalibration(s);
  assert.equal(cal.ok, true);
  const p = cal.points.find((x) => x.prep.concentration === 2)!;
  assert.equal(p.response, -5);
  assert.equal(p.nonPositive, true);
  assert.ok(cal.warnings.some((w) => /non-positive/.test(w)));
});

/* ---------- Units, reporting basis, dilution ---------- */

test('dilution multiplies the final assay estimate; invalid factors rejected', () => {
  assert.equal(applyDilution(2.5, 4).value, 10);
  assert.equal(applyDilution(2.5, 0).ok, false);
  assert.equal(applyDilution(2.5, -1).ok, false);
});

test('limits in a different basis are not applied', () => {
  const s = sessionWith([stdRow(0, 'A', 200), stdRow(1, 'A', 190), stdRow(2, 'A', 181)]);
  s.enteredLimits = { lod: 0.5, loq: 1.5, basis: 'NH4+', source: 'test' };
  const snap = makeSnapshot(s, computeCalibration(s), 'c1', '2026-01-01');
  const l = limitsFor(snap);
  assert.equal(l.limits, null);
  assert.match(l.warnings[0], /not applied/);
});

test('mixed value kinds are never fitted together', () => {
  const a = stdRow(0, 'A', 200);
  const b = { ...stdRow(1, 'A', 0), source: 'csv' as const, stats: undefined, importedValue: 190, importedValueKind: 'blue_bg_corrected' as const, importedUnits: 'digital units' };
  const c = stdRow(2, 'A', 180);
  const cal = computeCalibration(sessionWith([a, b, c]));
  assert.ok(cal.rowIssues[b.id]);
  assert.equal(cal.ok, false); // only 2 usable levels remain
});

/* ---------- Out-of-range and LOD/LOQ status ---------- */

test('estimate flags: negative, out of range, below LOD/LOQ', () => {
  const neg = estimateFlags(-0.4, 0, 9, null);
  assert.ok(neg.some((f) => /NEGATIVE/.test(f)));
  assert.ok(neg.some((f) => /BELOW fitted range/.test(f)));
  assert.ok(estimateFlags(12, 0, 9, null).some((f) => /ABOVE fitted range/.test(f)));
  assert.equal(estimateFlags(4, 0, 9, null).length, 0);
  const lim = { lod: 0.6, loq: 2, label: 'entered' };
  assert.ok(estimateFlags(0.3, 0, 9, lim).some((f) => /Below LOD/.test(f)));
  assert.ok(estimateFlags(1.2, 0, 9, lim).some((f) => /Below LOQ/.test(f)));
  assert.equal(estimateFlags(3, 0, 9, lim).length, 0);
});

test('provisional LOD/LOQ use independent blank preparations in response units', () => {
  const rows = [stdRow(0, 'A', 200), stdRow(0, 'B', 202), stdRow(0, 'C', 198), stdRow(5, 'A', 150), stdRow(10, 'A', 100)];
  const cal = computeCalibration(sessionWith(rows));
  const lim = provisionalLimits(cal);
  assert.equal(lim.ok, true);
  assert.ok(close(lim.sBlank!, 2));
  assert.ok(close(lim.lod!, (3 * 2) / Math.abs(cal.slope)));
  assert.ok(close(lim.loq!, (10 * 2) / Math.abs(cal.slope)));
  // three photos of ONE blank preparation are not enough
  const one = [stdRow(0, 'A', 200), stdRow(0, 'A', 202), stdRow(0, 'A', 198), stdRow(5, 'A', 150), stdRow(10, 'A', 100)];
  assert.equal(provisionalLimits(computeCalibration(sessionWith(one))).ok, false);
});

/* ---------- Independent-replicate aggregation ---------- */

test('photos of one preparation are averaged before replicate statistics', () => {
  const rows = [
    stdRow(0, 'A', 200), stdRow(0, 'A', 204), // 2 photos, one prep → 202
    stdRow(0, 'B', 196),
    stdRow(5, 'A', 150), stdRow(5, 'A', 150), stdRow(5, 'A', 150),
    stdRow(10, 'A', 100),
  ];
  const agg = aggregatePreparations(rows, { backgroundCorrection: false, responseMode: 'mean_blue' });
  assert.equal(agg.preparations.length, 4);
  const cal = computeCalibration(sessionWith(rows));
  assert.equal(cal.nPreparations, 4);
  const lvl0 = cal.levels.find((l) => l.concentration === 0)!;
  assert.equal(lvl0.nPreps, 2);
  assert.equal(lvl0.mean, 199);
  assert.ok(close(lvl0.sd, Math.sqrt(((202 - 199) ** 2 + (196 - 199) ** 2) / 1)));
  assert.equal(cal.levels.find((l) => l.concentration === 5)!.nPreps, 1);
  assert.ok(cal.warnings.some((w) => /fewer than 2 independent/.test(w)));
});

test('exclusion requires a reason and keeps history; excluded rows are not fitted', () => {
  const r = stdRow(5, 'A', 10);
  assert.throws(() => setExcluded(r, true, '  '));
  const ex = setExcluded(r, true, 'bubble in cuvette', new Date('2026-02-01T00:00:00Z'));
  assert.equal(ex.excluded, true);
  assert.equal(ex.exclusionHistory.length, 1);
  const back = setExcluded(ex, false, 'checked image again');
  assert.equal(back.exclusionHistory.length, 2);
  const cal = computeCalibration(sessionWith([stdRow(0, 'A', 200), stdRow(2, 'A', 180), ex, stdRow(5, 'B', 150)]));
  assert.equal(cal.nPreparations, 3);
  assert.match(cal.rowIssues[ex.id], /bubble/);
});

test('fitting range restricts points without deleting them', () => {
  const rows = [0, 1, 2, 3, 4, 20].map((c, i) => stdRow(c, 'A', c === 20 ? 150 : 200 - 10 * c + (i % 2)));
  const s = sessionWith(rows);
  s.fitRange = { min: 0, max: 4 };
  const cal = computeCalibration(s);
  assert.equal(cal.ok, true);
  assert.equal(cal.points.length, 6);
  assert.equal(cal.nPreparations, 5);
  assert.equal(cal.fitMax, 4);
  assert.equal(cal.testedMax, 20);
});

/* ---------- Sample analysis end to end ---------- */

test('analyseSample applies the calibration method and flags issues', () => {
  const rows = [0, 2, 4, 6].flatMap((c) => [stdRow(c, 'A', 200 - 10 * c, { bgB: 10 }), stdRow(c, 'B', 200 - 10 * c + 1, { bgB: 10 })]);
  const s = sessionWith(rows, { backgroundCorrection: true, responseMode: 'blank_normalised' });
  const cal = computeCalibration(s);
  assert.equal(cal.ok, true);
  const snap = makeSnapshot(s, cal, 'c1', '2026-01-01');
  const res = analyseSample([photo(170, 10), photo(172, 10)], snap, DEFAULT_THRESHOLDS, 5, s.acquisition);
  assert.equal(res.ok, true);
  assert.equal(res.signal, 161);
  assert.ok(close(res.response!, 161 / snap.blankSignal!));
  assert.ok(close(res.originalEstimate!, res.estimate! * 5));
  // missing background ROI is an error under this method
  assert.equal(analyseSample([photo(170)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition).ok, false);
  // changed phone is warned about
  const r2 = analyseSample([photo(170, 10)], snap, DEFAULT_THRESHOLDS, 1, { ...s.acquisition, phoneId: 'Other phone' });
  assert.ok(r2.warnings.some((w) => /Phone\/camera changed/.test(w)));
});

/* ---------- Quality, validation, formats ---------- */

test('quality heuristics: small ROI, clipping, acquisition gaps', () => {
  const w = roiWarnings({ pixelCount: 50, meanR: 0, meanG: 0, meanB: 250, sdB: 1, clippedBluePct: 12, roi: { x: 0, y: 0, w: 5, h: 10 } }, DEFAULT_THRESHOLDS);
  assert.equal(w.length, 2);
  const a = acquisitionWarnings({ phoneId: 'A', enclosureId: 'E', cqdBatchId: 'B1', uvWavelengthNm: '365', exposureNotes: '' },
    { phoneId: 'A', enclosureId: 'E', cqdBatchId: 'B2', uvWavelengthNm: '365', exposureNotes: '' });
  assert.ok(a.some((x) => /CQD batch changed/.test(x)));
  assert.ok(a.some((x) => /Exposure/.test(x)));
});

test('validation metrics; zero references excluded from percentage error', () => {
  const m = validationMetrics([{ known: 0, predicted: 0.5 }, { known: 2, predicted: 2.5 }, { known: 4, predicted: 3 }])!;
  assert.equal(m.n, 3);
  assert.ok(close(m.bias, 0));
  assert.ok(close(m.mae, 2 / 3));
  assert.ok(close(m.rmse, Math.sqrt((0.25 + 0.25 + 1) / 3)));
  assert.equal(m.nZeroExcluded, 1);
  assert.ok(close(m.mape!, ((0.5 / 2 + 1 / 4) / 2) * 100));
  assert.equal(validationMetrics([]), null);
});

test('image format detection from magic bytes', () => {
  assert.equal(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe1])), 'jpeg');
  assert.equal(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
  const heic = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
  assert.equal(detectImageFormat(heic), 'heic');
  assert.match(unsupportedFormatMessage('heic', 'a.heic')!, /JPEG or PNG/);
  assert.equal(unsupportedFormatMessage('png', 'a.png'), null);
});
