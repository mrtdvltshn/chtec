// Постоянное хранилище на устройстве (IndexedDB). Книги и прогресс не покидают устройство.
import { createMemoryDriver } from './driver-memory.js';

const DB_NAME = 'chtec';
const DB_VERSION = 1;
const STORES = ['books', 'content', 'kv'];

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
  });
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function createDriver() {
  try {
    const db = await openDb();
    db.onversionchange = () => db.close();
    const tx = (store, mode) => db.transaction(store, mode).objectStore(store);
    try { navigator.storage?.persist?.(); } catch { /* не критично */ }
    return {
      persistent: true,
      get: (store, key) => wrap(tx(store, 'readonly').get(key)),
      put: (store, key, value) => wrap(tx(store, 'readwrite').put(value, key)),
      del: (store, key) => wrap(tx(store, 'readwrite').delete(key)),
      all: (store) => wrap(tx(store, 'readonly').getAll()),
    };
  } catch (err) {
    console.warn('Постоянное хранилище недоступно, данные живут до закрытия вкладки', err);
    return createMemoryDriver();
  }
}
