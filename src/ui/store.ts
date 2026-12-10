import type { Session } from '../core/types.js';

/** Local persistence: sessions as JSON records, original image files as Blobs (IndexedDB). */
const DB_NAME = 'soil-probe';
const DB_VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;
let memoryOnly = false;
const mem = { sessions: new Map<string, Session>(), images: new Map<string, Blob>() };

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('images')) db.createObjectStore('images');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
  dbp.catch(() => { memoryOnly = true; });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    // Resolve only once the transaction has committed, so a save survives an immediate reload or close.
    t.oncomplete = () => resolve(r.result);
    t.onerror = () => reject(t.error ?? r.error);
    t.onabort = () => reject(t.error ?? new Error('Storage transaction aborted'));
  }));
}

export function storageIsMemoryOnly(): boolean { return memoryOnly; }

export async function loadSessions(): Promise<Session[]> {
  try { return await tx<Session[]>('sessions', 'readonly', (s) => s.getAll() as IDBRequest<Session[]>); }
  catch { memoryOnly = true; return [...mem.sessions.values()]; }
}

export async function saveSession(s: Session): Promise<void> {
  s.updatedAt = new Date().toISOString();
  const copy = JSON.parse(JSON.stringify(s)) as Session;
  if (memoryOnly) { mem.sessions.set(s.id, copy); return; }
  try { await tx('sessions', 'readwrite', (st) => st.put(copy)); } catch { memoryOnly = true; mem.sessions.set(s.id, copy); }
}

export async function deleteSession(s: Session): Promise<void> {
  const keys = [...s.standards.map((r) => r.imageKey), ...s.samples.flatMap((x) => x.photos.map((p) => p.imageKey))].filter(Boolean) as string[];
  if (memoryOnly) { mem.sessions.delete(s.id); keys.forEach((k) => mem.images.delete(k)); return; }
  await tx('sessions', 'readwrite', (st) => st.delete(s.id));
  for (const k of keys) await tx('images', 'readwrite', (st) => st.delete(k));
}

export async function putImage(key: string, blob: Blob): Promise<void> {
  if (memoryOnly) { mem.images.set(key, blob); return; }
  try { await tx('images', 'readwrite', (st) => st.put(blob, key)); } catch { memoryOnly = true; mem.images.set(key, blob); }
}

export async function getImage(key: string): Promise<Blob | undefined> {
  if (memoryOnly) return mem.images.get(key);
  try { return await tx<Blob | undefined>('images', 'readonly', (st) => st.get(key) as IDBRequest<Blob | undefined>); }
  catch { return mem.images.get(key); }
}

export async function deleteImage(key: string): Promise<void> {
  mem.images.delete(key);
  if (!memoryOnly) { try { await tx('images', 'readwrite', (st) => st.delete(key)); } catch { /* ignore */ } }
}
