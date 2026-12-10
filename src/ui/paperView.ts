import { dualPlotsPanel } from './labPanels.js';
import { detectGlowRoi } from '../core/autoDetect.js';
import type { Session, StandardRow } from '../core/types.js';
import { PADS_PER_LEVEL } from '../core/types.js';
import { aggregatePreparations, computeCalibration, makeSnapshot, type CalibrationResult } from '../core/calibration.js';
import { computeRoiStats } from '../core/pixels.js';
import { channelOf, controlMatchOn, photoSignal } from '../core/response.js';
import { photoWarnings } from '../core/quality.js';
import { newId } from '../core/session.js';
import { mean, sampleSd } from '../core/stats.js';
import { validationMetrics } from '../core/validation.js';
import { disclosure, field, fmt, h, notice, put, sig, tip, warnList } from './dom.js';
import { calChart } from './charts.js';
import { app, persist, persistNow } from './state.js';
import { checkFormat, decodeImage } from './image.js';
import { putImage } from './store.js';
import { roiEditor, type RoiEditorState } from './roiEditor.js';
import {
  advancedMethod, advancedStats, commitDraft, isDraft, limitsPanel, rowDetails, sessionPicker, setupSwitch, stepCard, thumb,
} from './calibrationView.js';
import { analyteShort, concLabel, methodLabel, unitLabel } from './shared.js';

let autoMeasure = false;
/** Messages from the last upload, shown once after the page re-draws. */
let flash: Node[] = [];
const openLevels = new Set<string>();

const PAPER_ESSENTIALS: { label: string; get: (s: Session) => string }[] = [
  { label: 'CQD batch', get: (s) => s.acquisition.cqdBatchId },
  { label: 'paper type', get: (s) => s.paper?.paperType ?? '' },
  { label: 'drop volume', get: (s) => s.paper?.dropVolume ?? '' },
  { label: 'drying time', get: (s) => s.paper?.dryingTime ?? '' },
  { label: 'camera settings', get: (s) => s.acquisition.exposureNotes },
];
const missingPaper = (s: Session) => PAPER_ESSENTIALS.filter((f) => !f.get(s).trim()).map((f) => f.label);

const stdRows = (s: Session) => s.standards.filter((r) => r.role === 'standard');

/** Planned levels plus any level that already has photos, sorted. */
export function levelsOf(s: Session): number[] {
  return [...new Set([...(s.plannedLevels ?? []), ...stdRows(s).map((r) => r.concentration)])].sort((a, b) => a - b);
}

/** Pads at one level: pad ID → its photo rows. */
function padsAt(s: Session, c: number): Map<string, StandardRow[]> {
  const m = new Map<string, StandardRow[]>();
  for (const r of stdRows(s).filter((x) => x.concentration === c)) {
    const list = m.get(r.prepId) ?? [];
    list.push(r);
    m.set(r.prepId, list);
  }
  return new Map([...m.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })));
}

function nextPadId(used: Set<string>): string {
  let i = 1;
  while (used.has(`Pad ${i}`)) i++;
  return `Pad ${i}`;
}

/** Pad-level readings (repeat photos averaged), independent of any fit. */
function levelStats(s: Session, c: number) {
  const agg = aggregatePreparations(stdRows(s).filter((r) => r.concentration === c), s.method);
  const vals = agg.preparations.map((p) => p.signal);
  return { nPads: vals.length, mean: vals.length ? mean(vals) : NaN, sd: vals.length > 1 ? sampleSd(vals) : NaN, pads: agg.preparations };
}

/* ---------------- view ---------------- */

export function paperView(s: Session): HTMLElement {
  const cal = computeCalibration(s);
  const unit = unitLabel(s.basis);
  const what = analyteShort(s.analyte);
  const draft = isDraft(s);
  return h('div', { class: 'stack' },
    h('div', { class: 'page-head row-between' },
      h('div', null,
        h('h1', { id: 'cal-title' }, s.name.trim() || `New paper calibration · ${what}`),
        h('p', { class: 'lede' }, 'Add a concentration, add a photo of each paper at that concentration, then fit and save the curve.')),
      sessionPicker(s)),
    setupSwitch(s),
    detailsPanel(s),
    stepCard(1, 'Add concentrations and paper photos', progressText(s), step1(s, unit, what)),
    stepCard(2, 'Review readings and graph', s.fitRequested && cal.ok ? (cal.trendUsable ? 'line fitted · provisional' : 'no usable trend') : '', step2(s, cal)),
    draft ? null : dualPlotsPanel(s),
    stepCard(3, 'Save calibration', s.calibrations.length ? `${s.calibrations.length} saved` : '', step3(s, cal)),
    draft ? null : disclosure(h('span', null, 'Check with separate samples ', h('span', { class: 'muted small' }, '(blind checks)')), [blindSummary(s)], { cls: 'card', id: 'check-cal' }),
    draft ? null : disclosure('Advanced', [measurementPanel(s), advancedMethod(s), qualityNotes(s), s.fitRequested ? advancedStats(s, cal, false, { hideRange: true }) : null, limitsPanel(s, cal)], { cls: 'card', id: 'advanced' }));
}

function progressText(s: Session): string {
  const lv = levelsOf(s);
  const withPads = lv.filter((c) => padsAt(s, c).size > 0).length;
  const pads = lv.reduce((n, c) => n + padsAt(s, c).size, 0);
  void pads;
  return `${withPads} of ${lv.length} levels`;
}

function detailsPanel(s: Session): HTMLElement {
  s.paper ??= { paperType: '', padSize: '', dropVolume: '', dryingTime: '' };
  const save = () => { if (!isDraft(s)) persist(s); };
  const txt = (label: string, id: string, get: () => string, set: (v: string) => void, placeholder = '', hint?: string) => {
    const el = h('input', { type: 'text', id, value: get(), placeholder });
    el.addEventListener('input', () => { set(el.value); save(); });
    return field(label, el, hint);
  };
  const p = s.paper, a = s.acquisition;
  const notes = h('textarea', { id: 'ses-matrix', rows: 2, placeholder: 'e.g. CQD dilution used for coating, drying conditions, room light' });
  notes.value = s.matrixNotes;
  notes.addEventListener('input', () => { s.matrixNotes = notes.value; save(); });
  const date = h('input', { type: 'date', id: 'ses-date', value: s.date });
  date.addEventListener('input', () => { s.date = date.value; save(); });
  const miss = missingPaper(s);
  return disclosure(h('span', null, 'Session details ', miss.length ? h('span', { class: 'muted small' }, `(${miss.length} not recorded)`) : h('span', { class: 'muted small' }, '(complete)')), [
    h('div', { class: 'grid-fields' },
      txt('CQD batch ID', 'ses-cqdBatchId', () => a.cqdBatchId, (v) => { a.cqdBatchId = v; }, 'e.g. Batch A'),
      txt('Paper type', 'pap-type', () => p.paperType, (v) => { p.paperType = v; }, 'e.g. Whatman No. 1'),
      txt('Pad size', 'pap-size', () => p.padSize, (v) => { p.padSize = v; }, 'e.g. 1.5 × 1.5 cm'),
      txt('Drop volume', 'pap-drop', () => p.dropVolume, (v) => { p.dropVolume = v; }, 'e.g. 10 µL'),
      txt('Drying time', 'pap-dry', () => p.dryingTime, (v) => { p.dryingTime = v; }, 'e.g. 10 min at room temperature'),
      txt('Camera settings', 'ses-exposureNotes', () => a.exposureNotes, (v) => { a.exposureNotes = v; }, 'ISO, shutter, focus, white balance'),
      txt('Phone / camera', 'ses-phoneId', () => a.phoneId, (v) => { a.phoneId = v; }),
      txt('Dark chamber / reader', 'ses-enclosureId', () => a.enclosureId, (v) => { a.enclosureId = v; }),
      txt('UV LED wavelength (nm)', 'ses-uvWavelengthNm', () => a.uvWavelengthNm, (v) => { a.uvWavelengthNm = v; }),
      field('Date', date)),
    field('Notes', notes)], { cls: 'card', id: 'paper-details' });
}

/* ---------------- step 1: levels and pads ---------------- */

function step1(s: Session, unit: string, what: string): HTMLElement {
  const msg = h('div', { class: 'stack-sm' }, ...flash);
  flash = [];
  const work = h('div', { class: 'stack-sm' });
  const tpl = s.roiTemplate;
  const auto = h('input', { type: 'checkbox', id: 'auto-measure', checked: autoMeasure && !!tpl, disabled: !tpl });
  auto.addEventListener('change', () => { autoMeasure = auto.checked; });

  const levels = levelsOf(s);
  const tbody = h('tbody');
  levels.forEach((c, idx) => {
    const st = levelStats(s, c);
    const pads = padsAt(s, c);
    const key = `${s.id}|${c}`;
    const open = openLevels.has(key);
    const concIn = h('input', { type: 'number', step: 'any', min: 0, class: 'cell num', value: c, 'aria-label': `Concentration of level ${idx + 1}` });
    concIn.addEventListener('change', () => {
      const v = Number(concIn.value);
      if (concIn.value === '' || !Number.isFinite(v) || v < 0) { concIn.value = String(c); return; }
      if (v !== c && levels.includes(v)) { put(msg, notice('warn', `There is already a ${sig(v)} level.`)); concIn.value = String(c); return; }
      s.plannedLevels = (s.plannedLevels ?? []).map((x) => (x === c ? v : x));
      if (!s.plannedLevels.includes(v)) s.plannedLevels.push(v);
      for (const r of stdRows(s)) if (r.concentration === c) { r.concentration = v; r.standardId = `${sig(v)}`; }
      if (!isDraft(s)) persist(s);
      app.rerender();
    });
    const files = h('input', { type: 'file', id: `up-${idx}`, accept: 'image/jpeg,image/png,.jpg,.jpeg,.png', multiple: true, 'aria-label': `Upload pad photos for ${sig(c)}` });
    files.addEventListener('change', () => {
      const list = [...(files.files ?? [])];
      files.value = '';
      void uploadToLevel(s, c, list, work, msg);
    });
    const full = pads.size >= PADS_PER_LEVEL;
    const toggle = h('button', { type: 'button', class: 'btn btn-small btn-ghost', 'aria-expanded': String(open), onclick: () => {
      if (openLevels.has(key)) openLevels.delete(key); else openLevels.add(key);
      app.rerender();
    } }, open ? 'Close' : 'Papers');
    tbody.appendChild(h('tr', { class: 'level-row' },
      h('td', null, concIn, c === 0 ? h('div', { class: 'cell-sub' }, 'control (water only)') : null),
      h('td', null, h('div', { class: 'pad-count' }, pads.size ? `${pads.size} paper${pads.size === 1 ? '' : 's'}` : 'no papers yet'),
        h('div', { class: 'pad-thumbs' }, [...pads.values()].map((rows) => thumb(rows[0].imageKey, `${rows[0].prepId}`)))),
      h('td', { class: 'num' }, Number.isFinite(st.mean) ? h('strong', null, fmt(st.mean, 1)) : h('span', { class: 'muted' }, '—')),
      h('td', { class: 'num' }, Number.isFinite(st.sd) ? fmt(st.sd, 1) : h('span', { class: 'muted' }, '—')),
      h('td', { class: 'actions' },
        h('label', { class: `btn btn-small ${full ? 'btn-ghost' : 'btn-secondary'} file-btn`, title: full ? 'Five papers recorded; you can still add another photo of a paper' : 'Add a photo of a paper at this concentration' }, full ? 'Add photo' : 'Add paper photo', files),
        toggle)));
    if (open) tbody.appendChild(h('tr', { class: 'detail-row' }, h('td', { colspan: 5 }, levelDetails(s, c, pads))));
  });

  const addIn = h('input', { type: 'number', step: 'any', min: 0, id: 'add-level', placeholder: 'e.g. 10', class: 'num-input', 'aria-label': 'New concentration in ppm' });
  const addBtn = h('button', { type: 'button', class: 'btn btn-small', id: 'add-level-btn', onclick: () => {
    const v = Number(addIn.value);
    if (addIn.value === '' || !Number.isFinite(v) || v < 0) { put(msg, notice('error', 'Enter a concentration of 0 or more.')); return; }
    if (levels.includes(v)) { put(msg, notice('warn', `There is already a ${sig(v)} level.`)); return; }
    s.plannedLevels = [...(s.plannedLevels ?? []), v];
    if (!isDraft(s)) persist(s);
    app.rerender();
  } }, 'Add concentration');

  return h('div', { class: 'stack' },
    h('ol', { class: 'howto' },
      h('li', null, 'Type a concentration (ppm of the ', s.analyte === 'phosphate' ? 'phosphate' : what, ' solution put on the paper) and press ', h('strong', null, 'Add concentration'), '. The 0 ppm control is already there.'),
      h('li', null, 'In that row, press ', h('strong', null, 'Add paper photo'), ' and choose the photo of one paper. Put the box on the glowing area and save. Repeat for each paper (up to ', String(PADS_PER_LEVEL), ').'),
      h('li', null, 'When at least 3 concentrations have papers, go to step 2 to fit the line, then save it in step 3.')),
    h('div', { class: 'row add-conc-row' }, addIn, addBtn),
    h('div', { class: 'placement' },
      h('div', null, h('strong', null, 'Measurement box: '),
        tpl ? `${tpl.w} × ${tpl.h} px at (${tpl.x}, ${tpl.y}), reused for aligned photos` : 'set by the first photo you save, then reused so every paper is measured the same way.',
        ' ', tip('With a fixed phone and pad position, the same box lands on the same spot in every photo, so readings stay comparable. You can still move it on each photo.')),
      tpl ? h('div', { class: 'row' },
        h('label', { class: 'check small' }, auto, h('span', null, 'Measure new photos automatically: the box is placed on the glowing paper (check them under Papers)')),
        h('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => { s.roiTemplate = null; s.bgRoiTemplate = null; s.ctrlRoiTemplate = null; autoMeasure = false; if (!isDraft(s)) persist(s); app.rerender(); } }, 'Clear box')) : null),
    msg, work,
    h('div', { class: 'table-wrap' }, h('table', { class: 'data level-table' },
      h('thead', null, h('tr', null,
        h('th', { title: concLabel('paper', s.basis, s.analyte) }, 'Concentration', h('div', { class: 'th-sub' }, 'ppm')),
        h('th', null, 'Papers'),
        h('th', { class: 'num' }, `Mean ${channelOf(s.method)}`, h('div', { class: 'th-sub' }, controlMatchOn(s.method) ? 'control-matched' : '0–255')),
        h('th', { class: 'num' }, 'Spread (SD)', h('div', { class: 'th-sub' }, 'between papers')),
        h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
      tbody)),
    h('p', { class: 'muted small' }, 'To change a concentration, edit its number in the table.'));
}

function levelDetails(s: Session, c: number, pads: Map<string, StandardRow[]>): HTMLElement {
  if (!pads.size) {
    return h('div', { class: 'row-between' },
      h('span', { class: 'muted small' }, 'No papers yet at this concentration.'),
      h('button', { type: 'button', class: 'btn btn-small btn-ghost danger', onclick: () => {
        s.plannedLevels = (s.plannedLevels ?? []).filter((x) => x !== c);
        if (!isDraft(s)) persist(s);
        app.rerender();
      } }, 'Remove level'));
  }
  const cal = computeCalibration(s);
  return h('div', { class: 'pad-list' },
    h('div', { class: 'pad-head' }, h('span', null, 'Pad ID'), h('span', null, 'Photos (tap for details)'), h('span', null, 'Pad reading')),
    ...[...pads.entries()].map(([pid, rows]) => {
      const idIn = h('input', { type: 'text', class: 'cell', value: pid, 'aria-label': 'Pad ID', size: 8 });
      idIn.addEventListener('change', () => {
        const v = idIn.value.trim();
        if (!v || v === pid) { idIn.value = pid; return; }
        if (pads.has(v)) { idIn.value = pid; return; }
        for (const r of rows) r.prepId = v;
        persist(s); app.rerender();
      });
      const used = rows.filter((r) => !r.excluded).map((r) => photoSignal(r, s.method)).filter((x) => x.ok).map((x) => x.value as number);
      const detHost = h('div', { class: 'pad-detail' });
      return h('div', { class: 'pad-row' },
        idIn,
        h('div', { class: 'pad-photos' }, rows.map((r) => {
          const sigr = photoSignal(r, s.method);
          const warns = photoWarnings(r, s.thresholds, s.method);
          return h('button', { type: 'button', class: `pad-photo${r.excluded ? ' is-excluded' : ''}`, title: `${r.filename} · open details`, onclick: () => {
            if (detHost.dataset.row === r.id) { put(detHost); delete detHost.dataset.row; return; }
            detHost.dataset.row = r.id;
            put(detHost, rowDetails(s, r, cal.rowIssues[r.id], warns));
          } },
            thumb(r.imageKey, r.filename ?? ''),
            h('span', { class: r.excluded ? 'strike' : 'strong' }, sigr.ok ? fmt(sigr.value, 1) : '—'),
            r.excluded ? h('span', { class: 'pill pill-muted' }, 'excluded') : warns.length ? h('span', { class: 'pill pill-warn' }, 'check') : null);
        })),
        h('span', { class: 'pad-mean' }, used.length ? (used.length > 1 ? `mean ${fmt(mean(used), 1)} (${used.length} photos averaged)` : `${fmt(used[0], 1)}`) : 'no usable photo'),
        detHost);
    }));
}

async function uploadToLevel(s: Session, c: number, files: File[], host: HTMLElement, msg: HTMLElement): Promise<void> {
  put(msg); put(host);
  if (!files.length) return;
  const ok: File[] = [];
  const bad: string[] = [];
  for (const f of files) { const chk = await checkFormat(f, f.name); if (chk.error) bad.push(chk.error); else ok.push(f); }
  if (bad.length) put(msg, warnList(bad, 'error'));
  if (!ok.length) return;
  const pads = padsAt(s, c);
  const used = new Set(pads.keys());

  // Which pad does each photo belong to?
  const choice = await new Promise<string | null>((resolve) => {
    const many = ok.length > 1;
    const newPad = nextPadId(used);
    if (!many && !pads.size) { resolve('new'); return; }
    put(host, h('div', { class: 'choice-card' },
      h('strong', null, many ? `How were these ${ok.length} photos taken?` : 'Which pad is this photo of?'),
      h('div', { class: 'row' },
        many ? h('button', { class: 'btn', type: 'button', id: 'choice-pads', onclick: () => resolve('each') }, 'Each photo is a different pad') : null,
        h('button', { class: 'btn', type: 'button', id: 'choice-newpad', onclick: () => resolve('new') }, many ? `All are repeat photos of one new pad (${newPad})` : `A new pad (${newPad})`),
        ...[...pads.keys()].map((pid) => h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => resolve(`pad:${pid}`) }, `${many ? 'Repeat photos' : 'Another photo'} of ${pid}`)),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => resolve(null) }, 'Cancel')),
      h('p', { class: 'muted small' }, 'Repeat photos of one square are averaged first. Variation is then calculated across separate squares.')));
  });
  put(host);
  if (choice === null) return;
  const assign: string[] = [];
  let dropped = 0;
  if (choice === 'each') {
    for (let i = 0; i < ok.length; i++) {
      if (used.size >= PADS_PER_LEVEL) { dropped++; continue; }
      const id = nextPadId(used); used.add(id); assign.push(id);
    }
  } else {
    let id = choice.startsWith('pad:') ? choice.slice(4) : nextPadId(used);
    if (!used.has(id) && used.size >= PADS_PER_LEVEL) { dropped = ok.length; id = ''; }
    if (id) ok.forEach(() => assign.push(id));
  }
  if (dropped) msg.appendChild(notice('warn', `This level already has ${PADS_PER_LEVEL} pads, so ${dropped} photo${dropped > 1 ? 's were' : ' was'} not added. Add them as repeat photos of an existing pad if that is what they are.`));

  let measured = 0;
  const ctrlOn = controlMatchOn(s.method);
  const need2 = ctrlOn || s.method.backgroundCorrection;
  for (let i = 0; i < assign.length; i++) {
    const f = ok[i];
    const padId = assign[i];
    const key = newId('img');
    await putImage(key, f);
    let decoded;
    try { decoded = await decodeImage(key, f, f.name); } catch (e) { msg.appendChild(notice('error', (e as Error).message)); continue; }
    const addRow = (st: RoiEditorState) => {
      const n = s.standards.filter((r) => r.concentration === c && r.prepId === padId).length;
      s.standards.push({
        id: newId('row'), photoId: `${sig(c)}-${padId.replace(/\s+/g, '')}-photo${n + 1}`, source: 'image', imageKey: key,
        filename: f.name, mimeType: f.type, imageWidth: decoded!.width, imageHeight: decoded!.height,
        roi: st.roi, stats: st.stats,
        ...(ctrlOn ? { ctrlRoi: st.bgRoi, ctrlStats: st.bgStats } : { bgRoi: st.bgRoi, bgStats: st.bgStats }),
        createdAt: new Date().toISOString(),
        standardId: `${sig(c)}`, concentration: c, prepId: padId, role: 'standard', excluded: false, exclusionHistory: [], notes: '',
      });
      commitDraft(s);
      measured++;
    };
    const tpl = s.roiTemplate;
    const tpl2 = ctrlOn ? s.ctrlRoiTemplate : s.bgRoiTemplate;
    if (autoMeasure && tpl && (!need2 || tpl2)) {
      // Each photo: box on the glowing paper found automatically; the saved box only if none is found.
      const det = detectGlowRoi(decoded.data, decoded.width, decoded.height);
      const stats = computeRoiStats(decoded.data, decoded.width, decoded.height, det?.roi ?? tpl);
      const bgStats = tpl2 && need2 ? computeRoiStats(decoded.data, decoded.width, decoded.height, tpl2) : undefined;
      addRow({ roi: stats.roi, bgRoi: bgStats?.roi, stats, bgStats });
      continue;
    }
    await new Promise<void>((resolve) => {
      let st: RoiEditorState | null = null;
      const keep = h('input', { type: 'checkbox', id: 'save-placement', checked: !s.roiTemplate });
      const card = h('div', { class: 'editor-card' },
        h('div', { class: 'row-between' },
          h('strong', null, `${sig(c)} ${unitLabel(s.basis)} · ${padId}${assign.length > 1 ? ` · photo ${i + 1} of ${assign.length}` : ''}`),
          h('span', { class: 'muted small' }, f.name)),
        roiEditor({ image: decoded!, filename: f.name, roi: s.roiTemplate ?? undefined, autoDetect: true, bgRoi: (tpl2 ?? undefined), backgroundCorrection: s.method.backgroundCorrection && !ctrlOn,
          thresholds: s.thresholds, onChange: (x) => { st = x; }, lockSize: true, areaName: 'treated area',
          secondBox: ctrlOn ? 'control' : 'background', channel: channelOf(s.method), controlRef: s.method.controlRef }),
        h('label', { class: 'check small' }, keep, h('span', null, s.roiTemplate ? 'Update the saved box to this position' : 'Save this box for aligned photos')),
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-primary', type: 'button', id: 'save-pad', onclick: () => {
            if (!st) return;
            if (need2 && !st.bgRoi) { card.appendChild(notice('warn', ctrlOn ? 'Control matching is on: also place the second box on the control paper.' : 'Background subtraction is on: also place the background box.')); return; }
            if (keep.checked) { s.roiTemplate = st.roi; if (ctrlOn) s.ctrlRoiTemplate = st.bgRoi ?? null; else s.bgRoiTemplate = st.bgRoi ?? null; }
            addRow(st);
            card.remove();
            resolve();
          } }, 'Save reading'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { card.remove(); resolve(); } }, 'Skip')));
      host.appendChild(card);
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }
  if (measured) void persistNow(s);
  flash = [...msg.childNodes];
  app.rerender();
}

/* ---------------- step 2: graph and fit on request ---------------- */

function step2(s: Session, cal: CalibrationResult): HTMLElement {
  if (!cal.points.length) return h('p', { class: 'muted' }, 'Upload pad photos to see the readings here.');
  const unit = unitLabel(s.basis);
  const withData = levelsOf(s).filter((c) => padsAt(s, c).size > 0);
  const opt = (v: number) => h('option', { value: String(v) }, sig(v));
  const lo = h('select', { id: 'fit-from', class: 'range-select', 'aria-label': 'Fit from' }, withData.map(opt));
  const hi = h('select', { id: 'fit-to', class: 'range-select', 'aria-label': 'Fit to' }, withData.map(opt));
  lo.value = String(s.fitRange.min ?? withData[0]);
  hi.value = String(s.fitRange.max ?? withData[withData.length - 1]);
  const setRange = () => {
    const a = Number(lo.value), b = Number(hi.value);
    s.fitRange = { min: Math.min(a, b), max: Math.max(a, b) };
    if (!isDraft(s)) persist(s);
    app.rerender();
  };
  lo.addEventListener('change', setRange); hi.addEventListener('change', setRange);
  const showFit = !!s.fitRequested && cal.ok;
  const chart = calChart({
    title: 'Pad readings', hideTitle: true,
    xLabel: concLabel('paper', s.basis, s.analyte),
    yLabel: (() => { const c = channelOf(s.method); const base = controlMatchOn(s.method) ? `Mean ${c} matched to control (digital units)` : `Mean ${c} (digital units, 0–255)`; return s.method.responseMode === 'mean_blue' ? base : `Mean ${c} ÷ 0 mg/L pads`; })(),
    points: cal.points.map((p) => ({ x: p.prep.concentration, y: p.response, muted: !p.inFit, label: `${sig(p.prep.concentration)} ${unit}, ${p.prep.prepId}: ${sig(p.response)} (${p.prep.photoSignals.length} photo${p.prep.photoSignals.length > 1 ? 's' : ''})` })),
    levels: cal.levels.map((l) => ({ x: l.concentration, mean: l.mean, sd: l.sd, n: l.nPreps })),
    fit: showFit ? { m: cal.slope, b: cal.intercept, xmin: cal.fitMin, xmax: cal.fitMax } : null,
    pointLabel: 'Pad (repeat photos averaged)',
    levelLabel: 'Mean ± SD across pads',
  });
  chart.id = 'cal-chart';
  const checked = revealedChecks(s).length;
  let fitInfo: HTMLElement;
  if (!s.fitRequested) {
    fitInfo = h('div', { class: 'row' },
      h('button', { class: 'btn btn-primary', type: 'button', id: 'fit-line', onclick: () => { s.fitRequested = true; if (!isDraft(s)) persist(s); app.rerender(); } }, 'Fit straight line to this range'),
      h('span', { class: 'muted small' }, 'Look at the points first, then choose the range and fit.'));
  } else if (!cal.ok) {
    const flat = cal.errors.some((e) => /effectively zero|identical/.test(e));
    fitInfo = h('div', { class: 'stack-sm' },
      notice(flat ? 'warn' : 'error', flat ? 'No usable fit: the readings are flat over this range.' : cal.errors.join(' ')),
      removeFit(s));
  } else if (!cal.trendUsable) {
    fitInfo = h('div', { class: 'stack-sm', id: 'fit-result' },
      notice('warn', h('strong', null, 'No usable calibration over this range. '),
        `The readings are flat or too noisy: slope ${sig(cal.slope, 3)} ± ${sig(cal.slopeCi95, 3)} per mg/L (95% interval includes zero). Try a different range, or check the photos and pads.`),
      removeFit(s));
  } else {
    fitInfo = h('div', { class: 'stack-sm', id: 'fit-result' },
      h('div', { class: 'equation' },
        h('span', { class: 'eq-main' }, `${channelOf(s.method)}${controlMatchOn(s.method) ? ' (matched)' : ''} = ${sig(cal.slope)} × concentration ${cal.intercept < 0 ? '−' : '+'} ${sig(Math.abs(cal.intercept))}`),
        h('span', { class: 'eq-r2' }, `R² = ${fmt(cal.r2, 3)}`),
        h('span', { class: 'eq-range' }, `Fitted range ${sig(cal.fitMin)}–${sig(cal.fitMax)} ${unit}`)),
      h('div', { class: 'row' },
        h('span', { class: 'pill pill-warn', id: 'provisional' }, checked ? `Provisional · ${checked} blind check${checked > 1 ? 's' : ''} revealed` : 'Provisional · not yet checked with separate samples'),
        h('span', { class: 'small muted' }, `Slope ${sig(cal.slope, 3)} ± ${sig(cal.slopeCi95, 3)} per mg/L (95%) · ${cal.nLevels} levels`)),
      h('p', { class: 'muted small' }, 'R² describes the fit only. Points outside the fitted range are shown hollow and are not used.'),
      removeFit(s));
  }
  return h('div', { class: 'stack-sm' },
    h('div', { class: 'method-line' }, h('span', { class: 'muted' }, 'Measurement: '), methodLabel(s.method)),
    h('div', { class: 'chart-compact' }, chart),
    h('div', { class: 'row' }, h('span', { class: 'small strong' }, 'Fitting range'), lo, h('span', { class: 'small' }, 'to'), hi, h('span', { class: 'small muted' }, unit)),
    fitInfo);
}

function removeFit(s: Session): HTMLElement {
  return h('div', null, h('button', { type: 'button', class: 'btn btn-small btn-ghost', id: 'remove-fit', onclick: () => { s.fitRequested = false; if (!isDraft(s)) persist(s); app.rerender(); } }, 'Remove line'));
}

/* ---------------- step 3: save ---------------- */

function step3(s: Session, cal: CalibrationResult): HTMLElement {
  const what = analyteShort(s.analyte);
  const name = h('input', { type: 'text', id: 'cal-name', value: s.name, placeholder: `e.g. ${what} paper — Batch A` });
  name.addEventListener('input', () => {
    s.name = name.value;
    if (!isDraft(s)) persist(s);
    const t = document.getElementById('cal-title'); if (t) t.textContent = s.name.trim() || `New paper calibration · ${what}`;
  });
  const msg = h('div');
  const usable = !!s.fitRequested && cal.ok && cal.trendUsable;
  const miss = missingPaper(s);
  const saved = [...s.calibrations].reverse();
  return h('div', { class: 'stack-sm' },
    field('Calibration name', name),
    miss.length ? notice('warn', `Not recorded yet: ${miss.join(', ')}. Add them under Session details before experimental use, so unknowns can be checked against the same conditions.`) : null,
    h('div', { class: 'row' },
      h('button', { class: 'btn btn-primary btn-large', type: 'button', id: 'save-cal', disabled: !usable, onclick: () => {
        if (!s.name.trim()) { put(msg, notice('error', 'Give the calibration a name.')); name.focus(); return; }
        if (isDraft(s)) commitDraft(s);
        const snap = makeSnapshot(s, cal, newId('cal'), new Date().toISOString());
        if (miss.length) snap.warnings.push(`Session details missing when saved: ${miss.join(', ')}.`);
        snap.warnings.push('Provisional: fitted on pad standards only; check with separate blind samples.');
        s.calibrations.push(snap);
        void persistNow(s);
        app.rerender();
      } }, 'Save calibration'),
      !usable ? h('span', { class: 'muted small' }, s.fitRequested ? 'Needs a usable straight-line fit first.' : 'Fit a line in step 2 first.') : null),
    msg,
    saved.length ? h('ul', { class: 'saved-list' }, saved.map((c, i) => h('li', null,
      h('span', null, h('strong', null, i === 0 ? 'Saved' : 'Earlier version'), ` · ${c.createdAt.slice(0, 16).replace('T', ' ')} · R² ${fmt(c.r2, 3)} · ${sig(c.fitMin)}–${sig(c.fitMax)} ${unitLabel(c.basis)}`),
      i === 0 ? h('a', { href: '#test', class: 'btn btn-small btn-secondary' }, 'Test an unknown →') : null))) : null,
    saved.length && cal.ok && (saved[0].slope !== cal.slope || saved[0].intercept !== cal.intercept)
      ? notice('warn', 'The readings or fit have changed since saving. Unknowns use the saved version until you save again.') : null);
}

/* ---------------- blind-check summary and quality notes ---------------- */

function revealedChecks(s: Session) {
  const last = s.calibrations[s.calibrations.length - 1];
  if (!last) return [];
  return s.samples.filter((x) => x.kind === 'validation' && x.calibrationId === last.id && (!x.blind || x.revealed));
}

function blindSummary(s: Session): HTMLElement {
  const last = s.calibrations[s.calibrations.length - 1];
  if (!last) return h('p', { class: 'muted' }, 'Save the calibration first, then run blind checks from Test Sample.');
  const all = s.samples.filter((x) => x.kind === 'validation' && x.calibrationId === last.id);
  const shown = all.filter((x) => !x.blind || x.revealed);
  const hidden = all.length - shown.length;
  const pairs = shown.filter((x) => x.result.estimate !== undefined && x.knownConcentration !== undefined).map((x) => ({ known: x.knownConcentration!, predicted: x.result.estimate! }));
  const m = validationMetrics(pairs);
  const unit = unitLabel(last.basis);
  return h('div', { class: 'stack-sm' },
    h('p', null, 'Separately prepared pads of known concentration, tested on Test Sample with the known value hidden until after the estimate. They are never used in the fit.'),
    shown.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('thead', null, h('tr', null, h('th', null, 'Sample'), h('th', { class: 'num' }, 'Known'), h('th', { class: 'num' }, 'Estimate'), h('th', { class: 'num' }, 'Error'))),
      h('tbody', null, shown.map((x) => h('tr', null,
        h('td', null, x.sampleId),
        h('td', { class: 'num' }, sig(x.knownConcentration)),
        h('td', { class: 'num' }, x.result.withheld ? h('span', { class: 'pill pill-warn' }, `outside range (${x.result.withheld})`) : fmt(x.result.estimate, 1)),
        h('td', { class: 'num' }, x.result.estimate !== undefined && x.knownConcentration !== undefined ? fmt(x.result.estimate - x.knownConcentration, 1) : '—')))))) : null,
    m ? h('div', { class: 'metrics' },
      h('div', null, h('span', null, 'Checks with an estimate'), h('strong', null, String(m.n))),
      h('div', null, h('span', null, 'Average error (bias)'), h('strong', null, sig(m.bias, 3))),
      h('div', null, h('span', null, 'Mean absolute error'), h('strong', null, sig(m.mae, 3))),
      h('div', null, h('span', null, 'RMSE'), h('strong', null, sig(m.rmse, 3)))) : null,
    m ? h('p', { class: 'muted small' }, `Errors in ${unit}.`) : null,
    hidden ? h('p', { class: 'muted small' }, `${hidden} blind check${hidden > 1 ? 's' : ''} not revealed yet.`) : null,
    h('div', null, h('a', { href: '#test', class: 'btn btn-small btn-secondary' }, 'Run a blind check →')));
}

function qualityNotes(s: Session): HTMLElement {
  const notes = stdRows(s).filter((r) => !r.excluded).flatMap((r) => photoWarnings(r, s.thresholds, s.method).map((w) => `${sig(r.concentration)} · ${r.prepId} · ${r.filename}: ${w}`));
  return h('div', { class: 'stack-sm' },
    h('h3', null, 'Measurement notes'),
    notes.length ? warnList(notes) : h('p', { class: 'muted small' }, 'No clipping or small-box notes for the current photos.'));
}

/* ---------------- channel and control matching ---------------- */

function measurementPanel(s: Session): HTMLElement {
  const ch = h('select', { id: 'm-channel' }, h('option', { value: 'blue' }, 'Blue (default)'), h('option', { value: 'green' }, 'Green'));
  ch.value = channelOf(s.method);
  ch.addEventListener('change', () => {
    s.method.channel = ch.value as 'blue' | 'green';
    if (controlMatchOn(s.method)) s.method.controlRef = null;   // the reference is channel-specific
    if (!isDraft(s)) persist(s);
    app.rerender();
  });
  const on = h('input', { type: 'checkbox', id: 'm-ctrl', checked: controlMatchOn(s.method) });
  const ref = h('input', { type: 'number', step: 'any', min: 1, max: 255, id: 'm-ctrl-ref', class: 'num-input', value: s.method.controlRef ?? '' , placeholder: 'e.g. 246.6' });
  on.addEventListener('change', () => {
    if (on.checked) {
      const v = Number(ref.value);
      s.method.controlRef = ref.value !== '' && v > 0 ? v : 200;
      s.method.backgroundCorrection = false;
    } else s.method.controlRef = null;
    if (!isDraft(s)) persist(s);
    app.rerender();
  });
  ref.addEventListener('change', () => {
    const v = Number(ref.value);
    if (!(v > 0 && v <= 255)) { ref.classList.add('invalid'); return; }
    s.method.controlRef = v; if (!isDraft(s)) persist(s); app.rerender();
  });
  const blueClipped = stdRows(s).filter((r) => r.stats && r.stats.clippedBluePct > 10).length;
  return h('div', { class: 'stack-sm' },
    h('h3', null, 'What is measured'),
    h('div', { class: 'grid-fields' },
      field('Colour channel', ch, 'Use green if the camera saturates the blue channel: the cyan-to-blue change then shows up in green.')),
    blueClipped && channelOf(s.method) === 'blue'
      ? notice('warn', `${blueClipped} photo${blueClipped > 1 ? 's have' : ' has'} more than 10% of pad pixels at blue = 255. Blue cannot change there, so readings flatten. Lower the exposure, or measure green.`) : null,
    h('label', { class: 'check' }, on, h('span', null, h('strong', null, 'Match each photo to a reference control'), ' ',
      tip('Each photo also has the control paper in it. Every reading is multiplied by reference ÷ that photo\'s control, so a photo taken darker or brighter is rolled back to the reference. Assumes the camera responds proportionally; a saturated control cannot be matched.'),
      h('br'), h('span', { class: 'muted small' }, 'Each photo then needs a second box on its control paper. Background subtraction is turned off.'))),
    controlMatchOn(s.method) ? h('div', { class: 'row' }, field(`Reference control (${channelOf(s.method)}, digital units)`, ref, 'The control reading in your reference photo.')) : null,
    h('p', { class: 'muted small' }, 'Changing these recalculates every reading. Saved calibrations keep the settings they were saved with, and unknowns are measured the same way.'));
}
