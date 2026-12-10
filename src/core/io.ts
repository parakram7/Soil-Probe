import type {
  CalibrationSnapshot, ReportingBasis, SampleRecord, Session, StandardRow, ValueKind,
} from './types.js';
import { BASIS_LABEL, SCHEMA_VERSION, VALUE_KINDS } from './types.js';
import { parseCsv, toCsv } from './csv.js';
import { computeCalibration } from './calibration.js';
import { photoSignal, responseLabel } from './response.js';
import { photoWarnings } from './quality.js';
import { newId } from './session.js';

const roiCols = (r?: { x: number; y: number; w: number; h: number }) => (r ? [r.x, r.y, r.w, r.h] : ['', '', '', '']);

export const MEASUREMENT_HEADER = [
  'session_id', 'session_name', 'session_kind', 'record_type', 'standard_or_sample_id', 'role', 'known_final_assay_conc',
  'reporting_basis', 'prep_id', 'photo_id', 'source', 'filename', 'image_width', 'image_height',
  'roi_x', 'roi_y', 'roi_w', 'roi_h', 'bg_roi_x', 'bg_roi_y', 'bg_roi_w', 'bg_roi_h',
  'pixel_count', 'mean_r', 'mean_g', 'mean_b', 'pixel_sd_b', 'clipped_blue_pct', 'bg_mean_b',
  'imported_value', 'imported_value_kind', 'imported_units',
  'signal', 'signal_kind', 'background_correction', 'response_mode', 'excluded', 'exclusion_history', 'warnings', 'notes',
  'sample_format', 'analyte', 'channel', 'control_reading', 'control_clipped_pct', 'control_reference',
];

/** Photo-level measurements of standards, unknowns and validation samples. */
export function measurementsCsv(s: Session): string {
  const rows: unknown[][] = [];
  const cal = computeCalibration(s);
  for (const r of s.standards) {
    const sig = photoSignal(r, s.method);
    const warns = [...photoWarnings(r, s.thresholds, s.method)];
    if (cal.rowIssues[r.id]) warns.push(cal.rowIssues[r.id]);
    rows.push([
      s.id, s.name, s.kind, 'standard', r.standardId, r.concentration === 0 && r.role === 'standard' ? 'reagent_blank' : r.role,
      r.concentration, BASIS_LABEL[s.basis], r.prepId, r.photoId, r.source, r.filename ?? '', r.imageWidth ?? '', r.imageHeight ?? '',
      ...roiCols(r.roi), ...roiCols(r.bgRoi),
      r.stats?.pixelCount ?? '', r.stats?.meanR ?? '', r.stats?.meanG ?? '', r.stats?.meanB ?? '', r.stats?.sdB ?? '', r.stats?.clippedBluePct ?? '', r.bgStats?.meanB ?? '',
      r.importedValue ?? '', r.importedValueKind ?? '', r.importedUnits ?? '',
      sig.ok ? sig.value : '', sig.ok ? sig.kind : sig.error, s.method.backgroundCorrection, s.method.responseMode, r.excluded,
      r.exclusionHistory.map((e) => `${e.at} ${e.action}: ${e.reason}`).join(' | '), warns.join(' | '), r.notes,
      s.format ?? 'liquid', s.analyte, s.method.channel ?? 'blue',
      r.ctrlStats ? (s.method.channel === 'green' ? r.ctrlStats.meanG : r.ctrlStats.meanB) : r.importedControlValue ?? '',
      r.ctrlStats ? (s.method.channel === 'green' ? r.ctrlStats.clippedGreenPct ?? '' : r.ctrlStats.clippedBluePct) : '', s.method.controlRef ?? '',
    ]);
  }
  for (const smp of s.samples) {
    const cal2 = s.calibrations.find((c) => c.id === smp.calibrationId);
    const method = cal2?.method ?? s.method;
    for (const p of smp.photos) {
      const sig = photoSignal(p, method);
      rows.push([
        s.id, s.name, s.kind, smp.kind, smp.sampleId, smp.kind, smp.knownConcentration ?? '', BASIS_LABEL[cal2?.basis ?? s.basis], '', p.photoId,
        p.source, p.filename ?? '', p.imageWidth ?? '', p.imageHeight ?? '', ...roiCols(p.roi), ...roiCols(p.bgRoi),
        p.stats?.pixelCount ?? '', p.stats?.meanR ?? '', p.stats?.meanG ?? '', p.stats?.meanB ?? '', p.stats?.sdB ?? '', p.stats?.clippedBluePct ?? '', p.bgStats?.meanB ?? '',
        p.importedValue ?? '', p.importedValueKind ?? '', p.importedUnits ?? '',
        sig.ok ? sig.value : '', sig.ok ? sig.kind : sig.error, method.backgroundCorrection, method.responseMode, false, '',
        [...smp.result.flags, ...smp.result.warnings].join(' | '), smp.notes,
        cal2?.format ?? s.format ?? 'liquid', cal2?.analyte ?? s.analyte, method.channel ?? 'blue',
        p.ctrlStats ? (method.channel === 'green' ? p.ctrlStats.meanG : p.ctrlStats.meanB) : p.importedControlValue ?? '',
        p.ctrlStats ? (method.channel === 'green' ? p.ctrlStats.clippedGreenPct ?? '' : p.ctrlStats.clippedBluePct) : '', method.controlRef ?? '',
      ]);
    }
  }
  return toCsv(MEASUREMENT_HEADER, rows);
}

export const RESULTS_HEADER = [
  'session_id', 'record_type', 'sample_id', 'calibration_id', 'calibration_is_demo', 'reporting_basis', 'response_used', 'n_photos',
  'signal', 'response', 'estimated_final_assay_conc', 'dilution_factor', 'estimated_original_liquid_conc', 'known_final_assay_conc',
  'error_predicted_minus_known', 'ok', 'error', 'flags', 'warnings', 'created_at',
  'sample_format', 'analyte', 'blind_check', 'known_revealed', 'estimate_withheld',
];

export function resultsCsv(s: Session): string {
  const rows = s.samples.map((smp: SampleRecord) => {
    const cal = s.calibrations.find((c) => c.id === smp.calibrationId);
    const r = smp.result;
    return [
      s.id, smp.kind, smp.sampleId, smp.calibrationId, cal?.isDemo ?? '', cal ? BASIS_LABEL[cal.basis] : '', cal ? responseLabel(cal.method) : '',
      smp.photos.length, r.signal ?? '', r.response ?? '', r.estimate ?? '', smp.dilutionFactor, r.originalEstimate ?? '',
      smp.blind && !smp.revealed ? '' : smp.knownConcentration ?? '',
      smp.blind && !smp.revealed ? '' : smp.knownConcentration !== undefined && r.estimate !== undefined ? r.estimate - smp.knownConcentration : '',
      r.ok, r.error ?? '', r.flags.join(' | '), r.warnings.join(' | '), smp.createdAt,
      cal?.format ?? 'liquid', cal?.analyte ?? s.analyte, !!smp.blind, smp.blind ? !!smp.revealed : '', r.withheld ?? '',
    ];
  });
  return toCsv(RESULTS_HEADER, rows);
}

/** Template / import format for already measured calibration values. */
export const IMPORT_HEADER = ['standard_id', 'concentration', 'reporting_basis', 'prep_id', 'photo_id', 'value', 'value_kind', 'units', 'role', 'notes', 'control_value'];

export interface ImportResult {
  rows: StandardRow[];
  errors: string[];
}

const BASIS_ALIASES: Record<string, ReportingBasis> = {
  'nh4-n': 'NH4-N', 'mg/l as nh4-n': 'NH4-N', 'nh4n': 'NH4-N',
  'nh4+': 'NH4+', 'mg/l as nh4+': 'NH4+', nh4: 'NH4+',
  kno3: 'KNO3', 'mg/l as kno3': 'KNO3', p: 'P', 'mg/l as p': 'P',
};

/**
 * Import already-measured values. Every row must declare its basis, value kind
 * and units; rows that do not match the session basis are rejected rather than
 * converted. Value kind compatibility with the method is checked at fit time.
 */
export function importStandardsCsv(text: string, sessionBasis: ReportingBasis, now = new Date()): ImportResult {
  const errors: string[] = [];
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], errors: ['CSV has no data rows.'] };
  const header = table[0].map((h) => h.trim().toLowerCase());
  const idx = (k: string) => header.indexOf(k);
  for (const req of ['standard_id', 'concentration', 'reporting_basis', 'prep_id', 'value', 'value_kind', 'units']) {
    if (idx(req) < 0) errors.push(`Missing required column "${req}".`);
  }
  if (errors.length) return { rows: [], errors };
  const rows: StandardRow[] = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (k: string) => (idx(k) >= 0 ? (cells[idx(k)] ?? '').trim() : '');
    const conc = Number(get('concentration'));
    const value = Number(get('value'));
    const basis = BASIS_ALIASES[get('reporting_basis').toLowerCase()];
    const kind = get('value_kind') as ValueKind;
    const units = get('units');
    const role = get('role') === 'water_control' ? 'water_control' : 'standard';
    if (get('concentration') === '' || !Number.isFinite(conc)) return void errors.push(`Line ${line}: concentration is not a number.`);
    if (get('value') === '' || !Number.isFinite(value)) return void errors.push(`Line ${line}: value is not a number.`);
    if (!basis) return void errors.push(`Line ${line}: reporting_basis must be NH4-N or NH4+.`);
    if (basis !== sessionBasis) return void errors.push(`Line ${line}: basis ${basis} does not match the session basis ${sessionBasis}; not converted or imported.`);
    if (!VALUE_KINDS.includes(kind)) return void errors.push(`Line ${line}: value_kind must be one of ${VALUE_KINDS.join(', ')}.`);
    if (!units) return void errors.push(`Line ${line}: units are required.`);
    if (!get('prep_id')) return void errors.push(`Line ${line}: prep_id is required.`);
    rows.push({
      id: newId('row'),
      photoId: get('photo_id') || `${get('standard_id')}-${get('prep_id')}`,
      source: 'csv',
      importedValue: value,
      importedValueKind: kind,
      importedUnits: units,
      ...(get('control_value') !== '' && Number.isFinite(Number(get('control_value'))) ? { importedControlValue: Number(get('control_value')) } : {}),
      createdAt: now.toISOString(),
      standardId: get('standard_id'),
      concentration: conc,
      prepId: get('prep_id'),
      role,
      excluded: false,
      exclusionHistory: [],
      notes: get('notes'),
    });
  });
  return { rows, errors };
}

/* ---------- JSON: full session ---------- */

export const SESSION_SCHEMA = 'soil-probe.session';

export function sessionToJson(s: Session): string {
  return JSON.stringify({ schema: SESSION_SCHEMA, schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(),
    note: 'Original image files are not embedded; filenames, ROI coordinates, pixel statistics and settings are.', session: s }, null, 2);
}

export function sessionFromJson(text: string): { session?: Session; error?: string } {
  let obj: unknown;
  try { obj = JSON.parse(text); } catch { return { error: 'File is not valid JSON.' }; }
  const o = obj as { schema?: string; schemaVersion?: number; session?: Session };
  if (o.schema !== SESSION_SCHEMA || !o.session) return { error: 'Not a Soil Probe session file.' };
  if (o.schemaVersion !== SCHEMA_VERSION) return { error: `Unsupported session schema version ${o.schemaVersion}.` };
  const s = o.session;
  if (!['ammonium', 'kno3', 'phosphate'].includes(s.analyte) || !['NH4-N', 'NH4+', 'KNO3', 'P'].includes(s.basis) || !Array.isArray(s.standards)) {
    return { error: 'Session file is missing required fields.' };
  }
  return { session: s };
}

/* ---------- JSON: several sessions in one backup ---------- */

export const BUNDLE_SCHEMA = 'soil-probe.bundle';

export function bundleToJson(sessions: Session[]): string {
  return JSON.stringify({ schema: BUNDLE_SCHEMA, schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(),
    note: 'Backup of several sessions. Original image files are not embedded.', sessions }, null, 2);
}

/** Read a single-session backup or a multi-session bundle. */
export function sessionsFromJson(text: string): { sessions: Session[]; error?: string } {
  let o: { schema?: string; schemaVersion?: number; sessions?: Session[] };
  try { o = JSON.parse(text); } catch { return { sessions: [], error: 'File is not valid JSON.' }; }
  if (o.schema === BUNDLE_SCHEMA) {
    if (o.schemaVersion !== SCHEMA_VERSION || !Array.isArray(o.sessions)) return { sessions: [], error: 'Unsupported bundle file.' };
    const out: Session[] = [];
    for (const s of o.sessions) {
      const r = sessionFromJson(JSON.stringify({ schema: SESSION_SCHEMA, schemaVersion: SCHEMA_VERSION, session: s }));
      if (r.session) out.push(r.session); else return { sessions: [], error: r.error };
    }
    return { sessions: out };
  }
  const r = sessionFromJson(text);
  return r.session ? { sessions: [r.session] } : { sessions: [], error: r.error };
}

/* ---------- JSON: calibration profile ---------- */

export const PROFILE_SCHEMA = 'soil-probe.calibration-profile';

export function calibrationProfileJson(cal: CalibrationSnapshot, s: Session): string {
  return JSON.stringify({
    schema: PROFILE_SCHEMA,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    notice: cal.isDemo
      ? 'DEMO — synthetic data, not experimental results.'
      : 'Empirical calibration specific to the recorded phone, enclosure, CQD batch, settings and matrix.',
    equation: `response = slope * concentration + intercept; concentration in ${BASIS_LABEL[cal.basis]} (final assay)`,
    calibration: cal,
    analysisSettings: { method: s.method, thresholds: s.thresholds, fitRange: s.fitRange },
    standards: s.standards.map((r) => ({
      standardId: r.standardId, concentration: r.concentration, prepId: r.prepId, photoId: r.photoId, role: r.role,
      source: r.source, filename: r.filename, roi: r.roi, bgRoi: r.bgRoi, stats: r.stats, bgStats: r.bgStats,
      importedValue: r.importedValue, importedValueKind: r.importedValueKind, importedUnits: r.importedUnits,
      excluded: r.excluded, exclusionHistory: r.exclusionHistory,
    })),
  }, null, 2);
}

export interface ProfileImport {
  calibration?: CalibrationSnapshot;
  errors: string[];
  warnings: string[];
}

/** Parse a profile and check it against an optional target session. */
export function importCalibrationProfile(text: string, target?: Pick<Session, 'basis' | 'acquisition' | 'method'>): ProfileImport {
  const errors: string[] = [];
  const warnings: string[] = [];
  let o: { schema?: string; schemaVersion?: number; calibration?: CalibrationSnapshot };
  try { o = JSON.parse(text); } catch { return { errors: ['File is not valid JSON.'], warnings }; }
  if (o.schema !== PROFILE_SCHEMA) return { errors: ['Not a Soil Probe calibration profile.'], warnings };
  if (o.schemaVersion !== SCHEMA_VERSION) return { errors: [`Unsupported profile version ${o.schemaVersion}.`], warnings };
  const c = o.calibration;
  if (!c) return { errors: ['Profile has no calibration block.'], warnings };
  if (!['ammonium', 'kno3', 'phosphate'].includes(c.analyte)) errors.push('Profile analyte is not recognised.');
  if (!['NH4-N', 'NH4+', 'KNO3', 'P'].includes(c.basis)) errors.push('Profile reporting basis is missing or invalid.');
  if (target && 'analyte' in target && (target as { analyte?: string }).analyte && c.analyte !== (target as { analyte?: string }).analyte) {
    errors.push(`Profile is for ${c.analyte} but the target session measures ${(target as { analyte?: string }).analyte}; a matching calibration is required.`);
  }
  if (!Number.isFinite(c.slope) || !Number.isFinite(c.intercept)) errors.push('Profile coefficients are not finite numbers.');
  if (!c.method || !['mean_blue', 'blank_normalised'].includes(c.method.responseMode) || typeof c.method.backgroundCorrection !== 'boolean') {
    errors.push('Profile analysis method is missing or invalid.');
  }
  if (!(Number.isFinite(c.fitMin) && Number.isFinite(c.fitMax) && c.fitMax > c.fitMin)) errors.push('Profile fitting range is invalid.');
  if (c.method?.responseMode === 'blank_normalised' && !(typeof c.blankSignal === 'number' && c.blankSignal > 0)) {
    errors.push('Blank-normalised profile has no positive blank signal.');
  }
  if (target && c.basis && c.basis !== target.basis) {
    errors.push(`Profile reports ${BASIS_LABEL[c.basis]} but the target session uses ${BASIS_LABEL[target.basis]}; bases are not mixed.`);
  }
  if (target && c.method && (c.method.backgroundCorrection !== target.method.backgroundCorrection || c.method.responseMode !== target.method.responseMode)) {
    warnings.push('Profile analysis method differs from the target session; samples will be analysed with the profile method.');
  }
  if (target && c.acquisition) {
    for (const k of ['phoneId', 'enclosureId', 'cqdBatchId', 'uvWavelengthNm'] as const) {
      if ((c.acquisition[k] ?? '').trim().toLowerCase() !== (target.acquisition[k] ?? '').trim().toLowerCase()) {
        warnings.push(`Acquisition "${k}" differs: profile "${c.acquisition[k] ?? ''}", session "${target.acquisition[k] ?? ''}".`);
      }
    }
  }
  if (c.isDemo) warnings.push('This profile is a DEMO calibration built from synthetic data.');
  if (errors.length) return { errors, warnings };
  return { calibration: { ...c, imported: true }, errors, warnings };
}

/* ---------- paper pad readings and blind checks ---------- */

export const PAD_HEADER = [
  'session_id', 'session_name', 'sample_format', 'analyte', 'reporting_basis', 'applied_solution_conc', 'pad_id',
  'n_photos_used', 'photo_ids', 'filenames', 'pad_mean_blue', 'signal_kind', 'level_n_pads', 'level_mean_blue', 'level_sd_across_pads',
  'excluded_photos', 'exclusion_reasons',
];

/** One row per physical pad: photos of the same pad averaged first, then level statistics across pads. */
export function padReadingsCsv(s: Session): string {
  const cal = computeCalibration(s);
  const rows: unknown[][] = [];
  for (const p of cal.points) {
    const level = cal.levels.find((l) => l.concentration === p.prep.concentration);
    const rowsOfPad = s.standards.filter((r) => r.concentration === p.prep.concentration && r.prepId === p.prep.prepId && r.role === p.prep.role);
    const excl = rowsOfPad.filter((r) => r.excluded);
    rows.push([
      s.id, s.name, s.format ?? 'liquid', s.analyte, BASIS_LABEL[s.basis], p.prep.concentration, p.prep.prepId,
      p.prep.photoSignals.length, rowsOfPad.filter((r) => !r.excluded).map((r) => r.photoId).join(' | '),
      rowsOfPad.filter((r) => !r.excluded).map((r) => r.filename ?? '').join(' | '), p.prep.signal, p.prep.kind,
      level?.nPreps ?? '', level?.mean ?? '', level && level.nPreps > 1 ? level.sd : '',
      excl.length, excl.map((r) => [...r.exclusionHistory].reverse().find((e) => e.action === 'exclude')?.reason ?? '').join(' | '),
    ]);
  }
  return toCsv(PAD_HEADER, rows);
}

export const BLIND_HEADER = [
  'session_id', 'calibration_id', 'calibration_name', 'analyte', 'reporting_basis', 'sample_id', 'n_photos', 'mean_blue',
  'estimate', 'estimate_withheld', 'known_revealed', 'known', 'error_estimate_minus_known', 'flags', 'created_at',
];

export function blindChecksCsv(s: Session): string {
  const rows = s.samples.filter((x) => x.kind === 'validation').map((smp) => {
    const cal = s.calibrations.find((c) => c.id === smp.calibrationId);
    const r = smp.result;
    const shown = !smp.blind || !!smp.revealed;
    return [
      s.id, smp.calibrationId, cal?.sessionName ?? '', cal?.analyte ?? s.analyte, cal ? BASIS_LABEL[cal.basis] : '', smp.sampleId,
      smp.photos.length, r.signal ?? '', r.estimate ?? '', r.withheld ?? '', shown, shown ? smp.knownConcentration ?? '' : '',
      shown && r.estimate !== undefined && smp.knownConcentration !== undefined ? r.estimate - smp.knownConcentration : '',
      r.flags.join(' | '), smp.createdAt,
    ];
  });
  return toCsv(BLIND_HEADER, rows);
}
