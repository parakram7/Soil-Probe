import type { Channel, MethodSettings, PhotoMeasurement, ResponseMode, RoiStats, SignalKind, ValueKind } from './types.js';

export function channelOf(method: MethodSettings): Channel {
  return method.channel ?? 'blue';
}

export function controlMatchOn(method: MethodSettings): boolean {
  return typeof method.controlRef === 'number' && Number.isFinite(method.controlRef);
}

/** Kind of a raw (not control-matched) photo value under a method. */
export function rawSignalKind(method: MethodSettings): SignalKind {
  const ch = channelOf(method);
  if (controlMatchOn(method)) return `${ch}_uncorrected`;
  return method.backgroundCorrection ? `${ch}_bg_corrected` : `${ch}_uncorrected`;
}

/** Kind of the photo-level signal a method produces. */
export function expectedSignalKind(method: MethodSettings): SignalKind {
  return controlMatchOn(method) ? `${channelOf(method)}_control_matched` : rawSignalKind(method);
}

export function normalisedKindFor(method: MethodSettings): ValueKind {
  return method.backgroundCorrection ? 'normalised_bg_corrected' : 'normalised_uncorrected';
}

export function isNormalisedKind(k: ValueKind): boolean {
  return k === 'normalised_uncorrected' || k === 'normalised_bg_corrected';
}

export const VALUE_KIND_LABEL: Record<ValueKind, string> = {
  blue_uncorrected: 'Mean blue, uncorrected (digital units, 0–255)',
  blue_bg_corrected: 'Mean blue − background ROI (digital units)',
  green_uncorrected: 'Mean green, uncorrected (digital units, 0–255)',
  green_bg_corrected: 'Mean green − background ROI (digital units)',
  blue_control_matched: 'Mean blue scaled to the reference control (digital units)',
  green_control_matched: 'Mean green scaled to the reference control (digital units)',
  normalised_uncorrected: 'Blank-normalised, uncorrected (dimensionless)',
  normalised_bg_corrected: 'Blank-normalised, background-corrected (dimensionless)',
};

/** Channel value of an ROI measurement. */
export function channelValue(s: RoiStats, ch: Channel): number {
  return ch === 'green' ? s.meanG : s.meanB;
}

export function channelClipped(s: RoiStats, ch: Channel): number | undefined {
  return ch === 'green' ? s.clippedGreenPct : s.clippedBluePct;
}

/** Human-readable label of the response used by a method. */
export function responseLabel(method: MethodSettings): string {
  const ch = channelOf(method);
  const C = ch === 'green' ? 'green' : 'blue';
  if (controlMatchOn(method)) {
    return `Mean ${C} scaled to the reference control (digital units)${method.responseMode === 'blank_normalised' ? ', blank-normalised' : ''}`;
  }
  if (method.responseMode === 'mean_blue') {
    return method.backgroundCorrection
      ? `Background-corrected mean ${C} (digital units)`
      : `Mean ${C}, uncorrected (digital units, 0–255)`;
  }
  const sym = ch === 'green' ? 'G/G₀' : 'B/B₀';
  return method.backgroundCorrection
    ? `Blank-normalised response ${sym}, background-corrected (dimensionless)`
    : `Blank-normalised response ${sym}, uncorrected (dimensionless)`;
}

export function responseUnits(mode: ResponseMode): string {
  return mode === 'mean_blue' ? 'digital units' : 'dimensionless ratio';
}

/** B_corrected = mean blue in sample ROI − mean blue in background ROI. */
export function backgroundCorrect(sampleMeanBlue: number, backgroundMeanBlue: number): number {
  return sampleMeanBlue - backgroundMeanBlue;
}

/** Control matching: value × reference ÷ this photo's control. */
export function controlMatch(value: number, control: number, reference: number): number {
  return value * (reference / control);
}

export interface SignalResult {
  ok: boolean;
  value?: number;
  kind?: ValueKind;
  error?: string;
}

/**
 * Photo-level signal under a method. For image rows this is the mean of the chosen
 * channel (blue unless the method says green); minus the background ROI when the
 * method requires it, or scaled to the reference control when control matching is on.
 * For imported rows the declared value kind must match the method; mixing is refused.
 */
export function photoSignal(m: PhotoMeasurement, method: MethodSettings): SignalResult {
  const ch = channelOf(method);
  const matchOn = controlMatchOn(method);
  const ref = method.controlRef as number;
  const finalKind = expectedSignalKind(method);
  if (m.source === 'image') {
    if (!m.stats || !(m.stats.pixelCount > 0)) return { ok: false, error: 'No valid sample ROI measured' };
    const raw = channelValue(m.stats, ch);
    if (matchOn) {
      if (!m.ctrlStats || !(m.ctrlStats.pixelCount > 0)) return { ok: false, error: 'Control matching is on but this photo has no control paper measured' };
      const c = channelValue(m.ctrlStats, ch);
      if (!(c > 0)) return { ok: false, error: 'The control paper reading is zero; it cannot be used for matching' };
      return { ok: true, value: controlMatch(raw, c, ref), kind: finalKind };
    }
    if (method.backgroundCorrection) {
      if (!m.bgStats || !(m.bgStats.pixelCount > 0)) {
        return { ok: false, error: 'Background correction is enabled but this photo has no background ROI' };
      }
      return { ok: true, value: backgroundCorrect(raw, channelValue(m.bgStats, ch)), kind: finalKind };
    }
    return { ok: true, value: raw, kind: finalKind };
  }
  const v = m.importedValue;
  const k = m.importedValueKind;
  if (v === undefined || !Number.isFinite(v) || !k) return { ok: false, error: 'Imported row has no numeric value or value kind' };
  if (matchOn && k === rawSignalKind(method)) {
    const c = m.importedControlValue;
    if (c === undefined || !(c > 0)) return { ok: false, error: 'Control matching is on but this imported row has no control value' };
    return { ok: true, value: controlMatch(v, c, ref), kind: finalKind };
  }
  if (k === finalKind) return { ok: true, value: v, kind: k };
  if (method.responseMode === 'blank_normalised' && k === normalisedKindFor(method)) return { ok: true, value: v, kind: k };
  return {
    ok: false,
    error: `Imported value kind "${k}" does not match this session's method (${responseLabel(method)}); it is not mixed into the fit`,
  };
}

export interface NormaliseResult {
  ok: boolean;
  value?: number;
  error?: string;
}

/**
 * response = corrected sample signal / mean corrected zero-ammonium reagent blank signal.
 * Refuses a missing, non-finite, non-positive or near-zero blank.
 */
export function blankNormalise(signal: number, blankSignal: number | null | undefined, minBlankSignal: number): NormaliseResult {
  if (blankSignal === null || blankSignal === undefined || !Number.isFinite(blankSignal)) {
    return { ok: false, error: 'No usable reagent-blank (0 concentration) signal is available for normalisation' };
  }
  if (blankSignal <= 0 || Math.abs(blankSignal) < minBlankSignal) {
    return {
      ok: false,
      error: `Mean reagent-blank signal is ${blankSignal.toFixed(2)} digital units, at or below the minimum of ${minBlankSignal}; normalisation refused to avoid dividing by a near-zero value`,
    };
  }
  return { ok: true, value: signal / blankSignal };
}
