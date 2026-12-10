/** Farmer results, kept on this device only (localStorage). */
export interface FarmerRecord {
  id: string;
  date: string;
  field: string;
  district: string;
  state: string;
  /** FarmerState: ready / retake / outside / checking / no_profile. */
  status: string;
  value: number | null;
  units: string;
  profileId: string;
  profileVersion: string;
  meanBlue: number | null;
  meanGreen: number | null;
  strips: number;
  /** Camera correction (missing on results saved before this feature: treated as uncorrected). */
  correction?: CorrectionRecord;
}

export interface CorrectionRecord {
  /** 'uncorrected' (no card used) or the CorrectionStatus of the card check. */
  status: string;
  cardId: string | null;
  rawBlue: number | null;
  rawGreen: number | null;
  /** Raw blue of the Dim, Medium, Bright patches. */
  patchBlue: (number | null)[] | null;
  correctedBlue: number | null;
  /** Reason code of the quality message, if any. */
  message: string | null;
}

const KEY = 'soilprobe.farmer.results.v1';
let mem: FarmerRecord[] | null = null;

export function loadResults(): FarmerRecord[] {
  if (mem) return mem;
  try { mem = JSON.parse(localStorage.getItem(KEY) ?? '[]') as FarmerRecord[]; } catch { mem = []; }
  if (!Array.isArray(mem)) mem = [];
  return mem;
}

function save(): void { try { localStorage.setItem(KEY, JSON.stringify(mem ?? [])); } catch { /* storage blocked: kept in memory */ } }

export function addResult(r: FarmerRecord): void { loadResults().unshift(r); save(); }
export function deleteResult(id: string): void { mem = loadResults().filter((r) => r.id !== id); save(); }
export function deleteAllResults(): void { mem = []; save(); }

export function resultsCsv(rows: FarmerRecord[]): string {
  const head = ['date', 'field', 'district', 'state', 'status', 'value', 'units', 'calibration_profile', 'calibration_version', 'mean_blue', 'mean_green', 'strips', 'correction_status', 'card_id', 'patch_dim_blue', 'patch_medium_blue', 'patch_bright_blue', 'corrected_blue', 'correction_message'];
  const esc = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [head.join(','), ...rows.map((r) => [r.date, r.field, r.district, r.state, r.status, r.value ?? '', r.units, r.profileId, r.profileVersion,
    r.meanBlue === null ? '' : r.meanBlue.toFixed(2), r.meanGreen === null ? '' : r.meanGreen.toFixed(2), r.strips,
    ...corrCols(r.correction)].map(esc).join(','))].join('\n') + '\n';
}

function corrCols(c: CorrectionRecord | undefined): (string | number)[] {
  const f = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(2));
  if (!c) return ['uncorrected', '', '', '', '', '', ''];
  const p = c.patchBlue ?? [];
  return [c.status, c.cardId ?? '', f(p[0]), f(p[1]), f(p[2]), f(c.correctedBlue), c.message ?? ''];
}
