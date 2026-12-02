/* Пульс: изолированный IndexedDB-адаптер. Пока не подключён к основному UI. */
(function (root) {
  'use strict';

  const DB_NAME = 'pulse-storage';
  const DB_VERSION = 1;
  const STORE = 'snapshots';
  const SNAPSHOT_KEY = 'main';
  const LEGACY_KEY = 'pulse-v1';

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
    });
  }

  function transactionDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    });
  }

  function open() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) {
        reject(new Error('IndexedDB is unavailable in this browser'));
        return;
      }
      let request;
      try {
        request = root.indexedDB.open(DB_NAME, DB_VERSION);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error('Could not open IndexedDB'));
      request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked by another open tab'));
    });
  }

  async function read() {
    const db = await open();
    try {
      const tx = db.transaction(STORE, 'readonly');
      const done = transactionDone(tx);
      const value = await requestResult(tx.objectStore(STORE).get(SNAPSHOT_KEY));
      await done;
      return value === undefined ? null : value;
    } finally {
      db.close();
    }
  }

  async function write(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new TypeError('Snapshot must be a plain data object');
    }
    const serialized = JSON.stringify(snapshot);
    if (typeof serialized !== 'string') throw new TypeError('Snapshot is not serializable');
    const db = await open();
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const done = transactionDone(tx);
      tx.objectStore(STORE).put(JSON.parse(serialized), SNAPSHOT_KEY);
      await done;
      return true;
    } finally {
      db.close();
    }
  }

  async function migrateLegacy(options) {
    const settings = options || {};
    const storage = settings.storage || root.localStorage;
    if (!storage) throw new Error('Legacy localStorage is unavailable');
    const existing = await read();
    if (existing !== null) return { migrated: false, reason: 'indexeddb-already-populated' };

    const raw = storage.getItem(LEGACY_KEY);
    if (!raw) return { migrated: false, reason: 'legacy-data-not-found' };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      throw new Error('Legacy localStorage data is not valid JSON');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Legacy snapshot has an invalid shape');
    }
    for (const key of ['tasks', 'habits', 'money', 'notes']) {
      if (!Array.isArray(parsed[key])) throw new Error('Legacy snapshot is missing collection: ' + key);
    }
    await write(parsed);
    return { migrated: true, reason: 'copied', collections: {
      tasks: parsed.tasks.length,
      habits: parsed.habits.length,
      money: parsed.money.length,
      notes: parsed.notes.length
    }};
  }

  async function clear() {
    const db = await open();
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const done = transactionDone(tx);
      tx.objectStore(STORE).delete(SNAPSHOT_KEY);
      await done;
      return true;
    } finally {
      db.close();
    }
  }

  root.PulseStorage = Object.freeze({
    open,
    read,
    write,
    migrateLegacy,
    clear,
    databaseName: DB_NAME,
    legacyKey: LEGACY_KEY
  });
})(typeof window !== 'undefined' ? window : globalThis);
