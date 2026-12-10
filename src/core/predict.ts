import type {
  AcquisitionInfo, CalibrationSnapshot, PhotoMeasurement, QualityThresholds, ReportingBasis, SampleResult,
} from './types.js';
import { BASIS_LABEL } from './types.js';
import { slopeIsEffectivelyZero } from './calibration.js';
import { blankNormalise, expectedSignalKind, isNormalisedKind, photoSignal } from './response.js';
import { mean } from './stats.js';
import { acquisitionWarnings, photoWarnings } from './quality.js';

export interface InversePrediction {
  ok: boolean;
  x?: number;
  error?: string;
}

/** x = (y − b) / m. Refuses invalid input or an effectively zero slope. */
export function inversePredict(y: number, slope: number, intercept: number, xSpan = 1): InversePrediction {
  if (!Number.isFinite(y)) return { ok: false, error: 'Response is not a finite number.' };
  if (!Number.isFinite(slope) || !Number.isFinite(intercept)) return { ok: false, error: 'Calibration coefficients are invalid.' };
  if (slopeIsEffectivelyZero(slope, xSpan, Math.max(Math.abs(intercept), Math.abs(y)))) {
    return { ok: false, error: 'Calibration slope is effectively zero; concentration cannot be estimated.' };
  }
  return { ok: true, x: (y - intercept) / slope };
}

export interface LimitsForStatus {
  lod?: number;
  loq?: number;
  label: string;
}

/** Status flags for a final-assay estimate. Negative values are flagged, never clamped. */
export function estimateFlags(
  estimate: number,
  fitMin: number,
  fitMax: number,
  limits: LimitsForStatus | null,
): string[] {
  const f: string[] = [];
  if (estimate < 0) f.push('NEGATIVE estimate: reported as calculated, not set to zero. The response is above the fitted blank level.');
  if (estimate < fitMin) f.push(`BELOW fitted range (${fitMin}–${fitMax}): extrapolated, not a reliable result.`);
  if (estimate > fitMax) f.push(`ABOVE fitted range (${fitMin}–${fitMax}): extrapolated, not a reliable result. Dilute and re-assay.`);
  if (limits) {
    if (limits.lod !== undefined && Number.isFinite(limits.lod) && estimate < limits.lod) {
      f.push(`Below LOD (${fmt(limits.lod)}; ${limits.label}): not distinguishable from blank.`);
    } else if (limits.loq !== undefined && Number.isFinite(limits.loq) && estimate < limits.loq) {
      f.push(`Below LOQ (${fmt(limits.loq)}; ${limits.label}): detected, but not quantifiable.`);
    }
  }
  return f;
}

function fmt(v: number): string {
  return Math.abs(v) >= 100 ? v.toFixed(1) : v.toPrecision(3);
}

/** original liquid sample concentration = final assay estimate × dilution factor. */
export function applyDilution(estimate: number, dilutionFactor: number): { ok: boolean; value?: number; error?: string } {
  if (!Number.isFinite(dilutionFactor) || dilutionFactor <= 0) return { ok: false, error: 'Dilution factor must be a positive number.' };
  return { ok: true, value: estimate * dilutionFactor };
}

/** Which limits apply to a calibration, with unit-compatibility check. */
export function limitsFor(cal: CalibrationSnapshot): { limits: LimitsForStatus | null; warnings: string[] } {
  const warnings: string[] = [];
  if (cal.enteredLimits) {
    if (cal.enteredLimits.basis !== cal.basis) {
      warnings.push(`Entered LOD/LOQ are in ${BASIS_LABEL[cal.enteredLimits.basis]} but the calibration reports ${BASIS_LABEL[cal.basis]}; limits not applied.`);
    } else {
      return {
        limits: { lod: cal.enteredLimits.lod, loq: cal.enteredLimits.loq, label: `entered; source: ${cal.enteredLimits.source || 'not stated'}` },
        warnings,
      };
    }
  }
  if (cal.provisionalLimits) {
    return { limits: { lod: cal.provisionalLimits.lod, loq: cal.provisionalLimits.loq, label: 'PROVISIONAL, from blank replicates, not validated' }, warnings };
  }
  return { limits: null, warnings };
}

export function calibrationUsable(cal: CalibrationSnapshot): string | null {
  if (!['ammonium', 'kno3', 'phosphate'].includes(cal.analyte)) return 'Calibration analyte is not recognised.';
  if (!Number.isFinite(cal.slope) || !Number.isFinite(cal.intercept)) return 'Calibration coefficients are invalid.';
  if (!(cal.fitMax > cal.fitMin)) return 'Calibration fitting range is invalid.';
  if (slopeIsEffectivelyZero(cal.slope, cal.fitMax - cal.fitMin, cal.intercept)) return 'Calibration slope is effectively zero.';
  if (cal.method.responseMode === 'blank_normalised' && !(cal.blankSignal !== null && cal.blankSignal > 0)) {
    return 'Blank-normalised calibration has no positive blank signal stored.';
  }
  return null;
}

/**
 * Analyse one prepared sample (one or more photos of the SAME preparation,
 * averaged) with a frozen calibration, using exactly that calibration's method.
 */
export function analyseSample(
  photos: PhotoMeasurement[],
  cal: CalibrationSnapshot,
  thresholds: QualityThresholds,
  dilutionFactor: number,
  acquisition: AcquisitionInfo,
  opts: { withholdOutOfRange?: boolean } = {},
): SampleResult {
  const flags: string[] = [];
  const warnings: string[] = [];
  const bad = calibrationUsable(cal);
  if (bad) return { ok: false, error: bad, flags, warnings };
  if (photos.length === 0) return { ok: false, error: 'No photo measured.', flags, warnings };
  const sigs: number[] = [];
  for (const p of photos) {
    const s = photoSignal(p, cal.method);
    if (!s.ok || s.value === undefined || !s.kind) return { ok: false, error: `${p.filename ?? p.photoId}: ${s.error}`, flags, warnings };
    if (isNormalisedKind(s.kind)) return { ok: false, error: 'Sample values must be blue signals, not pre-normalised values.', flags, warnings };
    sigs.push(s.value);
    warnings.push(...photoWarnings(p, thresholds, cal.method).map((w) => `${p.filename ?? p.photoId}: ${w}`));
  }
  const signal = mean(sigs);
  const signalKind = expectedSignalKind(cal.method);
  let response = signal;
  if (cal.method.responseMode === 'blank_normalised') {
    const n = blankNormalise(signal, cal.blankSignal, thresholds.minBlankSignal);
    if (!n.ok || n.value === undefined) return { ok: false, error: n.error, signal, signalKind, flags, warnings };
    response = n.value;
  }
  if (!(signal > 0)) flags.push('Non-positive corrected signal; the estimate is not meaningful.');
  const inv = inversePredict(response, cal.slope, cal.intercept, cal.fitMax - cal.fitMin);
  if (!inv.ok || inv.x === undefined) return { ok: false, error: inv.error, signal, signalKind, response, flags, warnings };
  const lim = limitsFor(cal);
  warnings.push(...lim.warnings);
  flags.push(...estimateFlags(inv.x, cal.fitMin, cal.fitMax, lim.limits));
  warnings.push(...acquisitionWarnings(cal.acquisition, acquisition));
  if (cal.isDemo) warnings.unshift('DEMO calibration: synthetic data, not experimental results.');
  if (dilutionFactor < 1) warnings.push('Dilution factor below 1 means the assay is more concentrated than the original sample; check the entry.');
  // Paper calibrations: outside the fitted range there is no numeric estimate at all.
  const withhold = opts.withholdOutOfRange ?? true;
  if (withhold && (inv.x < cal.fitMin || inv.x > cal.fitMax)) {
    const side = inv.x < cal.fitMin ? 'below' : 'above';
    const keep = flags.filter((f) => !/fitted range|NEGATIVE|LOD|LOQ/.test(f));
    keep.unshift(`Outside the fitted range (${cal.fitMin}–${cal.fitMax}): the reading lies ${side} the calibrated span, so no concentration is reported.`);
    return { ok: true, withheld: side, signal, signalKind, response, flags: keep, warnings };
  }
  const dil = applyDilution(inv.x, dilutionFactor);
  if (!dil.ok) return { ok: false, error: dil.error, signal, signalKind, response, estimate: inv.x, flags, warnings };
  return { ok: true, signal, signalKind, response, estimate: inv.x, originalEstimate: dil.value, flags, warnings };
}

export function basisCompatible(a: ReportingBasis, b: ReportingBasis): boolean {
  return a === b;
}

/**
 * Known standard value encoded in a photo filename, e.g. "std_25ppm.jpg", "known-10.5.png",
 * "KNO3 40 mgL.jpg". Returns null when no value is encoded. Used ONLY to score a prediction after it
 * has been made; it never changes the stored estimate.
 */
export function parseKnownFromFilename(name: string): number | null {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  const m = base.match(/(?:known|std|standard)[\s_-]*(\d+(?:\.\d+)?)/i)
    ?? base.match(/(\d+(?:\.\d+)?)\s*[_-]?\s*(?:ppm|mg\s*[_/-]?\s*l)\b/i);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) && v >= 0 ? v : null;
}
