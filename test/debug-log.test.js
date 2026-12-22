"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const debugLogSources = (() => {
  // The split loads the part files in browser order; assertions below are
  // unchanged.
  const parts = [
    "zoidium/debug-journal.js",
    "zoidium/debug-crash-analysis.js",
    "zoidium/debug-crash.js",
    "zoidium/debug-log.js",
  ];
  if (parts.every((relative) => fs.existsSync(path.join(__dirname, "..", relative)))) {
    return parts.map((relative) => fs.readFileSync(path.join(__dirname, "..", relative), "utf8"));
  }
  return [
    fs.readFileSync(path.join(__dirname, "..", "zoidium", "debug-log.js"), "utf8"),
  ];
})();

function storage(values) {
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
  };
}

function eventTarget() {
  const listeners = new Map();
  return {
    listeners,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    dispatch(type, event = {}) {
      for (const listener of listeners.get(type) || []) listener(event);
    },
  };
}

// Timers are deferred: a test decides when coalesced journal writes run.
function createTimers() {
  const pending = new Map();
  let lastId = 0;
  return {
    setTimeout(callback) {
      lastId += 1;
      pending.set(lastId, callback);
      return lastId;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    run() {
      for (const [id, callback] of [...pending]) {
        pending.delete(id);
        callback();
      }
    },
  };
}

function loadDebugLog(localValues, sessionValues, options = {}) {
  const timers = createTimers();
  const windowEvents = eventTarget();
  const documentEvents = eventTarget();
  const document = {
    ...documentEvents,
    visibilityState: "visible",
    createElement(tagName) {
      if (tagName === "canvas") return { getContext() { return null; } };
      return { style: {}, appendChild() {}, remove() {}, click() {} };
    },
  };
  let id = options.idStart || 0;
  const PZ = {
    zoidium: {
      define(name, api) {
        this[name] = api;
        return api;
      },
      getDebugPlugins() {
        return options.plugins || [];
      },
      getDebugProjectUsage() {
        return options.projectUsage || {
          totalInstances: 0,
          missingInstances: 0,
          items: [],
        };
      },
    },
  };
  const context = {
    Blob,
    Date,
    Error,
    Math,
    PZ,
    URL,
    ZOIDIUM_RUNTIME: { version: "test", policy: {} },
    addEventListener: windowEvents.addEventListener,
    console: { error() {}, warn() {} },
    crypto: { randomUUID: () => `id-${++id}` },
    devicePixelRatio: 1,
    dispatchEvent() {},
    document,
    innerHeight: 720,
    innerWidth: 1280,
    localStorage: storage(localValues),
    location: { href: "http://127.0.0.1/", origin: "http://127.0.0.1" },
    navigator: {
      hardwareConcurrency: 8,
      language: "en",
      platform: "test",
      userAgent: "Mozilla/5.0 Chrome/120.0.0.0",
    },
    open() {},
    performance: options.performance || {},
    PerformanceObserver: options.PerformanceObserver,
    CM: options.editor,
    screen: { height: 1080, width: 1920 },
    sessionStorage: storage(sessionValues),
    setInterval() { return 1; },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  };
  context.window = context;
  vm.createContext(context);
  debugLogSources.forEach((source, index) => {
    vm.runInContext(source, context, { filename: `debug-log-part-${index}.js` });
  });
  return {
    api: context.ZOIDIUM_DEBUG_LOG,
    context,
    documentEvents,
    runTimers: timers.run,
    windowEvents,
  };
}

test("a project operation error is logged without opening emergency controls", () => {
  const { api, context, windowEvents } = loadDebugLog(new Map(), new Map());
  const emergency = [];
  context.__zoidiumDebugParts.ui.mountEmergencyControls = source => emergency.push(source);

  windowEvents.dispatch("zoidium:project-error", {
    detail: { error: new Error("Invalid project"), type: "application/octet-stream" },
  });
  assert.ok(api.getSnapshot().exceptions.some(entry =>
    entry.source === "project operation" && entry.message === "Invalid project" &&
    entry.fileType === "application/octet-stream"));
  assert.deepEqual(emergency, []);

  windowEvents.dispatch("zoidium:extension-load-error", { detail: new Error("Initialization failed") });
  assert.deepEqual(emergency, ["extension bootstrap"]);
});

test("an exception survives a crashed page session and appears after reload", () => {
  const localValues = new Map();
  const sessionValues = new Map();
  const usage = {
    totalInstances: 850,
    missingInstances: 0,
    items: [{
      pluginId: "native-fx",
      pluginName: "Native FX",
      kind: "effect",
      itemId: "echo",
      itemName: "Echo",
      count: 850,
      missingCount: 0,
    }],
  };
  const first = loadDebugLog(localValues, sessionValues, { projectUsage: usage });
  first.windowEvents.dispatch("zoidium:ready", { detail: { failedScripts: [] } });
  const error = new Error("Echo allocation failed");
  error.stack = "Error: Echo allocation failed\n at /plugins/native-fx/native-fx.js:10:2";
  first.windowEvents.dispatch("error", {
    error,
    filename: "/plugins/native-fx/native-fx.js",
    lineno: 10,
    colno: 2,
  });
  for (let index = 0; index < 150; index += 1) {
    first.api.record("noise", { index });
  }

  assert.match(localValues.get("zoidium.debug-log.journal.v2"), /Echo allocation failed/);

  // A renderer crash does not emit pagehide. Loading again with the same tab
  // storage must recover the still-active session.
  const second = loadDebugLog(localValues, sessionValues, { idStart: 20 });
  const snapshot = second.api.getSnapshot();
  const previous = snapshot.previousSessions.at(-1);

  assert.equal(previous.status, "interrupted");
  assert.equal(previous.exitReason, "no-clean-page-shutdown");
  assert.ok(snapshot.exceptions.some((entry) => entry.message === "Echo allocation failed"));
  assert.equal(snapshot.crashAnalysis.category, "uncaught-exception");
  assert.equal(snapshot.crashAnalysis.candidatePlugins[0].id, "native-fx");
  assert.equal(snapshot.crashAnalysis.candidatePlugins[0].evidence, "error-reference");
  assert.equal(snapshot.crashAnalysis.candidatePlugins[0].instanceCount, 850);
});

test("pagehide marks a normal reload as closed instead of interrupted", () => {
  const localValues = new Map();
  const sessionValues = new Map();
  const first = loadDebugLog(localValues, sessionValues);

  first.windowEvents.dispatch("pagehide", { persisted: false });
  const second = loadDebugLog(localValues, sessionValues, { idStart: 20 });
  const previous = second.api.getSnapshot().previousSessions.at(-1);

  assert.equal(previous.status, "closed");
  assert.equal(previous.exitReason, "pagehide");
});

test("health samples are retained for memory-pressure analysis", () => {
  const localValues = new Map();
  const sessionValues = new Map();
  const first = loadDebugLog(localValues, sessionValues, {
    performance: {
      memory: {
        usedJSHeapSize: 950,
        totalJSHeapSize: 975,
        jsHeapSizeLimit: 1000,
      },
    },
  });

  first.runTimers();
  const second = loadDebugLog(localValues, sessionValues, { idStart: 20 });
  const snapshot = second.api.getSnapshot();

  assert.equal(snapshot.crashAnalysis.category, "memory-pressure");
  assert.equal(snapshot.previousSessions.at(-1).health.maxHeapRatio, 0.95);
});

test("plugin usage milestones survive a crash during project load", () => {
  const localValues = new Map();
  const sessionValues = new Map();
  const first = loadDebugLog(localValues, sessionValues);
  first.documentEvents.dispatch("zoidium:project-load-start", {
    detail: { pluginCount: 1 },
  });
  first.documentEvents.dispatch("zoidium:plugin-usage-progress", {
    detail: {
      pluginId: "native-fx",
      pluginName: "Native FX",
      kind: "effect",
      itemId: "echo",
      itemName: "Echo",
      count: 1024,
    },
  });

  const second = loadDebugLog(localValues, sessionValues, { idStart: 20 });
  const analysis = second.api.getSnapshot().crashAnalysis;
  const candidate = analysis.candidatePlugins.find((plugin) => plugin.id === "native-fx");

  assert.equal(analysis.category, "unclean-session-end");
  assert.equal(candidate.evidence, "project-workload");
  assert.equal(candidate.instanceCount, 1024);
  assert.equal(candidate.topItems[0].id, "echo");
});

test("a burst of routine records costs one coalesced journal write", () => {
  const localValues = new Map();
  const sessionValues = new Map();
  let journalWrites = 0;
  class CountingMap extends Map {
    set(key, value) {
      if (key === "zoidium.debug-log.journal.v2") journalWrites += 1;
      return super.set(key, value);
    }
  }
  const countingValues = new CountingMap();
  const first = loadDebugLog(countingValues, sessionValues);
  first.runTimers();
  const before = journalWrites;
  for (let index = 0; index < 300; index += 1) {
    first.api.record("noise", { index });
  }
  assert.equal(journalWrites, before, "routine records wait for the scheduled write");
  first.runTimers();
  assert.equal(journalWrites, before + 1);
});

test("repeated global errors retain a count without synchronous writes or UI spam", () => {
  const local = new Map();
  const loaded = loadDebugLog(local, new Map());
  let writes = 0;
  let mounts = 0;
  loaded.context.localStorage.setItem = (key, value) => { writes += 1; local.set(key, value); };
  loaded.context.document.createElement = () => { mounts += 1; return {}; };
  const error = new Error("Repeated render failure");
  for (let i = 0; i < 100; i += 1) loaded.windowEvents.dispatch("error", { error });
  assert.equal(writes, 1);
  assert.equal(mounts, 0);
  loaded.runTimers();
  assert.equal(writes, 2);
  const snapshot = loaded.api.getSnapshot();
  const events = snapshot.events.filter((entry) => entry.source === "window.error");
  assert.equal(events.length, 1);
  assert.equal(events[0].repetitions, 100);
  assert.equal(snapshot.exceptions.at(-1).repetitions, 100);
  loaded.windowEvents.dispatch("unhandledrejection", { reason: new Error("Async failure") });
  assert.ok(loaded.api.getSnapshot().exceptions.some((entry) => entry.message === "Async failure"));
});

test("a warning repeated every frame is journaled once with a count", () => {
  const local = new Map();
  const loaded = loadDebugLog(local, new Map());
  let writes = 0;
  loaded.context.localStorage.setItem = (key, value) => { writes += 1; local.set(key, value); };
  loaded.windowEvents.dispatch("load", {});
  for (let i = 0; i < 1000; i += 1) loaded.context.console.warn("THREE.Matrix3: .getInverse() can't invert matrix");
  loaded.context.console.warn("A different warning");
  loaded.context.console.warn("THREE.Matrix3: .getInverse() can't invert matrix", { detail: 1 });
  loaded.runTimers();
  assert.ok(writes <= 2);
  const events = loaded.api.getSnapshot().events.filter((entry) => entry.type === "console");
  const repeated = events.filter((entry) => /getInverse/.test(entry.message));
  assert.equal(repeated.length, 2);
  assert.equal(repeated[0].repetitions, 1000);
  assert.ok(events.some((entry) => entry.message === "A different warning"));
});

test("WebGL diagnostics release their probe and reuse collected information", () => {
  const loaded = loadDebugLog(new Map(), new Map());
  let created = 0;
  let released = 0;
  loaded.context.document.createElement = () => {
    created += 1;
    return { getContext() { return { getExtension(name) {
      return name === "WEBGL_lose_context" ? { loseContext() { released += 1; } } : null;
    } }; } };
  };
  for (let i = 0; i < 25; i += 1) assert.equal(loaded.api.getSnapshot().environment.webgl.supported, true);
  assert.equal(created, 1);
  assert.equal(released, 1);
});

test("context loss records evidence and shows one save/reload notification", () => {
  const loaded = loadDebugLog(new Map(), new Map());
  const notifications = [];
  loaded.context.ZoidiumUI = { notify: (detail) => notifications.push(detail) };
  loaded.documentEvents.dispatch("webglcontextlost");
  loaded.documentEvents.dispatch("webglcontextlost");
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].message, /Save.*reload/);
  assert.equal(loaded.api.getSnapshot().events.filter((entry) => entry.type === "webgl-context-lost").length, 2);
});


test("long task warnings include bounded counters without project data or WebGL calls", () => {
  let deliver;
  const editor = { project: { secret: "private-project" },
    mainViewport: { renderer: { info: { memory: { geometries: 7, textures: 8 }, programs: { length: 9 } },
      getContext() { throw new Error("Diagnostics must not query WebGL"); } } },
    history: { undoStack: { length: 10 }, redoStack: { length: 2 } } };
  const loaded = loadDebugLog(new Map(), new Map(), { editor,
    PerformanceObserver: class { constructor(callback) { deliver = callback; } observe() {} } });
  deliver({ getEntries: () => [{ duration: 1200 }] });
  let event = loaded.api.getSnapshot().events.find(entry => entry.type === "long-task");
  assert.ok(event);
  assert.equal(JSON.stringify(event).includes("private-project"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(event).filter(([key]) => /^(renderer|undoEntries|redoEntries)/.test(key))))),
    { rendererGeometries: 7, rendererTextures: 8, rendererPrograms: 9, undoEntries: 10, redoEntries: 2 });
  editor.mainViewport = null;
  deliver({ getEntries: () => [{ duration: 1300 }] });
  event = loaded.api.getSnapshot().events.filter(entry => entry.type === "long-task").at(-1);
  assert.equal(event.rendererTextures, null);
});
