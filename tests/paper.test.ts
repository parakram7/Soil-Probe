import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPaperSession, formatOf } from '../src/core/session.js';
import { computeCalibration, concentrationLabel, makeSnapshot } from '../src/core/calibration.js';
import { analyseSample } from '../src/core/predict.js';
import { blindChecksCsv, importCalibrationProfile, calibrationProfileJson, padReadingsCsv, sessionFromJson, sessionToJson } from '../src/core/io.js';
import { parseCsv } from '../src/core/csv.js';
import { linearRegression } from '../src/core/stats.js';
import { DEFAULT_KNO3_LEVELS, DEFAULT_THRESHOLDS } from '../src/core/types.js';
import type { Session } from '../src/core/types.js';
import { close, photo, sessionWith, stdRow } from './helpers.js';

function paperWith(levels: [number, number[]][]): Session {
  const s = newPaperSession('kno3', new Date('2026-01-01T00:00:00Z'));
  s.acquisition = { phoneId: 'P', enclosureId: 'E', cqdBatchId: 'B', uvWavelengthNm: '365', exposureNotes: 'ISO 100' };
  for (const [c, pads] of levels) pads.forEach((b, i) => s.standards.push(stdRow(c, `Pad ${i + 1}`, b)));
  return s;
}

test('new paper session: KNO3 by default, planned levels, no readings yet', () => {
  const s = newPaperSession('kno3');
  assert.equal(newPaperSession().analyte, 'kno3', 'KNO₃ is the default');
  assert.equal(s.format, 'paper');
  assert.equal(s.analyte, 'kno3');
  assert.equal(s.basis, 'KNO3');
  assert.deepEqual(s.plannedLevels, DEFAULT_KNO3_LEVELS);
  assert.equal(s.standards.length, 0);
  assert.equal(s.fitRequested, false);
  assert.equal(concentrationLabel('paper', 'KNO3'), 'KNO₃ in solution applied to paper (mg/L as KNO3)');
  assert.equal(computeCalibration(s).ok, false);
});

test('photos of one pad are averaged before variation across pads', () => {
  const s = paperWith([[0, [200, 202, 198, 201, 199]], [200, [150, 152]], [400, [100, 101]]]);
  s.standards.push(stdRow(200, 'Pad 1', 154)); // second photo of Pad 1 → pad mean 152
  const cal = computeCalibration(s);
  const lvl = cal.levels.find((l) => l.concentration === 200)!;
  assert.equal(lvl.nPreps, 2);
  assert.equal(lvl.mean, 152);
  assert.equal(lvl.sd, 0);
  const pads = parseCsv(padReadingsCsv(s));
  const h = pads[0];
  const pad1 = pads.find((r) => r[h.indexOf('applied_solution_conc')] === '200' && r[h.indexOf('pad_id')] === 'Pad 1')!;
  assert.equal(pad1[h.indexOf('n_photos_used')], '2');
  assert.equal(pad1[h.indexOf('pad_mean_blue')], '152');
  assert.equal(pads.length - 1, 9);
});

test('flat or noisy readings are reported as no usable trend; a clear trend is usable', () => {
  const zero = computeCalibration(paperWith([[0, [150, 151, 149]], [200, [150, 149, 151]], [400, [151, 150, 149]]]));
  assert.equal(zero.ok, false, 'exactly flat: slope effectively zero, no fit');
  assert.match(zero.errors.join(' '), /effectively zero/);
  const flat = computeCalibration(paperWith([[0, [150, 151, 149]], [200, [150, 149, 152]], [400, [151, 150, 150]]]));
  assert.equal(flat.ok, true);
  assert.equal(flat.trendUsable, false);
  assert.ok(flat.warnings.some((w) => /No usable trend/.test(w)));
  const noisy = computeCalibration(paperWith([[0, [120, 180, 150]], [200, [175, 125, 140]], [400, [130, 170, 160]]]));
  assert.equal(noisy.trendUsable, false);
  const clear = computeCalibration(paperWith([[0, [100, 101, 99]], [200, [120, 121, 119]], [400, [140, 141, 139]]]));
  assert.equal(clear.trendUsable, true);
  assert.ok(clear.slope > 0, 'rising slope allowed');
  assert.ok(!clear.warnings.some((w) => /not decreasing/.test(w)), 'no quenching warning in paper mode');
});

test('slope standard error matches the textbook formula', () => {
  const f = linearRegression([0, 1, 2, 3, 4], [1, 3, 2, 5, 4]);
  // residual SD = sqrt(3.6/3); Sxx = 10
  assert.ok(close(f.slopeSe!, Math.sqrt(3.6 / 3) / Math.sqrt(10)));
});

test('paper prediction: inside range gives applied-solution estimate, outside range is withheld', () => {
  const s = paperWith([[0, [100, 101, 99]], [200, [120, 121, 119]], [400, [140, 141, 139]]]);
  const snap = makeSnapshot(s, computeCalibration(s), 'c1', '2026-01-01');
  assert.equal(snap.format, 'paper');
  assert.equal(snap.analyte, 'kno3');
  const inside = analyseSample([photo(130)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition);
  assert.ok(close(inside.estimate!, 300, 1e-6));
  assert.equal(inside.withheld, undefined);
  const above = analyseSample([photo(160)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition);
  assert.equal(above.ok, true);
  assert.equal(above.withheld, 'above');
  assert.equal(above.estimate, undefined);
  assert.ok(above.flags.some((f) => /no concentration is reported/.test(f)));
  const below = analyseSample([photo(90)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition);
  assert.equal(below.withheld, 'below');
  assert.equal(below.estimate, undefined);
});

test('out-of-range estimates are withheld in every format (no negative or extrapolated number as a routine result)', () => {
  const s = sessionWith([stdRow(0, 'A', 200), stdRow(1, 'A', 190), stdRow(2, 'A', 180)]);
  const snap = makeSnapshot(s, computeCalibration(s), 'c1', '2026-01-01');
  const below = analyseSample([photo(215)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition); // would be −1.5
  assert.equal(below.withheld, 'below'); assert.equal(below.estimate, undefined);
  const above = analyseSample([photo(150)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition); // would be 5
  assert.equal(above.withheld, 'above');
  const inside = analyseSample([photo(185)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition);
  assert.ok(close(inside.estimate!, 1.5)); // inverse check: (185 − 200) ÷ (−10) = 1.5
});

test('a calibration for another analyte is refused on import', () => {
  const s = paperWith([[0, [100, 101, 99]], [200, [120, 121, 119]], [400, [140, 141, 139]]]);
  const text = calibrationProfileJson(makeSnapshot(s, computeCalibration(s), 'c1', 'now'), s);
  const amm = { ...newPaperSession('ammonium'), acquisition: s.acquisition };
  assert.ok(importCalibrationProfile(text, amm).errors.some((e) => /matching calibration is required/.test(e)));
  assert.equal(importCalibrationProfile(text, s).errors.length, 0);
});

test('sessions saved before paper mode load as liquid ammonium sessions', () => {
  const old = sessionWith([stdRow(0, 'A', 200), stdRow(1, 'A', 190), stdRow(2, 'A', 180)]);
  const legacy = JSON.parse(sessionToJson(old));
  delete legacy.session.format;
  const back = sessionFromJson(JSON.stringify(legacy));
  assert.equal(back.error, undefined);
  assert.equal(formatOf(back.session!), 'liquid');
  assert.equal(back.session!.analyte, 'ammonium');
  assert.equal(computeCalibration(back.session!).ok, true);
});

test('blind-check export hides the known value until revealed', () => {
  const s = paperWith([[0, [100, 101, 99]], [200, [120, 121, 119]], [400, [140, 141, 139]]]);
  const snap = makeSnapshot(s, computeCalibration(s), 'c1', 'now');
  s.calibrations.push(snap);
  const res = analyseSample([photo(130)], snap, DEFAULT_THRESHOLDS, 1, s.acquisition);
  s.samples.push({ id: 'b1', kind: 'validation', sampleId: 'Blind 1', calibrationId: 'c1', knownConcentration: 280, dilutionFactor: 1, acquisition: s.acquisition, photos: [photo(130)], result: res, createdAt: 'now', notes: '', blind: true, revealed: false });
  let rows = parseCsv(blindChecksCsv(s)); let h = rows[0];
  assert.equal(rows[1][h.indexOf('known')], '');
  s.samples[0].revealed = true;
  rows = parseCsv(blindChecksCsv(s)); h = rows[0];
  assert.equal(rows[1][h.indexOf('known')], '280');
  assert.ok(close(Number(rows[1][h.indexOf('error_estimate_minus_known')]), 20, 1e-6));
});
