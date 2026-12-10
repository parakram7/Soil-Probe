import type { Session, StandardRow } from './types.js';
import { newId, newSession } from './session.js';

export const DEMO_LABEL = 'DEMO — synthetic data, not experimental results';

/**
 * Illustrative SYNTHETIC values (mg/L as NH4-N, mean blue in digital units).
 * They were constructed by hand to show a roughly linear quenching trend with
 * small artificial deviations. They are not measured or predicted values and
 * establish no range, sensitivity, detection limit or accuracy.
 */
export const DEMO_DATASET: ReadonlyArray<{ concentration: number; blue: number }> = Object.freeze([
  { concentration: 0, blue: 200 },
  { concentration: 1, blue: 189 },
  { concentration: 2, blue: 181 },
  { concentration: 3, blue: 169 },
  { concentration: 4, blue: 161 },
  { concentration: 5, blue: 149 },
  { concentration: 6, blue: 141 },
  { concentration: 7, blue: 129 },
  { concentration: 8, blue: 121 },
  { concentration: 9, blue: 110 },
]);

export const DEMO_UNKNOWN_DEFAULT = 155;

export function demoRows(now = new Date()): StandardRow[] {
  const iso = now.toISOString();
  return DEMO_DATASET.map((d, i) => ({
    id: newId('row'),
    photoId: `DEMO-${i + 1}`,
    source: 'demo',
    importedValue: d.blue,
    importedValueKind: 'blue_uncorrected',
    importedUnits: 'digital units (0–255)',
    createdAt: iso,
    standardId: `DEMO-S${i}`,
    concentration: d.concentration,
    prepId: 'DEMO-P1',
    role: 'standard',
    excluded: false,
    exclusionHistory: [],
    notes: 'Synthetic demonstration value',
  }));
}

export function buildDemoSession(now = new Date()): Session {
  const s = newSession(DEMO_LABEL, 'NH4-N', now);
  s.kind = 'demo';
  s.acquisition = {
    phoneId: 'DEMO (no phone)',
    enclosureId: 'DEMO (no enclosure)',
    cqdBatchId: 'DEMO (no CQD batch)',
    uvWavelengthNm: 'DEMO',
    exposureNotes: 'Synthetic values typed in; no photographs were taken or measured.',
  };
  s.matrixNotes = 'None: synthetic demonstration data.';
  s.method = { backgroundCorrection: false, responseMode: 'mean_blue' };
  s.standards = demoRows(now);
  return s;
}
