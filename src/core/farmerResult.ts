/**
 * Decide what the Farmer App says about one test. Pure logic, no DOM: every failure is
 * attributed to exactly one cause so the farmer is told what to do next.
 */
import type { RoiStats } from './types.js';
import { channelClipped, channelValue } from './response.js';
import { canShowNumber, type PublishedProfile } from './profile.js';

export type FarmerState = 'ready' | 'retake' | 'outside' | 'checking' | 'no_profile';
export type FailureCause = 'decode' | 'area' | 'quality' | 'calibration' | 'range' | null;
/** Specific photo problems (i18n keys). */
export type PhotoIssue = 'too_few_pixels' | 'too_bright' | 'too_dark' | 'not_on_paper';

export interface FarmerDecision {
  state: FarmerState;
  cause: FailureCause;
  issues: PhotoIssue[];
  /** Averages over the strips submitted (always shown when a photo was measured). */
  meanBlue: number | null;
  meanGreen: number | null;
  pixels: number;
  /** Concentration only when the profile supports a number and the signal is in range. */
  value: number | null;
  /** below / above the fitted range. */
  side: 'below' | 'above' | null;
  /** Why a number is not shown (canShowNumber reason). */
  checkingReason: string;
}

export const FARMER_LIMITS = { minPixels: 400, maxClippedPct: 2, minMean: 25, minBlueExcess: 30 };

export function decideResult(strips: RoiStats[], profile: PublishedProfile | null, lim = FARMER_LIMITS): FarmerDecision {
  const base: FarmerDecision = { state: 'retake', cause: null, issues: [], meanBlue: null, meanGreen: null, pixels: 0, value: null, side: null, checkingReason: '' };
  if (!strips.length) return { ...base, cause: 'area', issues: ['too_few_pixels'] };
  const ch = profile?.channel ?? 'blue';
  const avg = (f: (s: RoiStats) => number) => strips.reduce((a, s) => a + f(s), 0) / strips.length;
  base.meanBlue = avg((s) => s.meanB);
  base.meanGreen = avg((s) => s.meanG);
  base.pixels = Math.min(...strips.map((s) => s.pixelCount));
  const issues: PhotoIssue[] = [];
  if (strips.some((s) => s.pixelCount < lim.minPixels)) issues.push('too_few_pixels');
  if (strips.some((s) => (channelClipped(s, ch) ?? 0) > lim.maxClippedPct)) issues.push('too_bright');
  if (strips.some((s) => channelValue(s, ch) < lim.minMean)) issues.push('too_dark');
  // The glowing paper is strongly blue; a box on the dark background or plain paper is not.
  else if (strips.some((s) => s.meanB - Math.max(s.meanR, s.meanG) < lim.minBlueExcess)) issues.push('not_on_paper');
  if (issues.length) return { ...base, issues, cause: issues[0] === 'too_few_pixels' || issues[0] === 'not_on_paper' ? 'area' : 'quality' };
  if (!profile) return { ...base, state: 'no_profile', cause: 'calibration' };
  const can = canShowNumber(profile);
  if (!can.ok) return { ...base, state: 'checking', cause: null, checkingReason: can.reason };
  const y = avg((s) => channelValue(s, ch));
  const x = (y - profile.intercept) / profile.slope;
  if (!Number.isFinite(x)) return { ...base, state: 'no_profile', cause: 'calibration' };
  if (x < profile.fitMin || x > profile.fitMax) return { ...base, state: 'outside', cause: 'range', side: x < profile.fitMin ? 'below' : 'above' };
  return { ...base, state: 'ready', value: x };
}
