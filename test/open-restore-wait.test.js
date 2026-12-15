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
  const waiters = [];
  return {
    setTimeout(callback, delay) {
      const ms = Number(delay) || 0;
      const id = ++next;
      timers.set(id, { callback, delay: ms, at: now + ms });
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (ms === waiters[i].delay) waiters.splice(i, 1)[0].resolve();
      }
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    pending() { return timers.size; },
    waitForTimer(delay) {
      for (const timer of timers.values()) {
        if (timer.delay === delay) return Promise.resolve();
      }
      return new Promise((resolve) => { waiters.push({ delay, resolve }); });
    },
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

test("a restore point that never finishes asks after 8 seconds and offers three choices", async () => {
  const clock = fakeClock();
  const h = createHarness({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const editor = h.makeEditor();
  const source = await h.projectFiles.createArchive(editor);
  editor.loadedProject = loadedProject();
  h.windowObject.Blob = Blob;
  const prompts = [];
  h.windowObject.ZoidiumUI = {
    async choose(options) { prompts.push(options); return "cancel"; },
  };
  h.windowObject.__zoidiumRestoreParts = {
    panel: { createSnapshot() { return new Promise(() => {}); } },
  };

  const opening = editor.open(source.blob);
  await clock.waitForTimer(8000);
  assert.equal(prompts.length, 0, "the first question waits for the deadline");
  await clock.advance(8000);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].title, "Saving a restore point is taking longer than usual.");
  assert.equal(
    Array.from(prompts[0].choices, (choice) => choice.label).join(", "),
    "Cancel, Continue without backup, Keep waiting",
  );
  await opening;
  assert.notEqual(editor.project, editor.loadedProject, "Cancel keeps the current project");
  assert.equal(h.events.some((event) => event.type === "zoidium:project-error"), false);
});

test("Continue without backup opens the new project", async () => {
  const clock = fakeClock();
  const h = createHarness({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const editor = h.makeEditor();
  const source = await h.projectFiles.createArchive(editor);
  editor.loadedProject = loadedProject();
  h.windowObject.Blob = Blob;
  const prompts = [];
  h.windowObject.ZoidiumUI = {
    async choose(options) { prompts.push(options); return "skip"; },
  };
  h.windowObject.__zoidiumRestoreParts = {
    panel: { createSnapshot() { return new Promise(() => {}); } },
  };

  const opening = editor.open(source.blob);
  await clock.waitForTimer(8000);
  await clock.advance(8000);
  assert.equal(prompts.length, 1);
  await opening;
  assert.equal(editor.project, editor.loadedProject, "the open continues without a backup");
});

test("Continue without backup leaves the running write alone", async () => {
  const clock = fakeClock();
  const h = createHarness({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const editor = h.makeEditor();
  const source = await h.projectFiles.createArchive(editor);
  editor.loadedProject = loadedProject();
  h.windowObject.Blob = Blob;
  let cancelled = 0;
  h.windowObject.ZoidiumUI = { async choose() { return "skip"; } };
  h.windowObject.__zoidiumRestoreParts = {
    panel: {
      createSnapshot() {
        const write = new Promise(() => {});
        write.cancel = () => { cancelled += 1; };
        return write;
      },
    },
  };

  const opening = editor.open(source.blob);
  await clock.waitForTimer(8000);
  await clock.advance(8000);
  await opening;
  assert.equal(cancelled, 0, "the backup promise is never aborted");
});

test("Keep waiting asks again after another 20 seconds", async () => {
  const clock = fakeClock();
  const h = createHarness({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const editor = h.makeEditor();
  const source = await h.projectFiles.createArchive(editor);
  editor.loadedProject = loadedProject();
  h.windowObject.Blob = Blob;
  const answers = ["keep-waiting", "skip"];
  const prompts = [];
  h.windowObject.ZoidiumUI = {
    async choose(options) { prompts.push(options); return answers.shift(); },
  };
  h.windowObject.__zoidiumRestoreParts = {
    panel: { createSnapshot() { return new Promise(() => {}); } },
  };

  const opening = editor.open(source.blob);
  await clock.waitForTimer(8000);
  await clock.advance(8000);
  assert.equal(prompts.length, 1);
  await clock.waitForTimer(20000);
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

test("a deleted restore point never suppresses the backup before a replace", async () => {
  // The backed-up flag must be tied to the stored point, not only to an
  // in-memory key: deleting the point that covered a dirty project has to make
  // the next replace build a new one.
  let archiveCalls = 0;
  const h = loadRestore({ projectFiles: { createArchive: async () => {
    archiveCalls += 1;
    return { blob: new Blob(["archive-" + archiveCalls]), projectName: "project",
      assetCount: 0, fingerprint: "fp-" + archiveCalls };
  } } });
  await flush();
  const panel = h.sandbox.__zoidiumRestoreParts.panel;
  const store = h.sandbox.__zoidiumRestoreParts.store;

  const point = await panel.createSnapshot(false, false, { reuse: true });
  assert.equal(archiveCalls, 1);
  assert.equal(await panel.isCurrentProjectBackedUp(), true, "the new point covers the project");
  assert.equal(await panel.isBackupVerified(), true);

  await store.deleteSnapshot(point.id);
  store.state.snapshots = [];
  assert.equal(await panel.isCurrentProjectBackedUp(), false, "a deleted point no longer counts");
  assert.equal(await panel.isBackupVerified(), false);

  await panel.createSnapshot(false, false, { reuse: true });
  assert.equal(archiveCalls, 2, "the replace still builds a point");
});

test("a restore point removed behind the panel no longer suppresses a backup", async () => {
  // Another tab or a failed write can remove the record while this session
  // still remembers it. The stored-record check must notice.
  let archiveCalls = 0;
  const h = loadRestore({ projectFiles: { createArchive: async () => {
    archiveCalls += 1;
    return { blob: new Blob(["archive-" + archiveCalls]), projectName: "project",
      assetCount: 0, fingerprint: "fp-" + archiveCalls };
  } } });
  await flush();
  const panel = h.sandbox.__zoidiumRestoreParts.panel;
  const store = h.sandbox.__zoidiumRestoreParts.store;
  const point = await panel.createSnapshot(false, false, { reuse: true });
  assert.equal(await panel.isBackupVerified(), true);

  // Remove the stored record but leave this session's known list untouched.
  await store.deleteSnapshot(point.id);
  assert.equal(await panel.isCurrentProjectBackedUp(), true, "the stale list still names it");
  assert.equal(await panel.isBackupVerified(), false, "storage no longer has the record");
  await panel.createSnapshot(false, false, { reuse: true });
  assert.equal(archiveCalls, 2, "a new point is built");
});

test("deleting all restore points forgets the covered project", async () => {
  let archiveCalls = 0;
  const h = loadRestore({ projectFiles: { createArchive: async () => {
    archiveCalls += 1;
    return { blob: new Blob(["archive-" + archiveCalls]), projectName: "project",
      assetCount: 0, fingerprint: "fp-" + archiveCalls };
  } }, confirm: async () => true });
  await flush();
  const panel = h.sandbox.__zoidiumRestoreParts.panel;
  await panel.createSnapshot(false, false, { reuse: true });
  assert.equal(await panel.isBackupVerified(), true);

  const footer = h.panel.querySelector(".zoidium-restore-delete-footer").children[0];
  footer.click();
  await flush();

  assert.equal(await panel.isCurrentProjectBackedUp(), false);
  assert.equal(await panel.isBackupVerified(), false);
});

test("a write already in progress finishes, but nothing is built for the replacement", async () => {
  // Continue without backup starts the open while the point is still pending.
  // The archive that already started may finish, but the queued retry must not
  // build a second archive for the replacement project.
  let archiveCalls = 0, release;
  const h = loadRestore({ projectFiles: { createArchive: async () => {
    archiveCalls += 1;
    if (archiveCalls === 1) await new Promise((resolve) => { release = resolve; });
    return { blob: new Blob(["archive-" + archiveCalls]), projectName: "project",
      assetCount: 0, fingerprint: "fp-" + archiveCalls };
  } } });
  await flush();
  const panel = h.sandbox.__zoidiumRestoreParts.panel;
  const first = h.editor.project;

  const pinned = panel.createSnapshot(false, false, { reuse: true, project: first });
  await flush();
  assert.equal(archiveCalls, 1, "the write started for the original project");
  h.editor.project = { id: "replacement" };
  release();

  assert.ok(await pinned, "the running write is allowed to finish");
  assert.equal(archiveCalls, 1, "no archive is built for the replacement");
});

test("a joined retry after that project is replaced builds nothing", async () => {
  // Continue without backup can start the open while a point is still running.
  // The join must not retry for the replacement project after the switch.
  let archiveCalls = 0, release;
  const h = loadRestore({ projectFiles: { createArchive: async () => {
    archiveCalls += 1;
    if (archiveCalls === 1) await new Promise((resolve) => { release = resolve; });
    return { blob: new Blob(["archive-" + archiveCalls]), projectName: "project",
      assetCount: 0, fingerprint: "fp-" + archiveCalls };
  } } });
  await flush();
  const panel = h.sandbox.__zoidiumRestoreParts.panel;
  const first = h.editor.project;

  const automatic = panel.createSnapshot(false, true);
  await flush();
  const pinned = panel.createSnapshot(false, false, { reuse: true, project: first });
  await flush();
  h.editor.project = { id: "replacement" };
  release();
  await automatic;

  assert.equal(await pinned, null, "no point is created for the replacement");
  assert.equal(archiveCalls, 1, "the replacement is never serialized");
});

test("a Restore click ignored while a restore runs reports what is running", async () => {  const h = await ignoredClickHarness();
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
