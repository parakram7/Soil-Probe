/**
 * Camera correction with a three-patch fluorescent reference card (blue channel only).
 *
 * The farmer photographs the strip and the card (Dim, Medium, Bright patches) together. Each
 * calibrated card profile stores the laboratory blue value of its three patches. The strip's raw
 * blue value is mapped onto that laboratory scale by piecewise linear interpolation between the
 * photographed patches. No extrapolation: a strip outside the photographed Dim–Bright span gets
 * no corrected value.
 *
 * Corrected blue is a brightness on the card's reference scale (digital units). It is NOT fed into
 * any concentration equation: those were fitted to uncorrected readings. Pure logic, no DOM.
 */
import type { Roi, RoiStats } from './types.js';

export type PatchName = 'dim' | 'medium' | 'bright';
export const PATCHES: PatchName[] = ['dim', 'medium', 'bright'];
export type Triple = [number, number, number];

export interface CardProfile {
  /** Card ID printed on the physical card (e.g. "CARD-001"). */
  id: string;
  /** Laboratory blue values of the Dim, Medium and Bright patches (digital units, 0–255). */
  ref: Triple;
  /** 'measured' = entered from laboratory measurements of a physical card. 'simulated' = demo only. */
  source: 'measured' | 'simulated';
  notes?: string;
  createdAt: string;
}

/**
 * Provisional image-quality thresholds. They are engineering choices for this first version, not
 * validated limits; they must be revisited once photos of a physical card exist.
 */
export const CC_LIMITS = {
  /** Patch looks washed out when more than this % of its pixels have blue = 255. */
  maxPatchClippedPct: 1,
  /** Fewest pixels inside the sampled (inner) part of a patch box. */
  minPatchPixels: 100,
  /** A patch whose mean blue is below this is treated as missing (box on the dark background). */
  minPatchBlue: 12,
  /** Adjacent photographed patches must differ by at least this many digital units. */
  minPatchGap: 8,
  /** Each box is sampled on its inner part: this fraction of width and height is kept. */
  innerFraction: 0.7,
  /** Laboratory values must also be at least this far apart. */
  minRefGap: 5,
} as const;

/** Inner part of a box (centred), so the box border and patch edges are not sampled. */
export function innerRoi(b: Roi, f: number = CC_LIMITS.innerFraction): Roi {
  const w = b.w * f, h = b.h * f;
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}

export type InterpResult =
  | { ok: true; value: number; segment: 'dim-medium' | 'medium-bright' }
  | { ok: false; side: 'below' | 'above' };

/**
 * Piecewise linear interpolation of a raw strip value onto the laboratory scale.
 * photo and lab are [dim, medium, bright], both strictly increasing. Endpoints are inclusive.
 */
export function interpolateBlue(strip: number, photo: Triple, lab: Triple): InterpResult {
  if (!(strip >= photo[0])) return { ok: false, side: 'below' };
  if (!(strip <= photo[2])) return { ok: false, side: 'above' };
  const i = strip <= photo[1] ? 0 : 1;
  const x0 = photo[i], x1 = photo[i + 1], y0 = lab[i], y1 = lab[i + 1];
  const value = y0 + ((strip - x0) * (y1 - y0)) / (x1 - x0);
  return { ok: true, value, segment: i === 0 ? 'dim-medium' : 'medium-bright' };
}

/** Validate laboratory reference values typed into Lab Studio. Returns problems (empty = valid). */
export function validateRef(ref: number[], id: string): string[] {
  const out: string[] = [];
  if (!id.trim()) out.push('Enter the card ID.');
  if (ref.length !== 3 || ref.some((v) => !Number.isFinite(v))) { out.push('Enter all three blue values as numbers.'); return out; }
  if (ref.some((v) => v < 0 || v > 255)) out.push('Blue values must be between 0 and 255.');
  if (!(ref[0] < ref[1] && ref[1] < ref[2])) out.push('Values must increase: Dim < Medium < Bright.');
  else if (ref[1] - ref[0] < CC_LIMITS.minRefGap || ref[2] - ref[1] < CC_LIMITS.minRefGap) out.push(`Adjacent values must differ by at least ${CC_LIMITS.minRefGap}.`);
  return out;
}

export type CorrectionStatus =
  | 'corrected'        // all checks passed, corrected blue available
  | 'check_boxes'      // patch missing, boxes overlap, out of order, too close
  | 'retake_clipped'   // a reference patch is washed out
  | 'outside_range'    // references fine, strip outside Dim–Bright
  | 'no_profile';      // no calibrated card profile: raw readings only ("Uncorrected")

export type CorrectionReason =
  | 'patch_missing' | 'boxes_overlap' | 'patch_order' | 'patch_close' | 'patch_clipped' | 'strip_below' | 'strip_above' | 'no_profile';

export interface CorrectionInput {
  strip: RoiStats;
  patches: Record<PatchName, RoiStats | null>;
  /** The boxes as placed (for the overlap check), same coordinate frame for all four. */
  boxes: { strip: Roi; dim: Roi | null; medium: Roi | null; bright: Roi | null };
}

export interface CorrectionResult {
  status: CorrectionStatus;
  /** The single most important reason (the one message shown to the farmer). */
  reason: CorrectionReason | null;
  /** Every problem found (for Lab Studio diagnostics). */
  reasons: CorrectionReason[];
  rawBlue: number;
  rawGreen: number;
  patchBlue: [number | null, number | null, number | null];
  patchClippedPct: [number | null, number | null, number | null];
  correctedBlue: number | null;
  segment: 'dim-medium' | 'medium-bright' | null;
  cardId: string | null;
}

function overlaps(a: Roi, b: Roi): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Check the four boxes and correct the strip. `profile` must be a calibrated (measured) card, or the
 * simulated demo card inside the demo only; null gives raw readings labelled "Uncorrected".
 * Priority of the one farmer message: washed-out patch → box/card problem → strip outside range.
 */
export function assessCorrection(input: CorrectionInput, profile: CardProfile | null): CorrectionResult {
  const pb = PATCHES.map((p) => input.patches[p]);
  const base: CorrectionResult = {
    status: 'no_profile', reason: null, reasons: [],
    rawBlue: input.strip.meanB, rawGreen: input.strip.meanG,
    patchBlue: pb.map((s) => (s && s.pixelCount ? s.meanB : null)) as CorrectionResult['patchBlue'],
    patchClippedPct: pb.map((s) => (s && s.pixelCount ? s.clippedBluePct : null)) as CorrectionResult['patchClippedPct'],
    correctedBlue: null, segment: null, cardId: profile?.id ?? null,
  };
  const reasons: CorrectionReason[] = [];
  const missing = pb.some((s) => !s || s.pixelCount < CC_LIMITS.minPatchPixels || !(s.meanB >= CC_LIMITS.minPatchBlue));
  if (missing) reasons.push('patch_missing');
  const bx = [input.boxes.strip, input.boxes.dim, input.boxes.medium, input.boxes.bright];
  let ov = false;
  for (let i = 0; i < bx.length; i++) for (let j = i + 1; j < bx.length; j++) { const a = bx[i], b = bx[j]; if (a && b && overlaps(a, b)) ov = true; }
  if (ov) reasons.push('boxes_overlap');
  const clipped = pb.some((s) => s && s.pixelCount && s.clippedBluePct > CC_LIMITS.maxPatchClippedPct);
  if (clipped) reasons.push('patch_clipped');
  const v = base.patchBlue;
  if (!missing && v[0] !== null && v[1] !== null && v[2] !== null) {
    if (!(v[0] < v[1] && v[1] < v[2])) reasons.push('patch_order');
    else if (v[1] - v[0] < CC_LIMITS.minPatchGap || v[2] - v[1] < CC_LIMITS.minPatchGap) reasons.push('patch_close');
  }
  const boxProblem = reasons.some((r) => r === 'patch_missing' || r === 'boxes_overlap' || r === 'patch_order' || r === 'patch_close');
  if (clipped) return { ...base, status: 'retake_clipped', reason: 'patch_clipped', reasons };
  if (boxProblem) return { ...base, status: 'check_boxes', reason: reasons.find((r) => r !== 'patch_clipped')!, reasons };
  if (!profile) return { ...base, status: 'no_profile', reason: 'no_profile', reasons: ['no_profile'] };
  const r = interpolateBlue(input.strip.meanB, v as Triple, profile.ref);
  if (!r.ok) {
    const why: CorrectionReason = r.side === 'below' ? 'strip_below' : 'strip_above';
    return { ...base, status: 'outside_range', reason: why, reasons: [why] };
  }
  return { ...base, status: 'corrected', correctedBlue: r.value, segment: r.segment };
}

/* ---------------- Demo only: a simulated camera and a simulated card ---------------- */

/** Simulated card for the "Try camera correction" demo. Never used for real photos. */
export const SIMULATED_CARD: CardProfile = Object.freeze({
  id: 'SIMULATED-DEMO', ref: [50, 100, 150] as Triple, source: 'simulated', notes: 'Simulated values for the demonstration only.', createdAt: '2026-11-21T00:00:00.000Z',
}) as CardProfile;

/** Reference-scale brightness of the simulated strip. */
export const SIM_STRIP_TRUE = 120;

/**
 * Simulated phone camera: exposure gain plus a mild tone curve, clipped at 255.
 * A real camera is not linear either, which is why the card has three patches.
 */
export function simulatedCamera(trueBlue: number, exposure: number): number {
  return Math.min(255, 255 * Math.pow(Math.min(1, (trueBlue * exposure) / 255), 0.9));
}

/**
 * Render a simulated photo (RGBA) of the strip and the card inside the UV box, with layout
 * matching the placement guide: strip on the left, card on the right with Dim, Medium, Bright
 * from top to bottom. Returns the pixels and the box for each item.
 */
export function renderSimulatedPhoto(exposure: number, w = 320, h = 200): { data: Uint8ClampedArray; width: number; height: number; boxes: Record<'strip' | PatchName, Roi> } {
  const data = new Uint8ClampedArray(w * h * 4);
  const boxes = layoutBoxes(w, h);
  const items: [Roi, number][] = [
    [boxes.strip, SIM_STRIP_TRUE], [boxes.dim, SIMULATED_CARD.ref[0]], [boxes.medium, SIMULATED_CARD.ref[1]], [boxes.bright, SIMULATED_CARD.ref[2]],
  ];
  // deterministic speckle so readings are averages of real pixel values
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    let b = simulatedCamera(6, exposure), r = b * 0.5, g = b * 0.6;
    for (const [bx, tv] of items) {
      if (x >= bx.x && x < bx.x + bx.w && y >= bx.y && y < bx.y + bx.h) { b = simulatedCamera(tv, exposure); r = b * 0.25; g = b * 0.45; }
    }
    const n = rnd() * 4;
    data[i] = Math.round(r + n * 0.5); data[i + 1] = Math.round(g + n * 0.7); data[i + 2] = b >= 255 ? 255 : Math.min(254, Math.max(0, Math.round(b + n))); data[i + 3] = 255;
  }
  return { data, width: w, height: h, boxes };
}

/**
 * Suggested box positions from the placement guide (strip left, card right; Dim, Medium, Bright
 * top to bottom). Only a starting point: the user confirms or moves every box.
 */
export function layoutBoxes(w: number, h: number): Record<'strip' | PatchName, Roi> {
  const s = Math.min(w, h);
  const sw = Math.round(s * 0.32), ph = Math.round(h * 0.18), pw = Math.round(s * 0.26);
  const px = Math.round(w * 0.7 - pw / 2);
  return {
    strip: { x: Math.round(w * 0.28 - sw / 2), y: Math.round(h * 0.5 - sw / 2), w: sw, h: sw },
    dim: { x: px, y: Math.round(h * 0.22 - ph / 2), w: pw, h: ph },
    medium: { x: px, y: Math.round(h * 0.5 - ph / 2), w: pw, h: ph },
    bright: { x: px, y: Math.round(h * 0.78 - ph / 2), w: pw, h: ph },
  };
}
