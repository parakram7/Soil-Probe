/** Lab Studio · Camera Correction: reference-card profiles (saved locally) and full numeric diagnostics for a photo. */
import { assessCorrection, CC_LIMITS, validateRef, type CardProfile, type Triple } from '../core/cameraCorrection.js';
import { fmt, h, notice, put } from './dom.js';
import { activeCard, deleteCard, loadCards, saveCard } from './cardStore.js';
import { BOX_KEYS, multiBox, newMultiState, type MultiState } from './multiBox.js';
import { checkFormat } from './image.js';

const lab = { blob: null as Blob | null, name: '', key: '', mb: newMultiState(), cardId: '' as string, seq: 0, msg: '' };

const NAMES = { strip: 'Strip', dim: 'Dim', medium: 'Medium', bright: 'Bright' };
const REASON: Record<string, string> = {
  patch_missing: 'A patch box has too few pixels or sits on the dark background (patch missing).',
  boxes_overlap: 'Two or more boxes overlap.',
  patch_order: 'Patch readings are not in order (Dim < Medium < Bright).',
  patch_close: `Adjacent patch readings differ by less than ${CC_LIMITS.minPatchGap} digital units.`,
  patch_clipped: `A patch has more than ${CC_LIMITS.maxPatchClippedPct}% of pixels at blue = 255 (washed out): retake.`,
  strip_below: 'Strip raw blue is below the photographed Dim patch: no extrapolation.',
  strip_above: 'Strip raw blue is above the photographed Bright patch: no extrapolation.',
  no_profile: 'No calibrated card profile: raw readings only. Correction needs a calibrated card.',
};

export function cameraLabView(rerender: () => void): HTMLElement {
  return h('div', { class: 'stack', id: 'cc-lab' },
    h('div', { class: 'page-head' }, h('h1', null, 'Camera correction'),
      h('p', { class: 'lede' }, 'A reference card with three fluorescent patches (Dim, Medium, Bright) is photographed beside the strip. The strip’s raw blue is mapped onto the card’s laboratory scale by piecewise linear interpolation between the photographed patches. Blue channel only; no extrapolation.')),
    notice('warn', 'Corrected blue is a brightness on the card scale (digital units). It is not passed to the KNO₃ equation, which was fitted to uncorrected readings. A concentration from corrected blue needs a calibration built or verified on the corrected scale. It is also kept separate from fertiliser advice.'),
    profileCard(rerender),
    photoCard(rerender),
    h('section', { class: 'card' }, h('h2', null, 'Provisional quality thresholds'),
      h('p', { class: 'muted small' }, 'Engineering choices for this first version, not validated limits. Revisit them with photos of the physical card.'),
      h('ul', null,
        h('li', null, `Each box is sampled on its inner ${Math.round(CC_LIMITS.innerFraction * 100)}% (width and height), leaving out the border.`),
        h('li', null, `Patch missing: fewer than ${CC_LIMITS.minPatchPixels} pixels sampled, or mean blue below ${CC_LIMITS.minPatchBlue}.`),
        h('li', null, `Washed out: more than ${CC_LIMITS.maxPatchClippedPct}% of a patch’s pixels at blue = 255.`),
        h('li', null, `Too close: adjacent photographed patches less than ${CC_LIMITS.minPatchGap} digital units apart. Laboratory values at least ${CC_LIMITS.minRefGap} apart.`),
        h('li', null, 'Strip outside the photographed Dim–Bright span: no corrected value.'))));
}

function profileCard(rerender: () => void): HTMLElement {
  const cards = loadCards();
  const inp = (id: string, label: string, type = 'number') => {
    const i = h('input', { type, id, step: 'any', min: type === 'number' ? '0' : undefined, max: type === 'number' ? '255' : undefined });
    return { i, el: h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), i) };
  };
  const id = inp('cc-card-id', 'Card ID', 'text'), d = inp('cc-ref-dim', 'Dim · lab blue'), m = inp('cc-ref-medium', 'Medium · lab blue'), b = inp('cc-ref-bright', 'Bright · lab blue');
  const notes = inp('cc-card-notes', 'How measured (instrument, date)', 'text');
  const msg = h('div', { id: 'cc-card-msg' });
  if (lab.msg) put(msg, notice('ok', lab.msg));
  const save = h('button', { type: 'button', class: 'btn btn-primary', id: 'cc-card-save', onclick: () => {
    const ref = [d.i, m.i, b.i].map((x) => (x.value.trim() === '' ? NaN : Number(x.value)));
    const errs = validateRef(ref, id.i.value);
    if (errs.length) { lab.msg = ''; put(msg, notice('error', errs.join(' '))); return; }
    const c: CardProfile = { id: id.i.value.trim(), ref: ref as Triple, source: 'measured', notes: notes.i.value.trim(), createdAt: new Date().toISOString() };
    if (!saveCard(c)) { put(msg, notice('error', 'Could not save: this browser blocks local storage.')); return; }
    lab.msg = `Saved card ${c.id}. It is now the card the farmer app uses on this device.`; lab.cardId = c.id; rerender();
  } }, 'Validate and save');
  return h('section', { class: 'card' }, h('h2', null, 'Card profiles'),
    h('p', { class: 'muted small' }, 'Enter the laboratory blue value measured for each patch of one physical card. Values must increase Dim < Medium < Bright. Saved on this device only. The farmer app uses the most recently saved card; farmers never type these values.'),
    h('div', { class: 'cc-form' }, id.el, d.el, m.el, b.el), notes.el, h('div', null, save), msg,
    cards.length === 0
      ? h('p', { class: 'muted', id: 'cc-no-cards' }, 'No measured card profiles yet. Real photos show raw readings only until one is saved.')
      : h('table', { class: 'cc-diag', id: 'cc-card-list' }, h('thead', null, h('tr', null, h('th', null, 'Card ID'), h('th', null, 'Dim'), h('th', null, 'Medium'), h('th', null, 'Bright'), h('th', null, 'Saved'), h('th', null, ''))),
        h('tbody', null, cards.map((c, i) => h('tr', null, h('td', null, c.id, i === 0 ? h('span', { class: 'pill pill-ok' }, ' in use') : null), ...c.ref.map((v) => h('td', null, String(v))),
          h('td', null, c.createdAt.slice(0, 10)), h('td', null, h('button', { type: 'button', class: 'btn btn-small btn-secondary', onclick: () => { if (confirm(`Delete card ${c.id}?`)) { deleteCard(c.id); lab.msg = ''; rerender(); } } }, 'Delete')))))));
}

function photoCard(rerender: () => void): HTMLElement {
  const file = h('input', { type: 'file', id: 'cc-lab-file', accept: 'image/jpeg,image/png,.jpg,.jpeg,.png' });
  const err = h('div');
  file.addEventListener('change', async () => {
    const f = file.files?.[0]; if (!f) return;
    const chk = await checkFormat(f, f.name);
    if (chk.error) { put(err, notice('error', chk.error)); return; }
    lab.blob = f; lab.name = f.name; lab.key = `cclab:${++lab.seq}`; lab.mb = newMultiState(); rerender();
  });
  const cards = loadCards();
  const pick = h('select', { id: 'cc-lab-card' }, h('option', { value: '' }, 'No card profile (raw readings only)'), cards.map((c) => h('option', { value: c.id, selected: (lab.cardId || activeCard()?.id) === c.id ? true : undefined }, c.id)));
  pick.addEventListener('change', () => { lab.cardId = pick.value || '-'; diag(); });
  const diagEl = h('div', { id: 'cc-lab-diag' });
  const card = (): CardProfile | null => { const want = lab.cardId === '-' ? '' : (lab.cardId || activeCard()?.id || ''); return cards.find((c) => c.id === want) ?? null; };
  const diag = () => put(diagEl, diagnostics(lab.mb, card()));
  return h('section', { class: 'card' }, h('h2', null, 'Check a photo'),
    h('p', { class: 'muted small' }, 'Upload a photo of the strip with the card. Move the four boxes; all readings come from the original decoded pixels.'),
    h('label', { class: 'btn btn-secondary' }, 'Upload photo', file), err,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Card profile'), pick),
    lab.blob ? multiBox({ blob: lab.blob, key: lab.key, filename: lab.name, state: lab.mb, idPrefix: 'cclab', showValues: true, onStats: diag,
      labels: { names: NAMES, zoom: 'Zoom', fit: 'Fit', reset: 'Suggest boxes', help: 'Drag a box to move it, the corner to resize. The dashed inner area is what is sampled.', imgAlt: lab.name, meanBlue: 'mean blue' } }) : null,
    diagEl);
}

function diagnostics(mb: MultiState, card: CardProfile | null): HTMLElement | null {
  const s = mb.stats;
  if (!s.strip || !mb.boxes.strip) return null;
  const r = assessCorrection({ strip: s.strip, patches: { dim: s.dim, medium: s.medium, bright: s.bright }, boxes: { ...mb.boxes, strip: mb.boxes.strip } }, card);
  const row = (k: keyof typeof NAMES) => { const x = s[k]; return h('tr', null, h('th', null, NAMES[k]), h('td', null, fmt(x?.meanB, 2)), h('td', null, fmt(x?.meanG, 2)), h('td', null, fmt(x?.clippedBluePct, 2)), h('td', null, String(x?.pixelCount ?? 0))); };
  const pb = r.patchBlue;
  const gaps = pb[0] !== null && pb[1] !== null && pb[2] !== null ? `${fmt(pb[1] - pb[0], 2)} / ${fmt(pb[2] - pb[1], 2)}` : '—';
  return h('div', { class: 'stack-sm' },
    h('table', { class: 'cc-diag' }, h('thead', null, h('tr', null, h('th', null, 'Box'), h('th', null, 'Raw blue'), h('th', null, 'Raw green'), h('th', null, 'Blue = 255 (%)'), h('th', null, 'Pixels sampled'))),
      h('tbody', null, BOX_KEYS.map(row))),
    h('table', { class: 'cc-diag' }, h('tbody', null,
      h('tr', null, h('th', null, 'Patch gaps (Medium−Dim / Bright−Medium)'), h('td', null, gaps)),
      h('tr', null, h('th', null, 'Card profile'), h('td', null, card ? `${card.id} · lab ${card.ref.join(' / ')}` : 'none')),
      h('tr', null, h('th', null, 'Status'), h('td', { id: 'cc-lab-status' }, r.status)),
      h('tr', null, h('th', null, 'Corrected blue'), h('td', { id: 'cc-lab-corrected' }, r.correctedBlue !== null ? `${fmt(r.correctedBlue, 2)} (${r.segment})` : '—')))),
    r.reasons.length ? h('ul', { id: 'cc-lab-reasons' }, r.reasons.map((x) => h('li', null, REASON[x] ?? x))) : null,
    !card ? notice('warn', 'Correction needs a calibrated card. Save the card’s measured values above, then choose it here.') : null);
}
