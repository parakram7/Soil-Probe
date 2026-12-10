/** Farmer guided test: 1 prepare · 2 add sample · 3 photo + confirm area · 4 result. */
import type { RoiStats } from '../core/types.js';
import { checkFormat } from '../ui/image.js';
import { detectImageFormat } from '../core/fileFormat.js';
import { decideResult, type FarmerDecision } from '../core/farmerResult.js';
import { STATUS_LABEL, type PublishedProfile } from '../core/profile.js';
import { h, put } from '../ui/dom.js';
import { measureBox, newMeasureState, type MeasureLabels, type MeasureState } from '../ui/measureBox.js';
import { num, t } from './i18n.js';
import { PUBLISHED_PROFILES } from './publishedProfiles.js';
import { addResult, type CorrectionRecord } from './store.js';
import { multiBox, newMultiState, type MultiLabels, type MultiState } from '../ui/multiBox.js';
import { assessCorrection, type CorrectionResult } from '../core/cameraCorrection.js';
import { activeCard } from '../ui/cardStore.js';

export interface TestPhoto { id: string; blob: Blob; filename: string; ms: MeasureState; mb: MultiState; confirmed: boolean }
export interface TestState {
  step: 1 | 2 | 3 | 4;
  photos: TestPhoto[];
  decodeError: null | 'heic' | 'other';
  field: string;
  district: string;
  state: string;
  savedId: string | null;
  timerEnd: number | null;
  /** Photograph the strip beside the three-patch reference card. */
  useCard: boolean;
}

export const test: TestState = newTest();
export function newTest(): TestState { return { step: 1, photos: [], decodeError: null, field: '', district: '', state: '', savedId: null, timerEnd: null, useCard: false }; }
export function resetTest(): void { const keep = test.useCard; Object.assign(test, newTest()); test.useCard = keep; }

/** The nitrogen profile the farmer flow uses (first published nitrogen profile). */
export function activeProfile(): PublishedProfile | null {
  return PUBLISHED_PROFILES.find((p) => p.analyte === 'kno3' || p.analyte === 'ammonium') ?? null;
}

export function boxLabels(): MeasureLabels {
  return {
    measured: t('measuredArea'), centre: t('centreBox'), zoom: t('zoomLabel'), meanBlue: t('meanBlue'), meanGreen: t('meanGreen'),
    pixels: t('pixels'), units: t('digitalUnits'), drag: t('measureHelp'), imgAlt: t('photoN', { n: '' }),
    where: () => '',
    fit: t('zoomFit'), autoFound: t('autoFound'), autoNotFound: t('autoNotFound'), autoFind: t('autoFind'),
  };
}

export function multiLabels(): MultiLabels {
  return { names: { strip: t('ccStrip'), dim: t('ccDim'), medium: t('ccMedium'), bright: t('ccBright') }, zoom: t('zoomLabel'), fit: t('zoomFit'),
    reset: t('ccSuggest'), help: t('ccBoxHelp'), imgAlt: t('photoN', { n: '' }), meanBlue: t('meanBlue') };
}

/** Camera correction for one photo (card mode), with the card profile saved on this device. */
export function correctionFor(ph: TestPhoto): CorrectionResult | null {
  const st = ph.mb.stats;
  if (!st.strip || !ph.mb.boxes.strip) return null;
  return assessCorrection({ strip: st.strip, patches: { dim: st.dim, medium: st.medium, bright: st.bright }, boxes: { ...ph.mb.boxes, strip: ph.mb.boxes.strip } }, activeCard());
}

/** One correction summary for the test: the first problem, else the mean of the corrected values. */
export function testCorrection(): CorrectionResult | null {
  const rs = test.photos.map(correctionFor);
  if (!rs.length || rs.some((r) => !r)) return null;
  const list = rs as CorrectionResult[];
  const bad = list.find((r) => r.status === 'retake_clipped') ?? list.find((r) => r.status === 'check_boxes') ?? list.find((r) => r.status === 'outside_range') ?? list.find((r) => r.status === 'no_profile');
  if (bad) return bad;
  const mean = (f: (r: CorrectionResult) => number) => list.reduce((a, r) => a + f(r), 0) / list.length;
  return { ...list[0], correctedBlue: mean((r) => r.correctedBlue!), rawBlue: mean((r) => r.rawBlue), rawGreen: mean((r) => r.rawGreen) };
}

function ccMessage(r: CorrectionResult, id: string): HTMLElement {
  const key = r.status === 'corrected' ? 'ccMsg_corrected' : `ccMsg_${r.reason}`;
  const cls = r.status === 'corrected' ? 'f-ok' : r.status === 'no_profile' || r.status === 'outside_range' ? 'f-flag' : 'f-alert';
  return h('p', { class: `${cls} f-cc-msg`, id, role: r.status === 'corrected' ? undefined : 'status', 'data-read': '1', 'data-status': r.status }, t(key as 'ccMsg_corrected'));
}

let seq = 0;

export function testView(rerender: () => void, go: (r: string) => void): HTMLElement {
  const p = activeProfile();
  const need = Math.max(1, p?.stripsPerEstimate ?? 1);
  const stepTitles = [t('step1Title'), t('step2Title'), t('step3Title'), t('step4Title')];
  const progress = h('ol', { class: 'f-steps', 'aria-label': t('stepOf', { n: test.step }) },
    stepTitles.map((s, i) => h('li', { class: i + 1 === test.step ? 'on' : i + 1 < test.step ? 'done' : '' }, h('span', { class: 'f-step-n' }, String(i + 1)), h('span', { class: 'f-step-t' }, s))));
  const nav = (back: (() => void) | null, next: (() => void) | null, nextLabel = t('next'), nextOn = true) => h('div', { class: 'f-nav' },
    back ? h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-back', onclick: back }, t('back')) : h('span'),
    next ? h('button', { type: 'button', class: 'f-btn f-btn-primary', id: 'f-next', disabled: !nextOn, onclick: next }, nextLabel) : null);
  const goStep = (s: TestState['step']) => { test.step = s; rerender(); window.scrollTo({ top: 0 }); };
  const proposed = p && !p.protocol.approved
    ? h('div', { class: 'f-flag', id: 'f-proposed', 'data-read': '1' }, h('strong', null, t('proposedKit')), ' · ', t('proposedKitNote')) : null;

  let body: HTMLElement;
  if (test.step === 1) {
    body = h('section', { class: 'f-card' },
      h('p', { class: 'f-kicker' }, t('stepOf', { n: 1 })), h('h1', { 'data-read': '1' }, t('step1Title')), proposed,
      h('h2', null, t('kitTitle')),
      h('ul', { class: 'f-kit' }, (['kitStrip', 'kitBox', 'kitTube', 'kitDropper'] as const).map((k) => h('li', null, t(k)))),
      h('ol', { class: 'f-list' }, h('li', { 'data-read': '1' }, t('prep1')), h('li', { 'data-read': '1' }, t('prep2')), h('li', { 'data-read': '1' }, t('prep3'))),
      h('p', { class: 'f-note' }, p?.protocol.extraction ? p.protocol.extraction : t('prepAmountsPending')),
      nav(null, () => goStep(2)));
  } else if (test.step === 2) {
    const rt = p?.protocol.readTimeMin ?? null;
    const timer = rt ? timerBox(rt, rerender) : h('p', { class: 'f-note', id: 'f-no-timer' }, t('readTimeNone'));
    body = h('section', { class: 'f-card' },
      h('p', { class: 'f-kicker' }, t('stepOf', { n: 2 })), h('h1', { 'data-read': '1' }, t('step2Title')), proposed,
      dropIllustration(),
      h('ol', { class: 'f-list' }, h('li', { 'data-read': '1' }, t('add1')), h('li', { 'data-read': '1' }, t('add2'))),
      h('p', { class: 'f-note' }, p?.protocol.dropVolume ? t('dropVolume', { v: p.protocol.dropVolume }) : t('dropVolumePending')),
      timer,
      nav(() => goStep(1), () => goStep(3)));
  } else if (test.step === 3) {
    body = photoStep(need, rerender, goStep, nav);
  } else {
    body = resultStep(p, rerender, go, goStep);
  }
  return h('div', { class: 'f-stack' }, progress, body);
}

function dropIllustration(): HTMLElement {
  const fig = h('figure', { class: 'f-illus' });
  fig.innerHTML = `<svg viewBox="0 0 240 120" aria-hidden="true"><rect x="40" y="40" width="160" height="60" rx="8" fill="#f3efe4" stroke="#d8cfbb"/><circle cx="120" cy="70" r="20" fill="none" stroke="#1f6fd1" stroke-width="2.5" stroke-dasharray="5 4"/><circle cx="120" cy="70" r="6" fill="#5cbcff"/><path d="M120 8c6 10 10 15 10 21a10 10 0 0 1-20 0c0-6 4-11 10-21z" fill="#5cbcff"/><path d="M120 40v14" stroke="#1f6fd1" stroke-width="2" stroke-dasharray="3 3"/></svg>`;
  fig.appendChild(h('figcaption', null, t('illustration')));
  return fig;
}

function timerBox(min: number, rerender: () => void): HTMLElement {
  const out = h('div', { class: 'f-timer', id: 'f-timer' });
  const tick = () => {
    if (!test.timerEnd) { put(out, h('strong', null, t('timerTitle'), ` · ${min} min`), h('button', { type: 'button', class: 'f-btn f-btn-ghost', onclick: () => { test.timerEnd = Date.now() + min * 60000; tick(); } }, t('timerStart'))); return; }
    const left = Math.max(0, test.timerEnd - Date.now());
    if (left === 0) { put(out, h('strong', null, t('timerDone'))); return; }
    const s = Math.ceil(left / 1000);
    put(out, h('strong', null, t('timerTitle')), h('span', { class: 'f-timer-n' }, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`));
    setTimeout(() => { if (out.isConnected) tick(); }, 500);
  };
  tick();
  void rerender;
  return out;
}

type Nav = (back: (() => void) | null, next: (() => void) | null, nextLabel?: string, nextOn?: boolean) => HTMLElement;

function photoStep(need: number, rerender: () => void, goStep: (s: TestState['step']) => void, nav: Nav): HTMLElement {
  const msg = h('div', { id: 'f-photo-msg' });
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const head = new Uint8Array(await f.slice(0, 16).arrayBuffer());
    const fmt = detectImageFormat(head);
    const chk = await checkFormat(f, f.name);
    if (chk.error) { test.decodeError = fmt === 'heic' ? 'heic' : 'other'; rerender(); return; }
    test.decodeError = null;
    test.photos.push({ id: `ph${++seq}`, blob: f, filename: f.name, ms: newMeasureState(), mb: newMultiState(), confirmed: false });
    rerender();
  };
  const mkInput = (capture: boolean, id: string) => {
    const inp = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/*', id, class: 'f-file', ...(capture ? { capture: 'environment' } : {}) });
    inp.addEventListener('change', () => { void onFile(inp.files?.[0]); inp.value = ''; });
    return inp;
  };
  const takeIn = mkInput(true, 'f-take'), chooseIn = mkInput(false, 'f-choose');
  const canAdd = test.photos.length < need;
  const pickers = canAdd ? h('div', { class: 'f-pick' },
    h('label', { class: 'f-btn f-btn-primary f-btn-big', for: 'f-take' }, t('takePhoto'), takeIn),
    h('label', { class: 'f-btn f-btn-ghost f-btn-big', for: 'f-choose' }, t('choosePhoto'), chooseIn)) : null;
  if (test.decodeError) {
    put(msg, h('div', { class: 'f-alert', id: 'f-decode-error', role: 'alert', 'data-read': '1' },
      h('strong', null, t('cause_decode')), h('p', null, test.decodeError === 'heic' ? t('errDecodeHeic') : t('errDecodeOther')),
      h('p', null, test.decodeError === 'heic' ? t('errDecodeHeicFix') : t('errDecodeOtherFix'))));
  }
  const cards = test.photos.map((ph, i) => {
    const confirm = h('div', { class: 'f-confirm' },
      ph.confirmed
        ? h('div', null, h('span', { class: 'f-ok', id: `f-confirmed-${i}` }, '✓ ', t('areaConfirmed')), ' ',
          h('button', { type: 'button', class: 'f-link', onclick: () => { ph.confirmed = false; rerender(); } }, t('changeArea')))
        : h('button', { type: 'button', class: 'f-btn f-btn-primary', id: `f-confirm-${i}`, onclick: () => { if (ph.ms.stats) { ph.confirmed = true; rerender(); } } }, t('confirmArea')),
      h('button', { type: 'button', class: 'f-link f-danger', id: `f-remove-${i}`, onclick: () => { test.photos.splice(i, 1); rerender(); } }, t('removePhoto')));
    if (test.useCard) {
      const live = h('div', { id: `f-cc-live-${i}`, 'aria-live': 'polite' });
      const show = () => { const r = correctionFor(ph); put(live, r ? ccMessage(r, `f-cc-msg-${i}`) : null); };
      const cconfirm = h('div', { class: 'f-confirm' },
        ph.confirmed
          ? h('div', null, h('span', { class: 'f-ok', id: `f-confirmed-${i}` }, '✓ ', t('ccConfirmed')), ' ',
            h('button', { type: 'button', class: 'f-link', onclick: () => { ph.confirmed = false; rerender(); } }, t('changeArea')))
          : h('button', { type: 'button', class: 'f-btn f-btn-primary', id: `f-confirm-${i}`, onclick: () => { if (ph.mb.stats.strip) { ph.confirmed = true; rerender(); } } }, t('ccConfirm')),
        h('button', { type: 'button', class: 'f-link f-danger', id: `f-remove-${i}`, onclick: () => { test.photos.splice(i, 1); rerender(); } }, t('removePhoto')));
      return h('section', { class: 'f-card f-photo' },
        need > 1 ? h('h2', null, t('photoN', { n: i + 1 })) : null,
        multiBox({ blob: ph.blob, key: `farmer:${ph.id}`, filename: ph.filename, state: ph.mb, labels: multiLabels(), idPrefix: `cc${i}`,
          onStats: show,
          onError: () => { test.photos.splice(i, 1); test.decodeError = 'other'; rerender(); },
          extra: h('div', null, live, cconfirm) }));
    }
    return h('section', { class: 'f-card f-photo' },
      need > 1 ? h('h2', null, t('photoN', { n: i + 1 })) : null,
      measureBox({ blob: ph.blob, key: `farmer:${ph.id}`, filename: ph.filename, state: ph.ms, labels: boxLabels(), idPrefix: `tp${i}`, fitWidth: '100%', defaultFraction: 0.25, extra: confirm, autoDetect: true,
        onError: () => { test.photos.splice(i, 1); test.decodeError = 'other'; rerender(); } }));
  });
  const allOk = test.photos.length >= need && test.photos.every((x) => x.confirmed);
  return h('div', { class: 'f-stack' },
    h('section', { class: 'f-card' },
      h('p', { class: 'f-kicker' }, t('stepOf', { n: 3 })), h('h1', { 'data-read': '1' }, t('step3Title')),
      need > 1 ? h('p', { class: 'f-flag', 'data-read': '1' }, t('stripsNeeded', { n: need })) : null,
      cardToggle(rerender),
      test.useCard ? h('p', { class: 'f-flag', id: 'f-cc-instruction', 'data-read': '1' }, t('ccInstruction')) : null,
      test.useCard ? cardGuide() : photoGuide(),
      h('p', { 'data-read': '1' }, t('photoSteps')), test.useCard ? null : h('p', { 'data-read': '1' }, t('photoGuide')), h('p', { class: 'f-note', 'data-read': '1' }, t('photoTips')),
      pickers, msg),
    ...cards,
    test.photos.length && !allOk ? h('p', { class: 'f-note', id: 'f-confirm-first', 'data-read': '1' }, t('confirmFirst')) : null,
    nav(() => goStep(2), () => { test.savedId = null; goStep(4); }, t('next'), allOk));
}

function cardToggle(rerender: () => void): HTMLElement {
  const btn = (on: boolean, label: string, id: string) => h('button', { type: 'button', id, class: `f-seg-b${test.useCard === on ? ' on' : ''}`, 'aria-pressed': String(test.useCard === on),
    onclick: () => { if (test.useCard !== on) { test.useCard = on; for (const ph of test.photos) ph.confirmed = false; rerender(); } } }, label);
  return h('div', { class: 'f-seg f-cc-toggle', role: 'group', 'aria-label': t('ccModeLabel') }, btn(false, t('ccModeStrip'), 'f-card-off'), btn(true, t('ccModeCard'), 'f-card-on'));
}

/** Placement guide: strip on the left, card on the right with Dim, Medium, Bright from top to bottom (matches the suggested boxes). */
function cardGuide(): HTMLElement {
  const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const fig = h('figure', { class: 'f-illus f-guide', id: 'f-cc-guide' });
  fig.innerHTML = `<svg viewBox="0 0 320 200" role="img" aria-label="${esc(t('ccGuideTitle'))}"><rect x="2" y="2" width="316" height="196" rx="12" fill="#0d100e"/>`
    + `<rect x="38" y="52" width="96" height="96" rx="8" fill="#f3efe4" opacity=".9"/><circle cx="86" cy="100" r="30" fill="#5cbcff"/><text x="86" y="170" fill="#fff" font-size="15" text-anchor="middle">${esc(t('ccStrip'))}</text>`
    + `<rect x="178" y="14" width="92" height="172" rx="8" fill="#26302a" stroke="#8aa" stroke-dasharray="4 3"/>`
    + `<rect x="190" y="26" width="68" height="36" rx="4" fill="#1d4f7a"/><text x="224" y="49" fill="#fff" font-size="13" text-anchor="middle">${esc(t('ccDim'))}</text>`
    + `<rect x="190" y="82" width="68" height="36" rx="4" fill="#2f86cf"/><text x="224" y="105" fill="#fff" font-size="13" text-anchor="middle">${esc(t('ccMedium'))}</text>`
    + `<rect x="190" y="138" width="68" height="36" rx="4" fill="#7cc8ff"/><text x="224" y="161" fill="#0d100e" font-size="13" text-anchor="middle">${esc(t('ccBright'))}</text></svg>`;
  fig.appendChild(h('figcaption', null, `${t('ccGuideTitle')} · ${t('illustration')}`));
  return fig;
}

function photoGuide(): HTMLElement {
  const fig = h('figure', { class: 'f-illus f-guide' });
  fig.innerHTML = `<svg viewBox="0 0 240 150" aria-hidden="true"><rect x="70" y="5" width="100" height="140" rx="14" fill="#1f3d2b"/><rect x="76" y="18" width="88" height="114" rx="6" fill="#0d100e"/><circle cx="120" cy="75" r="30" fill="#2a8fe0" opacity=".35"/><circle cx="120" cy="75" r="14" fill="#5cbcff"/><circle cx="120" cy="75" r="36" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="6 5"/></svg>`;
  fig.appendChild(h('figcaption', null, t('illustration')));
  return fig;
}

/** Share the colour result as plain text (WhatsApp etc.), or copy it if sharing is not available. Only on tap. */
function shareButton(d: FarmerDecision, units: string): HTMLElement {
  const stateText = { ready: t('stateReady'), retake: t('stateRetake'), outside: t('stateOutside'), checking: t('stateChecking'), no_profile: t('stateNoProfile') }[d.state];
  const msg = h('span', { class: 'f-small', id: 'f-share-msg' });
  void units;
  return h('div', { class: 'f-row' }, h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-share', onclick: async () => {
    const text = t('shareText', { date: new Date().toISOString().slice(0, 10), state: stateText, b: num(d.meanBlue ?? NaN, 1), g: num(d.meanGreen ?? NaN, 1), field: test.field.trim() || '—' });
    try { if (navigator.share) { await navigator.share({ text }); return; } } catch { /* cancelled or unavailable */ }
    try { await navigator.clipboard.writeText(text); msg.textContent = t('shared'); } catch { msg.textContent = text; }
  } }, t('share')), msg);
}

/** What is saved with a result: status, card, raw strip and patch values, corrected blue, message. */
export function correctionRecord(cc: CorrectionResult | null): CorrectionRecord {
  if (!test.useCard || !cc) return { status: 'uncorrected', cardId: null, rawBlue: null, rawGreen: null, patchBlue: null, correctedBlue: null, message: null };
  return { status: cc.status, cardId: cc.cardId, rawBlue: cc.rawBlue, rawGreen: cc.rawGreen, patchBlue: cc.patchBlue, correctedBlue: cc.correctedBlue, message: cc.status === 'corrected' ? null : cc.reason };
}

export function decideFor(p: PublishedProfile | null): FarmerDecision {
  const stats = test.photos.map((x) => (test.useCard ? x.mb.stats.strip : x.ms.stats)).filter(Boolean) as RoiStats[];
  return decideResult(stats, p);
}

function resultStep(p: PublishedProfile | null, rerender: () => void, go: (r: string) => void, goStep: (s: TestState['step']) => void): HTMLElement {
  const d = decideFor(p);
  const headline = { ready: t('stateReady'), retake: t('stateRetake'), outside: t('stateOutside'), checking: t('stateChecking'), no_profile: t('stateNoProfile') }[d.state];
  const units = p?.units ?? '';
  const body = d.state === 'ready' ? t('readyBody')
    : d.state === 'outside' ? t(d.side === 'below' ? 'outsideBelow' : 'outsideAbove', { min: p!.fitMin, max: p!.fitMax, units })
    : d.state === 'checking' ? t('checkingBody') : d.state === 'no_profile' ? t('noProfileBody') : '';
  const valueBlock = d.state === 'ready' && d.value !== null
    ? h('div', { class: 'f-big', id: 'f-value', 'data-read': '1' }, num(d.value, 1), h('span', { class: 'f-unit' }, ` ${units}`)) : null;
  const cc = test.useCard ? testCorrection() : null;
  const blueLab = test.useCard ? t('ccRawBlue') : t('meanBlue'), greenLab = test.useCard ? t('ccRawGreen') : t('meanGreen');
  const colours = d.meanBlue !== null ? h('div', { class: 'f-colours', id: 'f-colours', 'data-read': '1', 'data-say': `${blueLab} ${num(d.meanBlue, 0)}, ${greenLab} ${num(d.meanGreen ?? NaN, 0)}` },
    h('div', null, h('div', { class: 'f-lab' }, blueLab), h('div', { class: 'f-num', id: 'f-mean-blue' }, num(d.meanBlue, 1)), h('div', { class: 'f-small' }, t('digitalUnits'))),
    h('div', null, h('div', { class: 'f-lab' }, greenLab), h('div', { class: 'f-num', id: 'f-mean-green' }, num(d.meanGreen ?? NaN, 1)), h('div', { class: 'f-small' }, t('digitalUnits')))) : null;
  const corrected = cc && cc.status === 'corrected' && cc.correctedBlue !== null;
  const ccBlock = d.meanBlue === null || d.state === 'retake' ? null : !test.useCard
    ? h('p', { class: 'f-small f-uncorrected', id: 'f-uncorrected' }, h('span', { class: 'f-tag' }, t('ccUncorrected')), ' ', t('ccUncorrectedNote'))
    : h('div', { class: 'f-cc', id: 'f-cc' },
      corrected ? h('div', { class: 'f-cc-val', 'data-read': '1', 'data-say': `${t('ccCorrectedBlue')} ${num(cc!.correctedBlue!, 0)}` },
        h('div', { class: 'f-lab' }, t('ccCorrectedBlue')), h('div', { class: 'f-num', id: 'f-corrected-blue' }, num(cc!.correctedBlue!, 1)), h('div', { class: 'f-small' }, t('ccCorrectedNote')))
        : h('p', { class: 'f-small', id: 'f-uncorrected' }, h('span', { class: 'f-tag' }, t('ccUncorrected'))),
      cc ? ccMessage(cc, 'f-cc-msg') : null,
      cc && cc.status === 'check_boxes' ? h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-cc-check', onclick: () => { for (const ph of test.photos) ph.confirmed = false; goStep(3); } }, t('ccCheckBoxes')) : null,
      cc?.cardId ? h('p', { class: 'f-small' }, `${t('ccCardId')}: ${cc.cardId}`) : null);
  const cause = d.cause ? h('div', { class: 'f-alert', id: 'f-cause', 'data-read': '1' }, h('strong', null, t('causeTitle')), h('p', null, t(`cause_${d.cause}` as 'cause_area')),
    ...d.issues.map((k) => h('p', null, t(`issue_${k}` as 'issue_too_dark')))) : null;
  const next = d.state === 'retake' || cc?.status === 'retake_clipped'
    ? h('button', { type: 'button', class: 'f-btn f-btn-primary f-btn-big', id: 'f-retake', onclick: () => { test.photos = []; goStep(3); } }, t('nextRetake'))
    : h('button', { type: 'button', class: 'f-btn f-btn-primary f-btn-big', id: 'f-plan-from-result', onclick: () => go('plan') }, t('nextPlan'));
  const tech = h('details', { class: 'f-details', id: 'f-tech' }, h('summary', null, t('techDetails')),
    h('table', { class: 'f-kv' }, h('tbody', null,
      h('tr', null, h('th', null, t('techProfile')), h('td', null, p?.name ?? '—')),
      h('tr', null, h('th', null, t('techVersion')), h('td', null, p?.version ?? '—')),
      h('tr', null, h('th', null, t('techStatus')), h('td', null, p ? STATUS_LABEL[p.status] : '—')),
      h('tr', null, h('th', null, t('techChannel')), h('td', null, p?.channel ?? '—')),
      h('tr', null, h('th', null, t('techRange')), h('td', null, p ? `${p.fitMin}–${p.fitMax} ${units}` : '—')),
      h('tr', null, h('th', null, t('techStrips')), h('td', null, String(test.photos.length))),
      h('tr', null, h('th', null, t('pixels')), h('td', null, String(d.pixels))))));
  const canSave = d.state !== 'retake';
  const fld = (key: 'field' | 'district' | 'state', label: string) => {
    const inp = h('input', { type: 'text', id: `f-${key}`, value: test[key], autocomplete: 'off' });
    inp.addEventListener('input', () => { test[key] = inp.value; });
    return h('label', { class: 'f-field' }, h('span', null, label), inp);
  };
  const save = canSave ? h('section', { class: 'f-card' },
    fld('field', t('fieldName')), fld('district', t('district')), fld('state', t('stateName')),
    h('p', { class: 'f-note' }, t('locationNote')),
    test.savedId ? h('p', { class: 'f-ok', id: 'f-saved' }, '✓ ', t('saved'))
      : h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-save', onclick: () => {
        const id = `r${Date.now()}`;
        addResult({ id, date: new Date().toISOString(), field: test.field.trim(), district: test.district.trim(), state: test.state.trim(), status: d.state,
          value: d.state === 'ready' ? d.value : null, units, profileId: p?.id ?? '', profileVersion: p?.version ?? '', meanBlue: d.meanBlue, meanGreen: d.meanGreen, strips: test.photos.length,
          correction: correctionRecord(cc) });
        test.savedId = id; rerender();
      } }, t('saveResult'))) : null;
  return h('div', { class: 'f-stack' },
    h('section', { class: `f-card f-result f-state-${d.state}`, id: 'f-result' },
      h('p', { class: 'f-kicker' }, t('stepOf', { n: 4 })),
      h('h1', { id: 'f-headline', 'data-read': '1' }, headline),
      body ? h('p', { 'data-read': '1' }, body) : null,
      valueBlock, colours, ccBlock, cause,
      d.state !== 'retake' ? h('p', { class: 'f-note', id: 'f-no-dose', 'data-read': '1' }, t('stripNoDose')) : null,
      h('h2', { 'data-read': '1', 'data-say': `${t('nextAction')}: ${next.textContent}` }, t('nextAction')), next,
      d.meanBlue !== null ? shareButton(d, units) : null,
      tech),
    save,
    h('div', { class: 'f-nav' }, h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-restart', onclick: () => { resetTest(); rerender(); } }, t('restart'))));
}
