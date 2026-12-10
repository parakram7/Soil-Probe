/** Lab Studio panels: assay badge, blind checks & profile status, sources & protocols, dual plots, judging view. */
import type { CalibrationSnapshot, Channel, ProfileMeta, ProtocolRecord, SampleRecord, Session } from '../core/types.js';
import { channelSeries, dualCsv, preparedConcentration, sessionHasChannel, type ChannelSeries } from '../core/dual.js';
import { validationMetrics } from '../core/validation.js';
import { canDriveDose, DOSE_EVIDENCE_LABEL, STATUS_LABEL, statusMissing, type BlindEvidence, type DoseEvidence, type ProfileStatus, type PublishedProfile } from '../core/profile.js';
import { CROP_RULES, GFR_SOURCE, SOURCES_TO_VERIFY, gfrDistricts, gfrStates } from '../core/fertiliser.js';
import { calChart } from './charts.js';
import { fmt, h, notice, put, sig } from './dom.js';
import { analyteShort, unitLabel } from './shared.js';
import { active, app, persist } from './state.js';
import { deleteImage, getImage, putImage } from './store.js';

function lsGet(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k: string, v: string): void { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
function download(name: string, mime: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

/* ---------------- assay badge ---------------- */
export function assayBadge(): HTMLElement {
  const s = active();
  if (!s) return h('div', { class: 'assay-bar', id: 'assay-bar' }, h('div', { class: 'assay-inner' }, h('span', { class: 'muted' }, 'No assay selected yet: start or open a calibration.')));
  const ch = s.method.channel === 'green' ? 'green' : 'blue';
  return h('div', { class: 'assay-bar', id: 'assay-bar' }, h('div', { class: 'assay-inner' },
    h('span', { class: 'pill' }, s.format === 'paper' ? 'Paper' : 'Liquid'),
    h('strong', { id: 'assay-name' }, analyteShort(s.analyte)),
    h('span', { id: 'assay-units' }, unitLabel(s.basis), s.format === 'paper' ? ' in the applied solution' : ' (final assay)'),
    h('span', { class: 'muted' }, `· ${ch} channel · ${s.name || 'untitled session'}`),
    s.kind === 'demo' ? h('span', { class: 'pill pill-demo' }, 'Simulated example') : null));
}

/* ---------------- blind checks ---------------- */
interface CheckRow { session: Session; cal: CalibrationSnapshot | undefined; smp: SampleRecord; known: number | null; knownFrom: 'entered' | 'filename' | null; est: number | null; failure: string }

function tolerance(): { pct: number; abs: number } {
  const pct = Number(lsGet('soilprobe.tolPct') ?? '5'), abs = Number(lsGet('soilprobe.tolAbs') ?? '1');
  return { pct: Number.isFinite(pct) && pct > 0 ? pct : 5, abs: Number.isFinite(abs) && abs >= 0 ? abs : 1 };
}

export function checkRows(sessions: Session[]): CheckRow[] {
  const out: CheckRow[] = [];
  for (const s of sessions) {
    if (s.kind === 'demo') continue; // simulated data never enters held-out checks
    for (const smp of s.samples) {
      if (smp.kind !== 'validation' && !smp.filenameRevealed) continue;
      const cal = s.calibrations.find((c) => c.id === smp.calibrationId);
      const shown = !smp.blind || !!smp.revealed;
      let known: number | null = null, from: CheckRow['knownFrom'] = null;
      if (shown && smp.knownConcentration !== undefined) { known = smp.knownConcentration; from = 'entered'; }
      else if (smp.filenameRevealed && smp.filenameKnown !== undefined) { known = smp.filenameKnown; from = 'filename'; }
      const r = smp.result;
      const est = r.ok && r.estimate !== undefined && !r.withheld ? r.estimate : null;
      const failure = !r.ok ? (r.error ?? 'Failed') : r.withheld ? `Outside fitted range (${r.withheld})` : '';
      out.push({ session: s, cal, smp, known, knownFrom: from, est, failure });
    }
  }
  return out;
}

export function withinTolerance(known: number, est: number, tol: { pct: number; abs: number }): boolean {
  const err = Math.abs(est - known);
  return known === 0 ? err <= tol.abs : (err / Math.abs(known)) * 100 <= tol.pct;
}

export function blindEvidence(rows: CheckRow[], calId: string, tol = tolerance()): BlindEvidence {
  const mine = rows.filter((r) => r.cal?.id === calId && r.known !== null);
  const ok = mine.filter((r) => r.est !== null && withinTolerance(r.known!, r.est, tol));
  return { n: mine.length, levels: new Set(mine.map((r) => r.known)).size, withinTolerance: ok.length, tolerancePct: tol.pct };
}

export function blindChecksPanel(): HTMLElement {
  const tol = tolerance();
  const rows = checkRows(app.sessions);
  const root = h('div', { class: 'stack', id: 'blind-panel' });
  const pctIn = h('input', { type: 'number', id: 'tol-pct', min: 0.1, step: 0.5, value: tol.pct });
  const absIn = h('input', { type: 'number', id: 'tol-abs', min: 0, step: 0.1, value: tol.abs });
  const apply = () => { lsSet('soilprobe.tolPct', pctIn.value); lsSet('soilprobe.tolAbs', absIn.value); app.rerender(); };
  pctIn.addEventListener('change', apply); absIn.addEventListener('change', apply);
  const scored = rows.filter((r) => r.known !== null && r.est !== null);
  const m = validationMetrics(scored.map((r) => ({ known: r.known!, predicted: r.est! })));
  const table = h('table', { class: 'data-table', id: 'blind-table' },
    h('thead', null, h('tr', null, ...['Calibration', 'Sample', 'Known', 'Estimate', 'Error (abs)', 'Error (%)', `Within ±${tol.pct}% (abs ±${tol.abs} at 0)`, 'Status'].map((x) => h('th', null, x)))),
    h('tbody', null, rows.length ? rows.map((r) => {
      const err = r.known !== null && r.est !== null ? r.est - r.known : null;
      const pct = err !== null && r.known !== 0 ? (err / r.known!) * 100 : null;
      const ok = err !== null ? withinTolerance(r.known!, r.est!, tol) : null;
      return h('tr', { class: r.failure ? 'row-fail' : '' },
        h('td', null, r.cal?.sessionName ?? r.session.name),
        h('td', null, r.smp.sampleId),
        h('td', null, r.known === null ? (r.smp.blind && !r.smp.revealed ? 'hidden until reveal' : '—') : `${sig(r.known)}${r.knownFrom === 'filename' ? ' (from filename)' : ''}`),
        h('td', null, r.est === null ? '—' : sig(r.est)),
        h('td', null, err === null ? '—' : fmt(err, 2)),
        h('td', null, pct === null ? (r.known === 0 && err !== null ? 'n/a at 0 (use abs)' : '—') : fmt(pct, 1)),
        h('td', null, ok === null ? '—' : ok ? 'yes' : 'no'),
        h('td', null, r.failure || (r.known === null ? 'not scored yet' : 'scored')));
    }) : h('tr', null, h('td', { colspan: 8, class: 'muted' }, 'No blind checks yet. Run one above with "Blind check" ticked.'))));
  put(root,
    h('section', { class: 'card' },
      h('h2', null, 'All blind checks'),
      h('p', { class: 'muted small' }, 'Every estimate, known value, error and failure is kept. Simulated examples are excluded. Percentage error is undefined at 0, so a known 0 is judged by the absolute tolerance.'),
      h('div', { class: 'row' }, h('label', { class: 'field compact' }, h('span', { class: 'field-label' }, 'Evaluation tolerance (%)'), pctIn),
        h('label', { class: 'field compact' }, h('span', { class: 'field-label' }, 'Absolute tolerance at 0 (concentration units)'), absIn)),
      h('div', { class: 'table-wrap' }, table),
      m ? h('p', { class: 'small', id: 'blind-metrics' }, `n = ${m.n} · bias ${fmt(m.bias, 2)} · MAE ${fmt(m.mae, 2)} · RMSE ${fmt(m.rmse, 2)}${m.mape !== null ? ` · MAPE ${fmt(m.mape, 1)}% (n = ${m.nPercent}, ${m.nZeroExcluded} at 0 excluded)` : ''}`) : null,
      scored.length ? h('button', { type: 'button', class: 'btn btn-small btn-secondary', onclick: () => download('blind-checks.csv', 'text/csv', blindCsv(rows, tol)) }, 'Download blind checks (CSV)') : null),
    profilePanel(rows));
  return root;
}

function blindCsv(rows: CheckRow[], tol: { pct: number; abs: number }): string {
  const head = ['calibration', 'sample', 'known', 'known_source', 'estimate', 'error_abs', 'error_pct', 'within_tolerance', 'tolerance_pct', 'tolerance_abs_at_0', 'failure'];
  const lines = rows.map((r) => {
    const err = r.known !== null && r.est !== null ? r.est - r.known : null;
    return [r.cal?.sessionName ?? '', r.smp.sampleId, r.known ?? '', r.knownFrom ?? '', r.est ?? '', err ?? '', err !== null && r.known ? (err / r.known) * 100 : '',
      err !== null ? withinTolerance(r.known!, r.est!, tol) : '', tol.pct, tol.abs, r.failure].map((v) => { const t = String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(',');
  });
  return [head.join(','), ...lines].join('\n') + '\n';
}

/* ---------------- profile status & publishing ---------------- */
export function defaultMeta(): ProfileMeta {
  return { status: 'experimental', stripsPerEstimate: 1, soilMethod: '', dose: { nitrateSelectivity: false, soilExtractPerformance: false, validatedReportableRange: false, extractionConversion: false, localCropRecommendation: false },
    protocolApproved: false, readTimeMin: null, dropVolume: '', extraction: '' };
}

export function toPublished(s: Session, c: CalibrationSnapshot, ev: BlindEvidence): PublishedProfile {
  const meta = c.profileMeta ?? defaultMeta();
  const ch: Channel = c.method.channel === 'green' ? 'green' : 'blue';
  return {
    id: `${c.format ?? 'liquid'}-${c.analyte}-${c.id.slice(-6)}-${ch}`, version: c.createdAt.slice(0, 10), name: `${c.sessionName} (${ch})`,
    analyte: c.analyte, format: c.format ?? 'liquid', basis: c.basis, units: `${unitLabel(c.basis)}${c.format === 'paper' ? ' (applied solution)' : ''}`,
    channel: ch, slope: c.slope, intercept: c.intercept, fitMin: c.fitMin, fitMax: c.fitMax, status: meta.status, stripsPerEstimate: meta.stripsPerEstimate,
    protocol: { name: s.protocol?.name || 'unnamed protocol', version: s.protocol?.version || 'draft', approved: meta.protocolApproved, readTimeMin: meta.readTimeMin, dropVolume: meta.dropVolume || null, extraction: meta.extraction || null },
    blind: ev, soilMethod: meta.soilMethod, dose: { ...meta.dose }, publishedAt: new Date().toISOString().slice(0, 10), note: c.matrixNotes || '',
  };
}

function profilePanel(rows: CheckRow[]): HTMLElement {
  const cals = app.sessions.filter((s) => s.kind !== 'demo').flatMap((s) => s.calibrations.map((c) => ({ s, c })));
  const sec = h('section', { class: 'card', id: 'profile-panel' }, h('h2', null, 'Profile status and publishing'),
    h('p', { class: 'muted small' }, 'A status can only be chosen when its evidence is present. The farmer app shows a number only for "Checked with standards" or better, and a strip result can feed a fertiliser dose only when every item below is recorded for a reviewed soil method. Publishing = export the profile JSON, put it in published/profiles.json and rebuild; the public site cannot edit or publish.'));
  if (!cals.length) { sec.appendChild(h('p', { class: 'muted' }, 'No saved experimental calibrations yet.')); return sec; }
  for (const { s, c } of cals) {
    const meta = c.profileMeta ?? (c.profileMeta = defaultMeta());
    const ev = blindEvidence(rows, c.id);
    const msg = h('div');
    const statusSel = h('select', { class: 'profile-status' }, ...(Object.keys(STATUS_LABEL) as ProfileStatus[]).map((k) => h('option', { value: k }, STATUS_LABEL[k])));
    statusSel.value = meta.status;
    statusSel.addEventListener('change', () => {
      const want = statusSel.value as ProfileStatus;
      const miss = statusMissing({ status: want, blind: ev, soilMethod: meta.soilMethod, dose: meta.dose as DoseEvidence });
      if (miss.length) { statusSel.value = meta.status; put(msg, notice('warn', `"${STATUS_LABEL[want]}" needs: ${miss.join('; ')}.`)); return; }
      meta.status = want; persist(s); app.rerender();
    });
    const chk = (k: keyof DoseEvidence) => { const b = h('input', { type: 'checkbox', checked: meta.dose[k] }); b.addEventListener('change', () => { meta.dose[k] = b.checked; persist(s); app.rerender(); }); return h('label', { class: 'check small' }, b, h('span', null, DOSE_EVIDENCE_LABEL[k])); };
    const txt = (label: string, val: string, set: (v: string) => void) => { const i = h('input', { type: 'text', value: val }); i.addEventListener('change', () => { set(i.value); persist(s); }); return h('label', { class: 'field compact' }, h('span', { class: 'field-label' }, label), i); };
    const numf = (label: string, val: number | null, set: (v: number | null) => void) => { const i = h('input', { type: 'number', value: val ?? '', min: 0, step: 'any' }); i.addEventListener('change', () => { set(i.value === '' ? null : Number(i.value)); persist(s); }); return h('label', { class: 'field compact' }, h('span', { class: 'field-label' }, label), i); };
    const approved = h('input', { type: 'checkbox', checked: meta.protocolApproved }); approved.addEventListener('change', () => { meta.protocolApproved = approved.checked; persist(s); });
    const pub = toPublished(s, c, ev);
    const dose = canDriveDose(pub);
    sec.appendChild(h('div', { class: 'profile-row' },
      h('h3', null, c.sessionName, ' ', h('span', { class: 'muted small' }, `· ${c.createdAt.slice(0, 10)} · R² ${fmt(c.r2, 3)} · ${sig(c.fitMin)}–${sig(c.fitMax)} ${unitLabel(c.basis)}`)),
      h('p', { class: 'small' }, `Blind evidence: ${ev.n} scored checks at ${ev.levels} levels, ${ev.withinTolerance} within tolerance.`),
      h('div', { class: 'row' }, h('label', { class: 'field compact' }, h('span', { class: 'field-label' }, 'Status'), statusSel),
        numf('Strips per estimate (as validated)', meta.stripsPerEstimate, (v) => { meta.stripsPerEstimate = Math.max(1, Math.round(v ?? 1)); })),
      msg,
      h('div', { class: 'row' }, h('label', { class: 'check small' }, approved, h('span', null, 'Protocol approved (else the farmer walkthrough says "Proposed kit demonstration")')),
        numf('Read time (min, blank = none)', meta.readTimeMin, (v) => { meta.readTimeMin = v; }), txt('Drop volume', meta.dropVolume, (v) => { meta.dropVolume = v; }),
        txt('Extraction / sample prep for farmers', meta.extraction, (v) => { meta.extraction = v; }), txt('Soil extraction method (for review)', meta.soilMethod, (v) => { meta.soilMethod = v; })),
      h('div', { class: 'stack-sm' }, ...(Object.keys(DOSE_EVIDENCE_LABEL) as (keyof DoseEvidence)[]).map(chk)),
      h('p', { class: `small ${dose.ok ? '' : 'muted'}`, id: `dose-gate-${c.id.slice(-6)}` }, dose.ok ? 'Fertiliser link: allowed by evidence.' : `Fertiliser link: not allowed. Missing: ${dose.missing.join('; ')}.`),
      h('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => download(`published-profile-${pub.id}.json`, 'application/json', JSON.stringify(pub, null, 2)) }, 'Export for farmer app (JSON)')));
  }
  return sec;
}

/* ---------------- sources & protocols ---------------- */
const REPORT_MAP: [string, string, string][] = [
  ['Fixed 365 nm UV-LED in a 3D-printed dark chamber; manual exposure, ISO and focus (§2.8)', 'Each session records phone, enclosure, UV wavelength and exposure notes; photos with clipped pixels are flagged. A browser cannot lock camera settings, so this stays a procedure.', 'Implemented (record + checks)'],
  ['User-defined region of interest; blue-channel readout (§2.2, §2.8)', 'Measurement box on full-resolution pixels; blue channel by default.', 'Implemented'],
  ['Normalised blue intensity B/B0 for smartphone calibrations (§3.6)', '"Relative to blank" response mode divides by the mean zero blank (Calibration → Advanced).', 'Implemented (optional)'],
  ['Liquid ammonium calibration, 10–300 µM (benchtop R² 0.975; smartphone B/B0 R² 0.959) (§3.3, §3.6)', 'Liquid ammonium sessions (mg/L as NH₄–N or NH₄⁺). The report coefficients are NOT built in: calibrations are fitted from your own standards.', 'Supported; study figures belong to the liquid ammonium assay'],
  ['Liquid phosphate calibration, 10–500 µM (benchtop R² 0.982; smartphone R² 0.968) (§3.2, §3.6)', 'Liquid phosphate sessions (mg/L as P). Report coefficients not built in.', 'Supported; study figures belong to the liquid phosphate assay'],
  ['30 blind laboratory standards vs benchtop spectrofluorometer, MAPE 6.3% (P) and 7.1% (NH₄⁺) (§3.6)', 'Blind Checks tab: known vs estimate, bias, MAE, RMSE, MAPE with an adjustable tolerance. Benchtop comparison data are not in the app.', 'Comparison method available; report results not reproduced here'],
  ['15 Andhra Pradesh soils vs commercial NPK kit; 13/15 (P) and 14/15 (N) low/medium/high agreement (§3.7)', 'No soil classification or soil-extract conversion is implemented in the app.', 'Not implemented (report-only result)'],
  ['Custom Android app in Kotlin (§2.2)', 'This web prototype runs in the browser; core maths is plain TypeScript, portable to Kotlin.', 'Different implementation'],
  ['Geotagging for data-driven fertiliser recommendations (§4.4, "could")', 'Farmer App saves an optional, manually typed district only (no GPS).', 'Proposed in report; minimal version implemented'],
];
const ADDITIONS = ['Paper-pad (strip) imaging and the paper KNO₃ assay', 'Green-channel analysis and side-by-side blue/green plots', 'Control matching for exposure changes', 'Bilingual (English/हिन्दी) Farmer App with guided test and saved readings', 'Soil Health Card–based nitrogen fertiliser maths (newly implemented; no strip-to-dose link)', 'Profile status gating and blind-check tolerance'];

function evidenceIndex(): { id: string; title: string; assay: string; date: string }[] {
  try { return JSON.parse(lsGet('soilprobe.evidence') ?? '[]'); } catch { return []; }
}

export function sourcesView(help: HTMLElement): HTMLElement {
  const s = active();
  return h('div', { class: 'stack' },
    h('div', { class: 'page-head' }, h('h1', null, 'Sources & Protocols'), h('p', { class: 'lede' }, 'Write down how your experiment was done (top). The sections below are background for judges: open them only if you need them.')),
    s ? protocolCard(s) : null,
    h('details', { class: 'card disclosure', id: 'methods-evidence' }, h('summary', null, h('strong', null, 'For judges: research report vs this app'), h('span', { class: 'muted small' }, ' – which claims in your report the app actually does')),
      h('p', { class: 'muted small' }, 'Claims from the research report (Soil Probe, Axiom Symposium) mapped to what this app actually does. Study figures stay with the assay that produced them.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' }, h('thead', null, h('tr', null, h('th', null, 'Report claim'), h('th', null, 'In this app'), h('th', null, 'Status'))),
        h('tbody', null, REPORT_MAP.map(([a, b, c]) => h('tr', null, h('td', null, a), h('td', null, b), h('td', null, c)))))),
      h('h3', null, 'Added in the current web prototype'), h('ul', null, ADDITIONS.map((x) => h('li', null, x)))),
    h('details', { class: 'card disclosure', id: 'fert-sources' }, h('summary', null, h('strong', null, 'Fertiliser sources'), h('span', { class: 'muted small' }, ' – where the farmer app’s fertiliser numbers come from')),
      h('p', { id: 'gfr-summary' }, h('strong', null, 'District rates: '), `${gfrStates().length} states, ${gfrStates().reduce((n, x) => n + gfrDistricts(x).length, 0)} districts (rice, wheat, maize, sugarcane) from `, h('a', { href: GFR_SOURCE.url, target: '_blank', rel: 'noopener' }, GFR_SOURCE.title), `. ${GFR_SOURCE.published}; reviewed ${GFR_SOURCE.reviewed}. Parsed from the PDF's Annexure 1; every state's district count was checked against the table numbering. The table gives rates only, so timing comes from a matching verified state schedule or is left blank.`),
      h('p', null, `Verified crop rules in this build: ${CROP_RULES.length}.`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data-table', id: 'rule-table' }, h('thead', null, h('tr', null, ...['Rule', 'kg N/ha', 'Splits', 'Product', 'Applicability', 'Source (reviewed)'].map((x) => h('th', null, x)))),
        h('tbody', null, CROP_RULES.map((r) => h('tr', null, h('td', null, `${r.state} · ${r.crop}${r.variant ? ` · ${r.variant.label.en}` : ''} · ${r.irrigation}`), h('td', null, String(r.kgNPerHa)),
          h('td', null, r.splits ? r.splits.map((x) => `${Math.round(x.fraction * 100)}% ${x.timing?.en ?? '—'}`).join('; ') : 'not given'),
          h('td', null, r.product ? `${r.product.name} ${r.product.nPct}% N` : 'not named by source'), h('td', null, r.applicability),
          h('td', null, ...r.sources.map((x) => h('div', null, h('a', { href: x.url, target: '_blank', rel: 'noopener' }, x.title), h('div', { class: 'small muted' }, `${x.section} · ${x.published ?? ''} · reviewed ${x.reviewed}`))))))))),
      h('p', { class: 'muted small' }, 'Still to verify (could not be fetched: blocked or the site did not respond). None of these drives a dose. The Soil Health Card path works from numbers the farmer copies from their own card.'),
      h('ul', null, SOURCES_TO_VERIFY.map((x) => h('li', null, h('a', { href: x.url, target: '_blank', rel: 'noopener' }, x.title), ` · ${x.section} · `, h('span', { class: 'pill pill-warn' }, 'not verified'))))),
    evidenceGallery(),
    h('details', { class: 'card disclosure' }, h('summary', null, h('strong', null, 'Help and method notes')), help));
}

function protocolCard(s: Session, readOnly = false): HTMLElement {
  const p: ProtocolRecord = s.protocol ?? (s.protocol = { name: '', version: '', cameraLighting: '', samplePrep: '', readTime: '', notes: '' });
  const f = (label: string, k: keyof ProtocolRecord, area = false) => {
    if (readOnly) return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), h('div', null, p[k] || '—'));
    const i = area ? h('textarea', { rows: 2 }) : h('input', { type: 'text' });
    (i as HTMLInputElement).value = p[k];
    i.addEventListener('change', () => { p[k] = (i as HTMLInputElement).value; persist(s); });
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), i);
  };
  const roi = s.roiTemplate ? `${s.roiTemplate.w} × ${s.roiTemplate.h} px at (${s.roiTemplate.x}, ${s.roiTemplate.y})` : 'per photo';
  return h('section', { class: 'card', id: 'protocol-card' }, h('h2', null, 'How the experiment was done · ', s.name || 'this calibration'),
    h('div', { class: 'grid-2' }, f('Protocol name', 'name'), f('Version', 'version'), f('Camera and lighting setup', 'cameraLighting', true), f('Sample preparation', 'samplePrep', true), f('Read time', 'readTime'), f('Notes', 'notes', true)),
    h('table', { class: 'kv' }, h('tbody', null,
      h('tr', null, h('th', null, 'CQD batch'), h('td', null, s.acquisition.cqdBatchId || '—')),
      h('tr', null, h('th', null, 'Phone / enclosure / UV'), h('td', null, `${s.acquisition.phoneId || '—'} / ${s.acquisition.enclosureId || '—'} / ${s.acquisition.uvWavelengthNm || '—'} nm`)),
      h('tr', null, h('th', null, 'Paper type · drop · drying'), h('td', null, s.paper ? `${s.paper.paperType || '—'} · ${s.paper.dropVolume || '—'} · ${s.paper.dryingTime || '—'}` : 'liquid')),
      h('tr', null, h('th', null, 'Selected pixel region'), h('td', null, roi)),
      h('tr', null, h('th', null, 'Signal channel'), h('td', null, s.method.channel === 'green' ? 'green' : 'blue')),
      h('tr', null, h('th', null, 'Fit range'), h('td', null, `${s.fitRange.min ?? 'lowest'}–${s.fitRange.max ?? 'highest'} ${unitLabel(s.basis)}`)))));
}

function evidenceGallery(): HTMLElement {
  const list = h('div', { class: 'gallery', id: 'evidence-gallery' });
  const idx = evidenceIndex();
  const fill = async () => {
    for (const e of idx) {
      const b = await getImage(`evidence:${e.id}`);
      const img = b ? h('img', { src: URL.createObjectURL(b), alt: e.title }) : h('div', { class: 'muted' }, 'image missing');
      list.appendChild(h('figure', { class: 'evidence' }, img, h('figcaption', null, h('strong', null, e.title), ` · ${e.assay} · ${e.date}`, h('div', { class: 'pill pill-warn' }, 'Image only – not data, cannot be fitted'),
        h('button', { type: 'button', class: 'btn btn-small btn-secondary', onclick: async () => { await deleteImage(`evidence:${e.id}`); lsSet('soilprobe.evidence', JSON.stringify(evidenceIndex().filter((x) => x.id !== e.id))); app.rerender(); } }, 'Remove'))));
    }
  };
  void fill();
  const file = h('input', { type: 'file', accept: 'image/*', id: 'evidence-file' });
  const title = h('input', { type: 'text', placeholder: 'e.g. Final graph from report, Fig. 4' });
  const assay = h('input', { type: 'text', placeholder: 'Assay, e.g. liquid ammonium' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0]; if (!f) return;
    const id = `ev${Date.now()}`;
    await putImage(`evidence:${id}`, f);
    lsSet('soilprobe.evidence', JSON.stringify([...evidenceIndex(), { id, title: title.value || f.name, assay: assay.value || 'unspecified', date: new Date().toISOString().slice(0, 10) }]));
    app.rerender();
  });
  return h('details', { class: 'card disclosure' }, h('summary', null, h('strong', null, 'Evidence gallery'), h('span', { class: 'muted small' }, ' – screenshots of graphs (pictures only, not data)')),
    h('p', { class: 'muted small' }, 'Screenshots of final graphs are kept here as evidence. They are images, not data: only imported or measured values can be fitted.'),
    h('div', { class: 'row' }, title, assay, file), list);
}

/* ---------------- dual blue / green plots ---------------- */
function seriesChart(sr: ChannelSeries, s: Session): HTMLElement {
  const x = `Concentration (${unitLabel(s.basis)})`;
  const f = sr.individual;
  return h('div', { class: 'dual-plot', id: `dual-${sr.channel}` },
    calChart({
      title: `${sr.channel === 'blue' ? 'Blue' : 'Green'} channel`, xLabel: x, yLabel: `Mean ${sr.channel} (digital units, 0–255)`,
      points: sr.pads.filter((p) => !p.excluded).map((p) => ({ x: p.concentration, y: p.value, label: `${p.prepId}${p.nPhotos > 1 ? ` (${p.nPhotos} photos averaged)` : ''}`, muted: !p.inFit })),
      extra: sr.pads.filter((p) => p.excluded).map((p) => ({ x: p.concentration, y: p.value, label: `excluded: ${p.reason || 'no reason recorded'}` })), extraLabel: 'Excluded strip',
      levels: sr.levels.map((l) => ({ x: l.concentration, mean: l.mean, sd: l.sd, n: l.n })),
      fit: f ? { m: f.m, b: f.b, xmin: sr.fitMin, xmax: sr.fitMax } : null,
      pointLabel: 'Individual strip', levelLabel: 'Level mean ± SD (SD only with ≥2 strips)',
    }),
    h('table', { class: 'kv small' }, h('tbody', null,
      h('tr', null, h('th', null, 'Individual-strip fit'), h('td', { class: 'fit-ind' }, f ? `${sr.channel} = ${sig(f.m)} × c + ${sig(f.b)} · R² = ${fmt(f.r2, 3)} (individual strips)` : 'not enough points')),
      h('tr', null, h('th', null, 'Level-mean fit'), h('td', { class: 'fit-mean' }, sr.means ? `${sr.channel} = ${sig(sr.means.m)} × c + ${sig(sr.means.b)} · R² = ${fmt(sr.means.r2, 3)} (${sr.means.n} levels)` : 'not enough levels')),
      h('tr', null, h('th', null, 'Fitted range'), h('td', null, `${sig(sr.fitMin)}–${sig(sr.fitMax)} ${unitLabel(s.basis)}`)))),
    h('table', { class: 'data-table small' }, h('thead', null, h('tr', null, h('th', null, 'Conc.'), h('th', null, 'Vial label'), h('th', null, 'Strips (n)'), h('th', null, 'Mean'), h('th', null, 'SD'))),
      h('tbody', null, sr.levels.map((l) => h('tr', null, h('td', null, sig(l.concentration)), h('td', null, l.label || '—'), h('td', null, String(l.n)), h('td', null, fmt(l.mean, 1)), h('td', null, Number.isFinite(l.sd) ? fmt(l.sd, 1) : 'undefined (1 strip)'))))));
}

export function dualPlotsPanel(s: Session): HTMLElement | null {
  const hasB = sessionHasChannel(s, 'blue'), hasG = sessionHasChannel(s, 'green');
  if (!hasB && !hasG) return null;
  const blue = channelSeries(s, 'blue'), green = channelSeries(s, 'green');
  return h('section', { class: 'card', id: 'dual-panel' },
    h('div', { class: 'row-between' }, h('h2', null, 'Blue and green, side by side'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small btn-secondary', id: 'dual-csv', onclick: () => download(`${(s.name || 'session').replace(/\W+/g, '-')}-blue-green.csv`, 'text/csv', dualCsv(s)) }, 'Both channels (CSV)'),
        h('button', { type: 'button', class: 'btn btn-small btn-secondary', id: 'judging-open', onclick: () => openJudging(s) }, 'Printable judging view'))),
    h('p', { class: 'muted small' }, 'Dots are individual physical strips (repeat photos of one strip are averaged into one point); hollow dots are outside the fit range; crosses are excluded strips with their recorded reason. Squares are level means with ±1 SD, defined only when a level has 2 or more strips.'),
    h('div', { class: 'dual-grid' }, hasB ? seriesChart(blue, s) : h('p', { class: 'muted' }, 'No blue values.'), hasG ? seriesChart(green, s) : h('p', { class: 'muted' }, 'No green values in this session.')),
    prepPanel(s));
}

function prepPanel(s: Session): HTMLElement {
  const levels = [...new Set(s.standards.filter((r) => r.role === 'standard').map((r) => r.concentration))].sort((a, b) => a - b);
  const out = h('details', { class: 'disclosure', id: 'prep-panel' }, h('summary', null, 'Concentration basis and preparation records'));
  out.appendChild(h('p', { class: 'muted small' }, `Basis: ${unitLabel(s.basis)}${s.format === 'paper' ? ' in the applied solution' : ''}. Concentrations change only when you apply a preparation record; the original vial label is kept.`));
  for (const c of levels) {
    const label = h('input', { type: 'text', value: s.levelLabels?.[String(c)] ?? String(c), 'aria-label': 'Vial label' });
    const stock = h('input', { type: 'number', step: 'any', placeholder: 'stock mg/L' }), ul = h('input', { type: 'number', step: 'any', placeholder: 'added µL' }), ml = h('input', { type: 'number', step: 'any', placeholder: 'final mL' });
    const res = h('span', { class: 'small' });
    const calc = () => { const v = preparedConcentration(Number(stock.value), Number(ul.value), Number(ml.value)); res.textContent = Number.isFinite(v) && v > 0 ? `= ${v.toFixed(2)} mg/L` : ''; return v; };
    [stock, ul, ml].forEach((i) => i.addEventListener('input', calc));
    label.addEventListener('change', () => { s.levelLabels = { ...(s.levelLabels ?? {}), [String(c)]: label.value }; persist(s); });
    const apply = h('button', { type: 'button', class: 'btn btn-small btn-secondary', onclick: () => {
      const v = calc(); if (!(Number.isFinite(v) && v > 0)) return;
      const to = Math.round(v * 100) / 100;
      const lab = label.value || String(c);
      for (const r of s.standards) if (r.concentration === c) r.concentration = to;
      s.levelLabels = { ...(s.levelLabels ?? {}), [String(to)]: lab };
      s.prepLog = [...(s.prepLog ?? []), { at: new Date().toISOString(), label: lab, fromConcentration: c, toConcentration: to, stockMgL: Number(stock.value), addedUl: Number(ul.value), finalMl: Number(ml.value) }];
      persist(s); app.rerender();
    } }, 'Apply confirmed record');
    out.appendChild(h('div', { class: 'prep-row row' }, h('strong', null, sig(c)), label, stock, ul, ml, res, apply));
  }
  if (s.prepLog?.length) out.appendChild(h('ul', { class: 'small' }, s.prepLog.map((p) => h('li', null, `${p.at.slice(0, 10)}: vial "${p.label}" ${sig(p.fromConcentration)} → ${sig(p.toConcentration)} (${p.addedUl} µL of ${p.stockMgL} mg/L in ${p.finalMl} mL)`))));
  return out;
}

/* ---------------- printable judging view ---------------- */
export function openJudging(s: Session): void {
  const blue = channelSeries(s, 'blue'), green = channelSeries(s, 'green');
  const overlay = h('div', { class: 'judging', id: 'judging' },
    h('div', { class: 'row no-print' }, h('button', { type: 'button', class: 'btn btn-primary', onclick: () => window.print() }, 'Print'), h('button', { type: 'button', class: 'btn btn-secondary', id: 'judging-close', onclick: () => { overlay.remove(); document.body.classList.remove('print-judging'); } }, 'Close')),
    h('h1', null, 'Soil Probe · ', s.name || 'session'),
    h('p', null, `${s.format === 'paper' ? 'Paper strip' : 'Liquid'} · ${analyteShort(s.analyte)} · ${unitLabel(s.basis)}${s.format === 'paper' ? ' in the applied solution' : ''} · printed ${new Date().toISOString().slice(0, 10)}`),
    s.kind === 'demo' ? notice('demo', 'Simulated example – synthetic data.') : null,
    protocolCard(s, true),
    h('div', { class: 'dual-grid' }, sessionHasChannel(s, 'blue') ? seriesChart(blue, s) : null, sessionHasChannel(s, 'green') ? seriesChart(green, s) : null),
    h('pre', { class: 'small' }, dualCsv(s)));
  document.body.appendChild(overlay);
  document.body.classList.add('print-judging');
}
