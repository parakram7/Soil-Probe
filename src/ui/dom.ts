type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown> & { class?: string; style?: string };

/** Tiny hyperscript helper: h('div', {class:'x', onclick: fn}, children...) */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
      else if (k === 'value' && 'value' in el) (el as HTMLInputElement).value = String(v);
      else if (k === 'checked') (el as HTMLInputElement).checked = Boolean(v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number | undefined> = {}, ...children: (Node | string | null | undefined | false)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) el.setAttribute(k, String(v));
  for (const c of children) if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** Format a number for display; NaN/undefined → '—'. */
export function fmt(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toFixed(digits);
}

/** Significant-figure format for coefficients. */
export function sig(v: number | null | undefined, n = 4): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e-3 && a < 1e5) return Number(v.toPrecision(n)).toString();
  return v.toExponential(n - 1);
}

export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('span', { class: 'field-hint' }, hint) : null);
}

export function notice(kind: 'info' | 'warn' | 'error' | 'ok' | 'demo', ...content: Child[]): HTMLElement {
  const icon = { info: 'i', warn: '!', error: '×', ok: '✓', demo: 'D' }[kind];
  return h('div', { class: `notice notice-${kind}`, role: kind === 'error' ? 'alert' : undefined },
    h('span', { class: 'notice-icon', 'aria-hidden': 'true' }, icon), h('div', { class: 'notice-body' }, ...content));
}

export function warnList(items: string[], kind: 'warn' | 'error' = 'warn'): HTMLElement | null {
  if (!items.length) return null;
  return notice(kind, h('ul', { class: 'plain' }, items.map((w) => h('li', null, w))));
}

/** Offer a file: download where the browser allows, with a collapsed copy-text fallback. */
export function offerFile(filename: string, mime: string, text: string): HTMLElement {
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch { /* fallback below */ }
  const ta = h('textarea', { class: 'export-text', readonly: true, rows: 6, 'aria-label': `${filename} contents` });
  ta.value = text;
  const status = h('span', { class: 'muted small' });
  const copy = h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
    navigator.clipboard?.writeText(text).then(() => { status.textContent = 'Copied'; }, () => { ta.select(); status.textContent = 'Text selected: press Ctrl/⌘+C'; });
  } }, 'Copy text');
  return h('div', { class: 'export-box' },
    h('div', { class: 'small' }, 'Downloading ', h('strong', null, filename), '.'),
    h('details', null, h('summary', { class: 'small' }, 'Download did not start?'),
      h('p', { class: 'muted small' }, 'Some viewers block downloads. Copy the text and save it in a file with the name above.'),
      h('div', { class: 'row' }, copy, status), ta));
}

/** Small "?" with a tooltip; the text is also available to screen readers. */
export function tip(text: string): HTMLElement {
  return h('span', { class: 'tip', tabindex: 0, role: 'note', 'aria-label': text, title: text }, '?');
}

const openState = new Map<string, boolean>();
/** Collapsible section. With an id, its open/closed state survives re-renders. */
export function disclosure(summary: Child, body: Child[], opts: { open?: boolean; cls?: string; id?: string } = {}): HTMLDetailsElement {
  const open = opts.id && openState.has(opts.id) ? openState.get(opts.id) : opts.open;
  const d = h('details', { class: `disclosure ${opts.cls ?? ''}`, open, id: opts.id },
    h('summary', null, summary), h('div', { class: 'disclosure-body' }, ...body));
  if (opts.id) d.addEventListener('toggle', () => openState.set(opts.id!, d.open));
  return d;
}

/** Drop-down menu of buttons. */
export function menu(label: string, items: { label: string; onclick: () => void; danger?: boolean }[], cls = ''): HTMLElement {
  const d = h('details', { class: `menu ${cls}` });
  d.appendChild(h('summary', { class: 'btn btn-small' }, label, h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾')));
  d.appendChild(h('div', { class: 'menu-list', role: 'menu' }, items.map((it) => h('button', {
    type: 'button', role: 'menuitem', class: it.danger ? 'danger' : '', onclick: () => { d.open = false; it.onclick(); },
  }, it.label))));
  return d;
}

/** Replace an element's children, skipping null/false entries. */
export function put(el: Element, ...children: Child[]): void {
  clear(el);
  append(el, children);
}
