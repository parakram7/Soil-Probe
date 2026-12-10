import type { Roi, RoiStats } from '../core/types.js';
import { computeRotatedRoiStats, type RotatedRoi } from '../core/pixels.js';
import { decodeImage, type DecodedImage } from './image.js';
import { detectGlowRoi } from '../core/autoDetect.js';
import { fmt, h, notice, put } from './dom.js';

/**
 * Photo with a movable, resizable measurement box and live Mean blue / Mean green / Pixels.
 *
 * Measurement always uses the full-resolution pixels decoded from the original file bytes
 * (decodeImage → computeRotatedRoiStats, which at 0° selects exactly the computeRoiStats pixels).
 * The <img> is display only: zoom is CSS width and an optional tilt is a CSS rotation, so the chit
 * can look straight. The box and its label are DOM overlays and never touch the measured pixels.
 * The box lives in the straightened on-screen frame (original-pixel units) and is turned back by
 * the same tilt before measuring, so every reading maps to native pixels.
 */

export type Zoom = 'fit' | 1 | 2 | 3;
export interface MeasureState { box: Roi | null; zoom: Zoom; stats: RoiStats | null; roi: RotatedRoi | null; auto?: 'found' | 'none' }
export function newMeasureState(): MeasureState { return { box: null, zoom: 'fit', stats: null, roi: null }; }

export interface MeasureLabels {
  measured: string;
  centre: string;
  zoom: string;
  meanBlue: string;
  meanGreen: string;
  pixels: string;
  units: string;
  drag: string;
  imgAlt: string;
  where: (r: RotatedRoi, d: DecodedImage) => string;
  fit?: string;
  /** Messages for automatic placement (used when autoDetect is on). */
  autoFound?: string;
  autoNotFound?: string;
  autoFind?: string;
}

export interface MeasureOptions {
  blob: Blob;
  key: string;
  filename: string;
  tiltDeg?: number;
  state: MeasureState;
  labels: MeasureLabels;
  /** Element id prefix ('ex' gives #ex-box, #ex-blue …). */
  idPrefix?: string;
  fitWidth?: string;
  defaultFraction?: number;
  onStats?: (stats: RoiStats, roi: RotatedRoi) => void;
  onError?: (e: Error) => void;
  /** Extra nodes shown under the readings (e.g. a confirm button). */
  extra?: HTMLElement | null;
  /** Place the box on the blue-glowing paper automatically when the photo opens (no tilt). */
  autoDetect?: boolean;
}

const urls = new Map<string, string>();

function centreBox(w: number, hgt: number, f: number): Roi {
  const bw = Math.round(w * f), bh = Math.round(hgt * f);
  return { x: Math.round((w - bw) / 2), y: Math.round((hgt - bh) / 2), w: bw, h: bh };
}

export function measureBox(o: MeasureOptions): HTMLElement {
  const P = o.idPrefix ?? 'ex';
  const TILT = o.tiltDeg ?? 0;
  const st = o.state;
  const L = o.labels;
  let url = urls.get(o.key);
  if (!url) { url = URL.createObjectURL(o.blob); urls.set(o.key, url); }
  let decoded: DecodedImage | null = null;

  const img = h('img', { class: 'ex-img', id: `${P}-img`, src: url, alt: L.imgAlt, draggable: 'false' });
  const box = h('div', { class: 'ex-box', id: `${P}-box`, role: 'slider', 'aria-label': L.measured, tabindex: '0' },
    h('span', { class: 'ex-box-label' }, L.measured),
    h('span', { class: 'ex-handle', id: `${P}-handle`, 'aria-label': 'Resize' }));
  const stage = h('div', { class: 'ex-stage', id: `${P}-stage` }, img, box);
  const scroller = h('div', { class: `ex-scroll${st.zoom === 'fit' ? ' ex-fit' : ''}` }, stage);
  const out = {
    blue: h('div', { class: 'ex-val', id: `${P}-blue` }, '—'),
    green: h('div', { class: 'ex-val', id: `${P}-green` }, '—'),
    px: h('div', { class: 'ex-val', id: `${P}-px` }, '—'),
  };
  const where = h('div', { class: 'muted small', id: `${P}-where` });
  const msg = h('div');
  const autoNote = h('div', { class: 'auto-note', id: `${P}-auto`, 'data-read': '1' });
  // The note follows the stored result, so it survives a re-draw (e.g. switching language).
  const showAuto = () => put(autoNote, !st.auto ? null : st.auto === 'found' ? h('span', { class: 'pill pill-ok' }, L.autoFound ?? 'Glowing paper found automatically.') : h('span', { class: 'pill pill-warn' }, L.autoNotFound ?? 'Could not find the glowing paper. Drag the box onto it.'));
  showAuto();
  const autoBox = () => {
    if (!decoded || TILT) return null;
    const f = detectGlowRoi(decoded.data, decoded.width, decoded.height);
    st.auto = f ? 'found' : 'none'; showAuto();
    return f ? f.roi : null;
  };
  // Readings are read aloud as a short phrase (data-say), e.g. "Mean blue 238".
  const rb = h('div', { class: 'ex-reading', 'data-read': '1' }, h('div', { class: 'ex-lab' }, L.meanBlue), out.blue, h('div', { class: 'muted small' }, L.units));
  const rg = h('div', { class: 'ex-reading', 'data-read': '1' }, h('div', { class: 'ex-lab' }, L.meanGreen), out.green, h('div', { class: 'muted small' }, L.units));

  const zoomBtn = (z: Zoom, label: string) => h('button', { type: 'button', id: `${P}-zoom-${z}`, class: `seg${st.zoom === z ? ' seg-on' : ''}`, onclick: () => {
    st.zoom = z;
    for (const el of zoomRow.querySelectorAll('.seg')) el.classList.toggle('seg-on', el.id === `${P}-zoom-${z}`);
    scroller.classList.toggle('ex-fit', z === 'fit');
    layout();
  } }, label);
  const zoomRow = h('div', { class: 'segmented', role: 'group', 'aria-label': L.zoom },
    zoomBtn('fit', L.fit ?? 'Fit'), zoomBtn(1, '1×'), zoomBtn(2, '2×'), zoomBtn(3, '3×'));

  const scale = () => (decoded ? stage.getBoundingClientRect().width / decoded.width : 1);
  function layout() {
    if (!decoded) return;
    if (st.zoom === 'fit') { stage.style.width = o.fitWidth ?? '82%'; img.style.width = '100%'; } else { stage.style.width = ''; img.style.width = `${decoded.width * st.zoom}px`; }
    img.style.transform = TILT ? `rotate(${-TILT}deg)` : '';
    placeBox();
  }
  function placeBox() {
    if (!decoded || !st.box) return;
    const s = scale();
    box.style.left = `${st.box.x * s}px`; box.style.top = `${st.box.y * s}px`;
    box.style.width = `${st.box.w * s}px`; box.style.height = `${st.box.h * s}px`;
  }
  function toOriginal(b: Roi): RotatedRoi {
    const W = decoded!.width, H = decoded!.height;
    const t = (TILT * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
    const dx = b.x + b.w / 2 - W / 2, dy = b.y + b.h / 2 - H / 2;
    return { cx: W / 2 + dx * c - dy * sn, cy: H / 2 + dx * sn + dy * c, w: b.w, h: b.h, angleDeg: TILT };
  }
  function measure() {
    if (!decoded || !st.box) return;
    const r = toOriginal(st.box);
    const s: RoiStats = computeRotatedRoiStats(decoded.data, decoded.width, decoded.height, r);
    st.stats = s; st.roi = r;
    out.blue.textContent = fmt(s.meanB, 1);
    out.green.textContent = fmt(s.meanG, 1);
    out.px.textContent = s.pixelCount.toLocaleString('en-US');
    where.textContent = L.where(r, decoded);
    where.hidden = !where.textContent;
    rb.dataset.say = `${L.meanBlue} ${fmt(s.meanB, 0)}`; rg.dataset.say = `${L.meanGreen} ${fmt(s.meanG, 0)}`;
    box.dataset.roi = [r.cx, r.cy, r.w, r.h, r.angleDeg].map((v) => +v.toFixed(4)).join(',');
    o.onStats?.(s, r);
  }
  const setBox = (b: Roi) => {
    if (!decoded) return;
    const W = decoded.width, H = decoded.height;
    const w = Math.max(4, Math.min(W, Math.round(b.w))), hh = Math.max(4, Math.min(H, Math.round(b.h)));
    st.box = { x: Math.max(-w / 2, Math.min(W - w / 2, Math.round(b.x))), y: Math.max(-hh / 2, Math.min(H - hh / 2, Math.round(b.y))), w, h: hh };
    placeBox(); measure();
  };

  let drag: { mode: 'move' | 'resize'; sx: number; sy: number; start: Roi } | null = null;
  box.addEventListener('pointerdown', (e) => {
    if (!st.box) return;
    drag = { mode: (e.target as HTMLElement).classList.contains('ex-handle') ? 'resize' : 'move', sx: e.clientX, sy: e.clientY, start: { ...st.box } };
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag || !decoded) return;
    const s = scale();
    const dx = (e.clientX - drag.sx) / s, dy = (e.clientY - drag.sy) / s;
    const b = drag.start;
    if (drag.mode === 'move') setBox({ ...b, x: b.x + dx, y: b.y + dy });
    else setBox({ ...b, w: b.w + dx, h: b.h + dy });
  });
  const end = () => { drag = null; };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('keydown', (e) => {
    if (!st.box) return;
    const step = e.shiftKey ? 10 : 1;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = d[e.key];
    if (!m) return;
    e.preventDefault();
    setBox({ ...st.box, x: st.box.x + m[0], y: st.box.y + m[1] });
  });
  new ResizeObserver(() => placeBox()).observe(stage);

  decodeImage(o.key, o.blob, o.filename).then((d) => {
    decoded = d;
    if (!st.box) st.box = (o.autoDetect ? autoBox() : null) ?? centreBox(d.width, d.height, o.defaultFraction ?? 0.4);
    const ready = () => { layout(); measure(); };
    if (img.complete && img.naturalWidth) ready(); else img.addEventListener('load', ready, { once: true });
  }).catch((e) => { put(msg, notice('error', (e as Error).message)); o.onError?.(e as Error); });

  const reset = o.autoDetect
    ? h('button', { type: 'button', class: 'btn btn-small btn-secondary', id: `${P}-reset`, onclick: () => { if (decoded) setBox(autoBox() ?? centreBox(decoded.width, decoded.height, o.defaultFraction ?? 0.4)); } }, L.autoFind ?? 'Find automatically')
    : h('button', { type: 'button', class: 'btn btn-small btn-secondary', id: `${P}-reset`, onclick: () => { if (decoded) setBox(centreBox(decoded.width, decoded.height, o.defaultFraction ?? 0.4)); } }, L.centre);

  return h('div', { class: 'ex-grid' },
    h('div', { class: 'stack-sm' },
      msg,
      o.autoDetect ? autoNote : null,
      h('div', { class: 'row-between' }, zoomRow, reset),
      scroller,
      h('p', { class: 'muted small', 'data-read': '1' }, L.drag)),
    h('div', { class: 'ex-readings' },
      rb, rg,
      h('div', { class: 'ex-reading' }, h('div', { class: 'ex-lab' }, L.pixels), out.px),
      where,
      o.extra ?? null));
}

/** Blob of base64 bytes (exact bytes, no re-encoding). */
export function base64Blob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
