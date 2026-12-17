/* RBTimer — custom alarm sounds: user audio files stored in IndexedDB (blobs).
 * The alarm center decodes them to AudioBuffers on demand and plays them as a
 * continuous loop. Stored locally on the device; nothing leaves the browser. */

const DB_NAME = 'rbtimer-audio';
const STORE = 'sounds';
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
  return dbPromise;
}

export async function listCustomSounds() {
  try {
    const db = await openDB();
    return await new Promise((res, rej) => {
      const req = db.transaction(STORE).objectStore(STORE).getAll();
      req.onsuccess = () => res((req.result || []).map(r => ({ id: r.id, name: r.name, addedAt: r.addedAt })));
      req.onerror = () => rej(req.error);
    });
  } catch { return []; }
}

export async function saveCustomSound(name, blob) {
  const id = 'cs-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const db = await openDB();
  await new Promise((res, rej) => {
    const req = db.transaction(STORE, 'readwrite').objectStore(STORE).put({ id, name, blob, addedAt: Date.now() });
    req.onsuccess = () => res();
    req.onerror = () => rej(req.error);
  });
  return { id };
}

export async function deleteCustomSound(id) {
  try {
    const db = await openDB();
    await new Promise((res, rej) => {
      const req = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id);
      req.onsuccess = () => res();
      req.onerror = () => rej(req.error);
    });
  } catch { /* noop */ }
}

export async function getSoundBlob(id) {
  try {
    const db = await openDB();
    return await new Promise((res, rej) => {
      const req = db.transaction(STORE).objectStore(STORE).get(id);
      req.onsuccess = () => res(req.result?.blob || null);
      req.onerror = () => rej(req.error);
    });
  } catch { return null; }
}
