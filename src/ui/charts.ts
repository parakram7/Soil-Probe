import { h, s, sig } from './dom.js';

export function niceTicks(min: number, max: number, count = 6): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / Math.max(1, count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const out: number[] = [];
  // Extend until the last tick covers max, so no point is drawn outside the axes.
  for (let v = start; out.length < 50; v += step) { out.push(Number(v.toPrecision(12))); if (v >= max - step * 1e-9) break; }
  return out;
}

export interface ChartPoint { x: number; y: number; label: string; muted?: boolean }
export interface ChartLevel { x: number; mean: number; sd: number; n: number }
export interface ChartUnknown { x: number; y: number; label: string; warn: boolean }

export interface CalChartOptions {
  title: string;
  xLabel: string;
  yLabel: string;
  points: ChartPoint[];
  levels?: ChartLevel[];
  fit?: { m: number; b: number; xmin: number; xmax: number } | null;
  unknown?: ChartUnknown | null;
  extra?: ChartPoint[];
  extraLabel?: string;
  banner?: string;
  identity?: boolean;
  zeroLine?: boolean;
  pointLabel?: string;
  levelLabel?: string;
  unknownLegend?: string;
  /** Omit the caption above the chart. */
  hideTitle?: boolean;
}

/** Drawing size: a narrower viewBox on phones keeps labels legible instead of shrinking them. */
function dims() {
  const narrow = typeof window !== 'undefined' && window.innerWidth < 600;
  return narrow
    ? { W: 400, H: 310, M: { l: 52, r: 12, t: 32, b: 50 }, narrow }
    : { W: 620, H: 340, M: { l: 64, r: 16, t: 32, b: 52 }, narrow };
}

/** Scatter plot with optional fit line, SD error bars, and an unknown with guides. */
export function calChart(o: CalChartOptions): HTMLElement {
  const { W, H, M, narrow } = dims();
  const xs = [...o.points.map((p) => p.x), ...(o.extra ?? []).map((p) => p.x)];
  const ys = [...o.points.map((p) => p.y), ...(o.extra ?? []).map((p) => p.y)];
  for (const l of o.levels ?? []) if (Number.isFinite(l.sd)) ys.push(l.mean - l.sd, l.mean + l.sd);
  if (o.fit) { ys.push(o.fit.m * o.fit.xmin + o.fit.b, o.fit.m * o.fit.xmax + o.fit.b); }
  if (o.unknown && Number.isFinite(o.unknown.x)) { xs.push(o.unknown.x); ys.push(o.unknown.y); }
  if (o.zeroLine) ys.push(0);
  if (o.identity) { const all = [...xs, ...ys]; xs.push(...all); ys.push(...all); }
  const finite = (a: number[]) => a.filter(Number.isFinite);
  let x0 = Math.min(...finite(xs), 0), x1 = Math.max(...finite(xs), 1);
  let y0 = Math.min(...finite(ys)), y1 = Math.max(...finite(ys));
  if (!Number.isFinite(y0)) { y0 = 0; y1 = 1; }
  const xt = niceTicks(x0, x1, narrow ? 5 : 6);
  const ypad = (y1 - y0) * 0.08 || 1;
  const yt = niceTicks(y0 - ypad, y1 + ypad);
  x0 = Math.min(x0, xt[0]); x1 = Math.max(x1, xt[xt.length - 1]);
  y0 = yt[0]; y1 = yt[yt.length - 1];
  const px = (x: number) => M.l + ((x - x0) / (x1 - x0)) * (W - M.l - M.r);
  const py = (y: number) => H - M.b - ((y - y0) / (y1 - y0)) * (H - M.t - M.b);

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': o.title });
  const grid = s('g', { class: 'grid' });
  for (const t of yt) grid.appendChild(s('line', { x1: M.l, x2: W - M.r, y1: py(t), y2: py(t) }));
  svg.appendChild(grid);
  const axes = s('g', { class: 'axis' });
  axes.appendChild(s('line', { x1: M.l, x2: W - M.r, y1: H - M.b, y2: H - M.b }));
  axes.appendChild(s('line', { x1: M.l, x2: M.l, y1: M.t, y2: H - M.b }));
  for (const t of xt) {
    axes.appendChild(s('line', { x1: px(t), x2: px(t), y1: H - M.b, y2: H - M.b + 5 }));
    axes.appendChild(s('text', { x: px(t), y: H - M.b + 18, 'text-anchor': 'middle' }, sig(t, 3)));
  }
  for (const t of yt) axes.appendChild(s('text', { x: M.l - 8, y: py(t) + 4, 'text-anchor': 'end' }, sig(t, 3)));
  axes.appendChild(s('text', { x: (M.l + W - M.r) / 2, y: H - 10, 'text-anchor': 'middle', class: 'axis-title' }, o.xLabel));
  axes.appendChild(s('text', { x: 14, y: (M.t + H - M.b) / 2, 'text-anchor': 'middle', class: 'axis-title', transform: `rotate(-90 14 ${(M.t + H - M.b) / 2})` }, o.yLabel));
  svg.appendChild(axes);

  if (o.zeroLine && y0 < 0 && y1 > 0) svg.appendChild(s('line', { x1: M.l, x2: W - M.r, y1: py(0), y2: py(0), class: 'zero-line' }));
  if (o.identity) svg.appendChild(s('line', { x1: px(Math.max(x0, y0)), y1: py(Math.max(x0, y0)), x2: px(Math.min(x1, y1)), y2: py(Math.min(x1, y1)), class: 'identity' }));

  if (o.fit) {
    svg.appendChild(s('line', { x1: px(o.fit.xmin), y1: py(o.fit.m * o.fit.xmin + o.fit.b), x2: px(o.fit.xmax), y2: py(o.fit.m * o.fit.xmax + o.fit.b), class: 'fit-line' },
      s('title', {}, `Fitted line y = ${sig(o.fit.m)}·x + ${sig(o.fit.b)} over ${sig(o.fit.xmin)}–${sig(o.fit.xmax)}`)));
  }

  for (const l of o.levels ?? []) {
    if (!Number.isFinite(l.sd) || l.n < 2) continue;
    const g = s('g', { class: 'errbar' });
    g.appendChild(s('line', { x1: px(l.x), x2: px(l.x), y1: py(l.mean - l.sd), y2: py(l.mean + l.sd) }));
    g.appendChild(s('line', { x1: px(l.x) - 5, x2: px(l.x) + 5, y1: py(l.mean - l.sd), y2: py(l.mean - l.sd) }));
    g.appendChild(s('line', { x1: px(l.x) - 5, x2: px(l.x) + 5, y1: py(l.mean + l.sd), y2: py(l.mean + l.sd) }));
    svg.appendChild(g);
  }

  for (const p of o.points) {
    svg.appendChild(s('circle', { cx: px(p.x), cy: py(p.y), r: 5, class: p.muted ? 'pt pt-muted' : 'pt' }, s('title', {}, p.label)));
  }
  for (const l of o.levels ?? []) {
    if (l.n < 2) continue;
    svg.appendChild(s('rect', { x: px(l.x) - 4.5, y: py(l.mean) - 4.5, width: 9, height: 9, class: 'level-mean' },
      s('title', {}, `Level ${sig(l.x)}: mean ${sig(l.mean)}, SD ${sig(l.sd)} (n = ${l.n} preparations)`)));
  }
  for (const p of o.extra ?? []) {
    svg.appendChild(s('path', { d: `M${px(p.x)},${py(p.y) - 6} L${px(p.x) + 6},${py(p.y)} L${px(p.x)},${py(p.y) + 6} L${px(p.x) - 6},${py(p.y)} Z`, class: 'pt-extra' }, s('title', {}, p.label)));
  }

  if (o.unknown && Number.isFinite(o.unknown.x) && Number.isFinite(o.unknown.y)) {
    const u = o.unknown;
    const g = s('g', { class: u.warn ? 'unknown unknown-warn' : 'unknown' });
    const cx = Math.max(M.l, Math.min(W - M.r, px(u.x)));
    const cy = Math.max(M.t, Math.min(H - M.b, py(u.y)));
    g.appendChild(s('line', { x1: M.l, x2: cx, y1: cy, y2: cy, class: 'guide' }));
    g.appendChild(s('line', { x1: cx, x2: cx, y1: cy, y2: H - M.b, class: 'guide' }));
    g.appendChild(s('circle', { cx, cy, r: 7 }, s('title', {}, u.label)));
    // Short on-chart tag (axes carry the units); the full label is in the tooltip.
    const tag = `${sig(u.y, 4)} → ${sig(u.x, 3)}`;
    const right = cx + 10 + tag.length * 7.5 > W - M.r;
    g.appendChild(s('text', { x: right ? cx - 10 : cx + 10, y: cy - 10, 'text-anchor': right ? 'end' : 'start', class: 'unknown-label' }, tag));
    svg.appendChild(g);
  }

  if (o.banner) {
    const tw = o.banner.length * 6.6 + 14;
    svg.appendChild(s('rect', { x: W - M.r - tw, y: 6, width: tw, height: 20, rx: 4, class: 'banner-bg' }));
    svg.appendChild(s('text', { x: W - M.r - tw / 2, y: 20, 'text-anchor': 'middle', class: 'banner-text' }, o.banner));
  }

  const legend = h('div', { class: 'legend' },
    h('span', { class: 'lg' }, h('span', { class: 'lg-dot' }), o.pointLabel ?? 'Data point'),
    o.levels && o.levels.some((l) => l.n >= 2) ? h('span', { class: 'lg' }, h('span', { class: 'lg-sq' }), o.levelLabel ?? 'Mean ± SD of repeated preparations') : null,
    o.points.some((p) => p.muted) ? h('span', { class: 'lg' }, h('span', { class: 'lg-dot lg-muted' }), 'Outside fitting range') : null,
    o.fit ? h('span', { class: 'lg' }, h('span', { class: 'lg-line' }), 'Fitted line') : null,
    o.extra?.length ? h('span', { class: 'lg' }, h('span', { class: 'lg-dia' }), o.extraLabel ?? 'Other') : null,
    o.unknown ? h('span', { class: 'lg' }, h('span', { class: 'lg-unk' }), o.unknownLegend ?? 'Sample') : null,
    o.identity ? h('span', { class: 'lg' }, h('span', { class: 'lg-line lg-dash' }), '1:1 line (predicted = known)') : null,
  );
  return h('figure', { class: 'chart-fig' }, o.hideTitle ? null : h('figcaption', { class: 'chart-title' }, o.title), h('div', { class: 'chart-scroll' }, svg), legend);
}

export function residualChart(res: { x: number; residual: number }[], xLabel: string, units: string, banner?: string): HTMLElement {
  return calChart({
    title: 'Residuals: how far each point sits from the line',
    xLabel,
    yLabel: `Residual (${units})`,
    points: res.map((r) => ({ x: r.x, y: r.residual, label: `x = ${sig(r.x)}, residual ${sig(r.residual)}` })),
    zeroLine: true,
    banner,
  });
}
