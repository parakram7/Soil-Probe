import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, toCsv } from '../src/core/csv.js';
import {
  calibrationProfileJson, importCalibrationProfile, importStandardsCsv, measurementsCsv, resultsCsv, sessionFromJson, sessionToJson,
} from '../src/core/io.js';
import { computeCalibration, makeSnapshot } from '../src/core/calibration.js';
import { buildDemoSession, DEMO_DATASET, DEMO_LABEL } from '../src/core/demo.js';
import { analyseSample, inversePredict } from '../src/core/predict.js';
import { linearRegression } from '../src/core/stats.js';
import { DEFAULT_THRESHOLDS } from '../src/core/types.js';
import { close, photo, sessionWith, stdRow } from './helpers.js';

test('CSV round trip with quotes, commas and newlines', () => {
  const csv = toCsv(['a', 'b'], [['x,y', 'say "hi"'], ['line\nbreak', 3]]);
  assert.deepEqual(parseCsv(csv), [['a', 'b'], ['x,y', 'say "hi"'], ['line\nbreak', '3']]);
});

test('measurements CSV includes ROI, stats, exclusions and warnings', () => {
  const ex = { ...stdRow(5, 'A', 150, { bgB: 5 }), excluded: true, exclusionHistory: [{ at: '2026-01-02', action: 'exclude' as const, reason: 'reflection' }] };
  const s = sessionWith([stdRow(0, 'A', 200, { bgB: 5 }), ex], { backgroundCorrection: true, responseMode: 'mean_blue' });
  const rows = parseCsv(measurementsCsv(s));
  const h = rows[0];
  assert.equal(rows.length, 3);
  const r = rows[2];
  assert.equal(r[h.indexOf('roi_w')], '40');
  assert.equal(r[h.indexOf('bg_mean_b')], '5');
  assert.equal(r[h.indexOf('signal')], '145');
  assert.equal(r[h.indexOf('excluded')], 'true');
  assert.match(r[h.indexOf('exclusion_history')], /reflection/);
  assert.equal(r[h.indexOf('reporting_basis')], 'mg/L as NH4-N');
});

test('CSV import keeps units and kind; rejects mismatched basis', () => {
  const text = [
    'standard_id,concentration,reporting_basis,prep_id,photo_id,value,value_kind,units',
    'S0,0,NH4-N,P1,,200,blue_uncorrected,digital units',
    'S1,1,NH4-N,P1,,190,blue_uncorrected,digital units',
    'S2,2,NH4+,P1,,180,blue_uncorrected,digital units',
    'S3,3,NH4-N,P1,,x,blue_uncorrected,digital units',
    'S4,4,NH4-N,P1,,160,blue_uncorrected,',
  ].join('\n');
  const r = importStandardsCsv(text, 'NH4-N');
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].importedUnits, 'digital units');
  assert.equal(r.rows[0].importedValueKind, 'blue_uncorrected');
  assert.equal(r.errors.length, 3);
  assert.ok(r.errors.some((e) => /does not match the session basis/.test(e)));
});

test('session JSON export and reload is lossless', () => {
  const s = sessionWith([stdRow(0, 'A', 200), stdRow(1, 'A', 190), stdRow(2, 'A', 180)]);
  s.calibrations.push(makeSnapshot(s, computeCalibration(s), 'c1', '2026-01-01'));
  const back = sessionFromJson(sessionToJson(s));
  assert.equal(back.error, undefined);
  assert.deepEqual(back.session, JSON.parse(JSON.stringify(s)));
  assert.ok(sessionFromJson('{"schema":"x"}').error);
  assert.ok(sessionFromJson('not json').error);
});

test('calibration profile export/import with compatibility checks', () => {
  const s = sessionWith([stdRow(0, 'A', 200), stdRow(1, 'A', 190), stdRow(2, 'A', 180)]);
  const snap = makeSnapshot(s, computeCalibration(s), 'c1', '2026-01-01');
  const text = calibrationProfileJson(snap, s);
  const ok = importCalibrationProfile(text, s);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.calibration!.slope, snap.slope);
  assert.equal(ok.calibration!.imported, true);
  const other = { ...s, basis: 'NH4+' as const };
  assert.ok(importCalibrationProfile(text, other).errors.some((e) => /not mixed/.test(e)));
  const changed = { ...s, acquisition: { ...s.acquisition, phoneId: 'P2' } };
  assert.ok(importCalibrationProfile(text, changed).warnings.some((w) => /phoneId/.test(w)));
  const broken = JSON.parse(text); broken.calibration.slope = null;
  assert.ok(importCalibrationProfile(JSON.stringify(broken)).errors.length > 0);
});

test('results CSV reports estimate, dilution and flags', () => {
  const s = sessionWith([stdRow(0, 'A', 200), stdRow(1, 'A', 190), stdRow(2, 'A', 180)]);
  const snap = makeSnapshot(s, computeCalibration(s), 'c1', '2026-01-01');
  s.calibrations.push(snap);
  const result = analyseSample([photo(185)], snap, DEFAULT_THRESHOLDS, 2, s.acquisition);
  s.samples.push({ id: 'u1', kind: 'unknown', sampleId: 'U-1', calibrationId: 'c1', dilutionFactor: 2, acquisition: s.acquisition, photos: [photo(185)], result, createdAt: 'now', notes: '' });
  const rows = parseCsv(resultsCsv(s));
  const h = rows[0];
  assert.ok(close(Number(rows[1][h.indexOf('estimated_final_assay_conc')]), 1.5));
  assert.ok(close(Number(rows[1][h.indexOf('estimated_original_liquid_conc')]), 3));
});

/* ---------- Demo dataset ---------- */

test('demo session is labelled, separate, and fitted from its table (not hardcoded)', () => {
  const s = buildDemoSession();
  assert.equal(s.kind, 'demo');
  assert.equal(s.name, DEMO_LABEL);
  assert.equal(s.standards.length, 10);
  const cal = computeCalibration(s);
  assert.equal(cal.ok, true);
  const ref = linearRegression(DEMO_DATASET.map((d) => d.concentration), DEMO_DATASET.map((d) => d.blue));
  assert.ok(close(cal.slope, ref.slope));
  assert.ok(close(cal.intercept, ref.intercept));
  assert.ok(cal.slope < 0);
  // editing the table changes the fit
  s.standards[9] = { ...s.standards[9], importedValue: 60 };
  assert.notEqual(computeCalibration(s).slope, cal.slope);
  // initial demo unknown 155 maps back to the mean concentration (mean y = 155)
  const p = inversePredict(155, cal.slope, cal.intercept, 9);
  assert.ok(close(p.x!, 4.5, 1e-9));
  const snap = makeSnapshot(buildDemoSession(), cal, 'd', 'now');
  assert.equal(snap.isDemo, true);
});
