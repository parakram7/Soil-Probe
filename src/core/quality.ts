import type { AcquisitionInfo, Channel, MethodSettings, PhotoMeasurement, QualityThresholds, RoiStats } from './types.js';
import { channelClipped, channelOf, channelValue, controlMatchOn } from './response.js';
import { roisOverlap } from './roi.js';

/** Heuristic image-quality warnings. These are prompts to look, not validated pass/fail criteria. */
export function roiWarnings(stats: RoiStats | undefined, t: QualityThresholds, label = 'Sample ROI', ch: Channel = 'blue'): string[] {
  const w: string[] = [];
  if (!stats) return [`${label}: not measured.`];
  if (stats.pixelCount === 0) return [`${label}: contains no pixels.`];
  if (stats.pixelCount < t.minRoiPixels) w.push(`${label}: only ${stats.pixelCount} pixels (heuristic minimum ${t.minRoiPixels}).`);
  const clip = channelClipped(stats, ch);
  if (clip !== undefined && clip > t.maxClippedPct) {
    w.push(`${label}: ${clip.toFixed(2)}% of pixels are clipped at ${ch} = 255 (heuristic limit ${t.maxClippedPct}%). The image may be saturated; reduce exposure/ISO for all images.`);
  }
  return w;
}

/** Heuristic warnings for one photo under a method (a bare boolean = background correction, blue). */
export function photoWarnings(m: PhotoMeasurement, t: QualityThresholds, methodOrBg: MethodSettings | boolean): string[] {
  const method: MethodSettings = typeof methodOrBg === 'boolean' ? { backgroundCorrection: methodOrBg, responseMode: 'mean_blue' } : methodOrBg;
  const ch = channelOf(method);
  const match = controlMatchOn(method);
  const backgroundCorrection = method.backgroundCorrection && !match;
  if (m.source !== 'image') {
    const c = m.importedControlValue;
    if (match && c !== undefined && c >= 250) return [`This photo's control reads ${c.toFixed(1)}, close to the 255 limit: it may be saturated, so matching is unreliable.`];
    return [];
  }
  const w = roiWarnings(m.stats, t, 'Sample ROI', ch);
  if (match) {
    if (!m.ctrlStats) w.push('Control paper not measured although control matching is on.');
    else {
      const clip = channelClipped(m.ctrlStats, ch) ?? 0;
      if (clip > Math.max(t.maxClippedPct, 5)) w.push(`Control paper: ${clip.toFixed(0)}% of pixels at ${ch} = 255, so its true brightness is unknown and matching is unreliable. Retake with lower exposure.`);
      if (m.stats && m.roi && m.ctrlRoi && roisOverlap(m.roi, m.ctrlRoi)) w.push('Control box overlaps the sample box.');
    }
  }
  if (backgroundCorrection) {
    if (!m.bgStats) w.push('Background ROI missing although background correction is enabled.');
    else {
      w.push(...roiWarnings(m.bgStats, t, 'Background ROI', ch));
      if (m.stats && m.roi && m.bgRoi && roisOverlap(m.roi, m.bgRoi)) w.push('Background ROI overlaps the sample ROI.');
    }
  }
  if (m.stats && m.stats.pixelCount > 0) {
    const raw = channelValue(m.stats, ch);
    const sig = backgroundCorrection && m.bgStats ? raw - channelValue(m.bgStats, ch) : raw;
    if (!(sig > 0)) w.push(`Non-positive ${backgroundCorrection ? 'corrected ' : ''}${ch} signal (${sig.toFixed(2)} digital units). Shown as measured.`);
    else if (sig < t.weakSignal) w.push(`Weak ${ch} signal (${sig.toFixed(2)} digital units; heuristic minimum ${t.weakSignal}).`);
  }
  return w;
}

const ACQ_FIELDS: { key: keyof AcquisitionInfo; label: string }[] = [
  { key: 'phoneId', label: 'Phone/camera' },
  { key: 'enclosureId', label: 'Enclosure/reader' },
  { key: 'cqdBatchId', label: 'CQD batch' },
  { key: 'uvWavelengthNm', label: 'UV wavelength' },
  { key: 'exposureNotes', label: 'Exposure/settings notes' },
];

/** Compare acquisition details of a sample against the calibration's. */
export function acquisitionWarnings(calibration: AcquisitionInfo, sample: AcquisitionInfo): string[] {
  const w: string[] = [];
  for (const f of ACQ_FIELDS) {
    const a = (calibration[f.key] ?? '').trim();
    const b = (sample[f.key] ?? '').trim();
    if (!a && !b) w.push(`${f.label} not recorded for calibration or sample.`);
    else if (!a) w.push(`${f.label} not recorded for the calibration.`);
    else if (!b) w.push(`${f.label} not recorded for this sample.`);
    else if (a.toLowerCase() !== b.toLowerCase()) w.push(`${f.label} changed: calibration "${a}", sample "${b}". The calibration may not apply.`);
  }
  return w;
}
