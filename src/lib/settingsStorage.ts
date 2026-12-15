import type { StateStorage } from "zustand/middleware";

/**
 * Durable storage for the settings blob.
 *
 * localStorage was losing the host's config on the Tauri desktop/Android
 * builds: the blob (custom stickers, frames, logos as data URLs) can exceed the
 * ~5 MB origin quota, and a failed `setItem` silently dropped the whole write;
 * on Android the WebView also flushes localStorage lazily, so a swipe-away
 * could lose recent changes. IndexedDB has a far larger quota and commits
 * transactionally, so it is the primary store. localStorage is read once as a
 * migration source (and kept as a best-effort mirror when it fits).
 */

const DB = "madshots-settings";
const STORE = "kv";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbp: Promise<IDBDatabase> | null = null;
const db = () => (dbp ??= open());

async function idbGet(key: string): Promise<string | null> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const r = d.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => resolve((r.result as string | undefined) ?? null);
    r.onerror = () => reject(r.error);
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, "readwrite");
    t.objectStore(STORE).put(value, key);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

async function idbDel(key: string): Promise<void> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, "readwrite");
    t.objectStore(STORE).delete(key);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export const settingsStorage: StateStorage = {
  getItem: async (name) => {
    try {
      const v = await idbGet(name);
      if (v != null) return v;
    } catch {
      /* IndexedDB unavailable — fall through to localStorage */
    }
    try {
      return localStorage.getItem(name); // legacy data / fallback
    } catch {
      return null;
    }
  },
  setItem: async (name, value) => {
    try {
      await idbSet(name, value);
    } catch (e) {
      console.error("settings: IndexedDB write failed", e);
    }
    try {
      localStorage.setItem(name, value);
    } catch {
      /* over quota — IndexedDB already has it */
    }
  },
  removeItem: async (name) => {
    try {
      await idbDel(name);
    } catch {
      /* ignore */
    }
    try {
      localStorage.removeItem(name);
    } catch {
      /* ignore */
    }
  },
};

// Ask the WebView not to evict our data under storage pressure.
try {
  void navigator.storage?.persist?.();
} catch {
  /* unsupported */
}

/**
 * IndexedDB-only storage for the big admin data — events and their uploaded
 * templates. These never leave the device (no cloud copy), so IndexedDB is
 * their one home: it has room for full-resolution designs, where localStorage
 * caps the whole origin at ~5 MB.
 *
 * Unlike `settingsStorage` there's no localStorage mirror — a multi-MB mirror
 * would only eat the quota the settings mirror needs. localStorage is read
 * once as the migration source (data saved before the move), and that old copy
 * is dropped after the first successful IndexedDB write. If IndexedDB itself is
 * unavailable, localStorage is the fallback.
 *
 * Writes are refused until that key's first read has finished. zustand's
 * persist saves on every state change, even one made before the async load
 * lands, and with no cloud copy to fall back on, an empty pre-load list
 * written over the saved one would wipe every event for good.
 */
const loadedKeys = new Set<string>();

export const deviceStorage: StateStorage = {
  getItem: async (name) => {
    try {
      try {
        const v = await idbGet(name);
        if (v != null) return v;
      } catch {
        /* IndexedDB unavailable — fall through to localStorage */
      }
      try {
        return localStorage.getItem(name); // pre-IndexedDB data, migrated on next write
      } catch {
        return null;
      }
    } finally {
      loadedKeys.add(name);
    }
  },
  setItem: async (name, value) => {
    if (!loadedKeys.has(name)) return; // not loaded yet — never overwrite saved data
    try {
      await idbSet(name, value);
    } catch (e) {
      console.error("device storage: IndexedDB write failed", e);
      try {
        localStorage.setItem(name, value);
      } catch {
        /* over quota too — keep the in-memory state */
      }
      return;
    }
    try {
      localStorage.removeItem(name); // migrated — free the old copy
    } catch {
      /* ignore */
    }
  },
  removeItem: async (name) => {
    try {
      await idbDel(name);
    } catch {
      /* ignore */
    }
    try {
      localStorage.removeItem(name);
    } catch {
      /* ignore */
    }
  },
};
