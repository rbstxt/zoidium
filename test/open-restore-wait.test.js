"use strict";

// Opening, creating or restoring a project must not wait minutes on a restore
// point that would keep nothing. These tests cover the skip rules, the bounded
// wait, reuse of a running automatic point, and the notification shown when a
// Restore or Open click is ignored.

const assert = require("node:assert/strict");
const test = require("node:test");
const { createHarness, flush } = require("./project-files.test.js");
const { loadRestore, seedAutomaticSnapshots } = require("./restore-database.test.js");

function fakeClock() {
  let now = 0, next = 0;
  const timers = new Map();
  return {
    setTimeout(callback, delay) {
      const id = ++next;
      timers.set(id, { callback, at: now + (Number(delay) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    pending() { return timers.size; },
    async advance(ms) {
      now += ms;
      for (let fired = true; fired;) {
        fired = false;
        for (const [id, timer] of Array.from(timers)) {
          if (timer.at > now) continue;
          timers.delete(id);
          timer.callback();
          fired = true;
        }
      }
      await flush(4);
    },
  };
}

function loadedProject() {
  return { assets: { list: {} }, ui: { dirty: false, onChanged: { watch() {}, unwatch() {} } } };
}

function snapshotCounter() {
  const calls = { count: 0, options: [] };
  return {
    calls,
    panel: {
      createSnapshot(showResult, automatic, options) {
        calls.count += 1;
        calls.options.push(options);
        return Promise.resolve(null);
      },
    },
  };
}

function ignoredClickHarness() {
  const h = loadRestore({ seed: seedAutomaticSnapshots(1) });
  return flush().then(() => h);
}

function restoreButton(h) {
  const entry = h.panel.querySelector(".zoidium-restore-list").children
    .find((child) => /zoidium-restore-entry/.test(child.className));
  const actions = entry.children[entry.children.length - 1];
  return actions.children[0];
}

test("opening another project creates no restore point for an untouched project", async () => {
  const h = createHarness();
  const editor = h.makeEditor();
  editor.project.ui.dirty = false;
  const source = await h.projectFiles.createArchive(editor);
  editor.loadedProject = loadedProject();
  h.windowObject.Blob = Blob;
  const snapshots = snapshotCounter();
  h.windowObject.__zoidiumRestoreParts = { panel: snapshots.panel };

  await editor.open(source.blob);

  assert.equal(editor.project, editor.loadedProject);
  assert.equal(snapshots.calls.count, 0, "an untouched project needs no restore point");
});

test("opening another project creates no restore point for a project unchanged since it was saved", async () => {
  const h = createHarness();
  const editor = h.makeEditor();
  h.windowObject.showSaveFilePicker = async () => ({
    name: "saved.pz",
    async createWritable() { return { async write() {}, async close() {} }; },
  });
  await editor.save();
  assert.equal(editor.project.ui.dirty, false, "the save recorded a clean baseline");
  const source = await h.projectFiles.createArchive(editor);
  editor.loadedProject = loadedProject();
  h.windowObject.Blob = Blob;
  const snapshots = snapshotCounter();
  h.windowObject.__zoidiumRestoreParts = { panel: snapshots.panel };

  await editor.open(source.blob);

  assert.equal(editor.project, editor.loadedProject);
  assert.equal(snapshots.calls.count, 0, "a saved project needs no second copy");
});

test("a restore point that never finishes asks after 8 seconds and can be skipped", async () => {
  const clock = fakeClock();
  const h = createHarness({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const editor = h.makeEditor();
  const source = await h.projectFiles.createArchive(editor);
  editor.loadedProject = loadedProject();
  h.windowObject.Blob = Blob;
  const prompts = [];
  h.windowObject.ZoidiumUI = { async confirm(options) { prompts.push(options); return true; } };
  h.windowObject.__zoidiumRestoreParts = {
    panel: { createSnapshot() { return new Promise(() => {}); } },
  };

  const opening = editor.open(source.blob);
  await flush();
  assert.equal(prompts.length, 0, "the first question waits for the deadline");
  await clock.advance(8000);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].title, "Saving a restore point is taking longer than usual.");
  assert.equal(prompts[0].confirmLabel, "Continue without backup");
  assert.equal(prompts[0].cancelLabel, "Keep waiting");
  await opening;
  assert.equal(editor.project, editor.loadedProject, "the open continues without a backup");
});

test("Keep waiting asks again after another 20 seconds", async () => {
  const clock = fakeClock();
  const h = createHarness({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const editor = h.makeEditor();
  const source = await h.projectFiles.createArchive(editor);
  editor.loadedProject = loadedProject();
  h.windowObject.Blob = Blob;
  const answers = [false, true];
  const prompts = [];
  h.windowObject.ZoidiumUI = { async confirm(options) { prompts.push(options); return answers.shift(); } };
  h.windowObject.__zoidiumRestoreParts = {
    panel: { createSnapshot() { return new Promise(() => {}); } },
  };

  const opening = editor.open(source.blob);
  await flush();
  await clock.advance(8000);
  assert.equal(prompts.length, 1);
  await clock.advance(8000);
  assert.equal(prompts.length, 1, "the next question waits 20 seconds");
  await clock.advance(12000);
  assert.equal(prompts.length, 2);
  await opening;
  assert.equal(editor.project, editor.loadedProject);
});

test("a pre-replace backup joins a running automatic point instead of building a second one", async () => {
  let archiveCalls = 0, release;
  const h = loadRestore({ projectFiles: { createArchive: async () => {
    archiveCalls += 1;
    if (archiveCalls === 1) await new Promise((resolve) => { release = resolve; });
    return { blob: new Blob(["archive"]), projectName: "project", assetCount: 0, fingerprint: "fp-1" };
  } } });
  await flush();
  const panel = h.sandbox.__zoidiumRestoreParts.panel;

  const automatic = panel.createSnapshot(false, true);
  await flush();
  const replacing = panel.createSnapshot(false, false, { reuse: true });
  await flush();
  release();
  await automatic;

  assert.equal(await replacing, null, "the running point already covers the project");
  assert.equal(archiveCalls, 1, "no second archive build");
});

test("an edit made while the automatic point runs still gets its own pre-replace point", async () => {
  let archiveCalls = 0, release, revision = 0;
  const h = loadRestore({ projectFiles: {
    getProjectRevision: () => revision,
    createArchive: async () => {
      archiveCalls += 1;
      if (archiveCalls === 1) await new Promise((resolve) => { release = resolve; });
      return { blob: new Blob(["archive"]), projectName: "project", assetCount: 0, fingerprint: "fp-" + archiveCalls };
    },
  } });
  await flush();
  const panel = h.sandbox.__zoidiumRestoreParts.panel;

  const automatic = panel.createSnapshot(false, true);
  await flush();
  revision = 1;
  const replacing = panel.createSnapshot(false, false, { reuse: true });
  await flush();
  release();
  await automatic;

  assert.ok(await replacing, "the edit after the automatic point started is kept");
  assert.equal(archiveCalls, 2);
});

test("a Restore click ignored while a restore runs reports what is running", async () => {
  const h = await ignoredClickHarness();
  let release;
  h.editor.loadProject = () => new Promise((resolve) => { release = resolve; });
  const button = restoreButton(h);

  button.click();
  await flush();
  button.click();
  await flush();

  const toast = h.toasts().at(-1);
  assert.ok(toast, "the ignored click shows a notification");
  assert.equal(toast.querySelector(".zoidium-project-toast-title").textContent, "Already working");
  assert.match(
    toast.querySelector(".zoidium-project-toast-message").textContent,
    /Restoring a project is still running/,
  );
  release();
});

test("an Open click ignored by a running project operation reports what is running", async () => {
  const h = createHarness();
  const editor = h.makeEditor();
  let release;
  editor._zoidiumTransitionPromise = new Promise((resolve) => { release = resolve; });
  editor._zoidiumTransitionLabel = "Restoring a project";

  const opening = editor.open(new Blob(["project bytes"]));
  await flush();

  const notice = h.events.find((event) => event.type === "zoidium:notification");
  assert.ok(notice, "the ignored click shows a notification");
  assert.equal(notice.detail.title, "Already working");
  assert.match(notice.detail.message, /Restoring a project is still running/);
  release();
  await opening;
});
