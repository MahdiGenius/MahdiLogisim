// Local-only persistence for MahdiLogisim (Milestone 1).
//
// - Autosave: current project kept in IndexedDB (key "autosave") so a reload
//   or accidental tab close does not lose work.  Falls back to localStorage.
// - Recent files: last few opened/saved projects (name, time, .circ text)
//   in localStorage so the File > Open Recent menu works offline.

import type { ProjectData } from './model';

const DB_NAME = 'mahdilogisim';
const DB_VERSION = 1;
const STORE = 'kv';
const AUTOSAVE_KEY = 'autosave';

const LS_AUTOSAVE = 'mahdilogisim.autosave';
const LS_RECENT = 'mahdilogisim.recent';

export interface AutosaveRecord {
  name: string;
  project: ProjectData;
  savedAt: number;
}

export interface RecentFile {
  name: string;
  savedAt: number;
  xml: string;
}

export const MAX_RECENT = 6;

// ---------------------------------------------------------------------------
// IndexedDB helpers
// ---------------------------------------------------------------------------

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

async function idbSet(key: string, value: unknown): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  try {
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

async function idbDel(key: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    /* ignore */
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Autosave
// ---------------------------------------------------------------------------

export async function saveAutosave(rec: AutosaveRecord): Promise<void> {
  const ok = await idbSet(AUTOSAVE_KEY, rec);
  if (ok) return;
  try {
    localStorage.setItem(LS_AUTOSAVE, JSON.stringify(rec));
  } catch {
    /* storage full or unavailable — ignore */
  }
}

export async function loadAutosave(): Promise<AutosaveRecord | null> {
  const fromDb = await idbGet<AutosaveRecord>(AUTOSAVE_KEY);
  if (fromDb && typeof fromDb === 'object' && fromDb.project) return fromDb;
  try {
    const raw = localStorage.getItem(LS_AUTOSAVE);
    if (raw) {
      const rec = JSON.parse(raw) as AutosaveRecord;
      if (rec && typeof rec === 'object' && rec.project) return rec;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export async function clearAutosave(): Promise<void> {
  await idbDel(AUTOSAVE_KEY);
  try {
    localStorage.removeItem(LS_AUTOSAVE);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Recent files (localStorage)
// ---------------------------------------------------------------------------

export function loadRecentList(): RecentFile[] {
  try {
    const raw = localStorage.getItem(LS_RECENT);
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    const out: RecentFile[] = [];
    for (const item of list) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as RecentFile).name === 'string' &&
        typeof (item as RecentFile).xml === 'string'
      ) {
        out.push({
          name: (item as RecentFile).name,
          savedAt: Number((item as RecentFile).savedAt) || 0,
          xml: (item as RecentFile).xml,
        });
      }
    }
    return out.slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function saveRecentList(list: RecentFile[]): void {
  try {
    localStorage.setItem(LS_RECENT, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch {
    // Quota exceeded: retry keeping only the newest two entries.
    try {
      localStorage.setItem(LS_RECENT, JSON.stringify(list.slice(0, 2)));
    } catch {
      /* ignore */
    }
  }
}
