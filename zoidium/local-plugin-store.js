// Local plugins: stored files. One IndexedDB record holds one plugin, so an
// update in one tab never rewrites the plugins that another tab changed.
"use strict";

(function (root) {
  const DATABASE = "zoidium-local-plugins";
  const STORE = "plugins";
  const OPEN_TIMEOUT = 5000;

  function isRecord(value) {
    return Boolean(value) && typeof value.id === "string" && typeof value.name === "string" &&
      typeof value.fileName === "string" && typeof value.source === "string" &&
      typeof value.enabled === "boolean" && (value.format === "bundle" || value.format === "script");
  }

  function openDatabase(indexedDB, timeout) {
    return new Promise((resolve, reject) => {
      if (!indexedDB) throw new Error("This browser has no IndexedDB.");
      let settled = false;
      const finish = (action, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        action(value);
      };
      // A blocked or broken database must not hold back the editor.
      const timer = setTimeout(() => finish(reject, new Error("Browser storage did not respond.")), timeout);
      let request;
      try {
        request = indexedDB.open(DATABASE, 1);
      } catch (error) {
        finish(reject, error);
        return;
      }
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
      request.onerror = () => finish(reject, request.error || new Error("Browser storage failed."));
      request.onblocked = () => finish(reject, new Error("Another tab blocks browser storage."));
      request.onsuccess = () => {
        const database = request.result;
        if (settled) {
          database.close();
          return;
        }
        database.onversionchange = () => database.close();
        finish(resolve, database);
      };
    });
  }

  function createStore({ indexedDB = root.indexedDB, timeout = OPEN_TIMEOUT } = {}) {
    const memory = new Map();
    let opening = null;
    let failure = null;

    // Null means that this session keeps its plugins in memory.
    function database() {
      opening ||= openDatabase(indexedDB, timeout).catch((error) => {
        failure = error;
        console.warn("[Zoidium] local plugin storage is unavailable:", error);
        return null;
      });
      return opening;
    }

    async function transact(mode, action) {
      const db = await database();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = action(transaction.objectStore(STORE));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = () => reject(transaction.error || new Error("Browser storage failed."));
        transaction.onabort = () => reject(transaction.error || new Error("Browser storage failed."));
      });
    }

    return {
      // The reason why plugins last only until the page closes, or null.
      unavailable: () => failure,
      async list() {
        if (!await database()) return Array.from(memory.values());
        const records = await transact("readonly", (store) => store.getAll());
        return records.filter((record) => {
          if (isRecord(record)) return true;
          console.warn("[Zoidium] skipped a damaged local plugin record:", record?.id);
          return false;
        });
      },
      async put(record) {
        if (await database()) await transact("readwrite", (store) => store.put(record));
        else memory.set(record.id, record);
      },
      async remove(id) {
        if (await database()) await transact("readwrite", (store) => store.delete(id));
        else memory.delete(id);
      },
    };
  }

  const api = { createStore, isRecord };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ZoidiumLocalPluginStore = api;
})(globalThis);
