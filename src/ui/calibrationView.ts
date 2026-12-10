import type { ReportingBasis, Session, StandardRow } from '../core/types.js';
import { BASIS_LABEL } from '../core/types.js';
import { computeCalibration, makeSnapshot, provisionalLimits, type CalibrationResult } from '../core/calibration.js';
import { photoSignal, VALUE_KIND_LABEL } from '../core/response.js';
import { photoWarnings } from '../core/quality.js';
import { formatOf, newId, newPaperSession, newSession, setExcluded } from '../core/session.js';
import { DEMO_UNKNOWN_DEFAULT, demoRows } from '../core/demo.js';
import { estimateFlags, inversePredict } from '../core/predict.js';
import { calibrationProfileJson, IMPORT_HEADER, importStandardsCsv } from '../core/io.js';
import { disclosure, field, fmt, h, notice, offerFile, put, sig, tip, warnList } from './dom.js';
import { calChart, residualChart } from './charts.js';
import { app, active, persist, persistNow, setActive } from './state.js';
import { checkFormat, decodeImage } from './image.js';
import { getImage, putImage } from './store.js';
import { roiEditor, type RoiEditorState } from './roiEditor.js';
import { checkCalibrationBody, DEMO_TAG } from './sampleView.js';
import { acquisitionFields, methodLabel, missingEssentials, sessionTag, unitLabel } from './shared.js';
import { paperView } from './paperView.js';

export { acquisitionFields, methodLabel };

const NH4 = (b: ReportingBasis) => unitLabel(b);

/* ---------------- shared state ---------------- */

let demoUnknown = DEMO_UNKNOWN_DEFAULT;
/** New calibration not yet stored: becomes a real session when the first standard is saved. */
let draft: Session | null = null;
let lastRoi: RoiEditorState | null = null;
const thumbUrls = new Map<string, string>();

export function isDraft(s: Session): boolean { return s === draft; }

export function commitDraft(s: Session): void {
  if (draft === s) {
    app.sessions.push(s);
    setActive(s.id);
    draft = null;
  }
  void persistNow(s);
}

export function startNewCalibration(): void {
  draft = null;
  setActive(null);
}

export function thumb(key: string | undefined, alt: string): HTMLElement {
  const box = h('span', { class: 'tthumb' });
  if (!key) { box.textContent = '—'; return box; }
  const show = (url: string) => box.appendChild(h('img', { src: url, alt }));
  const cached = thumbUrls.get(key);
  if (cached) show(cached);
  else void getImage(key).then((b) => { if (b) { const u = URL.createObjectURL(b); thumbUrls.set(key, u); show(u); } else box.textContent = 'n/a'; });
  return box;
}

/* ---------------- entry ---------------- */

export function calibrationView(): HTMLElement {
  if (app.mode === 'demo') {
    const s = active();
    return s ? demoView(s) : h('p', null, 'Loading example…');
  }
  let s = active();
  if (!s) {
    if (!draft) draft = newPaperSession('kno3');     // paper pads for KNO₃ are the default for new sessions
    s = draft;
  }
  return formatOf(s) === 'paper' ? paperView(s) : experimentalView(s);
}

/** Format and analyte choice, shown only while a new calibration has no data yet. */
export function setupSwitch(s: Session): HTMLElement | null {
  if (s !== draft || s.standards.length) return null;
  const fmtBtn = (f: 'paper' | 'liquid', label: string) => h('button', { type: 'button', id: `fmt-${f}`, class: `seg${formatOf(s) === f ? ' seg-on' : ''}`, onclick: () => {
    if (formatOf(s) === f) return;
    draft = f === 'paper' ? newPaperSession('kno3') : newSession('', 'NH4-N');
    app.rerender();
  } }, label);
  // Paper: KNO₃ (phosphate paper kept for future assays). Liquid: ammonium (two unit choices) or phosphate.
  const liquid = formatOf(s) === 'liquid';
  const what = h('select', { id: 'analyte' },
    ...(liquid
      ? [h('option', { value: 'NH4-N' }, 'Liquid ammonium (mg/L as NH₄–N)'), h('option', { value: 'NH4+' }, 'Liquid ammonium (mg/L as NH₄⁺)'), h('option', { value: 'P' }, 'Liquid phosphate (mg/L as P)')]
      : [h('option', { value: 'KNO3' }, 'Paper KNO₃ – potassium nitrate (mg/L as KNO₃ in the applied solution)'), h('option', { value: 'P' }, 'Paper phosphate (mg/L as P) – future assay')]));
  what.value = s.basis;
  what.addEventListener('change', () => {
    const b = what.value as ReportingBasis;
    draft = liquid ? newSession('', b) : (() => { const n = newPaperSession(b === 'P' ? 'phosphate' : 'kno3'); n.basis = b; return n; })();
    app.rerender();
  });
  return h('div', { class: 'setup-row' },
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Sample type'),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Sample type' }, fmtBtn('paper', 'Paper'), fmtBtn('liquid', 'Liquid (cuvette)'))),
    field('Measuring', what, 'Check which unit your standards were made in. Each assay keeps its own calibration profile.'));
}

/** Picker of experimental sessions plus "+ New calibration". */
export function sessionPicker(s: Session): HTMLElement | null {
  const exps = app.sessions.filter((x) => x.kind !== 'demo');
  if (!exps.length) return null;
  const sel = h('select', { id: 'exp-session', 'aria-label': 'Calibration to work on' },
    s === draft ? h('option', { value: '' }, 'New calibration') : null,
    exps.map((x) => h('option', { value: x.id }, `${x.name || 'Untitled calibration'} · ${sessionTag(x)}`)));
  sel.value = s === draft ? '' : s.id;
  sel.addEventListener('change', () => { if (sel.value) { draft = null; setActive(sel.value); app.rerender(); } });
  return h('div', { class: 'row' }, sel,
    s === draft ? null : h('button', { class: 'btn btn-small', type: 'button', id: 'new-cal', onclick: () => { startNewCalibration(); app.rerender(); } }, '+ New calibration'));
}

/* ---------------- DEMO ---------------- */

function demoChart(s: Session, cal: CalibrationResult): HTMLElement {
  let unknown = null;
  if (cal.ok) {
    const inv = inversePredict(demoUnknown, cal.slope, cal.intercept, cal.fitMax - cal.fitMin);
    if (inv.ok && inv.x !== undefined) {
      unknown = { x: inv.x, y: demoUnknown, label: `Test sample: ${sig(demoUnknown)} → ${fmt(inv.x)} mg/L`, warn: estimateFlags(inv.x, cal.fitMin, cal.fitMax, null).length > 0 };
    }
  }
  const c = calChart({
    title: 'Example calibration', hideTitle: true,
    xLabel: `KNO₃ concentration (${NH4(s.basis)})`, yLabel: 'Blue brightness (digital units, 0–255)',
    points: cal.points.map((p) => ({ x: p.prep.concentration, y: p.response, muted: !p.inFit, label: `${p.prep.concentration} mg/L: blue ${sig(p.response)}` })),
    fit: cal.ok ? { m: cal.slope, b: cal.intercept, xmin: cal.fitMin, xmax: cal.fitMax } : null,
    unknown, banner: DEMO_TAG, pointLabel: 'Example standard', unknownLegend: 'Test sample',
  });
  c.id = 'cal-chart';
  return c;
}

function demoView(s: Session): HTMLElement {
  const chartHost = h('div', { class: 'chart-host' });
  const resultHost = h('div', { class: 'stack-sm' });
  const glowHost = h('div');
  const curveFacts = h('div');
  const tableHost = h('div');
  const advHost = h('div');
  const num = h('input', { type: 'number', step: 'any', id: 'demo-unknown', value: demoUnknown, class: 'num-input', 'aria-label': 'Test sample blue brightness' });
  const slider = h('input', { type: 'range', min: 0, max: 255, step: 0.5, id: 'demo-slider', value: Math.max(0, Math.min(255, demoUnknown)), 'aria-label': 'Blue brightness slider' });

  const refreshSample = (cal: CalibrationResult) => {
    put(chartHost, demoChart(s, cal));
    glowHost.replaceChildren(schematicGlow(demoUnknown));
    if (!cal.ok) { put(resultHost, notice('error', `No line can be fitted: ${cal.errors.join(' ')}`)); return; }
    const inv = inversePredict(demoUnknown, cal.slope, cal.intercept, cal.fitMax - cal.fitMin);
    if (!inv.ok || inv.x === undefined) { put(resultHost, notice('error', inv.error ?? '')); return; }
    const flags = estimateFlags(inv.x, cal.fitMin, cal.fitMax, null);
    if (demoUnknown < 0 || demoUnknown > 255) flags.unshift('A photo cannot have blue brightness outside 0–255.');
    put(resultHost,
      h('div', { class: 'result-label' }, 'Estimated concentration'),
      h('div', { class: 'result-value', id: 'demo-result' }, fmt(inv.x), h('span', { class: 'result-unit' }, ` ${NH4(s.basis)}`)),
      h('div', { class: 'calc' }, `(${sig(demoUnknown)} − ${sig(cal.intercept)}) ÷ ${sig(cal.slope)} = ${fmt(inv.x, 3)}`),
      warnList(flags));
  };
  const refreshAll = () => {
    const cal = computeCalibration(s);
    refreshSample(cal);
    put(curveFacts, curveSummary(s, cal, true));
    put(advHost, advancedStats(s, cal, true));
  };
  num.addEventListener('input', () => { const v = Number(num.value); if (num.value !== '' && Number.isFinite(v)) { demoUnknown = v; slider.value = String(Math.max(0, Math.min(255, v))); refreshSample(computeCalibration(s)); } });
  slider.addEventListener('input', () => { demoUnknown = Number(slider.value); num.value = slider.value; refreshSample(computeCalibration(s)); });

  const renderTable = () => {
    const rows = [...s.standards].sort((a, b) => a.concentration - b.concentration);
    put(tableHost, h('div', { class: 'table-wrap' }, h('table', { class: 'data data-demo' },
      h('thead', null, h('tr', null, h('th', null, `Known concentration (${NH4(s.basis)})`), h('th', null, 'Blue brightness (digital units)'))),
      h('tbody', null, rows.map((r) => {
        const c = h('input', { type: 'number', step: 'any', class: 'cell num', value: r.concentration, 'aria-label': 'Known concentration' });
        c.addEventListener('input', () => { const v = Number(c.value); if (c.value !== '' && Number.isFinite(v)) { r.concentration = v; persist(s); refreshAll(); } });
        const v = h('input', { type: 'number', step: 'any', class: 'cell num', value: r.importedValue ?? '', 'aria-label': 'Blue brightness' });
        v.addEventListener('input', () => { const x = Number(v.value); r.importedValue = v.value !== '' && Number.isFinite(x) ? x : NaN; persist(s); refreshAll(); });
        return h('tr', null, h('td', null, c), h('td', null, v));
      })))));
  };
  renderTable();
  refreshAll();

  return h('div', { class: 'stack' },
    h('div', { class: 'page-head' },
      h('h1', null, 'Example calibration'),
      h('p', { class: 'lede' }, 'This demonstration converts blue brightness into concentration using an example calibration.')),
    h('section', { class: 'card demo-hero' },
      h('div', { class: 'hero-grid' },
        h('div', { class: 'hero-chart' }, chartHost, curveFacts),
        h('div', { class: 'hero-side' },
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Blue brightness of a test sample'), h('div', { class: 'row' }, num, h('span', { class: 'muted small' }, 'digital units, 0–255'))),
          slider,
          h('div', { class: 'result-panel' }, resultHost),
          glowHost))),
    disclosure('Example data (editable)', [
      h('p', { class: 'muted small' }, 'Illustrative values typed in for the demonstration, not measurements. Edit any value to see the line and estimate change.'),
      tableHost,
      h('div', null, h('button', { class: 'btn btn-small', type: 'button', id: 'demo-reset', onclick: () => {
        s.standards = demoRows(); s.fitRange = { min: null, max: null }; demoUnknown = DEMO_UNKNOWN_DEFAULT;
        num.value = String(demoUnknown); slider.value = String(demoUnknown); persist(s); renderTable(); refreshAll();
      } }, 'Reset example data'))], { cls: 'card', open: true, id: 'demo-data' }),
    disclosure('Advanced analysis', [advHost], { cls: 'card', id: 'demo-advanced' }));
}

/**
 * Schematic only. Hue fixed to the cyan-blue measured in photos of the CQD glow
 * (liquid ~RGB 60–100, 160–200, 227–240; hue ≈ 200°). Brightness changes only
 * the strength of the glow. Not measured and not used in any calculation.
 */
function schematicGlow(intensity: number): HTMLElement {
  const a = Math.pow(Math.max(0, Math.min(1, intensity / 255)), 0.7);
  const id = `glow${Math.round(a * 1000)}`;
  const mix = (lo: number, hi: number) => Math.round(lo + (hi - lo) * a);
  const edge = `rgb(${mix(10, 16)},${mix(26, 128)},${mix(40, 214)})`;
  const body = `rgb(${mix(12, 34)},${mix(34, 172)},${mix(52, 238)})`;
  const core = `rgb(${mix(16, 92)},${mix(42, 208)},${mix(60, 252)})`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 120 150');
  svg.setAttribute('class', 'glow-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Schematic vial, not a photograph');
  svg.innerHTML = `<defs>
      <radialGradient id="${id}h" cx="50%" cy="66%" r="56%"><stop offset="0%" stop-color="rgb(40,175,240)" stop-opacity="${(0.62 * a).toFixed(3)}"/><stop offset="60%" stop-color="rgb(50,150,225)" stop-opacity="${(0.22 * a).toFixed(3)}"/><stop offset="100%" stop-color="rgb(30,90,170)" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}l" x1="0" x2="1"><stop offset="0%" stop-color="${edge}"/><stop offset="45%" stop-color="${core}"/><stop offset="70%" stop-color="${body}"/><stop offset="100%" stop-color="${edge}"/></linearGradient>
      <filter id="${id}b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${(2 + 5 * a).toFixed(1)}"/></filter>
    </defs>
    <rect width="120" height="150" fill="#05070c"/>
    <ellipse cx="60" cy="100" rx="60" ry="50" fill="url(#${id}h)"/>
    <rect x="40" y="60" width="40" height="72" rx="8" fill="${body}" opacity="${(0.85 * a).toFixed(3)}" filter="url(#${id}b)"/>
    <path d="M40 20 h40 v106 a8 8 0 0 1 -8 8 h-24 a8 8 0 0 1 -8 -8 z" fill="rgba(255,255,255,0.03)" stroke="#6f7b93" stroke-width="1.4"/>
    <path d="M42 62 h36 v63 a6 6 0 0 1 -6 6 h-24 a6 6 0 0 1 -6 -6 z" fill="url(#${id}l)"/>
    <ellipse cx="60" cy="62" rx="18" ry="2.2" fill="${core}"/>
    <rect x="47" y="66" width="3" height="58" rx="1.5" fill="#ffffff" opacity="0.08"/>`;
  return h('figure', { class: 'glow-fig' }, svg as unknown as HTMLElement,
    h('figcaption', null, h('strong', null, 'Schematic'), ': stronger or weaker glow, coloured like the photographed CQD emission. Not a photo; not used in the calculation.'));
}

/* ---------------- curve summary + advanced ---------------- */

function curveSummary(s: Session, cal: CalibrationResult, demo: boolean): HTMLElement {
  if (!cal.ok) return h('div', null, warnList(cal.errors, 'error'));
  const important = cal.warnings.filter((w) => /not decreasing|non-positive|weak signal/.test(w));
  return h('div', { class: 'stack-sm' },
    h('div', { class: 'equation' },
      h('span', { class: 'eq-main' }, `blue = ${sig(cal.slope)} × concentration ${cal.intercept < 0 ? '−' : '+'} ${sig(Math.abs(cal.intercept))}`),
      h('span', { class: 'eq-r2' }, `R² = ${fmt(cal.r2, 4)}`),
      h('span', { class: 'eq-range' }, `Fitted range ${sig(cal.fitMin)}–${sig(cal.fitMax)} ${NH4(s.basis)}`)),
    h('p', { class: 'muted small' }, demo
      ? 'R² describes the fit; it does not establish measurement accuracy. Here it is high only because the example values were made up to lie near a line.'
      : 'R² describes the fit; it does not establish measurement accuracy.'),
    warnList(important));
}

export function advancedStats(s: Session, cal: CalibrationResult, demo: boolean, opts: { hideRange?: boolean } = {}): HTMLElement {
  const unitsY = cal.responseUnits === 'digital units' ? 'digital units' : 'ratio';
  const xLabel = `Concentration (${NH4(s.basis)})`;
  const lo = h('input', { type: 'number', step: 'any', id: 'fit-min', value: s.fitRange.min ?? '', placeholder: 'lowest' });
  const hi = h('input', { type: 'number', step: 'any', id: 'fit-max', value: s.fitRange.max ?? '', placeholder: 'highest' });
  const apply = () => { s.fitRange = { min: lo.value === '' ? null : Number(lo.value), max: hi.value === '' ? null : Number(hi.value) }; persist(s); app.rerender(); };
  lo.addEventListener('change', apply); hi.addEventListener('change', apply);
  return h('div', { class: 'stack' },
    opts.hideRange ? null : h('div', null, h('h3', null, 'Fitting range'),
      h('div', { class: 'row' }, field('From', lo), field('To', hi)),
      h('p', { class: 'muted small' }, 'Leave blank to use every level. Standards outside the range stay in the record and on the graph (hollow points).')),
    cal.ok ? h('div', null, h('h3', null, 'Regression details'),
      h('table', { class: 'kv' }, h('tbody', null,
        h('tr', null, h('th', null, 'Slope'), h('td', null, `${sig(cal.slope)} ${unitsY} per ${NH4(s.basis)}`)),
        h('tr', null, h('th', null, 'Intercept'), h('td', null, `${sig(cal.intercept)} ${unitsY}`)),
        h('tr', null, h('th', null, 'R²'), h('td', null, fmt(cal.r2, 4))),
        h('tr', null, h('th', null, 'Residual SD'), h('td', null, cal.residualSd === null ? '—' : `${sig(cal.residualSd)} ${unitsY}`)),
        (s.format === 'paper' ? h('tr', null, h('th', null, 'Concentration levels'), h('td', null, `${cal.nLevels}`)) : h('tr', null, h('th', null, 'Independent preparations / levels'), h('td', null, `${cal.nPreparations} / ${cal.nLevels}`))),
        h('tr', null, h('th', null, 'Concentrations tested'), h('td', null, `${sig(cal.testedMin)}–${sig(cal.testedMax)} ${NH4(s.basis)}`)),
        cal.blankSignal !== null ? h('tr', null, h('th', null, 'Blank brightness B₀'), h('td', null, `${fmt(cal.blankSignal)} digital units`)) : null,
        h('tr', null, h('th', null, 'Method'), h('td', null, 'Ordinary least squares, not forced through zero')))),
      residualChart(cal.residuals, xLabel, unitsY, demo ? DEMO_TAG : undefined)) : null,
    cal.levels.length ? h('div', null, h('h3', null, 'Repeated preparations by level'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', { class: 'num' }, 'Conc.'), h('th', { class: 'num' }, 'Preparations'), h('th', { class: 'num' }, 'Mean'), h('th', { class: 'num' }, 'SD'))),
        h('tbody', null, cal.levels.map((l) => h('tr', null, h('td', { class: 'num' }, sig(l.concentration)), h('td', { class: 'num' }, String(l.nPreps)), h('td', { class: 'num' }, sig(l.mean)), h('td', { class: 'num' }, l.nPreps < 2 ? '—' : sig(l.sd))))))),
      warnList(cal.warnings.filter((w) => /fewer than|Very few/.test(w)))) : null,
    cal.waterControls.length ? notice('info', `Water-only controls (recorded, not fitted): ${cal.waterControls.map((p) => fmt(p.signal, 1)).join(', ')} digital units.`) : null,
    demo ? h('p', { class: 'muted small' }, 'Detection limits, validation and accuracy are not available for example data.') : null);
}

/* ---------------- EXPERIMENTAL ---------------- */

function experimentalView(s: Session): HTMLElement {
  const cal = computeCalibration(s);
  const isDraft = s === draft;
  const picker = sessionPicker(s);
  const levels = new Set(s.standards.filter((r) => r.role === 'standard' && !r.excluded).map((r) => r.concentration));
  const hasBlank = levels.has(0);
  return h('div', { class: 'stack' },
    h('div', { class: 'page-head row-between' },
      h('div', null, h('h1', { id: 'cal-title' }, s.name.trim() || 'New calibration'),
        h('p', { class: 'lede' }, 'Photograph standards of known concentration, fit a line, then use it to test samples.')),
      picker),
    setupSwitch(s),
    stepCard(1, 'Add standards', `${levels.size} concentration level${levels.size === 1 ? '' : 's'}${hasBlank ? ', blank included' : ''}`, step1(s, cal)),
    stepCard(2, 'Review curve', cal.ok ? `R² ${fmt(cal.r2, 3)}` : 'not ready', step2(s, cal)),
    stepCard(3, 'Save calibration', s.calibrations.length ? `${s.calibrations.length} saved` : '', step3(s, cal)),
    isDraft ? null : disclosure(h('span', null, 'Check calibration ', h('span', { class: 'muted small' }, '(optional, known samples)')), [checkCalibrationBody(s)], { cls: 'card', id: 'check-cal' }),
    isDraft ? null : disclosure('Advanced analysis', [advancedMethod(s), advancedStats(s, cal, false), limitsPanel(s, cal)], { cls: 'card', id: 'advanced' }));
}

export function stepCard(n: number, title: string, status: string, body: HTMLElement): HTMLElement {
  return h('section', { class: 'card step' },
    h('div', { class: 'step-head' }, h('span', { class: 'step-num' }, String(n)), h('h2', null, title), status ? h('span', { class: 'step-status' }, status) : null),
    body);
}

/* ----- step 1 ----- */

function step1(s: Session, _cal: CalibrationResult): HTMLElement {
  const locked = s.standards.length > 0;
  const basisSel = h('select', { id: 'basis', disabled: locked },
    ...(s.analyte === 'phosphate' ? [h('option', { value: 'P' }, 'mg/L as P')]
      : s.analyte === 'kno3' ? [h('option', { value: 'KNO3' }, 'mg/L as KNO₃')]
      : [h('option', { value: 'NH4-N' }, 'mg/L as NH₄–N'), h('option', { value: 'NH4+' }, 'mg/L as NH₄⁺')]));
  basisSel.value = s.basis;
  basisSel.addEventListener('change', () => { s.basis = basisSel.value as ReportingBasis; app.rerender(); });
  const conc = h('input', { type: 'number', step: 'any', min: 0, id: 'add-conc', placeholder: 'e.g. 0, 1, 2 …' });
  const files = h('input', { type: 'file', id: 'add-files', accept: 'image/jpeg,image/png,.jpg,.jpeg,.png', multiple: true });
  const msg = h('div');
  const work = h('div', { class: 'stack-sm' });

  const start = async () => {
    put(msg); put(work);
    const list = [...(files.files ?? [])];
    files.value = '';
    if (!list.length) return;
    const c = Number(conc.value);
    if (conc.value === '' || !Number.isFinite(c) || c < 0) { put(msg, notice('error', 'Enter the known concentration first (0 for the blank).')); return; }
    const ok: File[] = [];
    const bad: string[] = [];
    for (const f of list) { const chk = await checkFormat(f, f.name); if (chk.error) bad.push(chk.error); else ok.push(f); }
    if (bad.length) put(msg, warnList(bad, 'error'));
    if (!ok.length) return;
    let together = false;
    if (ok.length > 1) {
      const choice = await new Promise<boolean | null>((resolve) => {
        put(work, h('div', { class: 'choice-card' },
          h('strong', null, `How were these ${ok.length} photos taken?`),
          h('div', { class: 'row' },
            h('button', { class: 'btn', type: 'button', id: 'choice-separate', onclick: () => resolve(false) }, 'Each is a separately prepared sample'),
            h('button', { class: 'btn', type: 'button', id: 'choice-same', onclick: () => resolve(true) }, 'Repeat photos of one prepared sample'),
            h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => resolve(null) }, 'Cancel')),
          h('p', { class: 'muted small' }, 'Repeat photos are averaged and count as one preparation. Only separately prepared samples count as repeated preparations.')));
      });
      put(work);
      if (choice === null) return;
      together = choice;
    }
    await addPhotos(s, ok, c, together, work);
  };
  files.addEventListener('change', () => void start());

  const csvIn = h('input', { type: 'file', id: 'csv-import', accept: '.csv,text/csv' });
  const csvMsg = h('div');
  csvIn.addEventListener('change', async () => {
    const f = csvIn.files?.[0]; csvIn.value = '';
    if (!f) return;
    const r = importStandardsCsv(await f.text(), s.basis);
    if (r.rows.length) { s.standards.push(...r.rows); commitDraft(s); }
    put(csvMsg, notice(r.errors.length ? 'warn' : 'ok', `Imported ${r.rows.length} row(s).`, r.errors.length ? h('ul', { class: 'plain' }, r.errors.map((e) => h('li', null, e))) : null));
    if (r.rows.length) setTimeout(() => app.rerender(), 1200);
  });

  return h('div', { class: 'stack' },
    h('div', { class: 'add-row' },
      field('Known concentration', conc, 'Final concentration in the assay. Enter 0 for the zero-KNO₃ blank.'),
      field('Units', basisSel, locked ? 'Fixed for this calibration.' : undefined),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, ' '), h('label', { class: 'btn btn-primary file-btn' }, 'Upload photo(s)', files))),
    h('p', { class: 'muted small' }, 'Use original photos from the dark chamber (JPEG or PNG), taken with fixed camera settings. Include a ', h('strong', null, 'zero-KNO₃ blank'), ' ', tip('The blank contains the same CQDs and reagents as the standards but no added KNO₃. It is not plain water.'), ' and at least three concentrations, ideally 5–10.'),
    msg, work,
    standardsTable(s),
    disclosure('Import measured values (CSV)', [
      h('p', { class: 'muted small' }, `Columns: ${IMPORT_HEADER.slice(0, 8).join(', ')}. Every row must state its units and value kind (${Object.keys(VALUE_KIND_LABEL).join(', ')}). Rows in other units are rejected, not converted.`),
      h('div', { class: 'row' },
        h('label', { class: 'btn btn-small file-btn' }, 'Choose CSV file', csvIn),
        h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: (e: Event) => {
          (e.currentTarget as HTMLElement).after(offerFile('soil-probe-import-template.csv', 'text/csv', `${IMPORT_HEADER.join(',')}\nBlank,0,${s.basis},Prep 1,,200,blue_uncorrected,digital units (0-255),standard,\n`));
        } }, 'Download template')),
      csvMsg]));
}

async function addPhotos(s: Session, files: File[], conc: number, together: boolean, host: HTMLElement): Promise<void> {
  const prepsAt = () => new Set(s.standards.filter((r) => r.concentration === conc && r.role === 'standard').map((r) => r.prepId));
  const nextPrep = () => { const used = prepsAt(); let i = 1; while (used.has(`Prep ${i}`)) i++; return `Prep ${i}`; };
  let sharedPrep: string | null = null;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const key = newId('img');
    await putImage(key, f);
    let decoded;
    try { decoded = await decodeImage(key, f, f.name); } catch (e) { host.appendChild(notice('error', (e as Error).message)); continue; }
    await new Promise<void>((resolve) => {
      let st: RoiEditorState | null = null;
      const card = h('div', { class: 'editor-card' },
        h('div', { class: 'row-between' }, h('strong', null, `Select liquid area${files.length > 1 ? ` · photo ${i + 1} of ${files.length}` : ''}`), h('span', { class: 'muted small' }, `${f.name} · ${sig(conc)} ${NH4(s.basis)}`)),
        roiEditor({ image: decoded!, filename: f.name, roi: lastRoi?.roi, bgRoi: lastRoi?.bgRoi, backgroundCorrection: s.method.backgroundCorrection, thresholds: s.thresholds, onChange: (x) => { st = x; } }),
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-primary', type: 'button', id: 'save-area', onclick: () => {
            if (!st) return;
            if (s.method.backgroundCorrection && !st.bgRoi) { card.appendChild(notice('warn', 'Background subtraction is on: select a background area too.')); return; }
            lastRoi = st;
            const prepId = together ? (sharedPrep ??= nextPrep()) : nextPrep();
            const nPhotos = s.standards.filter((r) => r.concentration === conc && r.prepId === prepId).length;
            s.standards.push({
              id: newId('row'), photoId: `${prepId.replace(' ', '')}-photo${nPhotos + 1}`, source: 'image', imageKey: key,
              filename: f.name, mimeType: f.type, imageWidth: decoded!.width, imageHeight: decoded!.height,
              roi: st.roi, bgRoi: st.bgRoi, stats: st.stats, bgStats: st.bgStats, createdAt: new Date().toISOString(),
              standardId: conc === 0 ? 'Blank' : `Std ${sig(conc)}`, concentration: conc, prepId, role: 'standard',
              excluded: false, exclusionHistory: [], notes: '',
            });
            commitDraft(s);
            card.remove();
            resolve();
          } }, 'Save this standard'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { card.remove(); resolve(); } }, 'Skip')));
      host.appendChild(card);
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }
  app.rerender();
}

/* ----- table ----- */

function standardsTable(s: Session): HTMLElement {
  if (!s.standards.length) return h('div', { class: 'empty-table' }, 'No standards yet. Start with the blank (0).');
  const cal = computeCalibration(s);
  const rows = [...s.standards].sort((a, b) => a.concentration - b.concentration || a.prepId.localeCompare(b.prepId, undefined, { numeric: true }) || a.photoId.localeCompare(b.photoId));
  const tbody = h('tbody');
  const samePrep = (r: StandardRow) => rows.filter((x) => x.role === r.role && x.concentration === r.concentration && x.prepId === r.prepId);
  const photoLabel = (r: StandardRow) => {
    const group = samePrep(r);
    return group.length > 1 ? `${r.prepId} · photo ${group.indexOf(r) + 1} of ${group.length}` : r.prepId;
  };
  for (const r of rows) {
    const sigRes = photoSignal(r, s.method);
    const warns = photoWarnings(r, s.thresholds, s.method);
    const issue = cal.rowIssues[r.id];
    const detailRow = h('tr', { class: 'detail-row', hidden: true });
    const toggle = h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'aria-expanded': 'false', onclick: () => {
      const open = detailRow.hidden;
      detailRow.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Close' : 'Details';
      if (open && !detailRow.firstChild) detailRow.appendChild(h('td', { colspan: 5 }, rowDetails(s, r, issue, warns)));
    } }, 'Details');
    const label = r.role === 'water_control' ? 'Water control' : r.standardId || (r.concentration === 0 ? 'Blank' : 'Standard');
    tbody.append(
      h('tr', { class: r.excluded ? 'row-excluded' : '' },
        h('td', null, h('div', { class: 'cell-main' }, label), h('div', { class: 'cell-sub' }, photoLabel(r))),
        h('td', { class: 'num' }, sig(r.concentration)),
        h('td', null, r.source === 'image' ? thumb(r.imageKey, `Photo ${r.filename}`) : h('span', { class: 'muted small' }, 'CSV')),
        h('td', { class: 'num' },
          h('div', { class: r.excluded ? 'strike' : 'strong' }, sigRes.ok ? fmt(sigRes.value, 1) : '—'),
          r.excluded ? h('span', { class: 'pill pill-muted' }, 'excluded') : issue ? h('span', { class: 'pill pill-error', title: issue }, 'not used') : warns.length ? h('span', { class: 'pill pill-warn', title: warns.join(' ') }, 'check') : null),
        h('td', { class: 'actions' }, toggle)),
      detailRow);
  }
  return h('div', { class: 'table-wrap' }, h('table', { class: 'data std-table' },
    h('thead', null, h('tr', null,
      h('th', null, 'Sample'), h('th', { class: 'num' }, 'Known', h('div', { class: 'th-sub' }, NH4(s.basis))), h('th', null, 'Photo'),
      h('th', { class: 'num' }, 'Blue brightness', h('div', { class: 'th-sub' }, 'digital units')), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
    tbody));
}

export function rowDetails(s: Session, r: StandardRow, issue: string | undefined, warns: string[]): HTMLElement {
  const edit = (key: 'standardId' | 'prepId' | 'photoId', label: string, hint?: string) => {
    const el = h('input', { type: 'text', value: r[key] });
    el.addEventListener('change', () => { r[key] = el.value.trim() || r[key]; persist(s); app.rerender(); });
    return field(label, el, hint);
  };
  const concIn = h('input', { type: 'number', step: 'any', value: r.concentration });
  concIn.addEventListener('change', () => { const v = Number(concIn.value); if (concIn.value !== '' && Number.isFinite(v) && v >= 0) { r.concentration = v; persist(s); app.rerender(); } });
  const role = h('select', null, h('option', { value: 'standard' }, r.concentration === 0 ? 'Zero-KNO₃ blank' : 'Standard'), h('option', { value: 'water_control' }, 'Water-only control (not fitted)'));
  role.value = r.role;
  role.addEventListener('change', () => { r.role = role.value as StandardRow['role']; persist(s); app.rerender(); });
  const actions = h('div', { class: 'row' });
  const editorHost = h('div');
  const lastExcl = [...r.exclusionHistory].reverse().find((e) => e.action === 'exclude');
  const reset = () => put(actions,
    r.source === 'image' ? h('button', { class: 'btn btn-small', type: 'button', onclick: () => void openAreaEditor(s, r, editorHost) }, 'Adjust liquid area') : null,
    r.excluded
      ? h('button', { class: 'btn btn-small', type: 'button', onclick: () => { Object.assign(r, setExcluded(r, false, 're-included')); persist(s); app.rerender(); } }, 'Include again')
      : h('button', { class: 'btn btn-small', type: 'button', onclick: askReason }, 'Exclude from fit…'),
    h('button', { class: 'btn btn-small btn-ghost danger', type: 'button', onclick: confirmDelete }, 'Delete entry'));
  function askReason() {
    const inp = h('input', { type: 'text', placeholder: 'Reason (required), e.g. bubble in cuvette', class: 'reason-input', 'aria-label': 'Reason for excluding' });
    put(actions, inp,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
        if (!inp.value.trim()) { inp.classList.add('invalid'); inp.focus(); return; }
        Object.assign(r, setExcluded(r, true, inp.value)); persist(s); app.rerender();
      } }, 'Exclude'),
      h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: reset }, 'Cancel'));
    inp.focus();
  }
  function confirmDelete() {
    put(actions, h('span', { class: 'small' }, 'Delete permanently? Use “Exclude” to keep it on record.'),
      h('button', { class: 'btn btn-small danger', type: 'button', onclick: () => { s.standards = s.standards.filter((x) => x.id !== r.id); persist(s); app.rerender(); } }, 'Delete'),
      h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: reset }, 'Cancel'));
  }
  reset();
  const st = r.stats;
  return h('div', { class: 'row-details' },
    h('div', { class: 'grid-fields' },
      edit('standardId', 'Sample label'), field('Known concentration', concIn),
      edit('prepId', 'Preparation', 'Same name = same prepared sample (repeat photo).'), edit('photoId', 'Photo ID'), field('Type', role)),
    h('table', { class: 'kv' }, h('tbody', null,
      r.filename ? h('tr', null, h('th', null, 'File'), h('td', null, `${r.filename} (${r.imageWidth} × ${r.imageHeight})`)) : null,
      r.source !== 'image' ? h('tr', null, h('th', null, 'Imported value'), h('td', null, `${r.importedValue} ${r.importedUnits ?? ''} (${r.importedValueKind})`)) : null,
      st ? h('tr', null, h('th', null, 'Pixels in liquid area'), h('td', null, st.pixelCount.toLocaleString())) : null,
      st ? h('tr', null, h('th', null, 'Mean red / green / blue'), h('td', null, `${fmt(st.meanR)} / ${fmt(st.meanG)} / ${fmt(st.meanB)}`)) : null,
      st ? h('tr', null, h('th', null, 'Blue pixel SD'), h('td', null, fmt(st.sdB), ' ', tip('Spread within this one area, not repeatability.'))) : null,
      st ? h('tr', null, h('th', null, 'Pixels at blue = 255'), h('td', null, `${fmt(st.clippedBluePct, 2)} %`)) : null,
      h('tr', null, h('th', null, 'Background reading'), h('td', null, r.bgStats ? `${fmt(r.bgStats.meanB)} (area x ${r.bgRoi!.x}, y ${r.bgRoi!.y}, ${r.bgRoi!.w} × ${r.bgRoi!.h})` : 'none')),
      r.roi ? h('tr', null, h('th', null, 'Liquid area position'), h('td', null, `x ${r.roi.x}, y ${r.roi.y}, ${r.roi.w} × ${r.roi.h} px`)) : null,
      h('tr', null, h('th', null, 'Status'), h('td', null, r.excluded ? `Excluded: ${lastExcl?.reason ?? ''}` : issue ?? 'Used in the fit')),
      r.exclusionHistory.length ? h('tr', null, h('th', null, 'History'), h('td', null, r.exclusionHistory.map((e) => `${e.at.slice(0, 16).replace('T', ' ')} ${e.action}: ${e.reason}`).join('; '))) : null)),
    warnList(warns), actions, editorHost);
}

async function openAreaEditor(s: Session, r: StandardRow, host: HTMLElement): Promise<void> {
  put(host);
  if (!r.imageKey) return;
  const blob = await getImage(r.imageKey);
  if (!blob) { put(host, notice('warn', 'The original photo is not stored on this device, so the area cannot be re-measured.')); return; }
  let decoded;
  try { decoded = await decodeImage(r.imageKey, blob, r.filename ?? 'image'); } catch (e) { put(host, notice('error', (e as Error).message)); return; }
  let st: RoiEditorState | null = null;
  put(host, h('div', { class: 'editor-card' },
    roiEditor({ image: decoded, filename: r.filename ?? '', roi: r.roi, bgRoi: r.bgRoi, backgroundCorrection: s.method.backgroundCorrection, thresholds: s.thresholds, onChange: (x) => { st = x; } }),
    h('div', { class: 'row' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => { if (!st) return; Object.assign(r, { roi: st.roi, bgRoi: st.bgRoi, stats: st.stats, bgStats: st.bgStats }); persist(s); app.rerender(); } }, 'Save area'),
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => put(host) }, 'Cancel'))));
}

/* ----- step 2 ----- */

function step2(s: Session, cal: CalibrationResult): HTMLElement {
  if (!cal.points.length) {
    if (!s.standards.length) return h('p', { class: 'muted' }, 'The graph appears once standards are added.');
    return h('div', { class: 'stack-sm' },
      h('div', { class: 'method-line' }, h('span', { class: 'muted' }, 'Method: '), methodLabel(s.method)),
      warnList(cal.errors, 'error'),
      s.method.backgroundCorrection ? notice('warn', 'Background subtraction is on, so every standard needs a background area. Open a standard’s Details → Adjust liquid area to add one, or turn background subtraction off in Advanced analysis.') : null);
  }
  const chart = calChart({
    title: 'Calibration', hideTitle: true,
    xLabel: `Known concentration (${NH4(s.basis)})`,
    yLabel: s.method.responseMode === 'mean_blue' ? 'Blue brightness (digital units)' : 'Brightness ÷ blank brightness',
    points: cal.points.map((p) => ({ x: p.prep.concentration, y: p.response, muted: !p.inFit, label: `${p.prep.concentration}, ${p.prep.prepId}: ${sig(p.response)} (${p.prep.photoSignals.length} photo${p.prep.photoSignals.length > 1 ? 's' : ''})` })),
    levels: cal.levels.map((l) => ({ x: l.concentration, mean: l.mean, sd: l.sd, n: l.nPreps })),
    fit: cal.ok ? { m: cal.slope, b: cal.intercept, xmin: cal.fitMin, xmax: cal.fitMax } : null,
    pointLabel: 'Prepared standard (repeat photos averaged)',
  });
  chart.id = 'cal-chart';
  return h('div', { class: 'stack-sm' },
    h('div', { class: 'method-line' }, h('span', { class: 'muted' }, 'Method: '), methodLabel(s.method), ' ', h('a', { href: '#advanced', class: 'small', onclick: () => { (document.getElementById('advanced') as HTMLDetailsElement | null)?.setAttribute('open', ''); } }, 'change')),
    h('div', { class: 'chart-compact' }, chart),
    curveSummary(s, cal, false));
}

/* ----- step 3 ----- */

function step3(s: Session, cal: CalibrationResult): HTMLElement {
  const name = h('input', { type: 'text', id: 'cal-name', value: s.name, placeholder: 'e.g. KNO₃ — Batch A' });
  const missingHost = h('div');
  const showMissing = () => {
    const miss = missingEssentials(s.acquisition);
    put(missingHost, miss.length ? notice('warn', `Not recorded yet: ${miss.join(', ')}. Add these before experimental use, so later photos can be checked against the same conditions.`) : null);
  };
  name.addEventListener('input', () => {
    s.name = name.value;
    if (s !== draft) persist(s);
    const h1 = document.getElementById('cal-title');
    if (h1) h1.textContent = s.name.trim() || 'New calibration';
  });
  const save = () => { if (s !== draft) persist(s); showMissing(); };
  const date = h('input', { type: 'date', id: 'ses-date', value: s.date });
  date.addEventListener('input', () => { s.date = date.value; save(); });
  const incub = h('input', { type: 'text', id: 'ses-incub', value: s.incubationMin, placeholder: 'e.g. 5' });
  incub.addEventListener('input', () => { s.incubationMin = incub.value; save(); });
  const matrix = h('textarea', { id: 'ses-matrix', rows: 2, placeholder: 'e.g. ultrapure water; 1 mL CQD + 1 mL standard' });
  matrix.value = s.matrixNotes;
  matrix.addEventListener('input', () => { s.matrixNotes = matrix.value; save(); });
  showMissing();
  const msg = h('div');
  const saved = [...s.calibrations].reverse();
  return h('div', { class: 'stack-sm' },
    field('Calibration name', name),
    disclosure('Experiment details', [
      acquisitionFields(s.acquisition, save, 'ses'),
      h('div', { class: 'grid-fields' }, field('Date', date), field('Incubation time (min)', incub)),
      field('Matrix and preparation', matrix)], { open: missingEssentials(s.acquisition).length > 0 && s.standards.length > 0, id: 'exp-details' }),
    missingHost,
    h('div', { class: 'row' },
      h('button', { class: 'btn btn-primary btn-large', type: 'button', id: 'save-cal', disabled: !cal.ok, onclick: () => {
        if (!s.name.trim()) { put(msg, notice('error', 'Give the calibration a name.')); name.focus(); return; }
        if (s === draft) commitDraft(s);
        const snap = makeSnapshot(s, cal, newId('cal'), new Date().toISOString());
        const miss = missingEssentials(s.acquisition);
        if (miss.length) snap.warnings.push(`Experiment details missing when saved: ${miss.join(', ')}.`);
        s.calibrations.push(snap);
        void persistNow(s);
        app.rerender();
      } }, 'Save calibration'),
      !cal.ok ? h('span', { class: 'muted small' }, 'Needs a valid curve first (at least 3 concentrations).') : null),
    msg,
    saved.length ? h('ul', { class: 'saved-list' }, saved.map((c, i) => h('li', null,
      h('span', null, h('strong', null, i === 0 ? 'Saved' : 'Earlier version'), ` · ${c.createdAt.slice(0, 16).replace('T', ' ')} · R² ${fmt(c.r2, 3)} · ${sig(c.fitMin)}–${sig(c.fitMax)} ${NH4(c.basis)}`),
      i === 0 ? h('a', { href: '#test', class: 'btn btn-small btn-secondary' }, 'Test a sample →') : null))) : null,
    saved.length && cal.ok && (saved[0].slope !== cal.slope || saved[0].intercept !== cal.intercept || saved[0].method.responseMode !== s.method.responseMode || saved[0].method.backgroundCorrection !== s.method.backgroundCorrection)
      ? notice('warn', 'The curve has changed since it was saved. Samples use the saved version until you save again.') : null);
}

/* ----- advanced: method + limits ----- */

export function advancedMethod(s: Session): HTMLElement {
  const bg = h('input', { type: 'checkbox', id: 'm-bg', checked: s.method.backgroundCorrection });
  bg.addEventListener('change', () => { s.method.backgroundCorrection = bg.checked; persist(s); app.rerender(); });
  const mode = h('select', { id: 'm-mode' },
    h('option', { value: 'mean_blue' }, 'Blue brightness'),
    h('option', { value: 'blank_normalised' }, 'Blue brightness relative to the blank (÷ blank)'));
  mode.value = s.method.responseMode;
  mode.addEventListener('change', () => { s.method.responseMode = mode.value as Session['method']['responseMode']; persist(s); app.rerender(); });
  const thr = s.thresholds;
  const num = (k: keyof typeof thr, label: string) => {
    const el = h('input', { type: 'number', step: 'any', id: `thr-${k}`, value: thr[k] });
    el.addEventListener('change', () => { const v = Number(el.value); if (Number.isFinite(v)) { thr[k] = v; persist(s); app.rerender(); } });
    return field(label, el);
  };
  return h('div', { class: 'stack-sm' },
    h('h3', null, 'Analysis method'),
    h('label', { class: 'check' }, bg, h('span', null, h('strong', null, 'Background subtraction'), ' ', tip('Subtracts the brightness of a dark background area from the liquid area in every photo. When on, every standard and sample needs a background area.'), h('br'), h('span', { class: 'muted small' }, 'Every photo then needs a background area as well.'))),
    field('What the line is fitted to', mode, 'Relative to the blank divides each value by the average zero-KNO₃ blank.'),
    h('p', { class: 'muted small' }, 'Changing the method recalculates the curve immediately. Saved calibrations keep the method they were saved with, and values of different types are never fitted together.'),
    disclosure('Quality-check thresholds', [
      h('p', { class: 'muted small' }, 'Rules of thumb that trigger a “check” label. They are not validated pass/fail limits.'),
      h('div', { class: 'grid-fields' },
        num('maxClippedPct', 'Max % pixels at blue 255'), num('minRoiPixels', 'Min pixels in area'),
        num('weakSignal', 'Weak brightness below'), num('minBlankSignal', 'Min blank brightness (for ÷ blank)'), num('minPrepsPerLevel', 'Preferred preparations per level'))]));
}

export function limitsPanel(s: Session, cal: CalibrationResult): HTMLElement {
  const b = NH4(s.basis);
  const lim = s.enteredLimits ?? { basis: s.basis, source: '' };
  const num = (v: number | undefined, id: string, set: (n: number | undefined) => void) => {
    const el = h('input', { type: 'number', step: 'any', min: 0, id, value: v ?? '' });
    el.addEventListener('change', () => { set(el.value === '' ? undefined : Number(el.value)); persist(s); app.rerender(); });
    return el;
  };
  const src = h('input', { type: 'text', id: 'lim-src', value: lim.source, placeholder: 'how and when they were established' });
  src.addEventListener('change', () => { s.enteredLimits = { ...(s.enteredLimits ?? { basis: s.basis, source: '' }), source: src.value }; persist(s); });
  const setLim = (k: 'lod' | 'loq') => (n: number | undefined) => { s.enteredLimits = { ...(s.enteredLimits ?? { basis: s.basis, source: src.value }), [k]: n, basis: s.basis }; };
  const vr = s.validatedRange;
  const vmin = h('input', { type: 'number', step: 'any', id: 'vr-min', value: vr?.min ?? '' });
  const vmax = h('input', { type: 'number', step: 'any', id: 'vr-max', value: vr?.max ?? '' });
  const vsrc = h('input', { type: 'text', id: 'vr-src', value: vr?.source ?? '' });
  const setVr = () => { s.validatedRange = vmin.value === '' || vmax.value === '' ? null : { min: Number(vmin.value), max: Number(vmax.value), basis: s.basis, source: vsrc.value }; persist(s); app.rerender(); };
  [vmin, vmax, vsrc].forEach((e) => e.addEventListener('change', setVr));
  const prov = provisionalLimits(cal);
  const useProv = h('input', { type: 'checkbox', id: 'use-prov', checked: s.useProvisionalLimits });
  useProv.addEventListener('change', () => { s.useProvisionalLimits = useProv.checked; persist(s); app.rerender(); });
  return h('div', { class: 'stack-sm' },
    h('h3', null, 'Ranges and detection limits'),
    h('table', { class: 'kv' }, h('tbody', null,
      h('tr', null, h('th', null, 'Concentrations tested'), h('td', null, Number.isFinite(cal.testedMin) ? `${sig(cal.testedMin)}–${sig(cal.testedMax)} ${b}` : '—')),
      h('tr', null, h('th', null, 'Fitted range'), h('td', null, cal.ok ? `${sig(cal.fitMin)}–${sig(cal.fitMax)} ${b}` : '—')),
      h('tr', null, h('th', null, 'Validated range'), h('td', null, vr ? `${sig(vr.min)}–${sig(vr.max)} ${b} (${vr.source || 'source not stated'})` : 'Not entered (not assumed from the standards)')),
      h('tr', null, h('th', null, 'LOD / LOQ'), h('td', null, s.enteredLimits && (s.enteredLimits.lod !== undefined || s.enteredLimits.loq !== undefined) ? `${sig(s.enteredLimits.lod)} / ${sig(s.enteredLimits.loq)} ${b} (${s.enteredLimits.source || 'source not stated'})` : 'Not entered')))),
    disclosure('Enter established limits and validated range', [
      h('div', { class: 'grid-fields' }, field(`LOD (${b})`, num(lim.lod, 'lim-lod', setLim('lod'))), field(`LOQ (${b})`, num(lim.loq, 'lim-loq', setLim('loq'))), field('Source', src)),
      h('div', { class: 'grid-fields' }, field(`Validated from (${b})`, vmin), field('to', vmax), field('Source', vsrc))]),
    disclosure('Provisional limits from blank replicates', [
      h('p', { class: 'muted small' }, 'LOD = 3 × SD of the blanks ÷ |slope|, LOQ = 10 × SD ÷ |slope|, using at least 3 separately prepared blanks (not pixel spread, not one photo). These need experimental confirmation.'),
      prov.ok ? h('p', null, `Provisional LOD ${sig(prov.lod)} ${b}, LOQ ${sig(prov.loq)} ${b} (blank SD ${sig(prov.sBlank)} from ${prov.nBlank} preparations).`) : h('p', { class: 'muted small' }, prov.error ?? ''),
      h('label', { class: 'check' }, useProv, h('span', null, 'Use these (labelled provisional) for below-limit messages when no established limits are entered.'))]),
    !s.calibrations.length ? null : h('div', { class: 'row' }, h('button', { class: 'btn btn-small', type: 'button', onclick: (e: Event) => {
      const c = s.calibrations[s.calibrations.length - 1];
      (e.currentTarget as HTMLElement).after(offerFile(`soil-probe-calibration-${(s.name || 'untitled').replace(/[^a-z0-9]+/gi, '_')}.json`, 'application/json', calibrationProfileJson(c, s)));
    } }, 'Download saved calibration file (JSON)')));
}
