"use strict";

// Shared in-memory DOM, IndexedDB and sandbox harness for the restore database tests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { FakeElement } = require("./restore-fake-element");

const root = path.join(__dirname, "..", "..");

const RESTORE_SOURCES = (() => {
  // After the split this loads the part files in browser order; before it,
  // the single entry file. The assertions below are unchanged either way.
  const parts = [
    "zoidium/project-restore-store.js",
    "zoidium/project-restore-snapshots.js",
    "zoidium/project-restore-toasts.js",
    "zoidium/project-restore-actions.js",
    "zoidium/project-restore.js",
  ];
  if (parts.every((relative) => fs.existsSync(path.join(root, relative)))) {
    return parts.map((relative) => fs.readFileSync(path.join(root, relative), "utf8"));
  }
  return [
    fs.readFileSync(path.join(root, "zoidium", "project-restore.js"), "utf8"),
  ];
})();

function flush(rounds = 16) {
  let chain = Promise.resolve();
  for (let index = 0; index < rounds; index += 1) {
    chain = chain.then(() => new Promise((resolve) => setImmediate(resolve)));
  }
  return chain;
}

function notFoundError(message) {
  const error = new Error(message);
  error.name = "NotFoundError";
  return error;
}

function versionError(requested, existing) {
  const error = new Error(
    `The requested version (${requested}) is less than the existing version (${existing}).`,
  );
  error.name = "VersionError";
  return error;
}

// Minimal IndexedDB double with real version semantics: opening below the
// stored version fails with VersionError, opening above runs an upgrade, and
// opening without a version uses the stored version untouched.
class FakeIndexedDB {
  constructor(seed) {
    this.databases = seed || {};
    this.openCalls = [];
  }

  open(name, version) {
    this.openCalls.push({ name, version });
    const request = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    };
    setImmediate(() => {
      const existing = this.databases[name];
      const requested = version === undefined
        ? (existing ? existing.version : 1)
        : version;
      if (!existing) {
        this.databases[name] = { version: requested, stores: {} };
        const connection = makeConnection(this, name);
        request.result = connection;
        if (request.onupgradeneeded) {
          request.onupgradeneeded({ target: request, oldVersion: 0, newVersion: requested });
        }
        if (request.onsuccess) request.onsuccess({ target: request });
        return;
      }
      if (requested < existing.version) {
        request.error = versionError(requested, existing.version);
        if (request.onerror) request.onerror({ target: request });
        return;
      }
      const connection = makeConnection(this, name);
      request.result = connection;
      if (requested > existing.version) {
        const oldVersion = existing.version;
        existing.version = requested;
        if (request.onupgradeneeded) {
          request.onupgradeneeded({ target: request, oldVersion, newVersion: requested });
        }
      }
      if (request.onsuccess) request.onsuccess({ target: request });
    });
    return request;
  }
}

function makeConnection(idb, name) {
  const entry = () => idb.databases[name];
  return {
    get version() {
      return entry().version;
    },
    objectStoreNames: {
      contains(storeName) {
        return Object.prototype.hasOwnProperty.call(entry().stores, storeName);
      },
    },
    createObjectStore(storeName, options) {
      const stores = entry().stores;
      if (!stores[storeName]) {
        stores[storeName] = {
          keyPath: (options && options.keyPath) || "id",
          records: new Map(),
        };
      }
      return { createIndex() {} };
    },
    transaction(storeNames, mode) {
      const storeName = Array.isArray(storeNames) ? storeNames[0] : storeNames;
      const stores = entry().stores;
      if (!Object.prototype.hasOwnProperty.call(stores, storeName)) {
        throw notFoundError(`No object store named ${storeName}.`);
      }
      const store = stores[storeName];
      void mode;
      const transaction = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        pending: 0,
        done: false,
      };
      const previous = Object.fromEntries(Object.entries(stores).map(([name, value]) => [name, new Map(value.records)]));
      function abort(error) {
        transaction.done = true;
        transaction.error = error || new Error("Transaction aborted");
        for (const [name, records] of Object.entries(previous)) stores[name].records = records;
        queueMicrotask(() => transaction.onabort?.({ target: transaction }));
      }
      function finish() {
        if (transaction.pending === 0 && !transaction.done) {
          transaction.done = true;
          queueMicrotask(() => {
            if (transaction.oncomplete) transaction.oncomplete({ target: transaction });
          });
        }
      }
      function track(apply) {
        const op = { result: undefined, error: null, onsuccess: null, onerror: null };
        transaction.pending += 1;
        queueMicrotask(() => {
          let failed = null;
          try {
            op.result = apply();
          } catch (error) {
            failed = error;
            op.error = error;
          }
          if (failed) {
            if (op.onerror) op.onerror({ target: op });
            abort(failed);
          } else if (op.onsuccess) {
            try { op.onsuccess({ target: op }); }
            catch (error) { abort(error); }
          }
          transaction.pending -= 1;
          finish();
        });
        return op;
      }
      return {
        abort: () => abort(),
        get error() { return transaction.error; },
        objectStore(name) {
          const store = stores[name || storeName];
          return {
            getAll() {
              return track(() => Array.from(store.records.values()));
            },
            getAllKeys() {
              return track(() => Array.from(store.records.keys()));
            },
            get(key) {
              return track(() => store.records.get(key));
            },
            add(record) {
              return track(() => {
                if (store.records.has(record[store.keyPath])) throw new Error("Duplicate restore point");
                store.records.set(record[store.keyPath], record);
              });
            },
            put(record) {
              return track(() => {
                store.records.set(record[store.keyPath], record);
                return record[store.keyPath];
              });
            },
            delete(key) {
              return track(() => {
                store.records.delete(key);
                return undefined;
              });
            },
            clear() {
              return track(() => {
                store.records.clear();
                return undefined;
              });
            },
          };
        },
        get oncomplete() {
          return transaction.oncomplete;
        },
        set oncomplete(handler) {
          transaction.oncomplete = handler;
        },
        get onerror() {
          return transaction.onerror;
        },
        set onerror(handler) {
          transaction.onerror = handler;
        },
        get onabort() {
          return transaction.onabort;
        },
        set onabort(handler) {
          transaction.onabort = handler;
        },
      };
    },
  };
}

function seedV1Database() {
  return {
    "zoidium-restore-points": {
      version: 1,
      stores: {
        snapshots: {
          keyPath: "id",
          records: new Map([
            ["v1-point", {
              id: "v1-point",
              createdAt: Date.now() - 60000,
              projectName: "legacy project",
              size: 12,
              assetCount: 2,
              blob: { size: 12 },
              fingerprint: "fp-legacy",
              automatic: false,
            }],
          ]),
        },
      },
    },
  };
}

function seedV2Database() {
  return {
    "zoidium-restore-points": {
      version: 2,
      stores: {
        snapshots: {
          keyPath: "id",
          records: new Map([
            ["v2-point", {
              id: "v2-point",
              createdAt: Date.now() - 60000,
              format: 2,
              projectName: "split project",
              size: 90,
              assetCount: 1,
              projectBlob: { size: 30 },
              assetRefs: [{ id: "asset-1", name: "clip.png", size: 60, type: "image/png" }],
              fingerprint: "fp-split",
              automatic: true,
            }],
          ]),
        },
        assets: {
          keyPath: "id",
          records: new Map([
            ["asset-1", { id: "asset-1", blob: { size: 60 }, size: 60, type: "image/png" }],
          ]),
        },
      },
    },
  };
}

function seedFutureDatabase() {
  return {
    "zoidium-restore-points": {
      version: 3,
      stores: {
        snapshots: {
          keyPath: "id",
          records: new Map([
            ["future-point", {
              id: "future-point",
              createdAt: Date.now() - 60000,
              projectName: "future project",
              size: 20,
              assetCount: 0,
              blob: { size: 20 },
              fingerprint: "fp-future",
              automatic: true,
            }],
          ]),
        },
      },
    },
  };
}

function loadRestore(options = {}) {
  const idb = new FakeIndexedDB(options.seed || {});
  const timeouts = [];
  const intervals = [];
  const globalListeners = {};
  const documentListeners = {};
  const menubarTabs = [];
  const downloads = [];
  let timerId = 0;

  const documentObject = {
    body: new FakeElement("body"),
    activeElement: null,
    createElement(tag) {
      return new FakeElement(tag);
    },
    querySelector() {
      return null;
    },
    addEventListener(type, listener) {
      if (!documentListeners[type]) documentListeners[type] = [];
      documentListeners[type].push(listener);
    },
  };

  const storage = new Map();
  if (options.localStorage) {
    Object.entries(options.localStorage).forEach(([key, value]) => storage.set(key, value));
  }

  const editor = {
    project: { id: "project-1" },
    confirmIfDirty: () => true,
    loadProject: async () => ({ ui: {} }),
    ...(options.editor || {}),
  };

  const projectFiles = {
    fileNameForProject: (name) => `${(name && String(name).trim()) || "project"}.pz`,
    displayNameForUi: (name) => (name && String(name).trim()) || "project",
    getProjectName: () => "project",
    setProjectName: (target, value) => String(value || "project"),
    setRawProjectName: () => {},
    getProjectRevision: () => 0,
    createArchive: async () => ({
      blob: new Blob(["0123456789"]),
      projectName: "project",
      assetCount: 0,
      fingerprint: "fp-test",
    }),
    fingerprintArchive: async () => "fp-test",
    openValidatedArchive: async () => ({}),
    isProjectDataError: () => false,
    triggerDownload: (blob, filename) => downloads.push({ blob, filename }),
    refuseDuringExport: () => false,
    backupBeforeReplace: async () => ({}),
    ...(options.projectFiles || {}),
  };

  const sandbox = {
    crypto: require("node:crypto").webcrypto,
    Uint8Array,
    PZ: {
      zoidium: { projectFiles },
      ui: { generateIcon: () => new FakeElement("svg") },
      archive: class Archive {
        async untar() {}
        addFile() {}
        async tar() {
          return { size: 1 };
        }
      },
    },
    CM: editor,
    document: documentObject,
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    indexedDB: idb,
    ZoidiumUI: {
      createPageHeader: () => new FakeElement("header"),
      createMenubarTab: (tab) => {
        menubarTabs.push(tab);
        return {};
      },
      createButton: (options) => {
        const button = new FakeElement("button");
        button.textContent = (options && options.title) || "";
        const extra = options && options.className ? String(options.className).split(/\s+/) : [];
        button.classList.add("proprow", "propbutton", ...extra.filter(Boolean));
        if (options && typeof options.onClick === "function") {
          button.addEventListener("click", options.onClick);
        }
        return button;
      },
      confirm: options.confirm || (async () => true),
      controls: {
        note: (message, variant) => {
          const note = new FakeElement("p");
          note.classList.add("zoidium-note");
          if (variant) note.classList.add(variant);
          note.textContent = message || "";
          return { element: note };
        },
      },
    },
    MutationObserver: class MutationObserver {
      observe() {}
      disconnect() {}
    },
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = (init && init.detail) || {};
      }
    },
    setTimeout: (...args) => {
      timeouts.push(args);
      timerId += 1;
      return timerId;
    },
    clearTimeout: () => {},
    setInterval: (...args) => {
      intervals.push(args);
      timerId += 1;
      return timerId;
    },
    clearInterval: () => {},
    addEventListener: (type, listener) => {
      if (!globalListeners[type]) globalListeners[type] = [];
      globalListeners[type].push(listener);
    },
    dispatchEvent: () => true,
    location: { reload: () => {} },
    console,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  RESTORE_SOURCES.forEach((source, index) => {
    vm.runInContext(source, sandbox, { filename: `project-restore-part-${index}.js` });
  });

  const panel = menubarTabs.length ? menubarTabs[0].panel : null;
  // These action tests exercise the visible Restore tab.
  if (panel) panel.style.display = "block";
  const toasts = () => documentObject.body.children.filter(
    (child) => child.tagName === "ASIDE",
  );
  const errorToasts = () => toasts().filter(
    (toast) => toast.classList.contains("is-error")
      && toast.querySelector(".zoidium-project-toast-title").textContent === "Error!",
  );
  return {
    sandbox, idb, panel, editor, projectFiles, downloads, storage,
    timeouts, intervals, globalListeners, documentListeners, toasts, errorToasts,
  };
}

function listEntries(harness) {
  assert.ok(harness.panel, "expected the Restore panel to be created");
  return harness.panel.querySelector(".zoidium-restore-list").children;
}

function seedAutomaticSnapshots(count, options = {}) {
  const now = Date.now();
  const records = new Map();
  for (let index = 0; index < count; index += 1) {
    const ageHours = typeof options.ageHours === "function"
      ? options.ageHours(index)
      : (options.ageHours || 0);
    const title = typeof options.title === "function"
      ? options.title(index)
      : (options.title || "project");
    records.set(`auto-${index}`, {
      id: `auto-${index}`,
      createdAt: now - ageHours * 60 * 60 * 1000 - index * 1000,
      projectName: title,
      size: 10,
      assetCount: 0,
      blob: new Blob(["0123456789"]),
      fingerprint: `fp-${index}`,
      automatic: true,
    });
  }
  return {
    "zoidium-restore-points": {
      version: 2,
      stores: {
        snapshots: { keyPath: "id", records },
        assets: { keyPath: "id", records: new Map() },
      },
    },
  };
}

function clickBackupNow(harness) {
  harness.panel.querySelector(".zoidium-restore-backup-control").children[0].click();
}

function runAllTimeouts(harness) {
  const pending = harness.timeouts.splice(0);
  pending.forEach(([callback]) => callback());
}

module.exports = { loadRestore, seedAutomaticSnapshots, flush, FakeIndexedDB, listEntries,
  clickBackupNow, runAllTimeouts, seedV1Database, seedV2Database, seedFutureDatabase };
