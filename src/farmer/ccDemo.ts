/**
 * "Try camera correction": a SIMULATED demonstration. A computer-drawn photo of a strip and a
 * reference card is measured with the same code as real photos (inner box, mean blue, piecewise
 * interpolation, quality checks) but with the simulated card values. Those values live only here
 * and in SIMULATED_CARD; they are never saved and never used for real photos.
 */
import { computeRoiStats } from '../core/pixels.js';
import { assessCorrection, innerRoi, renderSimulatedPhoto, SIM_STRIP_TRUE, SIMULATED_CARD, type CorrectionResult } from '../core/cameraCorrection.js';
import { h, put } from '../ui/dom.js';
import { num, t } from './i18n.js';

let exposure = 1;

export function simulate(exp: number): { photo: ReturnType<typeof renderSimulatedPhoto>; result: CorrectionResult } {
  const photo = renderSimulatedPhoto(exp);
  const m = (k: 'strip' | 'dim' | 'medium' | 'bright') => computeRoiStats(photo.data, photo.width, photo.height, innerRoi(photo.boxes[k]));
  const result = assessCorrection({ strip: m('strip'), patches: { dim: m('dim'), medium: m('medium'), bright: m('bright') }, boxes: photo.boxes }, SIMULATED_CARD);
  return { photo, result };
}

export function ccDemoView(): HTMLElement {
  const canvas = h('canvas', { class: 'f-cc-canvas', id: 'f-cc-canvas', width: '320', height: '200', role: 'img', 'aria-label': t('ccSimLabel') }) as HTMLCanvasElement;
  const out = h('div', { class: 'f-cc-demo-out', id: 'f-cc-demo-out', 'aria-live': 'polite' });
  const names = { strip: t('ccStrip'), dim: t('ccDim'), medium: t('ccMedium'), bright: t('ccBright') };
  const draw = () => {
    const { photo, result: r } = simulate(exposure);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0);
      ctx.font = '12px system-ui, sans-serif'; ctx.lineWidth = 1.5;
      for (const k of ['strip', 'dim', 'medium', 'bright'] as const) {
        const b = photo.boxes[k];
        ctx.strokeStyle = '#ffd34d'; ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
        ctx.fillStyle = '#ffd34d'; ctx.fillText(names[k], b.x + 2, Math.max(12, b.y - 3));
      }
    }
    const ok = r.status === 'corrected' && r.correctedBlue !== null;
    const msgKey = ok ? 'ccMsg_corrected' : `ccMsg_${r.reason}`;
    put(out,
      h('div', { class: 'f-colours' },
        h('div', null, h('div', { class: 'f-lab' }, t('ccDemoStrip')), h('div', { class: 'f-num', id: 'f-cc-raw' }, num(r.rawBlue, 1)), h('div', { class: 'f-small' }, t('digitalUnits'))),
        h('div', null, h('div', { class: 'f-lab' }, t('ccCorrectedBlue')), h('div', { class: 'f-num', id: 'f-cc-corrected' }, ok ? num(r.correctedBlue!, 1) : '—'),
          h('div', { class: 'f-small' }, ok ? t('digitalUnits') : t('ccDemoNoValue')))),
      h('p', { class: 'f-small', id: 'f-cc-patches' }, `${t('ccDemoPatches')}: ${r.patchBlue.map((v) => num(v ?? NaN, 1)).join(' / ')}`),
      h('p', { class: `${ok ? 'f-ok' : 'f-alert'} f-cc-msg`, id: 'f-cc-demo-msg', 'data-status': r.status, 'data-read': '1' }, t(msgKey as 'ccMsg_corrected')),
      h('p', { class: 'f-small' }, t('ccDemoTrue', { v: SIM_STRIP_TRUE })));
  };
  const slider = h('input', { type: 'range', id: 'f-exposure', min: '0.4', max: '2', step: '0.05', value: String(exposure), 'aria-label': t('ccExposure') }) as HTMLInputElement;
  slider.addEventListener('input', () => { exposure = Number(slider.value); draw(); });
  queueMicrotask(draw);
  return h('div', { class: 'f-stack', id: 'f-cc-demo' },
    h('div', { class: 'f-page-head' }, h('h1', { 'data-read': '1' }, t('ccDemoTitle'))),
    h('p', { class: 'f-sim', id: 'f-sim-label', role: 'note', 'data-read': '1' }, t('ccSimLabel')),
    h('section', { class: 'f-card' },
      h('p', { 'data-read': '1' }, t('ccDemoLead')),
      canvas,
      h('label', { class: 'f-field f-exposure' }, h('span', null, t('ccExposure')), slider,
        h('span', { class: 'f-row-between f-small' }, h('span', null, t('ccDarker')), h('span', null, t('ccBrighter')))),
      out));
}
