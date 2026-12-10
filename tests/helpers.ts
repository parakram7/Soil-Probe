import type { MethodSettings, PhotoMeasurement, Session, StandardRow } from '../src/core/types.js';
import { newSession } from '../src/core/session.js';

export function close(a: number, b: number, tol = 1e-9): boolean {
  return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
}

/** Uniform-colour RGBA image, optionally with a rectangle of another colour. */
export function makeImage(w: number, h: number, rgb: [number, number, number], rect?: { x: number; y: number; w: number; h: number; rgb: [number, number, number] }) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inR = rect && x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
    const c = inR ? rect!.rgb : rgb;
    const i = (y * w + x) * 4;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  return d;
}

let n = 0;
export function stdRow(concentration: number, prepId: string, meanB: number, opts: Partial<StandardRow> & { bgB?: number } = {}): StandardRow {
  n++;
  const stats = { pixelCount: 1000, meanR: 10, meanG: 20, meanB, sdB: 2, clippedBluePct: 0, roi: { x: 0, y: 0, w: 40, h: 25 } };
  const bgStats = opts.bgB !== undefined ? { ...stats, meanB: opts.bgB, roi: { x: 50, y: 0, w: 40, h: 25 } } : undefined;
  const { bgB: _ignored, ...rest } = opts;
  return {
    id: `r${n}`, photoId: `ph${n}`, source: 'image', createdAt: '2026-01-01T00:00:00Z', filename: `img${n}.jpg`,
    imageWidth: 100, imageHeight: 100, roi: stats.roi, bgRoi: bgStats?.roi, stats, bgStats,
    standardId: `S${concentration}`, concentration, prepId, role: 'standard', excluded: false, exclusionHistory: [], notes: '',
    ...rest,
  };
}

export function photo(meanB: number, bgB?: number): PhotoMeasurement {
  const r = stdRow(0, 'x', meanB, { bgB });
  return { id: r.id, photoId: r.photoId, source: 'image', createdAt: r.createdAt, stats: r.stats, bgStats: r.bgStats, roi: r.roi, bgRoi: r.bgRoi, filename: r.filename };
}

export function sessionWith(rows: StandardRow[], method: MethodSettings = { backgroundCorrection: false, responseMode: 'mean_blue' }): Session {
  const s = newSession('test', 'NH4-N', new Date('2026-01-01T00:00:00Z'));
  s.standards = rows;
  s.method = method;
  s.acquisition = { phoneId: 'P1', enclosureId: 'E1', cqdBatchId: 'B1', uvWavelengthNm: '365', exposureNotes: 'ISO 100 1/30' };
  return s;
}
