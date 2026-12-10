import type { Session } from '../core/types.js';
import { sessionsFromJson, bundleToJson, blindChecksCsv, calibrationProfileJson, importCalibrationProfile, measurementsCsv, padReadingsCsv, resultsCsv, sessionFromJson, sessionToJson } from '../core/io.js';
import { sessionTag, unitLabel } from './shared.js';
import { newId, newSession } from '../core/session.js';
import { h, menu, notice, offerFile, put, warnList } from './dom.js';
import { app, go, persist, persistNow, setActive, setMode } from './state.js';
import { deleteSession, getImage, storageIsMemoryOnly } from './store.js';

/** IndexedDB key of the automatic backup taken the first time Lab Studio opened existing data. */
export const PRE_REDESIGN_BACKUP = 'backup:pre-lab-studio';

const safe = (s: string) => (s || 'untitled').replace(/[^a-z0-9-_]+/gi, '_').slice(0, 40);

function card(s: Session): HTMLElement {
  const out = h('div');
  const show = (name: string, mime: string, text: string) => put(out, offerFile(name, mime, text));
  const base = `soil-probe-${s.kind === 'demo' ? 'DEMO-' : ''}${safe(s.name)}`;
  const nStd = s.standards.length;
  const nUnk = s.samples.filter((x) => x.kind === 'unknown').length;
  const nVal = s.samples.filter((x) => x.kind === 'validation').length;
  const last = s.calibrations[s.calibrations.length - 1];
  const open = () => {
    if (s.kind === 'demo') setMode('demo'); else { setMode('experimental'); setActive(s.id); }
    go('calibration');
  };
  const confirmDelete = () => put(out, notice('warn', h('div', { class: 'stack-sm' },
    h('span', null, `Delete “${s.name || 'Untitled calibration'}” and its photos from this device? This cannot be undone. Download a backup first if you may need it.`),
    h('div', { class: 'row' },
      h('button', { class: 'btn btn-small danger', type: 'button', onclick: async () => {
        await deleteSession(s);
        app.sessions = app.sessions.filter((x) => x.id !== s.id);
        if (app.activeId === s.id) setActive(null);
        app.rerender();
      } }, 'Delete'),
      h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => put(out) }, 'Cancel')))));
  return h('article', { class: 'card work-card' },
    h('div', { class: 'row-between' },
      h('div', null,
        h('div', { class: 'row' }, h('h3', null, s.name || 'Untitled calibration'), s.kind === 'demo' ? h('span', { class: 'badge badge-demo' }, 'DEMO') : h('span', { class: 'badge badge-exp' }, 'Experimental'), h('span', { class: 'chip' }, sessionTag(s))),
        h('div', { class: 'muted small' }, `${s.date} · ${unitLabel(s.basis)}${s.format === 'paper' ? '' : ` · ${nStd} standard${nStd === 1 ? '' : 's'}`} · ${nUnk} sample${nUnk === 1 ? '' : 's'} tested${nVal ? ` · ${nVal} ${s.format === 'paper' ? 'blind' : 'check'} sample${nVal === 1 ? '' : 's'}` : ''}`),
        h('div', { class: 'muted small' }, last ? `Calibration saved ${last.createdAt.slice(0, 10)}, R² ${last.r2.toFixed(3)}` : 'Calibration not saved yet')),
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-small btn-primary', type: 'button', onclick: open }, 'Open'),
        menu('Download data', [
          { label: 'Complete backup (JSON)', onclick: () => show(`${base}-backup.json`, 'application/json', sessionToJson(s)) },
          ...(s.format === 'paper' ? [
            { label: 'Pad readings (CSV)', onclick: () => show(`${base}-pad-readings.csv`, 'text/csv', padReadingsCsv(s)) },
            { label: 'Blind-check results (CSV)', onclick: () => show(`${base}-blind-checks.csv`, 'text/csv', blindChecksCsv(s)) },
          ] : []),
          { label: s.format === 'paper' ? 'Every photo measurement (CSV)' : 'Measurements table (CSV)', onclick: () => show(`${base}-measurements.csv`, 'text/csv', measurementsCsv(s)) },
          { label: 'Sample and check results (CSV)', onclick: () => show(`${base}-results.csv`, 'text/csv', resultsCsv(s)) },
          ...s.calibrations.map((c, i) => ({ label: `Calibration file${s.calibrations.length > 1 ? ` #${i + 1}` : ''} (JSON)`, onclick: () => show(`${base}-calibration-${c.id.slice(-6)}.json`, 'application/json', calibrationProfileJson(c, s)) })),
        ]),
        menu('More options', [{ label: 'Delete…', onclick: confirmDelete, danger: true }]))),
    out);
}

export function savedView(): HTMLElement {
  const exp = app.sessions.filter((s) => s.kind !== 'demo').reverse();
  const demo = app.sessions.filter((s) => s.kind === 'demo');
  const msg = h('div');
  const pick = (accept: string, onText: (t: string) => void) => {
    const inp = h('input', { type: 'file', accept });
    inp.addEventListener('change', async () => { const f = inp.files?.[0]; if (f) onText(await f.text()); });
    inp.click();
  };
  const restore = () => pick('.json,application/json', async (text) => {
    const r = sessionsFromJson(text);
    if (r.error || !r.sessions.length) { put(msg, notice('error', r.error ?? 'Could not read that file.')); return; }
    for (const s of r.sessions) {
      if (app.sessions.some((x) => x.id === s.id)) { s.id = newId('ses'); s.name = `${s.name} (copy)`; }
      app.sessions.push(s); await persistNow(s);
    }
    put(msg, notice('ok', `Restored ${r.sessions.map((s) => `“${s.name}”`).join(', ')}. Backups do not contain the photos themselves, so measurement boxes of restored photos cannot be re-measured.`));
    setTimeout(() => app.rerender(), 1500);
  });
  const importCal = () => pick('.json,application/json', (text) => {
    const r = importCalibrationProfile(text);
    if (!r.calibration) { put(msg, warnList(r.errors, 'error')); return; }
    const c = r.calibration;
    const s = newSession(`${c.sessionName} (imported)`, c.basis);
    s.kind = c.isDemo ? 'demo' : 'experimental';
    Object.assign(s, { acquisition: { ...c.acquisition }, method: { ...c.method }, matrixNotes: c.matrixNotes, incubationMin: c.incubationMin, enteredLimits: c.enteredLimits, validatedRange: c.validatedRange });
    s.calibrations.push({ ...c, id: newId('cal'), sessionId: s.id, sessionName: s.name });
    app.sessions.push(s); persist(s);
    put(msg, notice('ok', `Imported “${s.name}”. It can now be chosen on Test Sample.`), warnList(r.warnings) ?? '');
    setTimeout(() => app.rerender(), 1500);
  });
  return h('div', { class: 'stack' },
    h('div', { class: 'page-head row-between' },
      h('div', null, h('h1', null, 'Saved work'),
        h('p', { class: 'lede' }, 'Everything is saved in this browser on this device only. Nothing is uploaded. Download a backup to keep a copy or move it to another device.')),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small btn-ghost danger', id: 'delete-all', onclick: async () => {
          const mine = app.sessions.filter((x) => x.kind !== 'demo');
          if (!mine.length || !confirm(`Delete all ${mine.length} saved calibration(s) in this browser? Download a backup first if you may need them. This cannot be undone.`)) return;
          for (const x of mine) await deleteSession(x);
          app.sessions = app.sessions.filter((x) => x.kind === 'demo'); app.activeId = null; app.rerender();
        } }, 'Delete all calibrations'),
        h('button', { type: 'button', class: 'btn btn-small btn-secondary', id: 'backup-all', onclick: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bundleToJson(app.sessions.filter((x) => x.kind !== 'demo'))], { type: 'application/json' })); a.download = `soil-probe-all-sessions-${new Date().toISOString().slice(0, 10)}.json`; document.body.appendChild(a); a.click(); a.remove(); } }, 'Back up everything (JSON)'),
        menu('Import', [{ label: 'Restore a backup (JSON)', onclick: restore }, { label: 'Import a calibration file (JSON)', onclick: importCal }]))),
    (() => { const host = h('div', { id: 'auto-backup' }); void getImage(PRE_REDESIGN_BACKUP).then((b) => { if (b) host.appendChild(notice('info', 'An automatic backup of your earlier sessions was saved before Lab Studio first opened them. ', h('a', { href: URL.createObjectURL(b), download: 'soil-probe-backup-before-lab-studio.json' }, 'Download it'))); }); return host; })(),
    storageIsMemoryOnly() ? notice('warn', 'This browser is not allowing storage (for example a private window). Work will be lost when the page closes; download it first.') : null,
    msg,
    h('h2', { class: 'section-title' }, 'Experimental calibrations'),
    exp.length ? h('div', { class: 'stack-sm' }, exp.map(card)) : h('p', { class: 'muted' }, 'None yet. Switch to Experimental and create a calibration.'),
    h('h2', { class: 'section-title' }, 'Demonstration'),
    demo.length ? h('div', { class: 'stack-sm' }, demo.map(card)) : h('p', { class: 'muted' }, 'Not loaded.'));
}
