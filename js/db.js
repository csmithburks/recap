// Tiny IndexedDB wrapper. All app data lives on this device first; sync.js copies it to other devices.
const DB_NAME = 'recap';
const DB_VERSION = 1;
export const STORES = ['meetings', 'folders', 'templates', 'recipes', 'chunks'];

let dbPromise;
function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const s = db.createObjectStore(name, { keyPath: 'id' });
          if (name === 'chunks') s.createIndex('meetingId', 'meetingId');
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const db = {
  get: (store, id) => tx(store, 'readonly', s => wrap(s.get(id))),
  all: (store) => tx(store, 'readonly', s => wrap(s.getAll())),
  put: (store, value) => tx(store, 'readwrite', s => { s.put(value); return value; }),
  putMany: (store, values) => tx(store, 'readwrite', s => { values.forEach(v => s.put(v)); return values.length; }),
  del: (store, id) => tx(store, 'readwrite', s => { s.delete(id); }),
  byIndex: (store, index, key) => tx(store, 'readonly', s => wrap(s.index(index).getAll(key))),
  clear: (store) => tx(store, 'readwrite', s => { s.clear(); }),
};
