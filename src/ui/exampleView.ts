import { h } from './dom.js';
import { CONTROL_0PPM_FILENAME, CONTROL_0PPM_PNG_BASE64 } from './exampleAsset.js';
import { base64Blob, measureBox, newMeasureState, type MeasureLabels } from './measureBox.js';

/**
 * "Try an example": the bundled real photo of the 0 ppm KNO3 control chit (10(3) in IMG_6004),
 * with a movable box. Pixel values only: no calibration is selected or used and no concentration
 * is predicted. The 0 ppm label comes from how the control was prepared.
 */

/** The chit is turned about 7.5° clockwise in IMG_6004 (measured from its four edges). */
export const EXAMPLE_TILT_DEG = 7.5;

let blob: Blob | null = null;
const state = newMeasureState();

export interface ExampleText {
  title: string;
  lead: string;
  label: string;
  note: string;
  source?: string;
  box: MeasureLabels;
  after?: HTMLElement | null;
  /** Where the photo came from (shown under the label). */
  provenance?: HTMLElement | null;
}

export function exampleView(tx: ExampleText): HTMLElement {
  if (!blob) blob = base64Blob(CONTROL_0PPM_PNG_BASE64, 'image/png');
  return h('div', { class: 'stack example' },
    h('div', { class: 'page-head' }, h('h1', { 'data-read': '1' }, tx.title), h('p', { class: 'lede', 'data-read': '1' }, tx.lead)),
    h('section', { class: 'card' },
      h('div', { class: 'ex-title', id: 'ex-title', 'data-read': '1' }, tx.label),
      h('p', { class: 'muted small', 'data-read': '1' }, tx.note, tx.source ? ` ${tx.source}` : ''),
      tx.provenance ?? null,
      measureBox({ blob, key: 'example:control-0ppm', filename: CONTROL_0PPM_FILENAME, tiltDeg: EXAMPLE_TILT_DEG, state, labels: tx.box, idPrefix: 'ex' })),
    tx.after ?? null);
}
