/**
 * Published calibration profiles: the ONLY calibration data the Farmer App receives.
 * Lab Studio exports one of these; it is bundled into the farmer build at build time
 * (published/profiles.json). The public site cannot edit or publish profiles.
 */
import type { Analyte, Channel, ReportingBasis, SampleFormat } from './types.js';

export type ProfileStatus = 'experimental' | 'checked_standards' | 'reviewed_soil_method';

export const STATUS_LABEL: Record<ProfileStatus, string> = {
  experimental: 'Experimental',
  checked_standards: 'Checked with standards',
  reviewed_soil_method: 'Reviewed for a soil method',
};

export interface BlindEvidence {
  /** Blind checks scored against known values (failures count as not within tolerance). */
  n: number;
  levels: number;
  withinTolerance: number;
  tolerancePct: number;
}

/** Evidence a strip result needs before it may ever feed a fertiliser dose. */
export interface DoseEvidence {
  nitrateSelectivity: boolean;
  soilExtractPerformance: boolean;
  validatedReportableRange: boolean;
  extractionConversion: boolean;
  localCropRecommendation: boolean;
}

export const DOSE_EVIDENCE_LABEL: Record<keyof DoseEvidence, string> = {
  nitrateSelectivity: 'Nitrate selectivity shown (interferents tested)',
  soilExtractPerformance: 'Performance shown in real soil extracts',
  validatedReportableRange: 'Validated reportable range',
  extractionConversion: 'Conversion to soil basis under the actual extraction protocol',
  localCropRecommendation: 'Local crop recommendation calibrated to this measurement basis',
};

export interface ProfileProtocol {
  name: string;
  version: string;
  /** false = proposed / unfinished: the farmer walkthrough is labelled "Proposed kit demonstration". */
  approved: boolean;
  /** Minutes between adding the drop and taking the photo; null = not defined (no timer shown). */
  readTimeMin: number | null;
  dropVolume: string | null;
  extraction: string | null;
}

export interface PublishedProfile {
  id: string;
  version: string;
  name: string;
  analyte: Analyte;
  format: SampleFormat;
  basis: ReportingBasis;
  /** Unit text shown next to numbers, e.g. "mg/L as KNO₃ (applied solution)". */
  units: string;
  channel: Channel;
  slope: number;
  intercept: number;
  fitMin: number;
  fitMax: number;
  status: ProfileStatus;
  /** If validated with several distinct strips per estimate, the farmer is asked for that many. */
  stripsPerEstimate: number;
  protocol: ProfileProtocol;
  blind: BlindEvidence;
  soilMethod: string;
  dose: DoseEvidence;
  publishedAt: string;
  note: string;
}

/** Evidence required for a status (empty = the status is supported). */
export function statusMissing(p: Pick<PublishedProfile, 'status' | 'blind' | 'soilMethod' | 'dose'>, status: ProfileStatus = p.status): string[] {
  const miss: string[] = [];
  if (status === 'experimental') return miss;
  const b = p.blind;
  if (b.n < 6) miss.push(`At least 6 blind checks (have ${b.n})`);
  if (b.levels < 3) miss.push(`Blind checks at 3 or more concentrations (have ${b.levels})`);
  if (b.n > 0 && b.withinTolerance / b.n < 0.8) miss.push(`80% of blind checks within ±${b.tolerancePct}% / absolute tolerance (have ${b.withinTolerance} of ${b.n})`);
  if (b.n === 0) miss.push('No blind checks yet');
  if (status === 'reviewed_soil_method') {
    if (!p.soilMethod.trim()) miss.push('Named soil extraction method');
    if (!p.dose.soilExtractPerformance) miss.push(DOSE_EVIDENCE_LABEL.soilExtractPerformance);
  }
  return miss;
}

/** May the farmer app show a number for this profile? */
export function canShowNumber(p: PublishedProfile | null): { ok: boolean; reason: string } {
  if (!p) return { ok: false, reason: 'no_profile' };
  if (p.status === 'experimental') return { ok: false, reason: 'experimental' };
  if (statusMissing(p).length) return { ok: false, reason: 'evidence' };
  if (!(Number.isFinite(p.slope) && p.slope !== 0 && Number.isFinite(p.intercept) && p.fitMax > p.fitMin)) return { ok: false, reason: 'invalid' };
  return { ok: true, reason: '' };
}

/** May a strip result drive a fertiliser dose? Requires a reviewed soil method AND every dose-evidence item. */
export function canDriveDose(p: PublishedProfile | null): { ok: boolean; missing: string[] } {
  if (!p) return { ok: false, missing: ['No published profile'] };
  const missing: string[] = [];
  if (p.analyte !== 'kno3' && p.analyte !== 'ammonium') missing.push('Profile does not measure a nitrogen form');
  if (p.status !== 'reviewed_soil_method') missing.push('Profile status must be "Reviewed for a soil method"');
  missing.push(...statusMissing(p, 'reviewed_soil_method'));
  for (const k of Object.keys(DOSE_EVIDENCE_LABEL) as (keyof DoseEvidence)[]) if (!p.dose[k]) missing.push(DOSE_EVIDENCE_LABEL[k]);
  return { ok: missing.length === 0, missing: [...new Set(missing)] };
}

export function emptyDoseEvidence(): DoseEvidence {
  return { nitrateSelectivity: false, soilExtractPerformance: false, validatedReportableRange: false, extractionConversion: false, localCropRecommendation: false };
}
