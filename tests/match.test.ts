import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoSignal, controlMatch, expectedSignalKind } from '../src/core/response.js';
import { computeRoiStats } from '../src/core/pixels.js';
import { photoWarnings } from '../src/core/quality.js';
import { computeCalibration, makeSnapshot } from '../src/core/calibration.js';
import { analyseSample } from '../src/core/predict.js';
import { importStandardsCsv } from '../src/core/io.js';
import { newPaperSession } from '../src/core/session.js';
import { DEFAULT_AMMONIUM_PAPER_LEVELS, DEFAULT_THRESHOLDS } from '../src/core/types.js';
import type { MethodSettings, PhotoMeasurement, RoiStats } from '../src/core/types.js';
import { close, makeImage } from './helpers.js';

const st = (meanG: number, meanB = 250, clippedGreenPct = 0): RoiStats => ({ pixelCount: 900, meanR: 40, meanG, meanB, sdB: 2, clippedBluePct: 30, sdG: 3, clippedGreenPct, roi: { x: 0, y: 0, w: 30, h: 30 } });
const ph = (g: number, ctrlG?: number, ctrlClip = 0): PhotoMeasurement => ({ id: 'x', photoId: 'x', source: 'image', createdAt: '', stats: st(g), ctrlStats: ctrlG === undefined ? undefined : st(ctrlG, 252, ctrlClip), roi: { x: 0, y: 0, w: 30, h: 30 }, ctrlRoi: { x: 100, y: 0, w: 30, h: 30 } });

test('green channel and green clipping are measured from pixels', () => {
  const d = makeImage(10, 10, [0, 0, 0], { x: 0, y: 0, w: 5, h: 10, rgb: [40, 255, 250] });
  const s = computeRoiStats(d, 10, 10, { x: 0, y: 0, w: 10, h: 10 });
  assert.equal(s.meanG, 127.5);
  assert.equal(s.clippedGreenPct, 50);
});

test('control matching scales a dark photo until its control matches the reference', () => {
  // reference control 246.6; in a darker photo the control reads 189.5 and the paper 138.2
  assert.ok(close(controlMatch(138.2, 189.5, 246.6), 138.2 * 246.6 / 189.5));
  const method: MethodSettings = { backgroundCorrection: false, responseMode: 'mean_blue', channel: 'green', controlRef: 246.6 };
  const r = photoSignal(ph(138.2, 189.5), method);
  assert.equal(r.kind, 'green_control_matched');
  assert.ok(close(r.value!, 179.84, 1e-3));
  assert.equal(photoSignal(ph(138.2), method).ok, false, 'needs a control in the photo');
  assert.equal(photoSignal(ph(138.2, 189.5), { ...method, controlRef: null }).value, 138.2, 'off = plain green');
  assert.equal(photoSignal(ph(138.2, 189.5), { backgroundCorrection: false, responseMode: 'mean_blue' }).value, 250, 'default stays blue');
  assert.equal(expectedSignalKind({ backgroundCorrection: false, responseMode: 'mean_blue' }), 'blue_uncorrected');
});

test('a saturated control is flagged as unreliable for matching', () => {
  const method: MethodSettings = { backgroundCorrection: false, responseMode: 'mean_blue', channel: 'green', controlRef: 246.6 };
  assert.ok(photoWarnings(ph(140, 254, 80), DEFAULT_THRESHOLDS, method).some((w) => /matching is unreliable/.test(w)));
  assert.ok(!photoWarnings(ph(140, 200, 0), DEFAULT_THRESHOLDS, method).some((w) => /matching is unreliable/.test(w)));
});

test('imported raw values with a control value are matched; calibration and unknowns use the same rule', () => {
  const s = newPaperSession('ammonium');
  assert.deepEqual(s.plannedLevels, DEFAULT_AMMONIUM_PAPER_LEVELS);
  s.method = { backgroundCorrection: false, responseMode: 'mean_blue', channel: 'green', controlRef: 200 };
  const csv = ['standard_id,concentration,reporting_basis,prep_id,value,value_kind,units,control_value',
    'C,0,NH4-N,P1,200,green_uncorrected,digital units,200',
    'S10,10,NH4-N,P1,90,green_uncorrected,digital units,100',   // matched 180
    'S20,20,NH4-N,P1,160,green_uncorrected,digital units,200',  // matched 160
    'S30,30,NH4-N,P1,210,green_uncorrected,digital units,300'].join('\n'); // matched 140
  const imp = importStandardsCsv(csv, 'NH4-N');
  assert.deepEqual(imp.errors, []);
  assert.equal(imp.rows[1].importedControlValue, 100);
  s.standards = imp.rows;
  const cal = computeCalibration(s);
  assert.equal(cal.ok, true);
  assert.ok(close(cal.slope, -2));
  assert.ok(close(cal.intercept, 200));
  const snap = makeSnapshot(s, cal, 'c', 'now');
  assert.equal(snap.method.controlRef, 200);
  const r = analyseSample([ph(75, 100)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition);   // matched 150 → 25
  assert.ok(close(r.estimate!, 25));
});
