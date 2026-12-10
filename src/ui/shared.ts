import type { AcquisitionInfo, MethodSettings, ReportingBasis } from '../core/types.js';
import { field, h } from './dom.js';

export function acquisitionFields(a: AcquisitionInfo, onChange: () => void, idPrefix: string): HTMLElement {
  const inp = (k: keyof AcquisitionInfo, label: string, hint?: string, placeholder?: string) => {
    const el = h('input', { type: 'text', id: `${idPrefix}-${k}`, value: a[k], placeholder });
    el.addEventListener('input', () => { a[k] = el.value; onChange(); });
    return field(label, el, hint);
  };
  return h('div', { class: 'grid-fields' },
    inp('cqdBatchId', 'CQD batch', undefined, 'e.g. Batch A'),
    inp('phoneId', 'Phone / camera', undefined, 'model and lens'),
    inp('enclosureId', 'Dark chamber / reader', undefined, 'e.g. Box 1'),
    inp('uvWavelengthNm', 'UV LED wavelength (nm)'),
    inp('exposureNotes', 'Camera settings', 'ISO, shutter, focus, white balance, camera app', 'e.g. ISO 100, 1/30 s, manual focus'),
  );
}

/** Short readable description of an analysis method. */
export function methodLabel(m: MethodSettings): string {
  const C = m.channel === 'green' ? 'Green' : 'Blue';
  const base = m.responseMode === 'mean_blue' ? `${C} brightness` : `${C} brightness relative to blank`;
  if (typeof m.controlRef === 'number') return `${base}, each photo matched to a reference control (${m.controlRef})`;
  return `${base}, ${m.backgroundCorrection ? 'with' : 'no'} background subtraction`;
}

export const ESSENTIAL_FIELDS: { key: keyof AcquisitionInfo; label: string }[] = [
  { key: 'cqdBatchId', label: 'CQD batch' },
  { key: 'phoneId', label: 'phone / camera' },
  { key: 'enclosureId', label: 'dark chamber' },
  { key: 'uvWavelengthNm', label: 'UV wavelength' },
  { key: 'exposureNotes', label: 'camera settings' },
];

export function missingEssentials(a: AcquisitionInfo): string[] {
  return ESSENTIAL_FIELDS.filter((f) => !(a[f.key] ?? '').trim()).map((f) => f.label);
}

/** Display form of the reporting basis (exports keep the plain-text label). */
export const unitLabel = (b: ReportingBasis): string =>
  ({ 'NH4-N': 'mg/L as NH₄–N', 'NH4+': 'mg/L as NH₄⁺', KNO3: 'mg/L as KNO₃', P: 'mg/L as P' } as Record<ReportingBasis, string>)[b];

const ANALYTE_SHORT = { ammonium: 'Ammonium', kno3: 'KNO₃', phosphate: 'Phosphate' } as const;

/** Display label for concentration fields and the x-axis, stating exactly what the number is. */
export function concLabel(format: 'liquid' | 'paper' | undefined, basis: ReportingBasis, analyte: keyof typeof ANALYTE_SHORT): string {
  if (format === 'paper') return `${ANALYTE_SHORT[analyte]} in solution applied to paper (${unitLabel(basis)})`;
  return `Known final assay concentration (${unitLabel(basis)})`;
}

export function analyteShort(a: keyof typeof ANALYTE_SHORT): string { return ANALYTE_SHORT[a]; }

/** Short "Paper · KNO₃" style tag for lists and pickers. */
export function sessionTag(s: { format?: 'liquid' | 'paper'; analyte: keyof typeof ANALYTE_SHORT }): string {
  return `${s.format === 'paper' ? 'Paper' : 'Liquid'} · ${ANALYTE_SHORT[s.analyte]}`;
}
