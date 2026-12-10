import type { AcquisitionInfo, Analyte, ReportingBasis, SampleFormat, Session, StandardRow } from './types.js';
import { ANALYTE_BASES, DEFAULT_AMMONIUM_PAPER_LEVELS, DEFAULT_KNO3_LEVELS, DEFAULT_THRESHOLDS, SCHEMA_VERSION, analyteForBasis } from './types.js';

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1e6;
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rnd}`;
}

export function emptyAcquisition(): AcquisitionInfo {
  return { phoneId: '', enclosureId: '', cqdBatchId: '', uvWavelengthNm: '365', exposureNotes: '' };
}

export function newSession(name: string, basis: ReportingBasis, now = new Date()): Session {
  const iso = now.toISOString();
  return {
    id: newId('ses'),
    kind: 'experimental',
    name,
    date: iso.slice(0, 10),
    analyte: analyteForBasis(basis),
    format: 'liquid',
    basis,
    acquisition: emptyAcquisition(),
    incubationMin: '',
    matrixNotes: '',
    method: { backgroundCorrection: false, responseMode: 'mean_blue' },
    thresholds: { ...DEFAULT_THRESHOLDS },
    standards: [],
    fitRange: { min: null, max: null },
    enteredLimits: null,
    validatedRange: null,
    useProvisionalLimits: false,
    calibrations: [],
    samples: [],
    createdAt: iso,
    updatedAt: iso,
    schemaVersion: SCHEMA_VERSION,
  };
}

export function setExcluded(row: StandardRow, excluded: boolean, reason: string, now = new Date()): StandardRow {
  const r = reason.trim();
  if (excluded && !r) throw new Error('A reason is required to exclude a measurement.');
  if (row.excluded === excluded) return row;
  return {
    ...row,
    excluded,
    exclusionHistory: [...row.exclusionHistory, { at: now.toISOString(), action: excluded ? 'exclude' : 'include', reason: r || 're-included' }],
  };
}

/** New paper-pad session (KNO₃ by default), prefilled with the planned concentration levels. */
export function newPaperSession(analyte: Analyte = 'kno3', now = new Date()): Session {
  const s = newSession('', ANALYTE_BASES[analyte][0], now);
  s.format = 'paper';
  s.analyte = analyte;
  s.plannedLevels = analyte === 'ammonium' ? [...DEFAULT_AMMONIUM_PAPER_LEVELS] : analyte === 'kno3' ? [...DEFAULT_KNO3_LEVELS] : [];
  s.paper = { paperType: '', padSize: '', dropVolume: '', dryingTime: '' };
  s.roiTemplate = null;
  s.fitRequested = false;
  return s;
}

export function formatOf(s: { format?: SampleFormat }): SampleFormat {
  return s.format ?? 'liquid';
}
