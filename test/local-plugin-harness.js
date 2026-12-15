"use strict";
// Runs the real manager overlays and the Developer Mode files in a vm sandbox
// with a fake DOM, a fake IndexedDB, and a small CM3 host.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const { FakeElement, makeDocument } = require("./fake-dom");
const { managerFiles } = require("./plugin-manager-source");
const { loadSharedTables } = require("./shared-test-apis");

const root = path.resolve(__dirname, "..");
const LOCAL_FILES = ["local-plugin-package.js", "local-plugin-store.js", "local-plugins.js", "local-plugin-panel.js"]
  .map((name) => "./zoidium/" + name);

// File handles are cloneable in a browser, but their test doubles are not.
const clone = ({ handle, ...record }) => ({ ...structuredClone(record), handle });

// Databases outlive one sandbox, like a page reload.
function createIndexedDB(tables = new Map()) {
  const later = (action) => setImmediate(action);
  return {
    tables,
    open() {
      const request = {};
      later(() => {
        const table = tables.get("plugins") || new Map();
        request.result = {
          createObjectStore() { tables.set("plugins", table); },
          close() {},
          transaction() {
            const transaction = {};
            const run = (action) => {
              const result = {};
              later(() => {
                result.result = action();
                transaction.oncomplete();
              });
              return result;
            };
            transaction.objectStore = () => ({
              getAll: () => run(() => Array.from(tables.get("plugins").values(), clone)),
              put: (record) => run(() => { tables.get("plugins").set(record.id, clone(record)); }),
              delete: (id) => run(() => { tables.get("plugins").delete(id); }),
            });
            return transaction;
          },
        };
        if (!tables.has("plugins")) request.onupgradeneeded();
        request.onsuccess();
      });
      return request;
    },
  };
}

// The shared card builder uses innerHTML, which the fake DOM does not parse.
// This card has the same classes; a browser covers the real markup.
function installCardBuilder(manager) {
  manager.createPluginCard = (plugin, onToggle) => {
    const make = (tag, className, parent) => {
      const node = new FakeElement(tag);
      node.className = className;
      if (parent) parent.appendChild(node);
      return node;
    };
    const card = make("div", "zoidium-plugin-entry");
    card.dataset.pluginId = plugin.id;
    const body = make("details", "zp-detail-body", card);
    const label = make("label", "zoidium-plugin-switch", body);
    const toggle = make("input", "", label);
    make("div", "zp-detail-content", body);
    make("div", "zoidium-plugin-error", card).hidden = true;
    manager.pluginStates.set(plugin.id, {
      plugin, card, toggle, manifest: null, bundleAssets: null, packagePromise: null,
      effectCache: new Map(), groupCache: new Map(), replacedObjectTypes: [], runtimeModules: [],
      activationStarted: false, enablePromise: null, lastError: null,
    });
    toggle.addEventListener("change", () => onToggle(toggle.checked));
    return card;
  };
}

function createHost(options = {}) {
  const storage = options.storage || new Map();
  const confirms = [];
  const notices = [];
  const logs = [];
  const types = new Map();
  const list = (owner) => {
    if (!types.has(owner)) types.set(owner, []);
    return types.get(owner);
  };
  const document = makeDocument();
  document.dispatchEvent = () => {};
  class Effect {}
  class Material {}
  class Object3D {}
  Effect.fnList = {};
  Effect.create = (type) => {
    const effect = new Effect();
    effect.properties = { add() {}, name: { set() {} }, missingDependency: { load() {} } };
    effect.type = type;
    const factory = Effect.fnList[type];
    effect.ready = Promise.resolve(factory).then((build) => build.call(effect));
    effect.load = async (data) => { await effect.ready; return effect.load(data); };
    return effect;
  };
  Material.fnList = {};
  const sandbox = {
    console: Object.fromEntries(["log", "info", "warn", "error"].map((level) => [level, (...args) => logs.push([level, ...args])])),
    ZoidiumPluginApis: loadSharedTables(),
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
    },
    location: { search: options.search || "", href: "https://zoidium.test/", origin: "https://zoidium.test" },
    indexedDB: "indexedDB" in options ? options.indexedDB : createIndexedDB(),
    document, URL, URLSearchParams, TextEncoder, crypto: webcrypto, isSecureContext: true, structuredClone,
    btoa: (value) => Buffer.from(value, "binary").toString("base64"),
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    setTimeout, clearTimeout, setImmediate, addEventListener() {},
    PZ: {
      effect: Effect, material: Material, object3d: Object3D,
      property: { type: { TEXT: 1 } },
      ui: { objectTypes: { get: list } },
      zoidium: { define(name, api) { this[name] = api; } },
    },
    ZoidiumUI: {
      closeWindows() {},
      notify: (notice) => notices.push(notice),
      async confirm(dialog) {
        confirms.push(dialog);
        return options.confirm ? options.confirm(dialog) : true;
      },
    },
    ...options.globals,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const run = (file) => vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), sandbox, { filename: file });
  for (const file of managerFiles().filter((file) => file !== "./plugins/plugin-manager.js")) run(file);
  for (const file of LOCAL_FILES) run(file);
  const manager = sandbox.ZoidiumPluginManagerInternals;
  installCardBuilder(manager);
  const panel = new FakeElement("section");
  const host = {
    sandbox, manager, storage, confirms, notices, logs, panel, run,
    effects: list(Effect),
    text: () => collectText(panel),
    entry: (id) => manager.localPlugins.entries.get(id),
    phase: (id) => host.entry(id).card.dataset.phase || "disabled",
    async mount(builtIns = ["core", "native-fx"]) {
      await manager.mountLocalPlugins(panel, { plugins: builtIns.map((id) => ({ id })) });
      return host;
    },
  };
  return host;
}

function collectText(node) {
  return [node.textContent, ...node.children.map(collectText)].filter(Boolean).join("\n");
}

// Open the editor again with the same browser data.
function reopen(host, options = {}) {
  return createHost({ storage: host.storage, indexedDB: host.sandbox.indexedDB, ...options });
}

function file(name, content) {
  const source = typeof content === "string" ? content : JSON.stringify(content);
  return { name, size: Buffer.byteLength(source), text: async () => source };
}

function bundle(overrides = {}, assets = {}) {
  return {
    schemaVersion: 1,
    manifest: {
      schemaVersion: 1, id: "my-plugin", name: "My Plugin", author: "Author", version: "1",
      modules: [{ id: "main", source: "./main.js" }], ...overrides,
    },
    assets: { text: { "/main.js": "window.events.push('start'); module.exports = { activate() {}, deactivate() { window.events.push('stop'); } };", ...assets }, json: {} },
  };
}

async function waitFor(check) {
  for (let turn = 0; turn < 200; turn += 1) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("The expected state was not reached.");
}

module.exports = { LOCAL_FILES, createHost, createIndexedDB, reopen, file, bundle, waitFor };
