import { app, remembered, setActive, setMode, go, persist, type Tab } from './ui/state.js';
import { deleteSession, getImage, loadSessions, putImage } from './ui/store.js';
import { bundleToJson } from './core/io.js';
import { PRE_REDESIGN_BACKUP } from './ui/savedView.js';
import { h, put } from './ui/dom.js';
import { calibrationView } from './ui/calibrationView.js';
import { testSampleView } from './ui/sampleView.js';
import { savedView } from './ui/savedView.js';
import { helpView } from './ui/helpView.js';
import { assayBadge, blindChecksPanel, sourcesView } from './ui/labPanels.js';
import { logoEl } from './ui/logo.js';
import { cameraLabView } from './ui/cameraLab.js';
import { buildDemoSession } from './core/demo.js';
import { DEFAULT_THRESHOLDS, type Session } from './core/types.js';
import { SEED_SESSIONS } from './ui/seedSessions.js';

const TABS: { id: Tab; label: string }[] = [
  { id: 'calibration', label: 'Calibration' },
  { id: 'test', label: 'Blind Checks' },
  { id: 'camera', label: 'Camera Correction' },
  { id: 'saved', label: 'Saved Work' },
  { id: 'help', label: 'Sources & Protocols' },
];
const LEGACY: Record<string, Tab> = { analyse: 'test', validation: 'calibration', history: 'saved', checks: 'test', sources: 'help' };

function modeSwitch(): HTMLElement {
  const btn = (m: 'demo' | 'experimental', label: string) => h('button', {
    type: 'button', class: `seg${app.mode === m ? ' seg-on' : ''}`, 'aria-pressed': String(app.mode === m), id: `mode-${m}`,
    onclick: () => { if (app.mode !== m) { setMode(m); go(app.tab === 'help' || app.tab === 'saved' ? app.tab : 'calibration'); } },
  }, label);
  return h('div', { class: 'segmented mode-switch', role: 'group', 'aria-label': 'Data mode' }, btn('experimental', 'My calibrations'), btn('demo', 'Practice example'));
}

/* ---- Installable app (PWA) ---- */
interface InstallPrompt extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let installEvt: InstallPrompt | null = null;
function installButton(): HTMLElement | null {
  if (!installEvt) return null;
  return h('button', { type: 'button', class: 'btn btn-small btn-secondary', id: 'install-app', onclick: async () => {
    const e = installEvt; installEvt = null;
    if (e) { await e.prompt(); await e.userChoice.catch(() => null); }
    render();
  } }, 'Install app');
}
export function setupPwa(): void {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e as InstallPrompt; render(); });
  window.addEventListener('appinstalled', () => { installEvt = null; render(); });
  const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!secure || !('serviceWorker' in navigator)) return;
  // Only where the hosted site ships sw.js; embedded or file:// copies simply skip this.
  fetch('sw.js', { method: 'HEAD', cache: 'no-store' })
    .then((r) => { if (r.ok) return navigator.serviceWorker.register('sw.js'); return undefined; })
    .catch(() => { /* not available here */ });
}

function render(): void {
  const root = document.getElementById('app')!;
  let view: HTMLElement;
  try {
    view = app.tab === 'calibration' ? calibrationView()
      : app.tab === 'test' ? h('div', { class: 'stack' }, testSampleView(), blindChecksPanel())
      : app.tab === 'camera' ? cameraLabView(render)
      : app.tab === 'saved' ? savedView()
      : sourcesView(helpView());
  } catch (e) {
    console.error(e);
    view = h('div', { class: 'notice notice-error' }, `Something went wrong drawing this page: ${(e as Error).message}`);
  }
  put(root,
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar-inner' },
        h('div', { class: 'brand' }, logoEl(36),
          h('div', null, h('div', { class: 'brand-name' }, 'IRIS · Soil Probe Lab Studio'), h('div', { class: 'brand-sub' }, 'Calibration curves, saved calibrations, blind checks and evidence'))),
        h('div', { class: 'row' }, installButton(), modeSwitch(), labMenu())),
      assayBadge(),
      h('nav', { class: 'tabs', 'aria-label': 'Sections' }, h('div', { class: 'tabs-inner' }, TABS.map((t) =>
        h('button', { type: 'button', class: `tab${app.tab === t.id ? ' tab-on' : ''}`, 'aria-current': app.tab === t.id ? 'page' : undefined, onclick: () => go(t.id) }, t.label)))),
      app.mode === 'demo' ? h('div', { class: 'demo-strip', role: 'status' }, h('span', { class: 'demo-dot', 'aria-hidden': 'true' }), 'Practice example — made-up numbers for learning. Never used for real results.') : null),
    h('main', { class: 'main' }, view),
    h('footer', { class: 'foot' }, 'Soil Probe Lab Studio · local workspace. Data stays in this browser; the public Farmer App only receives profiles you export and publish at build time.'));
}

/** Menu: back to the Farmer app, or stay in the IRIS workspace. */
let menuOpen = false;
function labMenu(): HTMLElement {
  const wrap = h('div', { class: 'menu-wrap' },
    h('button', { type: 'button', class: 'btn btn-small btn-secondary', id: 'lab-menu', 'aria-expanded': String(menuOpen), onclick: () => { menuOpen = !menuOpen; render(); } }, '☰ Menu'));
  if (menuOpen) wrap.appendChild(h('div', { class: 'app-menu', role: 'menu' },
    h('a', { href: 'index.html', class: 'app-menu-item', role: 'menuitem', id: 'lab-menu-farmer' }, h('strong', null, 'Farmer app'), h('span', null, 'Public test screens in English and हिन्दी')),
    h('a', { href: 'lab.html', class: 'app-menu-item on', role: 'menuitem', onclick: (e: Event) => { e.preventDefault(); menuOpen = false; render(); } }, h('strong', null, 'IRIS · Lab Studio'), h('span', null, 'Calibration curves, saved calibrations, blind checks'))));
  return wrap;
}

async function boot(): Promise<void> {
  app.rerender = render;
  const sessions = await loadSessions();
  for (const s of sessions) s.thresholds = { ...DEFAULT_THRESHOLDS, ...s.thresholds };
  app.sessions = sessions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // One-time safety copy of everything saved by the earlier version, taken before Lab Studio writes anything.
  try {
    const exp = sessions.filter((x) => x.kind !== 'demo');
    if (exp.length && !(await getImage(PRE_REDESIGN_BACKUP))) await putImage(PRE_REDESIGN_BACKUP, new Blob([bundleToJson(exp)], { type: 'application/json' }));
  } catch { /* storage unavailable: nothing to protect */ }
  if (!app.sessions.some((s) => s.kind === 'demo')) {
    const demo = buildDemoSession();
    app.sessions.push(demo);
    persist(demo);
  }
  // The earlier version shipped the IMG_6004 KNO₃ curve here. It is shown on the poster instead,
  // so Lab Studio starts empty: remove that shipped copy (only that one, by its id) if this browser has it.
  for (const seed of SEED_SESSIONS) {
    const have = app.sessions.find((x) => x.id === seed.id);
    if (have) { app.sessions = app.sessions.filter((x) => x.id !== seed.id); void deleteSession(have); }
  }
  // Also remove the IMG_6004 curves imported from the earlier backup files (once; requested: poster shows them).
  try {
    if (!localStorage.getItem('soilprobe.removedImg6004')) {
      for (const x of app.sessions.filter((v) => v.kind !== 'demo' && /IMG_6004/.test(v.name))) { app.sessions = app.sessions.filter((v) => v !== x); void deleteSession(x); }
      localStorage.setItem('soilprobe.removedImg6004', '1');
    }
  } catch { /* storage blocked */ }
  const seeded: string | null = null;
  const rem = remembered();
  const hasExp = app.sessions.some((s) => s.kind !== 'demo');
  void hasExp;
  setMode(seeded ? 'experimental' : rem.mode ?? 'experimental');
  if (seeded) setActive(seeded);
  else if (rem.active && app.sessions.some((s) => s.id === rem.active && s.kind !== 'demo')) setActive(rem.active);
  else { const last = app.sessions.filter((s) => s.kind !== 'demo').pop(); if (last) setActive(last.id); }
  const readHash = () => {
    const raw = location.hash.replace('#', '');
    const t = (LEGACY[raw] ?? raw) as Tab;
    return TABS.some((x) => x.id === t) ? t : null;
  };
  app.tab = readHash() ?? 'calibration';
  window.addEventListener('hashchange', () => { const t = readHash(); if (t && t !== app.tab) { app.tab = t; render(); window.scrollTo({ top: 0 }); } });
  render();
}

void boot();  // Lab Studio is a local workspace: no service worker, no install prompt.
