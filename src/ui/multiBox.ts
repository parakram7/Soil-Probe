import type { Roi, RoiStats } from '../core/types.js';
import { computeRoiStats } from '../core/pixels.js';
import { innerRoi, layoutBoxes, type PatchName } from '../core/cameraCorrection.js';
import { detectGlowRoi } from '../core/autoDetect.js';
import { decodeImage, type DecodedImage } from './image.js';
import { h, notice, put } from './dom.js';
import type { Zoom } from './measureBox.js';

/**
 * One photo, four movable boxes: Strip, Dim, Medium, Bright (reference card).
 * All four are measured from the same full-resolution pixels decoded from the original file;
 * the <img> is display only, so zoom or screen size never changes a reading. Each box is sampled
 * on its inner part (innerRoi) so the box border and patch edges are left out.
 */
export type BoxKey = 'strip' | PatchName;
export const BOX_KEYS: BoxKey[] = ['strip', 'dim', 'medium', 'bright'];

export interface MultiState {
  boxes: Record<BoxKey, Roi | null>;
  stats: Record<BoxKey, RoiStats | null>;
  zoom: Zoom;
  /** 'found' when the strip box was placed on the glowing paper automatically. */
  auto?: 'found' | 'layout';
}
export function newMultiState(): MultiState {
  return { boxes: { strip: null, dim: null, medium: null, bright: null }, stats: { strip: null, dim: null, medium: null, bright: null }, zoom: 'fit' };
}

export interface MultiLabels {
  names: Record<BoxKey, string>;
  zoom: string;
  fit: string;
  reset: string;
  help: string;
  imgAlt: string;
  meanBlue: string;
}

export interface MultiOptions {
  blob: Blob;
  key: string;
  filename: string;
  state: MultiState;
  labels: MultiLabels;
  idPrefix: string;
  /** Called after every measurement (all four boxes measured). */
  onStats?: (st: MultiState) => void;
  onError?: (e: Error) => void;
  /** Extra nodes under the photo (status message, confirm button). */
  extra?: HTMLElement | null;
  /** Show per-box blue values next to the photo (Lab Studio). */
  showValues?: boolean;
}

const urls = new Map<string, string>();

/** Suggested boxes from the placement guide; the strip goes on the glowing paper if it is found on the left. */
export function suggestBoxes(d: { data: ArrayLike<number>; width: number; height: number }): { boxes: Record<BoxKey, Roi>; auto: 'found' | 'layout' } {
  const L = layoutBoxes(d.width, d.height);
  const f = detectGlowRoi(d.data, d.width, d.height);
  if (f && f.roi.x + f.roi.w / 2 < d.width * 0.5) return { boxes: { ...L, strip: f.roi }, auto: 'found' };
  return { boxes: L, auto: 'layout' };
}

export function measureAll(d: { data: ArrayLike<number>; width: number; height: number }, st: MultiState): void {
  for (const k of BOX_KEYS) {
    const b = st.boxes[k];
    st.stats[k] = b ? computeRoiStats(d.data, d.width, d.height, innerRoi(b)) : null;
  }
}

export function multiBox(o: MultiOptions): HTMLElement {
  const P = o.idPrefix, st = o.state, L = o.labels;
  let url = urls.get(o.key);
  if (!url) { url = URL.createObjectURL(o.blob); urls.set(o.key, url); }
  let decoded: DecodedImage | null = null;
  const img = h('img', { class: 'ex-img', id: `${P}-img`, src: url, alt: L.imgAlt, draggable: 'false' });
  const els = {} as Record<BoxKey, HTMLElement>;
  const vals = {} as Record<BoxKey, HTMLElement>;
  for (const k of BOX_KEYS) {
    els[k] = h('div', { class: `ex-box mb-box mb-${k}`, id: `${P}-box-${k}`, role: 'slider', 'aria-label': L.names[k], tabindex: '0' },
      h('span', { class: 'ex-box-label' }, L.names[k]), h('span', { class: 'mb-inner' }), h('span', { class: 'ex-handle', id: `${P}-handle-${k}`, 'aria-label': 'Resize' }));
    vals[k] = h('span', { class: 'mb-val', id: `${P}-val-${k}` }, '—');
  }
  const stage = h('div', { class: 'ex-stage', id: `${P}-stage` }, img, ...BOX_KEYS.map((k) => els[k]));
  const scroller = h('div', { class: `ex-scroll${st.zoom === 'fit' ? ' ex-fit' : ''}` }, stage);
  const msg = h('div');
  const scale = () => (decoded ? stage.getBoundingClientRect().width / decoded.width : 1);
  const placeAll = () => {
    if (!decoded) return;
    const s = scale();
    for (const k of BOX_KEYS) {
      const b = st.boxes[k], el = els[k];
      if (!b) { el.hidden = true; continue; }
      el.hidden = false;
      el.style.left = `${b.x * s}px`; el.style.top = `${b.y * s}px`; el.style.width = `${b.w * s}px`; el.style.height = `${b.h * s}px`;
      el.dataset.roi = [b.x, b.y, b.w, b.h].join(',');
    }
  };
  const layout = () => {
    if (!decoded) return;
    if (st.zoom === 'fit') { stage.style.width = '100%'; img.style.width = '100%'; } else { stage.style.width = ''; img.style.width = `${decoded.width * st.zoom}px`; }
    placeAll();
  };
  const measure = () => {
    if (!decoded) return;
    measureAll(decoded, st);
    for (const k of BOX_KEYS) { const s = st.stats[k]; vals[k].textContent = s && s.pixelCount ? s.meanB.toFixed(1) : '—'; els[k].dataset.blue = s && s.pixelCount ? s.meanB.toFixed(2) : ''; }
    o.onStats?.(st);
  };
  const setBox = (k: BoxKey, b: Roi) => {
    if (!decoded) return;
    const W = decoded.width, H = decoded.height;
    const w = Math.max(6, Math.min(W, Math.round(b.w))), hh = Math.max(6, Math.min(H, Math.round(b.h)));
    st.boxes[k] = { x: Math.max(0, Math.min(W - w, Math.round(b.x))), y: Math.max(0, Math.min(H - hh, Math.round(b.y))), w, h: hh };
    placeAll(); measure();
  };
  for (const k of BOX_KEYS) {
    const el = els[k];
    let drag: { mode: 'move' | 'resize'; sx: number; sy: number; start: Roi } | null = null;
    el.addEventListener('pointerdown', (e) => {
      const b = st.boxes[k]; if (!b) return;
      drag = { mode: (e.target as HTMLElement).classList.contains('ex-handle') ? 'resize' : 'move', sx: e.clientX, sy: e.clientY, start: { ...b } };
      el.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation();
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const s = scale(), dx = (e.clientX - drag.sx) / s, dy = (e.clientY - drag.sy) / s, b = drag.start;
      setBox(k, drag.mode === 'move' ? { ...b, x: b.x + dx, y: b.y + dy } : { ...b, w: b.w + dx, h: b.h + dy });
    });
    const end = () => { drag = null; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', (e) => {
      const b = st.boxes[k]; if (!b) return;
      const step = e.shiftKey ? 10 : 1;
      const m = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
      if (!m) return; e.preventDefault(); setBox(k, { ...b, x: b.x + m[0], y: b.y + m[1] });
    });
  }
  new ResizeObserver(() => placeAll()).observe(stage);
  const suggest = () => { if (!decoded) return; const s = suggestBoxes(decoded); st.boxes = { ...s.boxes }; st.auto = s.auto; placeAll(); measure(); };
  decodeImage(o.key, o.blob, o.filename).then((d) => {
    decoded = d;
    if (!st.boxes.strip) { const s = suggestBoxes(d); st.boxes = { ...s.boxes }; st.auto = s.auto; }
    const ready = () => { layout(); measure(); };
    if (img.complete && img.naturalWidth) ready(); else img.addEventListener('load', ready, { once: true });
  }).catch((e) => { put(msg, notice('error', (e as Error).message)); o.onError?.(e as Error); });

  const zoomBtn = (z: Zoom, label: string) => h('button', { type: 'button', id: `${P}-zoom-${z}`, class: `seg${st.zoom === z ? ' seg-on' : ''}`, onclick: () => {
    st.zoom = z;
    for (const el of zoomRow.querySelectorAll('.seg')) el.classList.toggle('seg-on', el.id === `${P}-zoom-${z}`);
    scroller.classList.toggle('ex-fit', z === 'fit'); layout();
  } }, label);
  const zoomRow = h('div', { class: 'segmented', role: 'group', 'aria-label': L.zoom }, zoomBtn('fit', L.fit), zoomBtn(1, '1×'), zoomBtn(2, '2×'), zoomBtn(3, '3×'));
  const reset = h('button', { type: 'button', class: 'btn btn-small btn-secondary', id: `${P}-suggest`, onclick: suggest }, L.reset);
  const valueList = o.showValues ? h('table', { class: 'mb-values' }, h('tbody', null, BOX_KEYS.map((k) => h('tr', null, h('th', null, `${L.names[k]} · ${L.meanBlue}`), h('td', null, vals[k]))))) : null;
  return h('div', { class: 'stack-sm mb' },
    msg,
    h('div', { class: 'row-between' }, zoomRow, reset),
    scroller,
    h('p', { class: 'muted small', 'data-read': '1' }, L.help),
    valueList,
    o.extra ?? null);
}
