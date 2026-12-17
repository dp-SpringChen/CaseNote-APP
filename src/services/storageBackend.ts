import {
  getDesktopApi,
  STORE_NAMES,
  type BatchOp,
  type RawWorkspace,
  type StoreName,
  type StoredRecord,
} from '../desktop/desktopApi';

/**
 * Storage primitives used by localWorkspaceStore.
 * - Desktop (Electron): SQLite file next to the exe, via IPC.
 * - Browser (npm run dev): IndexedDB, for UI development only.
 */
export interface StorageBackend {
  loadAll(): Promise<RawWorkspace>;
  get(store: StoreName, id: string): Promise<StoredRecord | null>;
  batch(ops: BatchOp[]): Promise<void>;
}

/* ------------------------------- Desktop -------------------------------- */
function createDesktopBackend(): StorageBackend | null {
  const api = getDesktopApi();
  if (!api) return null;
  return {
    loadAll: () => api.db.loadAll(),
    get: (store, id) => api.db.get(store, id),
    batch: (ops) => api.db.batch(ops),
  };
}

/* ------------------------------ IndexedDB ------------------------------- */
const IDB_NAME = 'casenote_local_workspace_v1';
const IDB_VERSION = 1;

let idbPromise: Promise<IDBDatabase> | null = null;

function openIdb(): Promise<IDBDatabase> {
  if (!idbPromise) {
    idbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const store of STORE_NAMES) {
          if (!db.objectStoreNames.contains(store)) {
            db.createObjectStore(store, { keyPath: 'id' });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        idbPromise = null;
        reject(req.error);
      };
    });
  }
  return idbPromise;
}

const indexedDbBackend: StorageBackend = {
  async loadAll() {
    const db = await openIdb();
    const out = {} as RawWorkspace;
    await Promise.all(
      STORE_NAMES.map(
        (store) =>
          new Promise<void>((resolve, reject) => {
            const req = db.transaction(store, 'readonly').objectStore(store).getAll();
            req.onsuccess = () => {
              out[store] = (req.result as StoredRecord[]) ?? [];
              resolve();
            };
            req.onerror = () => reject(req.error);
          })
      )
    );
    return out;
  },
  async get(store, id) {
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(store, 'readonly').objectStore(store).get(id);
      req.onsuccess = () => resolve((req.result as StoredRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  },
  async batch(ops) {
    if (ops.length === 0) return;
    const db = await openIdb();
    const stores = Array.from(new Set(ops.map((o) => o.store)));
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      for (const op of ops) {
        if (op.type === 'put') tx.objectStore(op.store).put(op.record);
        else tx.objectStore(op.store).delete(op.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  },
};

export const storage: StorageBackend = createDesktopBackend() ?? indexedDbBackend;
