import type { Channel, QualityThresholds, Roi, RoiStats } from '../core/types.js';
import { channelClipped, channelValue } from '../core/response.js';
import { computeRoiStats } from '../core/pixels.js';
import { clampRoi, defaultRoi, originalToPreview, previewToOriginal, roisOverlap } from '../core/roi.js';
import { roiWarnings } from '../core/quality.js';
import { detectGlowRoi } from '../core/autoDetect.js';
import type { DecodedImage } from './image.js';
import { disclosure, fmt, h, put, tip, warnList } from './dom.js';

export interface RoiEditorState {
  roi: Roi;
  bgRoi?: Roi;
  stats: RoiStats;
  bgStats?: RoiStats;
}

export interface RoiEditorOptions {
  image: DecodedImage;
  filename: string;
  roi?: Roi;
  bgRoi?: Roi;
  backgroundCorrection: boolean;
  thresholds: QualityThresholds;
  onChange: (s: RoiEditorState) => void;
  /** Paper mode: keep the box size fixed (drag moves it) and tuck clipping notes into the details. */
  lockSize?: boolean;
  /** Name of the treated area shown on the box and in the instructions. */
  areaName?: string;
  /** What the second box measures. 'control' = the control paper in the same photo (control matching). */
  secondBox?: 'background' | 'control';
  /** Channel read (default blue). */
  channel?: Channel;
  /** Reference control reading, to show the matched value live. */
  controlRef?: number | null;
  /** Paper mode: place the box on the blue-glowing paper automatically (user can still adjust). */
  autoDetect?: boolean;
}

/**
 * Photo with a draggable "liquid area" (and optional background area).
 * The preview is scaled to the screen; areas are stored and measured in
 * ORIGINAL image pixels.
 */
export function roiEditor(o: RoiEditorOptions): HTMLElement {
  const img = o.image;
  const found = o.autoDetect ? detectGlowRoi(img.data, img.width, img.height) : null;
  let roi = clampRoi(found?.roi ?? o.roi ?? defaultRoi(img.width, img.height, 0.15), img.width, img.height);
  const autoNote = h('div', { class: 'small', id: 'auto-note' });
  const setAutoNote = (f: typeof found) => put(autoNote, !o.autoDetect ? null : f
    ? h('span', { class: 'pill pill-ok' }, `Glowing ${o.areaName ?? 'paper'} found automatically${f.regions > 1 ? ` (largest of ${f.regions})` : ''}. Check the box; drag it if needed.`)
    : h('span', { class: 'pill pill-warn' }, 'Could not find a glowing paper automatically. Drag the box onto it.'));
  setAutoNote(found);
  let bgRoi: Roi | undefined = o.bgRoi ? clampRoi(o.bgRoi, img.width, img.height) : undefined;
  let active: 'sample' | 'bg' = 'sample';
  const area = o.areaName ?? 'liquid area';
  const ctrlMode = o.secondBox === 'control';
  const need2 = o.backgroundCorrection || ctrlMode;
  const ch: Channel = o.channel ?? 'blue';
  const chName = ch === 'green' ? 'Green' : 'Blue';
  const lockBox = h('input', { type: 'checkbox', id: 'roi-lock', checked: !!o.lockSize });

  const canvas = h('canvas', { class: 'roi-canvas', 'aria-label': `Photo ${o.filename}. Drag to select the liquid area.` });
  canvas.style.aspectRatio = `${img.width} / ${img.height}`;
  const reading = h('div', { class: 'reading' });
  let tuckedHost: string[] = [];
  const warnBox = h('div');
  const detailBody = h('div', { class: 'stack-sm' });
  const inputs: Record<'x' | 'y' | 'w' | 'h', HTMLInputElement> = {
    x: h('input', { type: 'number', min: 0, step: 1, id: 'roi-x', inputmode: 'numeric' }),
    y: h('input', { type: 'number', min: 0, step: 1, id: 'roi-y', inputmode: 'numeric' }),
    w: h('input', { type: 'number', min: 1, step: 1, id: 'roi-w', inputmode: 'numeric' }),
    h: h('input', { type: 'number', min: 1, step: 1, id: 'roi-h', inputmode: 'numeric' }),
  };
  const modeSample = h('button', { type: 'button', class: 'seg seg-on', onclick: () => setMode('sample') }, area[0].toUpperCase() + area.slice(1));
  const modeBg = h('button', { type: 'button', class: 'seg', id: 'roi-mode-2', onclick: () => setMode('bg') }, ctrlMode ? 'Control paper' : 'Background area');

  function setMode(m: 'sample' | 'bg') {
    active = m;
    if (m === 'bg' && !bgRoi) {
      bgRoi = { x: Math.round(img.width * 0.05), y: Math.round(img.height * 0.05), w: Math.round(img.width * 0.1), h: Math.round(img.height * 0.1) };
    }
    modeSample.classList.toggle('seg-on', m === 'sample');
    modeBg.classList.toggle('seg-on', m === 'bg');
    update();
  }
  const current = (): Roi => (active === 'sample' ? roi : (bgRoi as Roi));
  const setCurrent = (r: Roi) => {
    const c = clampRoi(r, img.width, img.height);
    if (c.w < 1 || c.h < 1) return;
    if (active === 'sample') roi = c; else bgRoi = c;
  };
  for (const k of ['x', 'y', 'w', 'h'] as const) {
    inputs[k].addEventListener('change', () => {
      const v = Math.round(Number(inputs[k].value));
      if (!Number.isFinite(v)) return;
      setCurrent({ ...current(), [k]: v });
      update();
    });
  }

  function draw() {
    const cssW = canvas.clientWidth || 600;
    const cssH = cssW * (img.height / img.width);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.drawImage(img.bitmap, 0, 0, cssW, cssH);
    const box = (r: Roi, color: string, label: string, on: boolean) => {
      const p = originalToPreview(r, cssW, cssH, img.width, img.height);
      g.lineWidth = on ? 2.5 : 1.5;
      g.setLineDash(on ? [] : [5, 4]);
      g.strokeStyle = 'rgba(0,0,0,0.85)';
      g.strokeRect(p.x - 1, p.y - 1, p.w + 2, p.h + 2);
      g.strokeStyle = color;
      g.strokeRect(p.x, p.y, p.w, p.h);
      g.setLineDash([]);
      g.font = '600 12px system-ui, sans-serif';
      const tw = g.measureText(label).width + 8;
      const ly = p.y > 18 ? p.y - 18 : p.y + p.h + 2;
      g.fillStyle = 'rgba(0,0,0,0.75)';
      g.fillRect(p.x, ly, tw, 16);
      g.fillStyle = color;
      g.fillText(label, p.x + 4, ly + 12);
    };
    if (bgRoi) box(bgRoi, ctrlMode ? '#ff6b6b' : '#ffb347', ctrlMode ? 'control' : 'background', active === 'bg');
    box(roi, '#ffffff', area, active === 'sample');
  }

  function update() {
    const stats = computeRoiStats(img.data, img.width, img.height, roi);
    const bgStats = bgRoi ? computeRoiStats(img.data, img.width, img.height, bgRoi) : undefined;
    const cur = current();
    inputs.x.value = String(cur.x); inputs.y.value = String(cur.y); inputs.w.value = String(cur.w); inputs.h.value = String(cur.h);
    const warns = roiWarnings(stats, o.thresholds, area[0].toUpperCase() + area.slice(1), ch);
    if (bgStats && !ctrlMode) warns.push(...roiWarnings(bgStats, o.thresholds, 'Background area', ch));
    if (bgStats && ctrlMode && (channelClipped(bgStats, ch) ?? 0) > Math.max(o.thresholds.maxClippedPct, 5)) {
      warns.push(`Control paper: ${(channelClipped(bgStats, ch) ?? 0).toFixed(0)}% of pixels at ${ch} = 255, so matching is unreliable. Retake with lower exposure.`);
    }
    if (bgRoi && roisOverlap(roi, bgRoi)) warns.push(ctrlMode ? 'The control box overlaps the sample box.' : 'The background area overlaps the liquid area.');
    if (ctrlMode && !bgRoi) warns.push('Control matching is on: also put the second box on the control paper (the C paper) in this photo.');
    if (o.backgroundCorrection && !ctrlMode && !bgRoi) warns.push(o.lockSize ? 'Background subtraction is on: also select a background area (plain paper or dark surround, as set in Advanced).' : 'Background subtraction is on: also select a background area (a dark spot outside the liquid, not the LED).');
    const raw = channelValue(stats, ch);
    const second = bgStats ? channelValue(bgStats, ch) : null;
    const corrected = second === null ? null : ctrlMode ? (o.controlRef && second > 0 ? raw * o.controlRef / second : null) : raw - second;
    put(reading,
      h('div', { class: 'reading-label' }, ctrlMode ? `${chName} matched to the reference control` : o.backgroundCorrection ? `${chName} brightness after background subtraction` : `${chName} brightness`, ' ',
        tip(`Average ${ch} value of the selected pixels, in the image’s own digital units (0–255). Not a physical light unit.`)),
      h('div', { class: 'reading-value' }, fmt(corrected ?? raw, 1)),
      h('div', { class: 'muted small' }, ctrlMode
        ? `paper ${fmt(raw, 1)} · control ${second === null ? '—' : fmt(second, 1)}${o.controlRef ? ` · reference ${fmt(o.controlRef, 1)}` : ''} · ${stats.pixelCount.toLocaleString()} px`
        : `digital units, 0–255 · ${stats.pixelCount.toLocaleString()} pixels`));
    // Paper: missing background area stays visible; clipping and size notes go into the details.
    const urgentRe = /Background subtraction is on|Control matching is on|Control paper:/;
    const urgent = o.lockSize ? warns.filter((w) => urgentRe.test(w)) : warns;
    const tucked = o.lockSize ? warns.filter((w) => !urgentRe.test(w)) : [];
    put(warnBox, warnList(urgent), tucked.length ? h('div', { class: 'small' }, h('span', { class: 'pill pill-warn' }, `${tucked.length} measurement note${tucked.length > 1 ? 's' : ''}`), ' see Measurement details') : null);
    tuckedHost = tucked;
    put(detailBody,
      tuckedHost.length ? warnList(tuckedHost) : null,
      h('table', { class: 'kv' }, h('tbody', null,
        h('tr', null, h('th', null, 'Photo size'), h('td', null, `${img.width} × ${img.height} px (${img.format.toUpperCase()}, full resolution)`)),
        h('tr', null, h('th', null, 'Mean red / green / blue'), h('td', null, `${fmt(stats.meanR)} / ${fmt(stats.meanG)} / ${fmt(stats.meanB)}`)),
        h('tr', null, h('th', null, 'Blue pixel SD'), h('td', null, `${fmt(stats.sdB)}`, ' ', tip('Spread of blue values inside this one area. It is not the repeatability of the assay.'))),
        h('tr', null, h('th', null, 'Pixels at blue = 255'), h('td', null, `${fmt(stats.clippedBluePct, 2)} %`)),
        bgStats ? h('tr', null, h('th', null, 'Background blue'), h('td', null, `${fmt(bgStats.meanB)} (${bgStats.pixelCount} px)`)) : null)),
      h('div', { class: 'small strong' }, `Exact position of the ${active === 'sample' ? 'liquid' : 'background'} area (original pixels)`),
      h('div', { class: 'roi-inputs' }, ...(['x', 'y', 'w', 'h'] as const).map((k) =>
        h('label', { class: 'field compact' }, h('span', { class: 'field-label' }, { x: 'left', y: 'top', w: 'width', h: 'height' }[k]), inputs[k]))));
    draw();
    o.onChange({ roi, bgRoi, stats, bgStats });
  }

  let drag: { mode: 'move' | 'draw'; sx: number; sy: number; start: Roi } | null = null;
  const pos = (e: PointerEvent) => {
    const b = canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top, w: b.width, h: b.height };
  };
  canvas.addEventListener('pointerdown', (e) => {
    const p = pos(e);
    const pr = originalToPreview(current(), p.w, p.h, img.width, img.height);
    const inside = p.x >= pr.x && p.x <= pr.x + pr.w && p.y >= pr.y && p.y <= pr.y + pr.h;
    if (!inside && lockBox.checked) {
      const c = current();
      const cx = Math.round(p.x * (img.width / p.w)), cy = Math.round(p.y * (img.height / p.h));
      setCurrent({ x: Math.max(0, Math.min(img.width - c.w, cx - Math.round(c.w / 2))), y: Math.max(0, Math.min(img.height - c.h, cy - Math.round(c.h / 2))), w: c.w, h: c.h });
      draw();
      drag = { mode: 'move', sx: p.x, sy: p.y, start: { ...current() } };
    } else drag = { mode: inside ? 'move' : 'draw', sx: p.x, sy: p.y, start: { ...current() } };
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = pos(e);
    if (drag.mode === 'move') {
      const s = drag.start;
      const dx = Math.round((p.x - drag.sx) * (img.width / p.w));
      const dy = Math.round((p.y - drag.sy) * (img.height / p.h));
      setCurrent({ x: Math.max(0, Math.min(img.width - s.w, s.x + dx)), y: Math.max(0, Math.min(img.height - s.h, s.y + dy)), w: s.w, h: s.h });
    } else {
      const r = previewToOriginal({ x: drag.sx, y: drag.sy, w: p.x - drag.sx, h: p.y - drag.sy }, p.w, p.h, img.width, img.height);
      if (r.w >= 2 && r.h >= 2) setCurrent(r);
    }
    draw();
  });
  const end = () => { if (drag) { drag = null; update(); } };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  new ResizeObserver(() => draw()).observe(canvas);

  const redetect = o.autoDetect ? h('button', { type: 'button', class: 'btn btn-small btn-ghost', id: 'roi-auto', onclick: () => {
    const f = detectGlowRoi(img.data, img.width, img.height);
    if (f) { roi = clampRoi(f.roi, img.width, img.height); active = 'sample'; update(); }
    setAutoNote(f);
  } }, 'Find paper automatically') : null;
  const root = h('div', { class: 'roi-editor' },
    o.autoDetect ? h('div', { class: 'row' }, autoNote, redetect) : null,
    need2 ? h('div', { class: 'segmented', role: 'group', 'aria-label': 'Which box to adjust' }, modeSample, modeBg) : null,
    o.lockSize
      ? h('p', { class: 'muted small' }, 'Tap or drag to move the box onto the treated centre of the pad. Keep it off the paper edge, handwritten labels, glare and the background.')
      : h('p', { class: 'muted small' }, 'Drag on the photo to select the liquid area; drag inside the box to move it. Stay inside the liquid, away from the container edge, meniscus, reflections and the LED.'),
    o.lockSize ? h('label', { class: 'check small' }, lockBox, h('span', null, 'Keep box size (untick to draw a new box)')) : null,
    h('div', { class: 'roi-grid' },
      h('div', { class: 'roi-canvas-wrap' }, canvas),
      h('div', { class: 'stack-sm' }, reading, warnBox, disclosure('Measurement details', [detailBody]))));
  queueMicrotask(update);
  return root;
}
