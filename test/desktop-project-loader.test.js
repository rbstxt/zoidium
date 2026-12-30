"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function harness(options = {}) {
  const history = [];
  const events = [];
  const listeners = new Map();
  const calls = [];
  const bridge = {
    onFile(callback) { this.receive = callback; },
    ready() { calls.push("ready"); },
    complete(id) { calls.push(["complete", id]); },
  };
  class Archive {
    async untar(file) {
      calls.push(["untar", file.name]);
      this.files = [
        { name: "project", data: '{"sequence":{},"media":[]}' },
        { name: "zoidium.json", data: new TextEncoder().encode('{"name":"Saved project"}') },
      ];
    }
    peekFile(name) { return this.files.find((entry) => entry.name === name); }
  }
  class Editor {
    confirmIfDirty() { calls.push("confirm"); return this.approved !== false; }
    showFilePicker(callback) { this.pick = callback; }
    async loadProject() { calls.push("load"); this.duringLoad?.(); return this.nextProject; }
    new() { calls.push("native new"); this.project = this.nextProject; }
  }
  class History {
    undo() { history.push("undo"); }
    redo() { history.push("redo"); }
  }
  const PZ = { archive: Archive, ui: { editor: Editor, history: History }, zoidium: { define(name, value) { this[name] = value; } } };
  const window = {
    PZ, Blob, File, ZoidiumDesktopProjects: bridge,
    addEventListener(name, callback) { listeners.set(name, callback); },
    dispatchEvent(event) { events.push(event); },
    async fetch(url) { calls.push(["fetch", url]); return new Response("archive bytes"); },
  };
  const io = require("./project-archive-harness.cjs").installArchive(window);
  if (options.timers) {
    window.setTimeout = options.timers.setTimeout;
    window.clearTimeout = options.timers.clearTimeout;
  }
  io.decode = async function (file) { const archive = new Archive(); await archive.untar(file); return archive; };
  window.__zoidiumRestoreParts = { panel: { createSnapshot: async () => { calls.push("backup"); } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../plugins/core/project-files-shared.js"), "utf8") + "\n" + fs.readFileSync(path.join(__dirname, "../plugins/core/project-unreadable-assets.js"), "utf8") + "\n" + fs.readFileSync(path.join(__dirname, "../plugins/core/project-replace-backup.js"), "utf8") + "\n" + fs.readFileSync(path.join(__dirname, "../plugins/core/project-files.js"), "utf8"), {
    window, Blob, ArrayBuffer, TextEncoder, TextDecoder, Uint8Array,
    CustomEvent: class { constructor(type, { detail }) { this.type = type; this.detail = detail; } },
  });
  const editor = new Editor();
  editor.project = { previous: true };
  editor.nextProject = { children: [] };
  window.CM = editor;
  return { window, editor, bridge, listeners, calls, events, history, History };
}

const file = () => new File(["project archive"], "Saved.PZ");

test("desktop and toolbar files run the same confirmed, validated loading path", async () => {
  const direct = harness();
  await direct.editor.open(file());
  const toolbar = harness();
  toolbar.editor.open();
  const input = { files: [file()], value: "filename" };
  await toolbar.editor.pick({ currentTarget: input });
  assert.deepEqual(direct.calls, toolbar.calls);
  assert.deepEqual(direct.events.map((event) => event.type), toolbar.events.map((event) => event.type));
  assert.equal(direct.editor.project, direct.editor.nextProject);
  assert.equal(direct.editor._zoidiumSaveFileHandle, null);
  assert.equal(input.value, "");
  assert.equal(direct.window.PZ.zoidium.projectFiles.getProjectName(direct.editor), "Saved project");
});

test("rejecting the existing unsaved confirmation does not parse or replace the project", async () => {
  const run = harness();
  const project = run.editor.project;
  run.editor.approved = false;
  await run.editor.open(file());
  assert.equal(run.editor.project, project);
  assert.deepEqual(run.calls, ["confirm"]);
  assert.equal(run.events.length, 0);
});

test("desktop readiness waits for zoidium:ready and a usable editor", () => {
  const run = harness();
  assert.deepEqual(run.calls, []);
  const editor = run.window.CM;
  run.window.CM = null;
  run.listeners.get("zoidium:ready")();
  assert.deepEqual(run.calls, []);
  run.window.CM = editor;
  run.listeners.get("zoidium:ready")();
  assert.deepEqual(run.calls, ["ready"]);
});

test("desktop completion awaits plugin activation and nested asset loads", async () => {
  const run = harness();
  let finishActivation;
  let finishAsset;
  run.editor.nextProject = {
    _zoidiumPluginActivationPending: new Promise((resolve) => { finishActivation = resolve; }),
    children: [{ loading: new Promise((resolve) => { finishAsset = resolve; }) }],
  };
  const operation = run.bridge.receive({ id: "id", name: "Saved.PZ", url: "/_zoidium/desktop-project/id" });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  await settle();
  assert.equal(run.calls.some((call) => Array.isArray(call) && call[0] === "complete"), false);
  finishActivation();
  await settle();
  assert.equal(run.calls.some((call) => Array.isArray(call) && call[0] === "complete"), false);
  finishAsset();
  await operation;
  assert.deepEqual(run.calls.at(-1), ["complete", "id"]);
  assert.equal(run.editor.project, run.editor.nextProject);
});

test("cancelled and unavailable desktop files release the queue without replacing the project", async () => {
  for (const scenario of ["cancel", "missing"]) {
    const run = harness();
    const project = run.editor.project;
    if (scenario === "cancel") run.editor.approved = false;
    else run.window.fetch = async () => new Response("", { status: 404 });
    await run.bridge.receive({ id: "id", name: "Saved.PZ", url: "/_zoidium/desktop-project/id" });
    assert.equal(run.editor.project, project);
    assert.deepEqual(run.calls.at(-1), ["complete", "id"]);
    if (scenario === "missing") assert.match(run.events.at(-1).detail.message, /no longer available/);
  }
});

test("sandboxed preload exposes fixed channels without leaking the IPC event", () => {
  let api;
  let receive;
  const sent = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../desktop/preload.cjs"), "utf8"), {
    process: { argv: [] },
    window: { addEventListener() {} },
    require(name) {
      assert.equal(name, "electron");
      return {
        contextBridge: { exposeInMainWorld(name, value) { if (name === "ZoidiumDesktopProjects") api = value; else assert.equal(name, "ZoidiumDesktopCommunity"); } },
        ipcRenderer: { on(channel, callback) { assert.equal(channel, "zoidium:desktop-project-file"); receive = callback; }, send: (...args) => sent.push(args) },
      };
    },
  });
  assert.deepEqual(Object.keys(api), ["onFile", "ready", "complete"]);
  let args;
  api.onFile((...values) => { args = values; });
  receive({ sender: "privileged" }, { id: "id" });
  assert.deepEqual(args, [{ id: "id" }]);
  api.ready();
  api.complete("id");
  api.complete({ arbitrary: "message" });
  assert.deepEqual(sent, [["zoidium:desktop-project-ready"], ["zoidium:desktop-project-done", "id"]]);
});

test("a desktop import waits for a toolbar transition instead of discarding the request", async () => {
  const run = harness();
  let finish;
  run.editor._zoidiumTransitionPromise = new Promise(resolve => { finish = resolve; });
  const operation = run.bridge.receive({ id: "queued", name: "Saved.PZ", url: "/_zoidium/desktop-project/queued" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run.calls.includes("load"), false);
  assert.equal(run.calls.some(call => Array.isArray(call) && call[0] === "complete"), false);
  run.editor._zoidiumTransitionPromise = null;
  finish();
  await operation;
  assert.equal(run.editor.project, run.editor.nextProject);
  assert.deepEqual(run.calls.at(-1), ["complete", "queued"]);
});

test("a desktop import waits for a pending save before reading the file", async () => {
  const run = harness();
  let finish;
  run.editor._zoidiumSavePromise = new Promise(resolve => { finish = resolve; });
  const operation = run.bridge.receive({ id: "queued", name: "Saved.PZ", url: "/_zoidium/desktop-project/queued" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run.calls.some(call => Array.isArray(call) && call[0] === "fetch"), false);
  run.editor._zoidiumSavePromise = null;
  finish();
  await operation;
  assert.equal(run.editor.project, run.editor.nextProject);
  assert.deepEqual(run.calls.at(-1), ["complete", "queued"]);
});

function fakeTimers() {
  let now = 0, next = 0;
  const timers = new Map();
  return {
    setTimeout(callback, delay) { const id = ++next; timers.set(id, { callback, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    count() { return timers.size; },
    advance(ms) {
      now += ms;
      for (const [id, timer] of timers) if (timer.at <= now) { timers.delete(id); timer.callback(); }
    },
  };
}

test("a stalled save releases the desktop open after 60 seconds", async () => {
  const timers = fakeTimers(), run = harness({ timers });
  run.editor._zoidiumSavePromise = new Promise(() => {});
  const operation = run.bridge.receive({ id: "timeout", name: "Saved.PZ", url: "/project/timeout" });
  assert.equal(timers.count(), 1);
  timers.advance(59999);
  await Promise.resolve();
  assert.equal(run.calls.some(call => Array.isArray(call) && call[0] === "fetch"), false);
  timers.advance(1);
  await operation;
  assert.equal(run.editor.project, run.editor.nextProject);
  assert.deepEqual(run.calls.at(-1), ["complete", "timeout"]);
  assert.equal(run.events.filter(event => event.type === "zoidium:project-error").length, 0);
  assert.ok(run.events.some(event => event.type === "zoidium:notification" && /save/i.test(event.detail.title)));
});

test("a rejected save does not cancel the desktop open or report a second error", async () => {
  const timers = fakeTimers(), run = harness({ timers });
  let rejectSave;
  run.editor._zoidiumSavePromise = new Promise((_resolve, reject) => { rejectSave = reject; });
  const operation = run.bridge.receive({ id: "rejected", name: "Saved.PZ", url: "/project/rejected" });
  rejectSave(new Error("save already reported"));
  await operation;
  assert.equal(run.editor.project, run.editor.nextProject);
  assert.deepEqual(run.calls.at(-1), ["complete", "rejected"]);
  assert.equal(run.events.filter(event => event.type === "zoidium:project-error").length, 0);
  timers.advance(60000);
  assert.equal(run.events.filter(event => event.type === "zoidium:notification").length, 0);
});

const busyErrors = run => run.events.filter(event => event.type === "zoidium:project-error" &&
  /An export is using this project/.test(event.detail.message));

test("New, Open, and a desktop file are refused while an export owns the editor", async () => {
  const run = harness();
  const previous = run.editor.project;
  run.editor.enabled = false;
  run.editor.new();
  await run.editor.open(file());
  run.editor.open();
  assert.equal(run.editor.pick, undefined);
  await run.bridge.receive({ id: "file-1", url: "/project/file-1", name: "Saved.pz" });
  assert.equal(run.editor.project, previous);
  // Nothing was read, and the desktop queue is released for the next file.
  assert.deepEqual(run.calls, [["complete", "file-1"]]);
  assert.equal(busyErrors(run).length, 4);
});

test("an export that starts while a project loads keeps the current project", async () => {
  const run = harness();
  const previous = run.editor.project;
  run.editor.duringLoad = () => { run.editor.enabled = false; };
  await run.editor.open(file());
  assert.equal(run.editor.project, previous);
  assert.equal(busyErrors(run).length, 1);
});

test("replacement works again after the export returns the editor", async () => {
  const run = harness();
  run.editor.enabled = false;
  await run.editor.open(file());
  run.editor.enabled = true;
  await run.editor.open(file());
  assert.equal(run.editor.project, run.editor.nextProject);
});

test("undo and redo wait until the export returns the editor", () => {
  const run = harness();
  const history = new run.window.PZ.ui.history();
  history.editor = run.editor;
  run.editor.enabled = false;
  history.undo();
  history.redo();
  assert.deepEqual(run.history, []);
  const messages = run.events.filter(event => event.type === "zoidium:project-error").map(event => event.detail.message);
  assert.equal(messages.length, 2);
  assert.match(messages[0], /^Undo is unavailable while an export/);
  assert.match(messages[1], /^Redo is unavailable while an export/);
  run.editor.enabled = true;
  history.undo();
  history.redo();
  assert.deepEqual(run.history, ["undo", "redo"]);
});
