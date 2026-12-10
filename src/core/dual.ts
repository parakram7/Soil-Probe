/**
 * Blue and green calibration series for paper sessions, computed from the same rows.
 * One physical strip (role + concentration + pad ID) is ONE replicate: repeat photos of it are
 * averaged first. Level SD is defined only with 2 or more distinct strips. Two fits are reported:
 * the individual-strip fit (used for estimates) and the level-mean fit (shown for comparison).
 */
import type { Channel, Session, StandardRow } from './types.js';
import { linearRegression, mean, sampleSd } from './stats.js';

export interface PadPoint {
  concentration: number;
  prepId: string;
  label: string;
  value: number;
  nPhotos: number;
  inFit: boolean;
  excluded: boolean;
  reason: string;
}

export interface LevelPoint { concentration: number; label: string; n: number; mean: number; sd: number; inFit: boolean }
export interface FitStats { m: number; b: number; r2: number; n: number }

export interface ChannelSeries {
  channel: Channel;
  pads: PadPoint[];
  levels: LevelPoint[];
  individual: FitStats | null;
  means: FitStats | null;
  fitMin: number;
  fitMax: number;
}

/** A row's raw value in a channel: image rows use pixel stats; imported rows use the matching value only. */
export function rowChannelValue(r: StandardRow, ch: Channel): number | undefined {
  if (r.source === 'image') return r.stats && r.stats.pixelCount > 0 ? (ch === 'green' ? r.stats.meanG : r.stats.meanB) : undefined;
  const v = r.importedChannels?.[ch];
  if (v !== undefined && Number.isFinite(v)) return v;
  if (r.importedValue !== undefined && r.importedValueKind === `${ch}_uncorrected`) return r.importedValue;
  return undefined;
}

export function sessionHasChannel(s: Session, ch: Channel): boolean {
  return s.standards.some((r) => r.role === 'standard' && rowChannelValue(r, ch) !== undefined);
}

function fit(x: number[], y: number[]): FitStats | null {
  if (x.length < 2 || new Set(x).size < 2) return null;
  const f = linearRegression(x, y);
  return { m: f.slope, b: f.intercept, r2: f.r2, n: x.length };
}

export function lastExclusionReason(r: StandardRow): string {
  return [...r.exclusionHistory].reverse().find((e) => e.action === 'exclude')?.reason ?? '';
}

export function channelSeries(s: Session, ch: Channel): ChannelSeries {
  const rows = s.standards.filter((r) => r.role === 'standard');
  const groups = new Map<string, { conc: number; prepId: string; vals: number[]; excl: StandardRow[]; all: StandardRow[] }>();
  for (const r of rows) {
    const v = rowChannelValue(r, ch);
    if (v === undefined) continue;
    const key = `${r.concentration}|${r.prepId.trim()}`;
    const g = groups.get(key) ?? { conc: r.concentration, prepId: r.prepId.trim(), vals: [], excl: [], all: [] };
    g.all.push(r);
    if (r.excluded) g.excl.push(r); else g.vals.push(v);
    groups.set(key, g);
  }
  const all = [...groups.values()].map((g) => g.conc);
  const fitMin = s.fitRange.min ?? (all.length ? Math.min(...all) : 0);
  const fitMax = s.fitRange.max ?? (all.length ? Math.max(...all) : 0);
  const label = (c: number) => s.levelLabels?.[String(c)] ?? '';
  const pads: PadPoint[] = [];
  for (const g of groups.values()) {
    const excluded = g.vals.length === 0;
    const vals = excluded ? g.excl.map((r) => rowChannelValue(r, ch)!) : g.vals;
    pads.push({ concentration: g.conc, prepId: g.prepId, label: label(g.conc), value: mean(vals), nPhotos: vals.length,
      inFit: !excluded && g.conc >= fitMin && g.conc <= fitMax, excluded, reason: excluded ? lastExclusionReason(g.excl[0]) : '' });
  }
  pads.sort((a, b) => a.concentration - b.concentration || a.prepId.localeCompare(b.prepId));
  const byConc = new Map<number, PadPoint[]>();
  for (const p of pads) if (!p.excluded) byConc.set(p.concentration, [...(byConc.get(p.concentration) ?? []), p]);
  const levels: LevelPoint[] = [...byConc.entries()].sort((a, b) => a[0] - b[0]).map(([c, ps]) => ({
    concentration: c, label: label(c), n: ps.length, mean: mean(ps.map((p) => p.value)), sd: ps.length >= 2 ? sampleSd(ps.map((p) => p.value)) : NaN,
    inFit: c >= fitMin && c <= fitMax,
  }));
  const inPads = pads.filter((p) => p.inFit);
  const inLv = levels.filter((l) => l.inFit);
  return { channel: ch, pads, levels, individual: fit(inPads.map((p) => p.concentration), inPads.map((p) => p.value)), means: fit(inLv.map((l) => l.concentration), inLv.map((l) => l.mean)), fitMin, fitMax };
}

/** One row per physical strip with both channels (blank where a channel has no data). */
export function dualCsv(s: Session): string {
  const b = channelSeries(s, 'blue'), g = channelSeries(s, 'green');
  const key = (p: PadPoint) => `${p.concentration}|${p.prepId}`;
  const gm = new Map(g.pads.map((p) => [key(p), p]));
  const keys = new Map<string, PadPoint>();
  for (const p of [...b.pads, ...g.pads]) if (!keys.has(key(p))) keys.set(key(p), p);
  const rows = [...keys.values()].sort((x, y) => x.concentration - y.concentration || x.prepId.localeCompare(y.prepId)).map((p) => {
    const bp = b.pads.find((x) => key(x) === key(p)), gp = gm.get(key(p));
    return [p.concentration, p.label, p.prepId, p.nPhotos, bp ? bp.value.toFixed(3) : '', gp ? gp.value.toFixed(3) : '', p.inFit, p.excluded, p.reason];
  });
  const esc = (v: unknown) => { const t = String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return [['concentration', 'vial_label', 'strip_id', 'n_photos_averaged', 'mean_blue', 'mean_green', 'in_fit_range', 'excluded', 'exclusion_reason'].join(','),
    ...rows.map((r) => r.map(esc).join(','))].join('\n') + '\n';
}

/** Concentration from a preparation record: stock (mg/L) × added volume (µL) ÷ final volume (mL). */
export function preparedConcentration(stockMgL: number, addedUl: number, finalMl: number): number {
  return (stockMgL * (addedUl / 1000)) / finalMl;
}
