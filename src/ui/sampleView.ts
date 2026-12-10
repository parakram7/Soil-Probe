import type { AcquisitionInfo, CalibrationSnapshot, PhotoMeasurement, SampleRecord, Session } from '../core/types.js';
import { analyseSample, parseKnownFromFilename, calibrationUsable, limitsFor } from '../core/predict.js';
import { computeCalibration, makeSnapshot } from '../core/calibration.js';
import { channelOf, controlMatchOn, responseLabel } from '../core/response.js';
import { validationMetrics } from '../core/validation.js';
import { newId } from '../core/session.js';
import { disclosure, field, fmt, h, notice, put, sig, tip, warnList } from './dom.js';
import { calChart } from './charts.js';
import { app, go, modeCalibrations, persist } from './state.js';
import { checkFormat, decodeImage, syntheticTestImage } from './image.js';
import { getImage, putImage } from './store.js';
import { roiEditor, type RoiEditorState } from './roiEditor.js';
import { acquisitionFields, analyteShort, methodLabel, unitLabel } from './shared.js';

export const DEMO_TAG = 'DEMO · illustrative';

let selectedCal: string | null = null;
let analyteSel: 'kno3' | 'ammonium' | 'phosphate' | null = null;
let selectedFor = '';
const pending: Record<'unknown' | 'validation', PhotoMeasurement[]> = { unknown: [], validation: [] };
let lastRoi: RoiEditorState | null = null;
/** Most recent result id per kind, shown as the main result card. */
const latest: Record<'unknown' | 'validation', string | null> = { unknown: null, validation: null };

export function calName(cal: CalibrationSnapshot): string {
  return `${cal.sessionName}${cal.imported ? ' (imported)' : ''}`;
}

/** In demo mode, keep one up-to-date saved demo calibration so Test Sample matches the demo graph. */
export function ensureDemoSnapshot(s: Session): CalibrationSnapshot | null {
  const cal = computeCalibration(s);
  if (!cal.ok) return null;
  const last = s.calibrations[s.calibrations.length - 1];
  if (last && last.slope === cal.slope && last.intercept === cal.intercept && last.fitMin === cal.fitMin && last.fitMax === cal.fitMax) return last;
  const snap = makeSnapshot(s, cal, newId('cal'), new Date().toISOString());
  s.calibrations.push(snap);
  persist(s);
  return snap;
}

function findCal(id: string | null) {
  return modeCalibrations().find((x) => x.cal.id === id) ?? null;
}

/** Split acquisition "not recorded" notes into one short line; keep real mismatches separate. */
function groupWarnings(ws: string[]): string[] {
  const missing = ws.filter((w) => / not recorded/.test(w)).map((w) => w.split(' not recorded')[0]);
  const rest = ws.filter((w) => !/ not recorded/.test(w));
  if (missing.length) rest.push(`Experiment details not recorded: ${[...new Set(missing)].join(', ')}. Matching conditions cannot be confirmed.`);
  return rest;
}

/* ---------------- shared photo → result flow ---------------- */

export function sampleFlow(kind: 'unknown' | 'validation', cal: CalibrationSnapshot, session: Session): HTMLElement {
  const n = session.samples.filter((x) => x.kind === kind).length + 1;
  const sampleId = h('input', { type: 'text', id: `${kind}-sid`, value: kind === 'unknown' ? `Sample ${n}` : `Check ${n}` });
  const known = h('input', { type: 'number', step: 'any', min: 0, id: `${kind}-known`, placeholder: 'e.g. 2.5' });
  const dil = h('input', { type: 'number', step: 'any', min: 0, id: `${kind}-dil`, value: 1 });
  const notes = h('input', { type: 'text', id: `${kind}-notes` });
  const acq: AcquisitionInfo = { ...cal.acquisition };
  const photosHost = h('div', { class: 'stack-sm' });
  const editorHost = h('div', { class: 'stack-sm' });
  const msg = h('div');
  const unit = unitLabel(cal.basis);
  const paper = cal.format === 'paper';
  const ctrlOn = controlMatchOn(cal.method);
  const blindBox = h('input', { type: 'checkbox', id: 'blind-check' });
  const blindKnown = h('input', { type: 'password', inputmode: 'decimal', autocomplete: 'off', id: 'blind-known', placeholder: 'hidden until you reveal it' });
  const blindField = h('div', { class: 'blind-field', hidden: true },
    field(`Known concentration (${unit}), optional now`, blindKnown, 'Typed by a partner or yourself; masked until you press Reveal after the estimate. You can also enter it later.'));
  blindBox.addEventListener('change', () => { blindField.hidden = !blindBox.checked; });

  const renderPhotos = () => {
    const list = pending[kind];
    put(photosHost, list.length ? h('ul', { class: 'photo-chips' }, list.map((p, i) => h('li', { class: 'chip-photo' },
      h('span', null, channelOf(cal.method) === 'green'
        ? `${p.filename} · green ${fmt(p.stats?.meanG, 1)}${p.ctrlStats ? ` · control ${fmt(p.ctrlStats.meanG, 1)}` : ''}`
        : `${p.filename} · blue ${fmt(p.stats?.meanB, 1)}${p.ctrlStats ? ` · control ${fmt(p.ctrlStats.meanB, 1)}` : p.bgStats ? ` − bg ${fmt(p.bgStats.meanB, 1)}` : ''}`),
      h('button', { class: 'linklike small', type: 'button', onclick: () => { list.splice(i, 1); renderPhotos(); } }, 'Remove')))) : null);
    uploadLabel.firstChild!.textContent = list.length ? 'Add another photo of the same sample' : 'Upload photo';
  };

  const addFiles = async (files: File[]) => {
    put(msg);
    for (const f of files) {
      const chk = await checkFormat(f, f.name);
      if (chk.error) { msg.appendChild(notice('error', chk.error)); continue; }
      const key = newId('img');
      await putImage(key, f);
      let decoded;
      try { decoded = await decodeImage(key, f, f.name); } catch (e) { msg.appendChild(notice('error', (e as Error).message)); continue; }
      await new Promise<void>((resolve) => {
        let st: RoiEditorState | null = null;
        const card = h('div', { class: 'editor-card' },
          h('div', { class: 'small strong' }, f.name),
          roiEditor(paper
            ? { image: decoded!, filename: f.name, roi: cal.roiTemplate ?? lastRoi?.roi, bgRoi: (ctrlOn ? cal.ctrlRoiTemplate : cal.bgRoiTemplate) ?? lastRoi?.bgRoi,
                backgroundCorrection: cal.method.backgroundCorrection && !ctrlOn, thresholds: session.thresholds, onChange: (x) => { st = x; }, lockSize: true, areaName: 'treated area',
                secondBox: ctrlOn ? 'control' : 'background', channel: channelOf(cal.method), controlRef: cal.method.controlRef, autoDetect: true }
            : { image: decoded!, filename: f.name, roi: lastRoi?.roi, bgRoi: lastRoi?.bgRoi, backgroundCorrection: cal.method.backgroundCorrection, thresholds: session.thresholds, onChange: (x) => { st = x; } }),
          h('div', { class: 'row' },
            h('button', { class: 'btn btn-primary', type: 'button', onclick: () => {
              if (!st) return;
              if (ctrlOn && !st.bgRoi) { card.appendChild(notice('warn', 'This calibration matches each photo to its control: also place the second box on the control paper.')); return; }
              if (cal.method.backgroundCorrection && !ctrlOn && !st.bgRoi) { card.appendChild(notice('warn', 'This calibration uses background subtraction: select a background area too.')); return; }
              lastRoi = st;
              pending[kind].push({ id: newId('ph'), photoId: '', source: 'image', imageKey: key, filename: f.name, mimeType: f.type,
                imageWidth: decoded!.width, imageHeight: decoded!.height, roi: st.roi, stats: st.stats,
                ...(ctrlOn ? { ctrlRoi: st.bgRoi, ctrlStats: st.bgStats } : { bgRoi: st.bgRoi, bgStats: st.bgStats }), createdAt: new Date().toISOString() });
              card.remove(); renderPhotos(); resolve();
            } }, paper ? 'Confirm box' : 'Use this area'),
            h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { card.remove(); resolve(); } }, 'Cancel')));
        editorHost.appendChild(card);
      });
    }
  };
  const fileIn = h('input', { type: 'file', id: `${kind}-files`, accept: 'image/jpeg,image/png,.jpg,.jpeg,.png' });
  fileIn.addEventListener('change', () => { void addFiles([...(fileIn.files ?? [])]).then(() => { fileIn.value = ''; }); });
  const uploadLabel = h('label', { class: 'btn btn-secondary file-btn' }, 'Upload photo', fileIn);

  const run = () => {
    const sid = sampleId.value.trim();
    const errs: string[] = [];
    if (!sid) errs.push('Enter a sample name.');
    if (!pending[kind].length) errs.push(paper ? 'Upload the pad photo and confirm the measurement box first.' : 'Upload a photo and select the liquid area first.');
    const df = kind === 'unknown' && !paper ? Number(dil.value) : 1;
    if (kind === 'unknown' && !(df > 0)) errs.push('Dilution factor must be a positive number (1 = not diluted).');
    const k = Number(known.value);
    if (kind === 'validation' && (known.value === '' || !Number.isFinite(k))) errs.push('Enter the known concentration of this check sample.');
    if (errs.length) { put(msg, warnList(errs, 'error')); return; }
    const photos = pending[kind].map((p, i) => ({ ...p, photoId: `${sid}-photo${i + 1}` }));
    const result = analyseSample(photos, cal, session.thresholds, df, acq);
    const blind = paper && kind === 'unknown' && blindBox.checked;
    const bk = Number(blindKnown.value);
    if (blind && blindKnown.value !== '' && !(Number.isFinite(bk) && bk >= 0)) { put(msg, notice('error', 'The hidden known concentration must be a number of 0 or more.')); return; }
    const rec: SampleRecord = { id: newId('smp'), kind: blind ? 'validation' : kind, sampleId: sid, calibrationId: cal.id,
      knownConcentration: kind === 'validation' ? k : blind && blindKnown.value !== '' ? bk : undefined,
      dilutionFactor: df, acquisition: { ...acq }, photos, result, createdAt: new Date().toISOString(), notes: notes.value,
      ...(blind ? { blind: true, revealed: false } : {}) };
    const fk = photos.map((p) => parseKnownFromFilename(p.filename ?? '')).find((v) => v !== null);
    if (fk !== undefined && fk !== null) { rec.filenameKnown = fk; rec.filenameRevealed = false; }
    session.samples.push(rec);
    persist(session);
    pending[kind] = [];
    latest[kind] = rec.id;
    app.rerender();
  };

  const extras = paper
    ? [
        h('div', { class: 'blind-box' },
          h('label', { class: 'check' }, blindBox, h('span', null, h('strong', null, 'Blind check'), ' ', h('span', { class: 'muted small' }, 'this pad has a known concentration; reveal it after the estimate to see the error. Kept out of the calibration.'))),
          blindField),
        disclosure('Notes and experiment details', [field('Notes', notes), h('p', { class: 'muted small' }, 'Pre-filled from the calibration. Change anything that differs so it can be flagged.'), acquisitionFields(acq, () => {}, `${kind}-acq`)]),
      ]
    : kind === 'unknown'
    ? [
        disclosure('Dilution and notes', [
          h('div', { class: 'grid-fields' },
            field('Assay dilution factor', dil, 'Leave at 1 if the liquid was not diluted before the assay.'),
            field('Notes', notes)),
          h('p', { class: 'muted small' }, 'The original liquid concentration is the estimate × this factor. Soil results (mg/kg) need a separate extraction calculation and are not given here.')]),
        disclosure('Experiment details for this photo', [h('p', { class: 'muted small' }, 'Pre-filled from the calibration. Change anything that differs so it can be flagged.'), acquisitionFields(acq, () => {}, `${kind}-acq`)]),
      ]
    : [disclosure('Experiment details for this photo', [acquisitionFields(acq, () => {}, `${kind}-acq`)])];

  renderPhotos();
  return h('div', { class: 'stack' },
    h('div', { class: 'grid-fields' },
      field('Sample name', sampleId),
      kind === 'validation' ? field(`Known concentration (${unit})`, known, 'Prepared separately from the calibration standards.') : null),
    h('div', { class: 'row' }, uploadLabel),
    msg, editorHost, photosHost,
    ...extras,
    h('div', null, h('button', { class: 'btn btn-primary btn-large', type: 'button', id: `${kind}-run`, onclick: run }, kind === 'unknown' ? 'Estimate concentration' : 'Check prediction')));
}

/* ---------------- result card ---------------- */

export function resultCard(r: SampleRecord, cal: CalibrationSnapshot | undefined, session: Session, compact = false): HTMLElement {
  const res = r.result;
  const b = cal ? unitLabel(cal.basis) : '';
  const thumb = h('div', { class: 'thumb' });
  const key = r.photos[0]?.imageKey;
  if (key) void getImage(key).then((blob) => { if (blob) thumb.appendChild(h('img', { alt: `Photo of ${r.sampleId}`, src: URL.createObjectURL(blob) })); else thumb.textContent = 'photo not on this device'; });
  const flags = res.flags;
  const warns = groupWarnings(res.warnings.filter((w) => !/^DEMO calibration/.test(w)));
  const paper = cal?.format === 'paper';
  const status = !res.ok ? h('span', { class: 'pill pill-error' }, 'Not calculated')
    : res.withheld ? h('span', { class: 'pill pill-warn' }, 'Outside fitted range')
    : flags.length ? h('span', { class: 'pill pill-warn' }, 'Check warnings') : h('span', { class: 'pill pill-ok' }, 'Within calibration range');
  const hiddenKnown = !!r.blind && !r.revealed;
  const reveal = () => {
    if (r.knownConcentration === undefined) {
      const inp = h('input', { type: 'number', step: 'any', min: 0, class: 'num-input', id: `known-${r.id}`, 'aria-label': 'Known concentration' });
      revealHost.replaceChildren(h('div', { class: 'row' }, inp, h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
        const v = Number(inp.value);
        if (inp.value === '' || !Number.isFinite(v) || v < 0) { inp.classList.add('invalid'); return; }
        r.knownConcentration = v; r.revealed = true; persist(session); app.rerender();
      } }, 'Reveal')));
      inp.focus();
      return;
    }
    r.revealed = true; persist(session); app.rerender();
  };
  const revealHost = h('span');
  const fnHost = r.filenameKnown !== undefined && r.knownConcentration === undefined
    ? (r.filenameRevealed
      ? h('span', { class: 'known-line', id: `fn-known-${r.id}` }, 'Known (from filename) ', h('strong', null, sig(r.filenameKnown)),
        res.ok && res.estimate !== undefined && !res.withheld ? ` · error ${fmt(res.estimate - r.filenameKnown, 2)}${r.filenameKnown !== 0 ? ` (${fmt(((res.estimate - r.filenameKnown) / r.filenameKnown) * 100, 1)} %)` : ' (absolute; % undefined at 0)'}` : ' · no estimate to compare')
      : h('button', { class: 'btn btn-small btn-secondary', type: 'button', id: `reveal-fn-${r.id}`, onclick: () => { r.filenameRevealed = true; persist(session); app.rerender(); } }, 'Reveal known value from filename'))
    : null;
  if (hiddenKnown) revealHost.appendChild(h('button', { class: 'btn btn-small btn-secondary', type: 'button', id: `reveal-${r.id}`, onclick: reveal }, 'Reveal known concentration'));
  const calc = res.ok && cal ? h('div', { class: 'calc-block' },
    h('div', null, `${channelOf(cal.method) === 'green' ? 'Green' : 'Blue'} reading: ${fmt(res.signal, 2)} digital units (${/control_matched/.test(res.signalKind ?? '') ? `matched to reference control ${fmt(cal.method.controlRef, 1)}` : /bg_corrected/.test(res.signalKind ?? '') ? 'after background subtraction' : 'no background subtraction'}; mean of ${r.photos.length} photo${r.photos.length > 1 ? 's' : ''})`),
    cal.method.responseMode === 'blank_normalised' ? h('div', null, `Normalised to the blank: ${fmt(res.signal, 2)} ÷ ${fmt(cal.blankSignal, 2)} = ${sig(res.response)}`) : null,
    res.withheld
      ? h('div', null, `Estimate withheld: the reading is ${res.withheld} the fitted range ${sig(cal.fitMin)}–${sig(cal.fitMax)} ${b}.`)
      : h('div', null, `Concentration = (response − intercept) ÷ slope = (${sig(res.response)} − ${sig(cal.intercept)}) ÷ ${sig(cal.slope)} = ${fmt(res.estimate, 3)} ${b}`),
    r.kind === 'unknown' && !paper ? h('div', null, `Original liquid = ${fmt(res.estimate, 3)} × dilution ${r.dilutionFactor} = ${fmt(res.originalEstimate, 3)} ${b}`) : null,
    h('div', null, `Calibration ${cal.id} · ${responseLabel(cal.method)}`),
    r.photos[0]?.roi ? h('div', null, `${paper ? 'Measurement box' : 'Liquid area'}: x ${r.photos[0].roi.x}, y ${r.photos[0].roi.y}, ${r.photos[0].roi.w} × ${r.photos[0].roi.h} px`) : null) : null;
  const del = h('button', { class: 'linklike small danger', type: 'button', onclick: () => {
    del.replaceWith(h('span', { class: 'row' }, h('span', { class: 'small' }, 'Delete this result?'),
      h('button', { class: 'btn btn-small danger', type: 'button', onclick: () => { session.samples = session.samples.filter((x) => x.id !== r.id); persist(session); app.rerender(); } }, 'Delete'),
      h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => app.rerender() }, 'Keep')));
  } }, 'Delete result');
  return h('article', { class: `result${compact ? ' result-compact' : ''}` },
    thumb,
    h('div', { class: 'result-main' },
      h('div', { class: 'row-between' },
        h('strong', null, r.sampleId),
        h('div', { class: 'row' }, cal?.isDemo ? h('span', { class: 'badge badge-demo' }, 'DEMO') : h('span', { class: 'badge badge-exp' }, 'Experimental'), status)),
      res.ok
        ? h('div', null,
            h('div', { class: 'result-label' }, r.blind ? 'Blind check · estimated concentration in applied solution'
              : paper ? `Estimated ${cal ? analyteShort(cal.analyte) : ''} in applied solution`
              : r.kind === 'validation' ? 'Predicted concentration' : `Estimated ${cal ? analyteShort(cal.analyte) : ''} (final assay)`),
            res.withheld
              ? h('div', { class: 'result-value result-withheld' }, 'Not reported', h('span', { class: 'result-unit' }, ` (${res.withheld} fitted range ${cal ? `${sig(cal.fitMin)}–${sig(cal.fitMax)} ${b}` : ''})`))
              : h('div', { class: 'result-value' }, fmt(res.estimate, 2), h('span', { class: 'result-unit' }, ` ${b}`)))
        : notice('error', res.error ?? 'Could not calculate.'),
      h('div', { class: 'facts' },
        h('span', null, `${paper ? `Mean ${cal ? channelOf(cal.method) : 'blue'}${cal && controlMatchOn(cal.method) ? ' (matched)' : ''}` : 'Blue brightness'} `, h('strong', null, fmt(res.signal, 1)), ' ', h('span', { class: 'muted' }, 'digital units')),
        r.kind === 'validation' && !hiddenKnown ? h('span', { class: 'known-line' }, 'Known ', h('strong', null, sig(r.knownConcentration)),
          res.ok && res.estimate !== undefined && r.knownConcentration !== undefined
            ? ` · error ${fmt(res.estimate - r.knownConcentration, 2)}${r.knownConcentration !== 0 ? ` (${fmt(((res.estimate - r.knownConcentration) / r.knownConcentration) * 100, 1)} %)` : ''}`
            : res.withheld ? ' · no estimate to compare' : '') : null,
        hiddenKnown ? revealHost : null,
        fnHost,
        r.kind === 'unknown' && !paper && r.dilutionFactor !== 1 && res.ok && !res.withheld ? h('span', null, 'Original liquid ', h('strong', null, fmt(res.originalEstimate, 2)), ` ${b} (×${r.dilutionFactor} dilution)`) : null,
        h('span', { class: 'muted' }, `Calibration: ${cal ? calName(cal) : 'not found'}`)),
      warnList(flags), compact ? null : warnList(warns),
      compact || !calc ? null : disclosure('Full calculation', [calc]),
      compact ? null : h('div', { class: 'result-actions' }, del)));
}

/* ---------------- Test Sample tab ---------------- */

export function testSampleView(): HTMLElement {
  const root = h('div', { class: 'stack' });
  const head = h('div', { class: 'page-head' }, h('h1', null, 'Test a sample'));
  root.appendChild(head);
  const demo = app.mode === 'demo' ? app.sessions.find((s) => s.kind === 'demo') : null;
  if (demo) ensureDemoSnapshot(demo);
  let cals = modeCalibrations();
  if (app.mode !== 'demo') {
    const activeS = app.sessions.find((s) => s.id === app.activeId);
    if (!analyteSel) analyteSel = activeS?.analyte ?? (cals[cals.length - 1]?.cal.analyte ?? 'kno3');
    const btn = (a: 'kno3' | 'ammonium' | 'phosphate') => h('button', { type: 'button', id: `an-${a}`, class: `seg${analyteSel === a ? ' seg-on' : ''}`, onclick: () => { analyteSel = a; selectedCal = null; app.rerender(); } }, analyteShort(a));
    
    root.appendChild(h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'What are you testing?'),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Nutrient' }, btn('kno3'), btn('ammonium'), btn('phosphate'))));
    cals = cals.filter((x) => x.cal.analyte === analyteSel);
  }
  if (!cals.length) {
    root.appendChild(h('section', { class: 'card empty' },
      h('p', null, app.mode === 'demo' ? 'The example calibration is not available.'
        : `No saved ${analyteShort(analyteSel ?? 'kno3')} calibration yet. A sample can only be tested with a calibration for the same nutrient.`),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => go('calibration') }, 'Go to Calibration')));
    return root;
  }
  const modeKey = `${app.mode}|${app.activeId}`;
  if (!selectedCal || !cals.some((x) => x.cal.id === selectedCal) || selectedFor !== modeKey) {
    const own = cals.filter((x) => x.session.id === (app.mode === 'demo' ? demo?.id : app.activeId)).pop();
    selectedCal = (own ?? cals[cals.length - 1]).cal.id;
    selectedFor = modeKey;
  }
  const sel = h('select', { id: 'cal-pick' }, [...cals].reverse().map((x) => h('option', { value: x.cal.id },
    `${calName(x.cal)} · ${x.cal.format === 'paper' ? 'Paper' : 'Liquid'} · ${x.cal.createdAt.slice(0, 10)}${app.mode === 'demo' ? '' : ` · ${x.cal.id.slice(-4)}`}`)));
  sel.value = selectedCal;
  sel.addEventListener('change', () => { selectedCal = sel.value; app.rerender(); });
  const found = findCal(selectedCal)!;
  const { cal, session } = found;
  const paperCal = cal.format === 'paper';
  head.appendChild(h('p', { class: 'lede' }, paperCal
    ? 'Choose a saved paper calibration, upload the unknown pad photo, confirm the box sits on the treated area, then estimate.'
    : 'Choose a saved calibration, upload a photo of the sample and select the liquid area.'));
  const bad = calibrationUsable(cal);
  const lim = limitsFor(cal);

  root.appendChild(h('section', { class: 'card' },
    field('Saved calibration', sel),
    h('div', { class: 'cal-line' },
      h('span', null, `Fitted range ${sig(cal.fitMin)}–${sig(cal.fitMax)} ${unitLabel(cal.basis)}`),
      h('span', null, methodLabel(cal.method)),
      h('span', null, `R² ${fmt(cal.r2, 3)}`),
      paperCal ? h('span', { class: 'pill pill-warn' }, 'Provisional') : null),
    paperCal ? h('p', { class: 'muted small' }, `Estimates are the ${analyteShort(cal.analyte)} concentration of the solution applied to the pad (${unitLabel(cal.basis)}). Readings outside the fitted range get no number.`) : null,
    bad ? notice('error', `This calibration cannot be used: ${bad}`) : null,
    warnList(lim.warnings)));
  if (bad) return root;

  const latestRec = session.samples.find((x) => x.id === latest.unknown && x.calibrationId === cal.id);
  if (latestRec) root.appendChild(h('section', { class: 'card card-result' }, h('h2', null, 'Result'), resultCard(latestRec, cal, session)));

  root.appendChild(h('section', { class: 'card' }, h('h2', null, latestRec ? 'Test another sample' : 'Sample'), sampleFlow('unknown', cal, session)));

  const prev = session.samples.filter((x) => (x.kind === 'unknown' || x.blind) && x.calibrationId === cal.id && x.id !== latestRec?.id).reverse();
  if (prev.length) {
    root.appendChild(disclosure(`Earlier results with this calibration (${prev.length})`, prev.map((r) => resultCard(r, cal, session)), { cls: 'card' }));
  }
  if (app.mode === 'demo') {
    const v = h('input', { type: 'number', id: 'synth-blue', value: 155, min: 0, max: 255 });
    root.appendChild(disclosure('Developer tools', [
      h('p', { class: 'muted small' }, 'Creates a labelled synthetic test picture (not a photograph) to try the workflow without lab images.'),
      h('div', { class: 'row' }, field('Blue level', v),
        h('button', { class: 'btn btn-small', type: 'button', id: 'synth-make', onclick: async () => {
          const f = await syntheticTestImage(Number(v.value), 'Synthetic test picture made by Soil Probe. Not a photograph.');
          const input = document.getElementById('unknown-files') as HTMLInputElement | null;
          if (!input) return;
          const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files;
          input.dispatchEvent(new Event('change'));
        } }, 'Create synthetic test picture'))], { cls: 'card dev-tools' }));
  }
  return root;
}

/* ---------------- Check calibration (validation) ---------------- */

export function checkCalibrationBody(session: Session): HTMLElement {
  const cals = session.calibrations;
  if (!cals.length) return h('p', { class: 'muted' }, 'Save the calibration first (Step 3), then test samples of known concentration here.');
  const cal = cals[cals.length - 1];
  const recs = session.samples.filter((x) => x.kind === 'validation' && x.calibrationId === cal.id);
  const pairs = recs.filter((r) => r.result.ok && r.knownConcentration !== undefined).map((r) => ({ known: r.knownConcentration!, predicted: r.result.estimate!, id: r.sampleId, rec: r }));
  const m = validationMetrics(pairs);
  const b = unitLabel(cal.basis);
  const table = recs.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
    h('thead', null, h('tr', null, h('th', null, 'Sample'), h('th', { class: 'num' }, 'Known'), h('th', { class: 'num' }, 'Predicted'), h('th', { class: 'num' }, 'Error'), h('th', null, ''))),
    h('tbody', null, [...recs].reverse().map((r) => h('tr', null,
      h('td', null, r.sampleId),
      h('td', { class: 'num' }, sig(r.knownConcentration)),
      h('td', { class: 'num' }, r.result.ok ? fmt(r.result.estimate, 2) : '—'),
      h('td', { class: 'num' }, r.result.ok ? fmt((r.result.estimate ?? NaN) - (r.knownConcentration ?? NaN), 2) : '—'),
      h('td', null, !r.result.ok ? h('span', { class: 'pill pill-error' }, 'error') : r.result.flags.length ? h('span', { class: 'pill pill-warn', title: r.result.flags.join(' ') }, 'flag') : null)))))) : null;
  return h('div', { class: 'stack' },
    h('p', null, 'Use separately prepared samples with known concentrations to check predictions. These results never change the calibration.'),
    h('div', { class: 'muted small' }, `Checking: ${calName(cal)} (saved ${cal.createdAt.slice(0, 16).replace('T', ' ')})`),
    m ? h('div', { class: 'metrics' },
      h('div', null, h('span', null, 'Samples'), h('strong', null, String(m.n))),
      h('div', null, h('span', null, 'Average error (bias)'), h('strong', null, `${sig(m.bias, 3)}`)),
      h('div', null, h('span', null, 'Mean absolute error'), h('strong', null, `${sig(m.mae, 3)}`)),
      h('div', null, h('span', null, 'RMSE ', tip('Root-mean-square error: typical size of the prediction errors, weighting large errors more.')), h('strong', null, `${sig(m.rmse, 3)}`)),
      h('div', null, h('span', null, 'Mean % error ', tip('Samples with a known value of 0 are left out of the % error, because a percentage of zero is undefined.')), h('strong', null, m.mape === null ? '—' : `${fmt(m.mape, 1)} %`))) : null,
    m ? h('div', { class: 'muted small' }, `Errors in ${b}.${m.nZeroExcluded ? ` ${m.nZeroExcluded} zero-concentration sample(s) left out of the % error.` : ''}`) : null,
    table,
    pairs.length >= 2 ? disclosure('Predicted vs known graph', [calChart({ title: 'Predicted vs known', hideTitle: true, xLabel: `Known (${b})`, yLabel: `Predicted (${b})`,
      points: pairs.map((p) => ({ x: p.known, y: p.predicted, label: `${p.id}: known ${sig(p.known)}, predicted ${sig(p.predicted)}` })), identity: true, pointLabel: 'Check sample', banner: cal.isDemo ? DEMO_TAG : undefined })]) : null,
    disclosure('Add a check sample', [sampleFlow('validation', cal, session)], { open: recs.length === 0, id: 'add-check' }));
}
