/** Soil Probe Farmer App: Home · Test · My Results · Help (+ Try an example, Fertiliser plan, Kit guide). */
import { h, put } from '../ui/dom.js';
import { COVER_SVG, logoEl } from '../ui/logo.js';
import { exampleView } from '../ui/exampleView.js';
import { loadSessions } from '../ui/store.js';
import { bundleToJson } from '../core/io.js';
import type { Session } from '../core/types.js';
import { getLang, num, setLang, t, tIn, type Key, type Lang } from './i18n.js';
import { boxLabels, resetTest, test, testView } from './test.js';
import { planView } from './plan.js';
import { ccDemoView } from './ccDemo.js';
import { deleteAllResults, deleteResult, loadResults, resultsCsv } from './store.js';

type Route = 'home' | 'test' | 'results' | 'help' | 'example' | 'plan' | 'kit' | 'evidence' | 'camera';
const ROUTES: Route[] = ['home', 'test', 'results', 'help', 'example', 'plan', 'kit', 'evidence', 'camera'];
const TAB_OF: Record<Route, 'home' | 'test' | 'results' | 'help'> = { home: 'home', test: 'test', results: 'results', help: 'help', example: 'home', plan: 'home', kit: 'help', evidence: 'help', camera: 'home' };
let route: Route = 'home';
let legacy: Session[] = [];

function readHash(): Route | null { const r = location.hash.replace('#', '') as Route; return ROUTES.includes(r) ? r : null; }

export function go(r: string): void {
  route = (ROUTES.includes(r as Route) ? r : 'home') as Route;
  try { if (location.hash !== `#${route}`) history.replaceState(null, '', `#${route}`); } catch { /* ignore */ }
  stopSpeaking();
  render();
  window.scrollTo({ top: 0 });
}

/* ---------- read aloud (optional; the same text is always on screen) ----------
 * Desktop Chrome/Edge drop long utterances and stay silent when the requested language has no
 * voice, so the screen is read sentence by sentence with a voice chosen explicitly, falling back
 * to any available voice for the language and then to the default voice. */
const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
let speaking = false;
let speakNote = '';
function stopSpeaking(): void { if (canSpeak) { speechSynthesis.cancel(); } speaking = false; }
function pickVoice(lang: 'en' | 'hi'): SpeechSynthesisVoice | null {
  const vs = speechSynthesis.getVoices();
  const pref = lang === 'hi' ? ['hi-IN', 'hi'] : ['en-IN', 'en-GB', 'en-US', 'en'];
  for (const p of pref) { const v = vs.find((x) => x.lang.replace('_', '-').toLowerCase().startsWith(p.toLowerCase())); if (v) return v; }
  return null;
}
function chunks(text: string): string[] {
  const parts = text.replace(/\s+\n/g, '\n').split(/(?<=[.!?।])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) { if (p.length <= 180) out.push(p); else for (let i = 0; i < p.length; i += 180) out.push(p.slice(i, i + 180)); }
  return out;
}
function speakScreen(): void {
  if (!canSpeak) return;
  if (speaking) { stopSpeaking(); render(); return; }
  const lang = getLang();
  // Only what the farmer needs: elements marked data-read (data-say gives a short spoken version).
  const marked = [...document.querySelectorAll<HTMLElement>('main [data-read]')].filter((el) => !el.hidden && el.offsetParent !== null || el.classList.contains('sr-say'));
  const text = marked.map((el) => (el.dataset.say ?? el.innerText).trim()).filter(Boolean).map((x) => (/[.!?।:]$/.test(x) ? x : `${x}.`)).join('\n');
  const go = () => {
    const voice = pickVoice(lang);
    speakNote = !voice && lang === 'hi' ? t('noHindiVoice') : '';
    speechSynthesis.cancel();
    const list = chunks(text);
    list.forEach((c, i) => {
      const u = new SpeechSynthesisUtterance(c);
      if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = lang === 'hi' ? 'hi-IN' : 'en-US';
      u.rate = 0.95;
      if (i === list.length - 1) u.onend = () => { speaking = false; render(); };
      u.onerror = () => { if (i === list.length - 1) { speaking = false; render(); } };
      speechSynthesis.speak(u);
    });
    speaking = list.length > 0;
    render();
  };
  // Voices load asynchronously on first use in Chrome.
  if (speechSynthesis.getVoices().length) go();
  else { let done = false; const once = () => { if (!done) { done = true; go(); } }; speechSynthesis.addEventListener('voiceschanged', once, { once: true }); setTimeout(once, 700); }
}

/* ---------- views ---------- */
function homeView(): HTMLElement {
  const cover = h('figure', { class: 'f-cover-art' });
  cover.innerHTML = COVER_SVG;
  cover.setAttribute('role', 'img'); cover.setAttribute('aria-label', t('coverAlt'));
  cover.appendChild(h('figcaption', { class: 'f-illus-tag' }, t('illustration')));
  return h('div', { class: 'f-stack' },
    h('section', { class: 'f-cover', id: 'f-cover' },
      h('div', { class: 'f-cover-text' },
        logoEl(64, 'logo f-cover-logo'),
        h('h1', { class: 'f-wordmark' }, 'Soil Probe'),
        h('p', { class: 'f-tagline', id: 'f-tagline', 'data-read': '1' }, t('tagline')),
        h('div', { class: 'f-cta' },
          h('button', { type: 'button', class: 'f-btn f-btn-primary f-btn-big', id: 'f-start', onclick: () => { if (test.step === 4 && test.savedId) resetTest(); go('test'); } }, t('startTest')),
          h('button', { type: 'button', class: 'f-btn f-btn-ghost f-btn-big', id: 'f-example', onclick: () => go('example') }, t('tryExample')))),
      cover),
    h('button', { type: 'button', class: 'f-choice f-plan-entry', id: 'f-plan', onclick: () => go('plan') }, h('strong', null, t('fertPlan')), h('span', null, t('fertPlanSub'))),
    h('button', { type: 'button', class: 'f-choice f-cc-entry', id: 'f-cc-demo-link', onclick: () => go('camera') }, h('strong', null, t('ccDemo')), h('span', null, t('ccDemoSub'))),
    h('section', { class: 'f-card' }, h('h2', { 'data-read': '1' }, t('homeHow')),
      h('ol', { class: 'f-list' }, h('li', { 'data-read': '1' }, t('homeStep1')), h('li', { 'data-read': '1' }, t('homeStep2')), h('li', { 'data-read': '1' }, t('homeStep3'))),
      h('p', { class: 'f-note' }, t('homePrivacy')),
      h('button', { type: 'button', class: 'f-link', id: 'f-evidence-link', onclick: () => go('evidence') }, `${t('evidence')} →`),
      h('span', { class: 'sr-say', 'data-read': '1', 'data-say': t('sayHomeStart') })));
}

function farmerExample(): HTMLElement {
  return exampleView({
    title: t('exampleTitle'), lead: t('exampleLead'), label: t('exampleLabel'), note: t('exampleNote'),
    box: { ...boxLabels(), drag: t('exampleDrag') },
    provenance: h('details', { class: 'f-details f-prov', id: 'f-provenance' }, h('summary', null, t('sampleProvTitle')),
      h('ul', { class: 'f-list' }, h('li', null, t('sampleProvPhoto')), h('li', null, t('sampleProvPaper')), h('li', null, t('sampleProvMeasured')), h('li', null, t('sampleProvCrop')))),
    after: h('div', { class: 'f-row' },
      h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-see-kit', onclick: () => { resetTest(); go('test'); } }, t('seeKit')),
      h('button', { type: 'button', class: 'f-btn f-btn-ghost', onclick: () => go('plan') }, t('fertPlan'))),
  });
}

function download(name: string, mime: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}

function resultsView(): HTMLElement {
  const rows = loadResults();
  const stateText: Record<string, Key> = { ready: 'stateReady', retake: 'stateRetake', outside: 'stateOutside', checking: 'stateChecking', no_profile: 'stateNoProfile' };
  return h('div', { class: 'f-stack' },
    h('div', { class: 'f-page-head' }, h('h1', { 'data-read': '1' }, t('resultsTitle'))),
    rows.length === 0 ? h('p', { class: 'f-card', id: 'f-no-results' }, t('resultsEmpty')) : h('ul', { class: 'f-results', id: 'f-results' }, rows.map((r) => h('li', { class: 'f-card f-res' },
      h('div', null, h('strong', null, r.field || '—'), h('div', { class: 'f-small' }, `${r.date.slice(0, 10)}${r.district ? ` · ${r.district}` : ''}${r.state ? `, ${r.state}` : ''}`)),
      h('div', null, h('div', null, t(stateText[r.status] ?? 'stateChecking')),
        r.value !== null ? h('div', { class: 'f-num' }, `${num(r.value, 1)} ${r.units}`) : r.meanBlue !== null ? h('div', { class: 'f-small' }, `${t('meanBlue')} ${num(r.meanBlue, 1)} · ${t('meanGreen')} ${num(r.meanGreen ?? NaN, 1)}`) : null,
        r.meanBlue !== null ? h('div', { class: 'f-small f-res-cc' }, r.correction?.status === 'corrected' && r.correction.correctedBlue !== null
          ? `${t('ccCorrectedBlue')} ${num(r.correction.correctedBlue, 1)}${r.correction.cardId ? ` · ${t('ccCardId')} ${r.correction.cardId}` : ''}`
          : r.correction?.message ? `${t('ccUncorrected')} · ${t(`ccMsg_${r.correction.message}` as 'ccMsg_no_profile')}` : t('ccUncorrected')) : null,
        h('div', { class: 'f-small' }, `${t('colCal')}: ${r.profileId} ${r.profileVersion}`)),
      h('button', { type: 'button', class: 'f-link f-danger', onclick: () => { if (confirm(t('deleteConfirm'))) { deleteResult(r.id); render(); } } }, t('deleteOne'))))),
    rows.length ? h('div', { class: 'f-row' },
      h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-export-csv', onclick: () => download('soil-probe-results.csv', 'text/csv', resultsCsv(rows)) }, t('exportCsv')),
      h('button', { type: 'button', class: 'f-btn f-btn-ghost', onclick: () => download('soil-probe-results.json', 'application/json', JSON.stringify(rows, null, 2)) }, t('exportJson')),
      h('button', { type: 'button', class: 'f-btn f-btn-ghost f-danger', id: 'f-delete-all', onclick: () => { if (confirm(t('deleteAllConfirm'))) { deleteAllResults(); render(); } } }, t('deleteAll'))) : null);
}

function helpView(): HTMLElement {
  const sec = (k: Key, b: Key, ...extra: (HTMLElement | null)[]) => h('section', { class: 'f-card' }, h('h2', { 'data-read': '1' }, t(k)), h('p', { 'data-read': '1' }, t(b)), ...extra);
  return h('div', { class: 'f-stack' },
    h('div', { class: 'f-page-head' }, h('h1', { 'data-read': '1' }, t('helpTitle'))),
    sec('helpWhat', 'helpWhatBody'),
    sec('helpPhoto', 'helpPhotoBody'),
    sec('helpStatus', 'helpStatusBody'),
    sec('helpKit', 'helpKitBody', h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-open-kit', onclick: () => go('kit') }, t('openKit'))),
    canSpeak ? sec('helpReadAloud', 'helpReadAloudBody') : null,
    sec('helpPrivacy', 'helpPrivacyBody'),
    sec('helpAi', 'helpAiBody'),
    sec('offlineTitle', 'offlineBody'),
    sec('installTitle', 'installBody'),
    h('section', { class: 'f-card' }, h('h2', { 'data-read': '1' }, t('evidence')), h('p', null, t('evidenceSub')), h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-open-evidence', onclick: () => go('evidence') }, t('evidence'))),
    legacy.length ? h('section', { class: 'f-card', id: 'f-legacy' }, h('h2', null, t('legacyTitle')), h('p', null, t('legacyBody', { n: legacy.length })),
      h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'f-legacy-dl', onclick: () => download('soil-probe-old-version-backup.json', 'application/json', bundleToJson(legacy)) }, t('legacyDownload'))) : null);
}

/** Evidence and limits: four questions a judge can answer in under a minute. */
function evidenceView(): HTMLElement {
  const qa = (q: Key, a: Key) => h('section', { class: 'f-card' }, h('h2', { 'data-read': '1' }, t(q)), h('p', { 'data-read': '1' }, t(a)));
  return h('div', { class: 'f-stack', id: 'f-evidence' },
    h('div', { class: 'f-page-head' }, h('h1', { 'data-read': '1' }, t('evidence')), h('p', { class: 'f-note' }, t('evidenceSub'))),
    qa('evQ1', 'evA1'), qa('evQ2', 'evA2'), qa('evQ3', 'evA3'), qa('evQ4', 'evA4'),
    h('section', { class: 'f-card' }, h('h2', null, t('evExpTitle')), h('ol', { class: 'f-list' }, h('li', null, t('evExp1')), h('li', null, t('evExp2')), h('li', null, t('evExp3')))),
    h('section', { class: 'f-card' }, h('h2', null, t('evLimitsTitle')), h('ul', { class: 'f-list' }, h('li', null, t('evLimit1')), h('li', null, t('evLimit2')), h('li', null, t('evLimit3')), h('li', null, t('evLimit4'))),
      h('p', { class: 'f-note' }, t('evDetails'))));
}

/** Printable bilingual kit guide: both languages side by side, whatever the current language. */
function kitView(): HTMLElement {
  const col = (l: Lang) => h('div', { class: 'kit-col', lang: l },
    h('h2', null, tIn(l, 'appName'), ' · ', tIn(l, 'kitTitle')),
    h('p', { class: 'f-flag' }, tIn(l, 'proposedKit'), ' · ', tIn(l, 'proposedKitNote')),
    h('ul', null, (['kitStrip', 'kitBox', 'kitTube', 'kitDropper'] as const).map((k) => h('li', null, tIn(l, k)))),
    h('h3', null, '1 · ', tIn(l, 'step1Title')), h('ol', null, h('li', null, tIn(l, 'prep1')), h('li', null, tIn(l, 'prep2')), h('li', null, tIn(l, 'prep3'))), h('p', { class: 'f-small' }, tIn(l, 'prepAmountsPending')),
    h('h3', null, '2 · ', tIn(l, 'step2Title')), h('ol', null, h('li', null, tIn(l, 'add1')), h('li', null, tIn(l, 'add2'))),
    h('h3', null, '3 · ', tIn(l, 'step3Title')), h('p', null, tIn(l, 'photoGuide')), h('p', null, tIn(l, 'photoTips')),
    h('h3', null, '4 · ', tIn(l, 'step4Title')), h('p', null, tIn(l, 'helpStatusBody')),
    h('p', { class: 'f-small' }, tIn(l, 'homePrivacy')));
  return h('div', { class: 'f-stack' },
    h('div', { class: 'f-row no-print' }, h('button', { type: 'button', class: 'f-btn f-btn-primary', id: 'f-print', onclick: () => window.print() }, t('print'))),
    h('article', { class: 'kit-sheet', id: 'f-kit-sheet' }, h('div', { class: 'kit-head' }, logoEl(40), h('strong', null, 'Soil Probe')), h('div', { class: 'kit-cols' }, col('en'), col('hi'))));
}

/* ---------- shell ---------- */
function render(): void {
  const root = document.getElementById('app')!;
  const tab = TAB_OF[route];
  let view: HTMLElement;
  try {
    view = route === 'home' ? homeView() : route === 'test' ? testView(render, go) : route === 'results' ? resultsView()
      : route === 'help' ? helpView() : route === 'example' ? farmerExample() : route === 'plan' ? planView(render) : route === 'evidence' ? evidenceView() : route === 'camera' ? ccDemoView() : kitView();
  } catch (e) {
    console.error(e);
    view = h('div', { class: 'f-alert' }, (e as Error).message);
  }
  const L = getLang();
  const tabs: [typeof tab, Key][] = [['home', 'tabHome'], ['test', 'tabTest'], ['results', 'tabResults'], ['help', 'tabHelp']];
  put(root,
    h('header', { class: 'f-top' },
      h('button', { type: 'button', class: 'f-brand', onclick: () => go('home'), 'aria-label': 'Soil Probe – Home' }, logoEl(34), h('span', null, 'Soil Probe')),
      h('div', { class: 'f-top-actions' },
        canSpeak ? h('button', { type: 'button', class: 'f-pill', id: 'f-read', onclick: speakScreen }, speaking ? t('stopReading') : t('readAloud')) : null,
        appMenu(),
        h('button', { type: 'button', class: 'f-pill f-lang', id: 'f-lang', lang: L === 'en' ? 'hi' : 'en', 'aria-label': t('langSwitchLabel'), onclick: () => { stopSpeaking(); setLang(L === 'en' ? 'hi' : 'en'); render(); } }, t('langSwitch')))),
    speakNote ? h('div', { class: 'f-flag f-speak-note', role: 'status' }, speakNote) : null,
    h('main', { class: 'f-main', lang: L }, view),
    h('nav', { class: 'f-tabs', 'aria-label': 'Sections' }, tabs.map(([id, k]) =>
      h('button', { type: 'button', id: `f-tab-${id}`, class: `f-tab${tab === id ? ' on' : ''}`, 'aria-current': tab === id ? 'page' : undefined, onclick: () => go(id) }, tabIcon(id), h('span', null, t(k))))));
}

/** Menu: Farmer app (this page) or the IRIS science-fair workspace (Lab Studio). */
let menuOpen = false;
function appMenu(): HTMLElement {
  const wrap = h('div', { class: 'f-menu-wrap' },
    h('button', { type: 'button', class: 'f-pill f-menu-btn', id: 'f-menu', 'aria-expanded': String(menuOpen), 'aria-label': t('menu'), onclick: () => { menuOpen = !menuOpen; render(); } }, '☰', h('span', { class: 'f-menu-t' }, ` ${t('menu')}`)));
  if (menuOpen) wrap.appendChild(h('div', { class: 'f-menu', role: 'menu', id: 'f-menu-list' },
    h('a', { href: 'index.html', class: 'f-menu-item on', role: 'menuitem', onclick: (e: Event) => { e.preventDefault(); menuOpen = false; go('home'); } }, h('strong', null, t('menuFarmer')), h('span', null, t('menuFarmerSub'))),
    h('a', { href: 'lab.html', class: 'f-menu-item', role: 'menuitem', id: 'f-menu-iris' }, h('strong', null, 'IRIS · Lab Studio'), h('span', null, t('menuIrisSub')))));
  return wrap;
}

function tabIcon(id: string): HTMLElement {
  const paths: Record<string, string> = {
    home: 'M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z',
    test: 'M9 3h6v2h-1v5l5 8a2 2 0 0 1-2 3H7a2 2 0 0 1-2-3l5-8V5H9z',
    results: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
    help: 'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zm0-5v.5M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6',
  };
  const s = document.createElement('span');
  s.className = 'f-tab-i';
  s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[id]}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return s;
}

export async function bootFarmer(): Promise<void> {
  document.body.classList.add('farmer');
  // Offline support only on the hosted site, whose build adds <meta name="soilprobe-sw"> and ships sw.js.
  if (document.querySelector('meta[name="soilprobe-sw"]') && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support unavailable */ });
  }
  setLang(getLang());
  route = readHash() ?? 'home';
  window.addEventListener('hashchange', () => { const r = readHash(); if (r && r !== route) { route = r; render(); } });
  render();
  try { legacy = (await loadSessions()).filter((s) => s.kind !== 'demo'); } catch { legacy = []; }
  if (legacy.length && route === 'help') render();
}
