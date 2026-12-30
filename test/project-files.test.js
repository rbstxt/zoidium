"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function flush(rounds = 8) {
  let result = Promise.resolve();
  for (let index = 0; index < rounds; index += 1) {
    result = result.then(() => new Promise((resolve) => setImmediate(resolve)));
  }
  return result;
}

class Observable {
  constructor() {
    this.watchers = [];
  }

  watch(callback) {
    this.watchers.push(callback);
  }

  unwatch(callback) {
    this.watchers = this.watchers.filter((value) => value !== callback);
  }

  update() {
    for (const watcher of this.watchers.slice()) watcher();
  }
}

// Mimics the File handle the CM3 archive worker posts back for the
// origin-private file named "out": it stays valid until a later render or
// cleanup rewrites the file, and then every read fails.
function fileBackedExport(bytes) {
  const data = new Uint8Array(bytes);
  const state = { source: new Blob([data]) };
  const blob = {
    name: "out",
    // A File handle keeps the length it reported when it was created.
    size: data.length,
    slice(start, end) {
      return state.source.slice(start, end);
    },
    stream() {
      if (!state.source) throw new Error("NotReadableError");
      return state.source.stream();
    },
    arrayBuffer() {
      if (!state.source) throw new Error("NotReadableError");
      return state.source.arrayBuffer();
    },
  };
  return {
    blob,
    invalidate() {
      state.source = null;
    },
  };
}

// Writes the "meta" and "project" entries that CM3 writes for a project, so
// tests that replace PZ.project.save still produce a valid archive.
function addProjectEntries(archive, project) {
  archive.addFile("meta", new TextEncoder().encode(JSON.stringify({ version: "1.0.102" })));
  archive.addFile(
    "project",
    new TextEncoder().encode(JSON.stringify(project || { assets: {}, media: [], sequence: {} })),
  );
}

function createHarness(options = {}) {
  const events = [];
  let tarCalls = 0;
  let downloads = 0;
  const listeners = {};

  class Archive {
    constructor() {
      this.files = [];
    }

    addFile(name, data) {
      this.files.push({ name, data });
    }

    addFileString(name, value) {
      this.addFile(name, new TextEncoder().encode(value));
    }

    fileExists(name) {
      return this.files.some((entry) => entry.name === name);
    }

    peekFile(name) {
      return this.files.find((entry) => entry.name === name);
    }

    tar() {
      tarCalls += 1;
      return Promise.resolve(
        new Blob([new Uint8Array([0x1f, 0x8b, 8, 0, 1])]),
      );
    }
  }

  function Editor() {}
  Editor.prototype.save = function () {};
  Editor.prototype.new = function () {};
  Editor.prototype.loadProject = async function () { return this.loadedProject; };
  Editor.prototype.confirmIfDirty = function () {
    return true;
  };
  Editor.prototype.showFilePicker = function () {};

  const PZ = {
    archive: Archive,
    project: {
      // Mirrors CM3: a "meta" entry plus a "project" entry shaped like
      // PZ.project.prototype.toJSON ({ assets, media, sequence }).
      save(archive, project) {
        archive.addFile(
          "meta",
          new TextEncoder().encode(JSON.stringify({ version: "1.0.102" })),
        );
        archive.addFile(
          "project",
          new TextEncoder().encode(
            JSON.stringify({ assets: {}, media: [], sequence: {}, data: project.data }),
          ),
        );
      },
    },
    ui: { editor: Editor },
    zoidium: {
      define(name, value) {
        this[name] = value;
      },
    },
  };
  const windowObject = {
    PZ,
    crypto: null,
    dispatchEvent(event) {
      events.push(event);
    },
    addEventListener(type, callback) {
      listeners[type] = listeners[type] || [];
      listeners[type].push(callback);
    },
    removeEventListener(type, callback) {
      listeners[type] = (listeners[type] || []).filter((value) => value !== callback);
    },
    document: {
      body: {
        appendChild() {},
      },
      createElement() {
        return {
          style: {},
          click() {
            downloads += 1;
          },
          remove() {},
        };
      },
    },
    URL: {
      createObjectURL() {
        return "blob:test";
      },
      revokeObjectURL() {},
    },
    setTimeout: options.setTimeout || setTimeout,
    clearTimeout: options.clearTimeout || clearTimeout,
  };
  windowObject.window = windowObject;
  const context = vm.createContext({
    ArrayBuffer,
    Blob,
    Response,
    CustomEvent: class CustomEvent {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    },
    TextDecoder,
    TextEncoder,
    URL: {
      createObjectURL() {
        return "blob:test";
      },
      revokeObjectURL() {},
    },
    Uint8Array,
    window: windowObject,
  });
  const source = fs.readFileSync(
    path.join(__dirname, "../plugins/core/project-files.js"),
    "utf8",
  );
  const sharedSource = fs.readFileSync(
    path.join(__dirname, "../plugins/core/project-files-shared.js"),
    "utf8",
  );
  const unreadableSource = fs.readFileSync(
    path.join(__dirname, "../plugins/core/project-unreadable-assets.js"),
    "utf8",
  );
  const replaceBackupSource = fs.readFileSync(
    path.join(__dirname, "../plugins/core/project-replace-backup.js"),
    "utf8",
  );
  const archiveIO = require("./project-archive-harness.cjs").installArchive(windowObject, options);
  const encode = archiveIO.encode;
  archiveIO.encode = function (archive) { tarCalls += 1; return encode(archive); };
  vm.runInContext(sharedSource, context);
  vm.runInContext(unreadableSource, context);
  vm.runInContext(replaceBackupSource, context);
  vm.runInContext(source, context);

  function makeEditor() {
    const editor = new Editor();
    editor.project = {
      assets: { list: {} },
      data: { title: "test" },
      ui: { dirty: true, onChanged: new Observable() },
    };
    return editor;
  }

  return {
    PZ,
    events,
    listeners,
    makeEditor,
    projectFiles: PZ.zoidium.projectFiles,
    tarCalls: () => tarCalls,
    downloads: () => downloads,
    windowObject,
  };
}

test("rapid saves join one picker, archive, and write operation", async () => {
  const harness = createHarness();
  const picker = deferred();
  let pickerCalls = 0;
  let writes = 0;
  harness.windowObject.showSaveFilePicker = function () {
    pickerCalls += 1;
    return picker.promise;
  };
  const handle = {
    name: "joined-save.pz",
    async createWritable() {
      return {
        async write() {
          writes += 1;
        },
        async close() {},
      };
    },
  };
  const editor = harness.makeEditor();
  harness.PZ.downloadBlob = new Blob(["finished video"]);
  harness.PZ.downloadFilename = "video.webm";

  const first = editor.save();
  const second = editor.save();
  assert.equal(first, second);
  assert.equal(pickerCalls, 1);
  picker.resolve(handle);
  await first;

  assert.equal(harness.tarCalls(), 1);
  assert.equal(writes, 1);
  assert.equal(editor.project.ui.dirty, false);
  assert.equal(harness.PZ.downloadFilename, "video.webm");
  assert.equal(await harness.PZ.downloadBlob.text(), "finished video");
});

test("a user-gesture picker failure falls back to downloading the project", async () => {
  const harness = createHarness();
  harness.windowObject.showSaveFilePicker = function () {
    const error = new Error(
      "Failed to execute 'showSaveFilePicker' on 'Window': Must be handling a user gesture to show a file picker.",
    );
    error.name = "SecurityError";
    return Promise.reject(error);
  };
  const editor = harness.makeEditor();

  const result = await editor.save();

  assert.ok(result);
  assert.equal(harness.downloads(), 1);
  assert.equal(editor.project.ui.dirty, false);
  const saved = harness.events.find((event) => event.type === "zoidium:project-saved");
  assert.equal(saved.detail.delivery, "download");
  assert.equal(saved.detail.project, editor.project);
  assert.equal(saved.detail.revision, 0);
  assert.equal(
    harness.events.some((event) => event.type === "zoidium:project-error"),
    false,
  );
});

test("project names keep their real value in UI labels", () => {
  const harness = createHarness();

  assert.equal(harness.projectFiles.displayNameForUi("project"), "project");
  assert.equal(harness.projectFiles.displayNameForUi("うお"), "うお");
  assert.equal(
    harness.projectFiles.displayNameForUi("Project [U+3046 U+304A]"),
    "うお",
  );
  assert.equal(
    harness.projectFiles.displayNameForUi("Project [U+3046] custom"),
    "Project [U+3046] custom",
  );
  assert.equal(
    harness.projectFiles.fileNameForProject("うお"),
    "うお.pz",
  );
});

test("an edit made while a save is writing stays dirty", async () => {
  const harness = createHarness();
  const writeGate = deferred();
  let writeStarted = false;
  const editor = harness.makeEditor();
  editor._zoidiumSaveFileHandle = {
    name: "project.pz",
    async createWritable() {
      return {
        async write() {
          writeStarted = true;
          await writeGate.promise;
        },
        async close() {},
      };
    },
  };

  const save = editor.save();
  while (!writeStarted) await flush(1);
  editor.project.data.title = "edited during save";
  editor.project.ui.dirty = true;
  editor.project.ui.onChanged.update();
  writeGate.resolve();
  await save;

  assert.equal(editor.project.ui.dirty, true);
  const saved = harness.events.find(event => event.type === "zoidium:project-saved");
  assert.equal(saved.detail.project, editor.project);
  assert.equal(saved.detail.revision, 0);
  assert.equal(harness.projectFiles.getProjectRevision(editor), 1);
});

test("project saves use memory independently of the shared export workspace", async () => {
  const harness = createHarness();
  harness.PZ.zoidiumIoSerialization = {
    run() { throw new Error("The video workspace is busy."); },
    tarWithoutLock() { throw new Error("The video workspace is busy."); },
  };
  const result = await harness.projectFiles.createArchive(harness.makeEditor());
  assert.ok(result.blob instanceof Blob);
  const reopened = await harness.projectFiles.openValidatedArchive(result.blob, "open");
  assert.ok(reopened.peekFile("project"));
  assert.ok(reopened.peekFile("zoidium.json"));
});

test("a project archive that cannot be read back fails the save", async () => {
  const harness = createHarness();
  const entry = fileBackedExport([0x1f, 0x8b, 8, 0, 1, 2, 3]);
  harness.PZ.zoidiumProjectArchive.encode = () => {
    entry.invalidate();
    return Promise.resolve(entry.blob);
  };
  const editor = harness.makeEditor();
  editor._zoidiumSaveFileHandle = {
    name: "project.pz",
    async createWritable() {
      return {
        async write() {},
        async close() {},
      };
    },
  };

  assert.equal(await editor.save(), null);
  const error = harness.events.find((event) => event.type === "zoidium:project-error");
  assert.ok(error, "the save reports a project error");
  assert.match(error.detail.message, /not readable|NotReadable|cannot be read|decompression|empty|header|stream/);
});


test("project TAR entries copy attached media once before compression", async () => {
  const harness = createHarness();
  const media = new Blob(["media bytes"]);
  let reads = 0;
  const original = media.arrayBuffer.bind(media);
  media.arrayBuffer = function () { reads += 1; return original(); };
  harness.PZ.project.save = function (archive) { addProjectEntries(archive); archive.addFile("media", media); };
  let captured;
  const encode = harness.PZ.zoidiumProjectArchive.encode;
  harness.PZ.zoidiumProjectArchive.encode = function (archive) { captured = archive; return encode(archive); };
  const result = await harness.projectFiles.createArchive(harness.makeEditor());
  assert.notEqual(captured.files.find((entry) => entry.name === "media").data, media);
  assert.equal(reads, 1, "attached bytes are copied once before compression");
  assert.match(result.fingerprint, /^entries-v4:/);
});

test("archive fingerprints are independent of entry insertion order", async () => {
  const harness = createHarness();
  const files = [["b", "second"], ["a", "first"]];
  const editor = harness.makeEditor();
  harness.PZ.project.save = (archive) => { addProjectEntries(archive); for (const [name, text] of files) archive.addFile(name, new Blob([text])); };
  const first = await harness.projectFiles.createArchive(editor);
  files.reverse();
  const second = await harness.projectFiles.createArchive(editor);
  assert.equal(first.fingerprint, second.fingerprint);
  files[0][1] = "changed";
  const third = await harness.projectFiles.createArchive(editor);
  assert.notEqual(first.fingerprint, third.fingerprint);
});


test("project loading awaits plugin activation and lazily created nested effects", async () => {
  const harness = createHarness();
  const activation = deferred();
  const layerLoad = deferred();
  const effectLoad = deferred();
  const effect = { loading: effectLoad.promise, children: [] };
  const layer = { loading: layerLoad.promise, children: [] };
  const project = { _zoidiumPluginActivationPending: activation.promise, children: [layer] };
  const editor = harness.makeEditor();
  editor.loadedProject = project;
  let finished = false;
  const loaded = editor.loadProject({}).then((value) => { finished = true; return value; });
  await flush();
  assert.equal(finished, false, "plugin activation finishes first");
  activation.resolve();
  await flush();
  assert.equal(finished, false, "the layer load is awaited");
  layer.children = [[effect, layer]];
  layerLoad.resolve();
  await flush();
  assert.equal(finished, false, "nested effects created by the layer are awaited");
  effectLoad.resolve();
  assert.equal(await loaded, project);
  assert.equal(finished, true);
});

test("a failed nested effect load leaves the rest of the project openable, as in CM3", async () => {
  const harness = createHarness();
  const editor = harness.makeEditor();
  const later = deferred();
  const project = { children: [{ loading: Promise.reject(new Error("Effect load failed.")) }, { loading: later.promise }] };
  editor.loadedProject = project;
  let finished = false;
  const loaded = editor.loadProject({}).then((value) => { finished = true; return value; });
  await flush();
  assert.equal(finished, false, "later objects are still awaited");
  later.resolve();
  assert.equal(await loaded, project);
});

function unreadableFile() {
  const error = Object.assign(new Error("file changed"), { name: "NotReadableError" });
  const fail = () => Promise.reject(error);
  return { size: 10, arrayBuffer: fail, stream() { throw error; }, slice() { return { arrayBuffer: fail }; } };
}

function projectWithBadAsset(harness, editor, file) {
  editor.project.assets.list.badasset = { key: "badasset", sha256: "badasset", filename: "bad.png", size: 10, source: 1, file };
  harness.PZ.project.save = archive => addProjectEntries(archive, {
    assets: { badasset: { sha256: "badasset", filename: "bad.png", size: 10, source: 1 } }, media: [], sequence: {},
  });
}

test("an unreadable asset error names its file, and a missing asset is recorded", async () => {
  const harness = createHarness();
  const editor = harness.makeEditor();
  projectWithBadAsset(harness, editor, unreadableFile());
  await assert.rejects(harness.projectFiles.createArchive(editor), /bad\.png/);
  editor.project.assets.list.badasset.file = null;
  harness.windowObject.ZoidiumAssets = { missingFiles(project) {
    return Object.keys(project.assets.list).filter(key => !project.assets.list[key].file);
  } };
  const result = await harness.projectFiles.createArchive(editor);
  assert.ok(result.blob.size > 0);
  const archive = await harness.projectFiles.openValidatedArchive(result.blob, "open");
  const metadata = JSON.parse(await new Blob([archive.peekFile("zoidium.json").data]).text());
  assert.deepEqual(metadata.missingAssets, ["badasset"]);
});

test("a read from a superseded picker file retries with its detached copy", async () => {
  const harness = createHarness();
  const editor = harness.makeEditor();
  const original = unreadableFile();
  const copy = { size: 10, slice() { return { arrayBuffer: async () => new ArrayBuffer(1) }; } };
  harness.windowObject.__zoidiumPickedFileCopies = new WeakMap([[original, copy]]);
  const asset = { key: "badasset", sha256: "badasset", filename: "bad.png", file: copy };
  harness.windowObject.ZoidiumUI = { async choose() { throw new Error("a detached copy must not ask"); } };
  const handled = await harness.PZ.zoidium.projectUnreadableAssets.resolveError(
    editor, { unreadableData: original }, [asset], { interactive: true }, new Map(),
  );
  assert.equal(handled, true);
  assert.equal(asset.file, copy);
});

test("automatic archive creation omits and names unreadable files without asking", async () => {
  const harness = createHarness();
  const editor = harness.makeEditor();
  projectWithBadAsset(harness, editor, unreadableFile());
  harness.windowObject.ZoidiumAssets = { missingFiles(project) {
    return Object.keys(project.assets.list).filter(key => !project.assets.list[key].file);
  } };
  harness.windowObject.ZoidiumUI = { async choose() { throw new Error("automatic saves must not ask"); } };
  const file = editor.project.assets.list.badasset.file;
  const result = await harness.projectFiles.createArchive(editor, { omitUnreadable: true });
  // The open project keeps its file: the drive may come back.
  assert.equal(editor.project.assets.list.badasset.file, file);
  assert.equal(result.unreadableAssetNames.join("\n"), "bad.png");
  const archive = await harness.projectFiles.openValidatedArchive(result.blob, "open");
  const metadata = JSON.parse(await new Blob([archive.peekFile("zoidium.json").data]).text());
  assert.deepEqual(metadata.missingAssets, ["badasset"]);
});

test("the interactive dialog names one unreadable file", async () => {
  const harness = createHarness();
  const editor = harness.makeEditor();
  projectWithBadAsset(harness, editor, unreadableFile());
  const prompts = [];
  harness.windowObject.ZoidiumUI = { async choose(options) { prompts.push(options); return "cancel"; } };
  await assert.rejects(harness.projectFiles.createArchive(editor, { interactive: true }), /Saving was cancelled/);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].title, "bad.png can no longer be read");
  assert.equal(prompts[0].choices.map(choice => choice.id).join(","), "locate,save-without,cancel");
});

test("Save without it still names a file detached by a concurrent automatic backup", async () => {
  const harness = createHarness();
  const editor = harness.makeEditor();
  projectWithBadAsset(harness, editor, unreadableFile());
  harness.windowObject.ZoidiumAssets = { missingFiles(project) {
    return Object.keys(project.assets.list).filter(key => !project.assets.list[key].file);
  } };
  harness.windowObject.ZoidiumUI = { async choose() {
    editor.project.assets.list.badasset.file = null;
    return "save-without";
  } };
  const result = await harness.projectFiles.createArchive(editor, { interactive: true });
  assert.equal(result.unreadableAssetNames.join("\n"), "bad.png");
});

test("one interactive dialog lists unreadable files and Save without them retries", async () => {
  const harness = createHarness();
  const editor = harness.makeEditor();
  projectWithBadAsset(harness, editor, unreadableFile());
  editor.project.assets.list.badtwo = { key: "badtwo", sha256: "badtwo", filename: "second.wav", size: 10, source: 1, file: unreadableFile() };
  harness.PZ.project.save = archive => addProjectEntries(archive, {
    assets: {
      badasset: { sha256: "badasset", filename: "bad.png", size: 10, source: 1 },
      badtwo: { sha256: "badtwo", filename: "second.wav", size: 10, source: 1 },
    }, media: [], sequence: {},
  });
  harness.windowObject.ZoidiumAssets = { missingFiles(project) {
    return Object.keys(project.assets.list).filter(key => !project.assets.list[key].file);
  } };
  const prompts = [];
  harness.windowObject.ZoidiumUI = { async choose(options) { prompts.push(options); return "save-without"; } };
  const result = await harness.projectFiles.createArchive(editor, { interactive: true });
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].title, "2 files can no longer be read");
  assert.match(prompts[0].message, /bad\.png/);
  assert.match(prompts[0].message, /second\.wav/);
  assert.equal(editor.project.assets.list.badasset.file, null);
  assert.equal(editor.project.assets.list.badtwo.file, null);
  assert.ok(result.blob.size > 0);
  const archive = await harness.projectFiles.openValidatedArchive(result.blob, "open");
  const metadata = JSON.parse(await new Blob([archive.peekFile("zoidium.json").data]).text());
  assert.deepEqual(metadata.missingAssets.sort(), ["badasset", "badtwo"]);
});

module.exports = { createHarness, addProjectEntries, flush };

test('project loading restores track fields after plugin activation and nested loads, before editor replacement', async () => {
  const harness = createHarness(); const editor = harness.makeEditor();
  const previous = editor.project; const activation = deferred(); const trackLoad = deferred();
  const project = { _zoidiumPluginActivationPending: activation.promise, children: [{ loading: trackLoad.promise }] };
  editor.loadedProject = project;
  const restored = [];
  harness.windowObject.ZoidiumPluginApis = { timeline: { restoreTrackFields(target) {
    assert.equal(editor.project, previous); restored.push(target);
  } } };
  const loading = editor.loadProject({});
  await flush(); assert.equal(restored.length, 0);
  activation.resolve(); await flush(); assert.equal(restored.length, 0);
  trackLoad.resolve(); assert.equal(await loading, project);
  assert.deepEqual(restored, [project]);
});

test("community payloads survive archives and restore points without package bytes or approvals", async () => {
  const h = createHarness(), editor = h.makeEditor();
  const manifest = require("../examples/community-filter/manifest.json");
  const payload = { type: manifest.effects[0].id, community: { schemaVersion: 500, dataSchema: "future",
    packageId: manifest.id, packageHash: "retained-hash" }, properties: { unknown: [null, false, 7] } };
  const data = { assets: {}, sequence: {}, media: [{ data: { effects: [payload] } }],
    plugins: [{ id: manifest.id, name: "Saved plugin", requirements: [{ effect: payload.type,
      packageHash: "retained-hash", dataSchema: "future", schemaVersion: 500 }] }] };
  editor.project.toJSON = () => data;
  // Installation state belongs to the host, never the project serializer.
  h.windowObject.ZoidiumCommunityInstalledPackages = { bytes: "PRIVATE_PACKAGE_CODE", approvals: "PRIVATE_APPROVAL" };
  h.PZ.project.save = archive => addProjectEntries(archive, editor.project);
  const result = await h.projectFiles.createArchive(editor);
  const archive = await h.projectFiles.openValidatedArchive(result.blob, "open");
  const read = async value => new TextDecoder().decode(await h.windowObject.PZ.zoidiumProjectArchive.bytes(value));
  const saved = await read(archive.peekFile("project").data);
  assert.equal(saved, JSON.stringify(data));
  for (const entry of archive.files) assert.doesNotMatch(await read(entry.data), /PRIVATE_PACKAGE_CODE|PRIVATE_APPROVAL/);
  h.windowObject.__zoidiumRestoreParts = { store: { getSnapshot() {}, loadAssets() {} } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../zoidium/project-restore-snapshots.js"), "utf8"), {
    window: h.windowObject, TextEncoder, TextDecoder, Uint8Array, Blob,
  });
  const restored = await h.windowObject.__zoidiumRestoreParts.snapshots.restorePointToArchive({
    projectBlob: result.blob, assetRefs: [],
  }, []);
  assert.equal(await read(restored.peekFile("project").data), saved);
  for (const entry of restored.files) assert.doesNotMatch(await read(entry.data), /PRIVATE_PACKAGE_CODE|PRIVATE_APPROVAL/);
});


test("opening prepares offscreen video content before exposing the project", async () => {
  const h = createHarness();
  const editor = h.makeEditor();
  const load = deferred(), content = deferred();
  const calls = [];
  const object = { loading: load.promise, async prepare(frame, context) {
    calls.push({ frame, sequence: context.sequence });
    await content.promise;
  } };
  const tracks = Array.from({ length: 48 }, () => ({ clips: [] }));
  tracks[32].clips.push({ start: 100, object, children: [object] });
  for (const track of tracks) track.children = track.clips;
  const sequence = { videoTracks: tracks, children: [tracks] };
  editor.loadedProject = { sequence, children: [sequence] };
  let ready = false;
  const opening = editor.loadProject().then(project => { ready = true; return project; });
  await flush();
  assert.equal(ready, false);
  assert.equal(calls.length, 0);
  load.resolve();
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].frame, 0);
  assert.equal(calls[0].sequence, sequence);
  assert.equal(ready, false, "opening waits for content, not just object loading");
  content.resolve();
  assert.equal(await opening, editor.loadedProject);
});

test("a clip whose content fails or never finishes preparing does not stop the open", async () => {
  const timers = [];
  const h = createHarness({ setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {} });
  const editor = h.makeEditor();
  const failing = { async prepare() { throw new Error("missing media"); } };
  const stuck = { prepare() { return new Promise(() => {}); } };
  const ready = { prepared: 0, async prepare() { this.prepared += 1; } };
  const track = { clips: [{ object: failing }, { object: stuck }, { object: ready }] };
  track.children = track.clips;
  const sequence = { videoTracks: [track], children: [track] };
  editor.loadedProject = { sequence, children: [sequence] };
  let done = false;
  const opening = editor.loadProject().then(project => { done = true; return project; });
  await flush();
  assert.equal(done, false, "the stuck clip holds the open until its time limit");
  assert.equal(ready.prepared, 1, "clips warm concurrently");
  const limit = timers.find(timer => timer.ms === 10000);
  assert.ok(limit, "each clip has a 10 s limit");
  for (const timer of timers.filter(timer => timer.ms === 10000)) timer.fn();
  assert.equal(await opening, editor.loadedProject);
});

test("project-change notification releases the previous revision graph before another save", () => {
  const h = createHarness(), editor = h.makeEditor(), old = editor.project;
  editor.onProjectChanged = new Observable();
  h.projectFiles.getProjectRevision(editor);
  assert.equal(old.ui.onChanged.watchers.length, 1);
  editor.project = { ui: { onChanged: new Observable() } };
  editor.onProjectChanged.update();
  assert.equal(old.ui.onChanged.watchers.length, 0);
  assert.equal(editor._zoidiumRevisionProject, editor.project);
  editor.project = null;
  editor.onProjectChanged.update();
  assert.equal(editor._zoidiumRevisionProject, null);
  assert.equal(editor._zoidiumRevisionWatcher, null);
});

test("the saved content baseline includes initialization completed before serialization", async () => {
  const h = createHarness(), editor = h.makeEditor(), loading = deferred();
  editor.project.children = [{ loading: loading.promise }];
  editor._zoidiumSaveFileHandle = { name: "loaded.pz", async createWritable() {
    return { async write() {}, async close() {} };
  } };
  const saving = editor.save();
  await flush();
  editor.project.data.title = "initialized content";
  loading.resolve();
  const result = await saving;
  assert.equal(JSON.parse(result.diskState.content).data.title, "initialized content");
  assert.equal(editor.project.ui.dirty, false);
});

test("a name serialized after project data becomes the actual disk baseline", async () => {
  const h = createHarness(), editor = h.makeEditor(), serializing = deferred(), release = deferred();
  h.PZ.project.save = async function (archive) {
    addProjectEntries(archive); serializing.resolve(); await release.promise;
  };
  editor._zoidiumSaveFileHandle = { name: "named.pz", async createWritable() {
    return { async write() {}, async close() {} };
  } };
  const saving = editor.save(); await serializing.promise;
  h.projectFiles.setRawProjectName(editor, "Name in archive metadata");
  release.resolve();
  const result = await saving;
  assert.equal(result.diskState.name, result.projectName);
  assert.equal(result.diskState.name, "Name in archive metadata");
  assert.equal(editor.project.ui.dirty, false);
});

test("an unchanged Shape+ project keeps its archive across Shape+, Expressions+, and Shader+ updates", async () => {
  const harness = createHarness();
  const editor = harness.makeEditor();
  const before = { assets: {}, media: [], sequence: { length: 150 },
    plugins: [{ id: "shape-plus", version: "47" }, { id: "expressions-plus", version: "26" },
      { id: "shader-plus", version: "35" }] };
  harness.windowObject.Blob = Blob;
  harness.windowObject.__zoidiumRestoreParts = { panel: { async createSnapshot() {} } };
  harness.PZ.project.save = archive => addProjectEntries(archive, before);
  const original = await harness.projectFiles.createArchive(editor);
  editor.loadedProject = {
    assets: { list: {} }, ui: { onChanged: new Observable() },
    _zoidiumProjectPlugins: [{ id: "shape-plus" }],
  };
  await editor.open(original.blob);
  assert.equal(editor.project, editor.loadedProject);
  const after = { sequence: { length: 150 }, plugins: [{ version: "48", id: "shape-plus" },
    { version: "27", id: "expressions-plus" }, { version: "36", id: "shader-plus" }], assets: {}, media: [] };
  harness.PZ.project.save = archive => addProjectEntries(archive, after);
  const unchanged = await harness.projectFiles.createArchive(editor);
  assert.deepEqual(await unchanged.blob.arrayBuffer(), await original.blob.arrayBuffer());
  after.sequence.length++;
  const edited = await harness.projectFiles.createArchive(editor);
  assert.notDeepEqual(await edited.blob.arrayBuffer(), await original.blob.arrayBuffer());
  assert.notEqual(edited.fingerprint, original.fingerprint);
});
