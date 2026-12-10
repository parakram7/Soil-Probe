import type {
  CalibrationSnapshot, MethodSettings, QualityThresholds, ReportingBasis, Session, StandardRow, ValueKind,
} from './types.js';
import { BASIS_LABEL } from './types.js';
import { blankNormalise, isNormalisedKind, photoSignal, responseLabel, responseUnits } from './response.js';
import { linearRegression, mean, sampleSd, tCrit95 } from './stats.js';
import type { SampleFormat } from './types.js';

/** One independently prepared assay: all photos of the same (role, concentration, prepId). */
export interface Preparation {
  key: string;
  role: StandardRow['role'];
  concentration: number;
  prepId: string;
  standardIds: string[];
  rowIds: string[];
  photoSignals: number[];
  /** Mean of photo signals within this preparation. */
  signal: number;
  kind: ValueKind;
}

export interface AggregateResult {
  preparations: Preparation[];
  /** rowId → reason it was not used (excluded rows are listed too). */
  rowIssues: Record<string, string>;
}

export function prepKey(row: Pick<StandardRow, 'role' | 'concentration' | 'prepId'>): string {
  return `${row.role}|${row.concentration}|${row.prepId.trim()}`;
}

/**
 * Aggregate photographs within a preparation BEFORE any replicate statistics,
 * so repeated photos of one assay are not counted as independent replicates.
 */
export function aggregatePreparations(rows: StandardRow[], method: MethodSettings): AggregateResult {
  const groups = new Map<string, { rows: StandardRow[]; signals: number[]; kinds: Set<ValueKind> }>();
  const rowIssues: Record<string, string> = {};
  for (const row of rows) {
    if (row.excluded) {
      const last = [...row.exclusionHistory].reverse().find((e) => e.action === 'exclude');
      rowIssues[row.id] = `Excluded: ${last?.reason ?? 'no reason recorded'}`;
      continue;
    }
    if (!Number.isFinite(row.concentration)) {
      rowIssues[row.id] = 'Concentration is not a number';
      continue;
    }
    if (!row.prepId || !row.prepId.trim()) {
      rowIssues[row.id] = 'Preparation replicate ID is missing';
      continue;
    }
    const s = photoSignal(row, method);
    if (!s.ok || s.value === undefined || !s.kind) {
      rowIssues[row.id] = s.error ?? 'No signal';
      continue;
    }
    const key = prepKey(row);
    const g = groups.get(key) ?? { rows: [], signals: [], kinds: new Set<ValueKind>() };
    g.rows.push(row);
    g.signals.push(s.value);
    g.kinds.add(s.kind);
    groups.set(key, g);
  }
  const preparations: Preparation[] = [];
  for (const [key, g] of groups) {
    if (g.kinds.size > 1) {
      for (const r of g.rows) rowIssues[r.id] = 'Photos of this preparation carry different value kinds; not combined';
      continue;
    }
    const first = g.rows[0];
    preparations.push({
      key,
      role: first.role,
      concentration: first.concentration,
      prepId: first.prepId.trim(),
      standardIds: [...new Set(g.rows.map((r) => r.standardId))],
      rowIds: g.rows.map((r) => r.id),
      photoSignals: g.signals,
      signal: mean(g.signals),
      kind: [...g.kinds][0],
    });
  }
  preparations.sort((a, b) => a.concentration - b.concentration || a.prepId.localeCompare(b.prepId));
  return { preparations, rowIssues };
}

export interface CalPoint {
  prep: Preparation;
  response: number;
  inFit: boolean;
  nonPositive: boolean;
}

export interface LevelSummary {
  concentration: number;
  nPreps: number;
  mean: number;
  /** Replicate SD across independent preparations; NaN if fewer than 2. */
  sd: number;
  inFit: boolean;
}

export interface CalibrationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  points: CalPoint[];
  levels: LevelSummary[];
  slope: number;
  intercept: number;
  r2: number;
  residualSd: number | null;
  /** Standard error of the slope and 95% half-width; null with ≤ 2 points. */
  slopeSe: number | null;
  slopeCi95: number | null;
  /**
   * false when the 95% interval of the slope includes zero: the readings are
   * flat or too noisy over the fitting range for a usable calibration.
   */
  trendUsable: boolean;
  residuals: { x: number; residual: number }[];
  nPreparations: number;
  nLevels: number;
  fitMin: number;
  fitMax: number;
  testedMin: number;
  testedMax: number;
  blankSignal: number | null;
  responseLabel: string;
  responseUnits: string;
  xLabel: string;
  rowIssues: Record<string, string>;
  waterControls: Preparation[];
}

function summariseLevels(points: CalPoint[]): LevelSummary[] {
  const byConc = new Map<number, CalPoint[]>();
  for (const p of points) {
    const arr = byConc.get(p.prep.concentration) ?? [];
    arr.push(p);
    byConc.set(p.prep.concentration, arr);
  }
  return [...byConc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([c, ps]) => ({
      concentration: c,
      nPreps: ps.length,
      mean: mean(ps.map((p) => p.response)),
      sd: sampleSd(ps.map((p) => p.response)),
      inFit: ps.some((p) => p.inFit),
    }));
}

/** Relative tolerance for treating a slope as effectively zero. */
export function slopeIsEffectivelyZero(slope: number, xSpan: number, yScale: number): boolean {
  if (!Number.isFinite(slope)) return true;
  const scale = Math.max(Math.abs(yScale), 1e-12);
  return Math.abs(slope) * Math.max(xSpan, 1e-12) <= 1e-6 * scale;
}

/** Axis/field label for concentrations, stating exactly what the number refers to. */
export function concentrationLabel(format: SampleFormat | undefined, basis: Session['basis']): string {
  if (format === 'paper') {
    const what = basis === 'KNO3' ? 'KNO₃' : basis === 'P' ? 'Phosphate' : 'Ammonium';
    return `${what} in solution applied to paper (${BASIS_LABEL[basis]})`;
  }
  return `Final assay concentration (${BASIS_LABEL[basis]})`;
}

export function computeCalibration(
  input: Pick<Session, 'standards' | 'method' | 'basis' | 'fitRange' | 'thresholds'> & { format?: SampleFormat },
): CalibrationResult {
  const { method, thresholds } = input;
  const errors: string[] = [];
  const warnings: string[] = [];
  const fittable = input.standards.filter((r) => r.role === 'standard');
  const controls = input.standards.filter((r) => r.role === 'water_control');
  const agg = aggregatePreparations(fittable, method);
  const ctrlAgg = aggregatePreparations(controls, method);
  const rowIssues = { ...agg.rowIssues, ...ctrlAgg.rowIssues };
  const preps = agg.preparations;

  const base: CalibrationResult = {
    ok: false, errors, warnings, points: [], levels: [], slope: NaN, intercept: NaN, r2: NaN,
    residualSd: null, slopeSe: null, slopeCi95: null, trendUsable: false, residuals: [], nPreparations: 0, nLevels: 0, fitMin: NaN, fitMax: NaN,
    testedMin: NaN, testedMax: NaN, blankSignal: null, responseLabel: responseLabel(method),
    responseUnits: responseUnits(method.responseMode), xLabel: concentrationLabel(input.format, input.basis),
    rowIssues, waterControls: ctrlAgg.preparations,
  };

  if (preps.length === 0) {
    errors.push('No usable standard measurements yet.');
    return base;
  }
  const kinds = new Set(preps.map((p) => p.kind));
  if (kinds.size > 1) {
    errors.push(`Values of different kinds (${[...kinds].join(', ')}) cannot be mixed in one fit.`);
    return base;
  }
  const kind = [...kinds][0];
  const concs = preps.map((p) => p.concentration);
  base.testedMin = Math.min(...concs);
  base.testedMax = Math.max(...concs);

  let responses: number[];
  if (method.responseMode === 'blank_normalised' && !isNormalisedKind(kind)) {
    const blanks = preps.filter((p) => p.concentration === 0);
    if (blanks.length === 0) {
      errors.push('Blank-normalised mode needs at least one included reagent blank (CQDs + assay components, 0 added ammonium).');
      return base;
    }
    const blankSignal = mean(blanks.map((p) => p.signal));
    base.blankSignal = blankSignal;
    const out: number[] = [];
    for (const p of preps) {
      const r = blankNormalise(p.signal, blankSignal, thresholds.minBlankSignal);
      if (!r.ok || r.value === undefined) {
        errors.push(r.error ?? 'Normalisation failed');
        return base;
      }
      out.push(r.value);
    }
    responses = out;
  } else if (method.responseMode === 'mean_blue' && isNormalisedKind(kind)) {
    errors.push('Imported values are blank-normalised but the session uses mean-blue mode.');
    return base;
  } else {
    responses = preps.map((p) => p.signal);
  }

  const lo = input.fitRange.min;
  const hi = input.fitRange.max;
  const points: CalPoint[] = preps.map((prep, i) => ({
    prep,
    response: responses[i],
    inFit: (lo === null || prep.concentration >= lo) && (hi === null || prep.concentration <= hi),
    nonPositive: !(prep.signal > 0),
  }));
  base.points = points;
  base.levels = summariseLevels(points);

  const nonPos = points.filter((p) => p.nonPositive);
  if (nonPos.length) {
    warnings.push(`${nonPos.length} preparation(s) have a non-positive corrected signal (${nonPos.map((p) => `${p.prep.concentration} / ${p.prep.prepId}`).join(', ')}). Values are shown as measured, not replaced.`);
  }
  const weak = points.filter((p) => !p.nonPositive && !isNormalisedKind(kind) && p.prep.signal < thresholds.weakSignal);
  if (weak.length) warnings.push(`${weak.length} preparation(s) have a weak signal below the heuristic ${thresholds.weakSignal} digital units.`);

  const fitPts = points.filter((p) => p.inFit);
  const fitLevels = new Set(fitPts.map((p) => p.prep.concentration));
  base.nPreparations = fitPts.length;
  base.nLevels = fitLevels.size;
  if (fitLevels.size < 3) {
    errors.push(`At least 3 distinct usable concentration levels are needed inside the fitting range (currently ${fitLevels.size}).`);
    return base;
  }
  const ys = fitPts.map((p) => p.response);
  const xs = fitPts.map((p) => p.prep.concentration);
  if (Math.max(...ys) - Math.min(...ys) === 0) {
    errors.push('All responses in the fitting range are identical; there is no response variation to fit.');
    return base;
  }
  const fit = linearRegression(xs, ys);
  base.fitMin = Math.min(...xs);
  base.fitMax = Math.max(...xs);
  if (slopeIsEffectivelyZero(fit.slope, base.fitMax - base.fitMin, mean(ys))) {
    errors.push('The fitted slope is effectively zero; concentrations cannot be estimated from this calibration.');
    return { ...base, slope: fit.slope, intercept: fit.intercept, r2: fit.r2 };
  }
  base.slope = fit.slope;
  base.intercept = fit.intercept;
  base.r2 = fit.r2;
  base.residualSd = fit.residualSd;
  base.slopeSe = fit.slopeSe;
  base.slopeCi95 = fit.slopeSe === null ? null : tCrit95(fit.n - 2) * fit.slopeSe;
  base.trendUsable = base.slopeCi95 !== null && Math.abs(fit.slope) > base.slopeCi95;
  base.residuals = xs.map((x, i) => ({ x, residual: fit.residuals[i] }));
  base.ok = true;

  if (!base.trendUsable) {
    warnings.push(base.slopeCi95 === null
      ? 'Too few points to judge whether the slope differs from zero.'
      : 'No usable trend: over this range the readings are flat or too noisy (the 95% interval of the slope includes zero).');
  }
  if (fit.slope >= 0 && input.format !== 'paper') {
    warnings.push('The response is not decreasing with ammonium (slope ≥ 0). Ammonium is expected to quench fluorescence; check the standards. The actual data are shown unchanged.');
  }
  const thin = base.levels.filter((l) => l.inFit && l.nPreps < thresholds.minPrepsPerLevel);
  if (thin.length) {
    warnings.push(`${thin.length} of ${base.nLevels} fitted level(s) have fewer than ${thresholds.minPrepsPerLevel} independent preparations; replicate variation cannot be judged there.`);
  }
  if (fitPts.length <= 3) warnings.push('Very few independent preparations; the residual SD has almost no degrees of freedom.');
  if (base.levels.some((l) => !l.inFit)) warnings.push('Some standards lie outside the selected fitting range and are not used in the fit.');
  return base;
}

export interface ProvisionalLimits {
  ok: boolean;
  error?: string;
  lod?: number;
  loq?: number;
  sBlank?: number;
  nBlank?: number;
}

/**
 * PROVISIONAL LOD = 3·s_blank/|m|, LOQ = 10·s_blank/|m| from independent
 * reagent-blank PREPARATIONS (not pixels, not a single image), in the same
 * response units as the slope. Needs experimental validation.
 */
export function provisionalLimits(cal: CalibrationResult, minBlankPreps = 3): ProvisionalLimits {
  if (!cal.ok) return { ok: false, error: 'No valid calibration.' };
  const blanks = cal.points.filter((p) => p.prep.concentration === 0);
  if (blanks.length < minBlankPreps) {
    return { ok: false, error: `Needs at least ${minBlankPreps} independently prepared reagent blanks (have ${blanks.length}).` };
  }
  const s = sampleSd(blanks.map((p) => p.response));
  if (!Number.isFinite(s) || s === 0) return { ok: false, error: 'Blank replicate SD is zero or undefined.' };
  const m = Math.abs(cal.slope);
  return { ok: true, lod: (3 * s) / m, loq: (10 * s) / m, sBlank: s, nBlank: blanks.length };
}

export function makeSnapshot(session: Session, cal: CalibrationResult, id: string, now: string): CalibrationSnapshot {
  if (!cal.ok) throw new Error('Cannot save an invalid calibration');
  const prov = provisionalLimits(cal);
  return {
    id,
    sessionId: session.id,
    sessionName: session.name,
    isDemo: session.kind === 'demo',
    createdAt: now,
    analyte: session.analyte,
    format: session.format ?? 'liquid',
    roiTemplate: session.roiTemplate ?? null,
    bgRoiTemplate: session.bgRoiTemplate ?? null,
    ctrlRoiTemplate: session.ctrlRoiTemplate ?? null,
    basis: session.basis,
    method: { ...session.method },
    slope: cal.slope,
    intercept: cal.intercept,
    r2: cal.r2,
    residualSd: cal.residualSd,
    nPreparations: cal.nPreparations,
    nLevels: cal.nLevels,
    fitMin: cal.fitMin,
    fitMax: cal.fitMax,
    testedMin: cal.testedMin,
    testedMax: cal.testedMax,
    blankSignal: cal.blankSignal,
    responseUnits: cal.responseUnits,
    acquisition: { ...session.acquisition },
    incubationMin: session.incubationMin,
    matrixNotes: session.matrixNotes,
    enteredLimits: session.enteredLimits ? { ...session.enteredLimits } : null,
    provisionalLimits: session.useProvisionalLimits && prov.ok
      ? { lod: prov.lod!, loq: prov.loq!, sBlank: prov.sBlank!, nBlank: prov.nBlank! }
      : null,
    validatedRange: session.validatedRange ? { ...session.validatedRange } : null,
    warnings: [...cal.warnings],
  };
}

export function basisLabel(b: ReportingBasis): string {
  return BASIS_LABEL[b];
}

export type { QualityThresholds };
