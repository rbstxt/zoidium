"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

function fixture() {
  const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
  };
  const hash = deferred(), decode = deferred(), loading = deferred();
  const history = { operation: null, finished: [],
    startOperation() { this.operation = []; },
    finishOperation() { this.finished.push(this.operation); this.operation = null; },
    pushCommand(command) { this.operation?.push(command); } };
  const project = { media: [], assets: { list: {}, async createFromFile(_type, file, key) {
    const asset = { key, filename: file.name }; this.list[key] = asset; return asset;
  } } };
  const editor = { project, history };
  function Media() {}
  Media.prototype.importFile = () => decode.promise;
  Media.prototype.createMedia = function ({ data }) {
    project.media.push({ assets: [data.key], loading: loading.promise });
    history.pushCommand("create-media");
  };
  const imported = [], created = [];
  project.assets.createFromFile = async function (type, file, key) {
    created.push({ type, file }); const asset = { key, filename: file.name }; this.list[key] = asset; return asset;
  };
  Media.prototype.importFile = file => { imported.push(file); return decode.promise; };
  const PZ = { asset: { type: { IMAGE: 1, AV: 2, MISC: 5 }, hash: () => hash.promise }, ui: { media: Media } };
  const timers = new Map();
  let timerId = 0;
  class File {
    constructor(parts, name, options) { this.parts = parts; this.name = name; this.type = options?.type || ""; }
  }
  const global = { CM: editor, ZoidiumAssetRegistryParts: {}, File,
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../plugins/core/asset-registry-edits.js"), "utf8"),
    { globalThis: global, PZ });
  const edits = global.ZoidiumAssetRegistryParts.createEdits({ PZ, snapshot: () => ({}), refresh() {},
    adapters: new Map(), usageRecords: new WeakMap(), retention: { attach() {}, retain() {} } });
  return { editor, project, history, edits, hash, decode, loading, timers, imported, created };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const input = { name: "image.png", type: "image/png" };

test("a drop waits for a slow decoder and retains its media", async () => {
  const h = fixture();
  const pending = h.edits.importFiles([input], { waitForMedia: true });
  h.hash.resolve("image-key"); await tick();
  assert.equal(h.timers.size, 0, "the drop path does not time out the decoder");
  h.decode.resolve({ key: "image-key" }); await tick();
  assert.equal(h.project.media.length, 1);
  h.loading.resolve();
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(h.history.finished.length, 1);
});

test("other asset imports keep their existing decoder timeout", async () => {
  const h = fixture();
  const pending = h.edits.importFiles([input]);
  h.hash.resolve("image-key"); await tick();
  const timer = [...h.timers.values()][0];
  assert.equal(timer.delay, 30000);
  timer.callback();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /timed out/);
  assert.equal(h.timers.size, 0);
});

test("a project change while decoding does not add media to the old project", async () => {
  const h = fixture();
  const pending = h.edits.importFiles([input], { waitForMedia: true });
  h.hash.resolve("image-key"); await tick();
  h.editor.project = { media: [] };
  h.history.operation = null;
  h.decode.resolve({ key: "image-key" });
  const result = await pending;
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /project changed/);
  assert.equal(h.project.media.length, 0);
});

test("a video the system reports without a MIME type still imports as media", async () => {
  const h = fixture();
  const typeless = { name: "Interview.MKV", type: "", lastModified: 1 };
  const pending = h.edits.importFiles([typeless], { waitForMedia: true });
  h.hash.resolve("video-key"); await tick();
  assert.equal(h.created[0].type, 2, "the asset is footage, not a plain file");
  assert.equal(h.imported.length, 1, "the media import runs");
  assert.equal(h.imported[0].type, "video/x-matroska");
  assert.equal(h.imported[0].name, "Interview.MKV");
  assert.equal(h.imported[0].parts[0], typeless, "the same bytes are imported");
  h.decode.resolve({ key: "video-key" }); await tick();
  h.loading.resolve();
  assert.equal((await pending).ok, true);
  assert.equal(h.project.media.length, 1);
});

test("a typeless file with an unknown extension stays a plain file", async () => {
  const h = fixture();
  const notes = { name: "notes.cube", type: "" };
  const pending = h.edits.importFiles([notes]);
  h.hash.resolve("notes-key");
  assert.equal((await pending).ok, true);
  assert.equal(h.created[0].file, notes);
  assert.equal(h.created[0].type, 5);
  assert.equal(h.imported.length, 0);
});
