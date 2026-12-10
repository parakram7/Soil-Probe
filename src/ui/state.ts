import type { CalibrationSnapshot, Session } from '../core/types.js';
import { saveSession } from './store.js';

export type Tab = 'calibration' | 'test' | 'camera' | 'saved' | 'help';
export type Mode = 'demo' | 'experimental';

export const app = {
  sessions: [] as Session[],
  /** Active EXPERIMENTAL session (demo mode always uses the demo session). */
  activeId: null as string | null,
  mode: 'demo' as Mode,
  tab: 'calibration' as Tab,
  rerender: () => {},
};

function lsGet(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k: string, v: string): void { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

export function demoSession(): Session | null {
  return app.sessions.find((s) => s.kind === 'demo') ?? null;
}

/** The session the current screen works on, respecting the Demo / Experimental switch. */
export function active(): Session | null {
  if (app.mode === 'demo') return demoSession();
  const s = app.sessions.find((x) => x.id === app.activeId);
  return s && s.kind !== 'demo' ? s : null;
}

export function setActive(id: string | null): void {
  app.activeId = id;
  if (id) lsSet('soilprobe.active', id);
}

export function setMode(m: Mode): void {
  app.mode = m;
  lsSet('soilprobe.mode', m);
}

export function remembered(): { active: string | null; mode: Mode | null } {
  const m = lsGet('soilprobe.mode');
  return { active: lsGet('soilprobe.active'), mode: m === 'demo' || m === 'experimental' ? m : null };
}

let saveTimer: number | undefined;
const dirty = new Set<Session>();
/** Debounced persist. */
export function persist(s: Session): void {
  dirty.add(s);
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { for (const d of dirty) void saveSession(d); dirty.clear(); }, 250);
}
export async function persistNow(s: Session): Promise<void> { dirty.delete(s); await saveSession(s); }

/** Saved calibrations visible in the current mode only: demo and experimental never mix. */
export function modeCalibrations(): { cal: CalibrationSnapshot; session: Session }[] {
  return app.sessions
    .filter((s) => (app.mode === 'demo' ? s.kind === 'demo' : s.kind !== 'demo'))
    .flatMap((session) => session.calibrations.map((cal) => ({ cal, session })));
}

export function go(tab: Tab): void {
  app.tab = tab;
  try { if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`); } catch { /* ignore */ }
  app.rerender();
  window.scrollTo({ top: 0 });
}
