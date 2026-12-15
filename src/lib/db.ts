const DB_NAME = 'afterglow-audio';
const DB_VERSION = 1;
const STORE = 'audio';

const memoryBlobs = new Map<string, Blob>();
const urlCache = new Map<string, string>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local audio storage.'));
    request.onblocked = () => reject(new Error('Local audio storage is blocked.'));
  });
}

function runTransaction<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('Local audio storage failed.'));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Local audio storage failed.'));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('Local audio storage was aborted.'));
        };
      }),
  );
}

/** Store a local audio blob. Falls back to memory when IndexedDB is blocked. */
export async function saveLocalAudio(id: string, blob: Blob): Promise<boolean> {
  try {
    await runTransaction('readwrite', (store) => store.put({ id, blob }));
    return true;
  } catch {
    memoryBlobs.set(id, blob);
    return false;
  }
}

export async function getLocalAudio(id: string): Promise<Blob | null> {
  try {
    const record = await runTransaction<{ id: string; blob: Blob } | undefined>('readonly', (store) =>
      store.get(id) as IDBRequest<{ id: string; blob: Blob } | undefined>,
    );
    if (record?.blob) return record.blob;
  } catch {
    // Fall through to memory.
  }
  return memoryBlobs.get(id) ?? null;
}

export async function removeLocalAudio(id: string): Promise<void> {
  memoryBlobs.delete(id);
  const cached = urlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    urlCache.delete(id);
  }
  try {
    await runTransaction('readwrite', (store) => store.delete(id));
  } catch {
    // Memory copy is already gone.
  }
}

/** Get a playable object URL for a local audio blob. */
export async function localAudioUrl(id: string): Promise<string | null> {
  const cached = urlCache.get(id);
  if (cached) return cached;
  const blob = await getLocalAudio(id);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urlCache.set(id, url);
  return url;
}
