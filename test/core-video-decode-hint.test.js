"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../plugins/core/video-decode-hint.js"), "utf8");
const { fakeFile, mp4, webm } = require("./media-container-fixture.js");

function loadModule() {
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(source, sandbox);
  return sandbox.module.exports;
}

function fixture(options = {}) {
  const api = loadModule();
  const notifications = [];
  const timers = new Map();
  let nextTimer = 1;
  const elements = [];
  const thumbnails = [];
  const document = {
    createElement(tag) {
      assert.equal(tag, "video");
      const element = {
        preload: "", src: "", currentTime: 0, duration: options.duration ?? 2,
        videoWidth: 0, videoHeight: 0, readyState: 0, error: null,
        onerror: null, onloadedmetadata: null, onloadeddata: null, onseeked: null,
        loadCalls: 0, removed: [],
        removeAttribute(name) { this.removed.push(name); },
        load() { this.loadCalls += 1; },
      };
      elements.push(element);
      return element;
    },
  };
  const installed = api.createLoadVideoWithDecodeHint({
    document,
    schedule(fn) { const id = nextTimer++; timers.set(id, fn); return id; },
    unschedule(id) { timers.delete(id); },
    generateThumbnail(element, width, height) {
      thumbnails.push({ element, width, height });
      return Promise.resolve(options.thumbnail ?? "thumbnail-bytes");
    },
    notify(detail) {
      if (options.notifyThrows) throw new Error("notification renderer");
      notifications.push(detail);
    },
    probeTimeoutMs: options.probeTimeoutMs ?? 15000,
  });
  const asset = (overrides = {}) => Object.assign({
    key: "asset-key", filename: "shockwave.mov",
    file: { type: "video/quicktime" }, url: "blob:video", length: Infinity,
  }, overrides);
  const fireTimer = () => { for (const fn of Array.from(timers.values())) fn(); };
  return { api, installed, notifications, timers, elements, thumbnails, asset, fireTimer };
}

const EXPECTED_MESSAGE = "This browser cannot decode \"shockwave.mov\"" +
  " (for example ProRes or HEVC .mov). Convert it to WebM (VP9, keeps transparency)" +
  " or MP4 (H.264) and import it again.";

test("decode error warns once with the file name and suggestion, settling empty", async () => {
  const f = fixture();
  const pending = f.installed.loadVideoWithDecodeHint(f.asset());
  f.elements[0].error = { code: 4 };
  f.elements[0].onerror();
  assert.equal(await pending, undefined);
  assert.equal(f.notifications.length, 1);
  assert.equal(f.notifications[0].title, "Video cannot be decoded");
  assert.equal(f.notifications[0].message, EXPECTED_MESSAGE);
  assert.equal(f.timers.size, 0);
});

test("error followed by the timeout still notifies once", async () => {
  const f = fixture();
  const pending = f.installed.loadVideoWithDecodeHint(f.asset());
  f.elements[0].onerror();
  f.fireTimer();
  assert.equal(await pending, undefined);
  assert.equal(f.notifications.length, 1);
});

test("playable video loads with native clip fields and no warning", async () => {
  const f = fixture({ duration: 2 });
  const asset = f.asset({ filename: "clip.mov", key: "mov-key" });
  const pending = f.installed.loadVideoWithDecodeHint(asset);
  const video = f.elements[0];
  video.videoWidth = 320;
  video.videoHeight = 240;
  video.readyState = 1;
  video.onloadedmetadata();
  assert.equal(typeof video.onseeked, "function");
  assert.equal(video.currentTime, 0.2);
  assert.equal(video.onloadedmetadata, null);
  assert.equal(video.onloadeddata, null);
  video.onseeked();
  const clip = await pending;
  // The clip crosses the vm realm boundary, so compare its JSON projection.
  assert.deepEqual(JSON.parse(JSON.stringify(clip)), {
    type: 0, start: 0, length: 60, offset: 0,
    properties: { name: "clip.mov", media: "mov-key" },
    object: { type: 0, effects: [], properties: { resolution: [320, 240] } },
    thumbnail: "thumbnail-bytes",
  });
  assert.equal(asset.length, 2);
  assert.equal(f.thumbnails.length, 1);
  assert.equal(f.thumbnails[0].width, 248);
  assert.equal(f.thumbnails[0].height, 186);
  assert.equal(f.notifications.length, 0);
  assert.equal(f.timers.size, 0);
  assert.equal(video.onseeked, null);
});

test("audio file resolves empty through zero dimensions without warning", async () => {
  const f = fixture();
  const pending = f.installed.loadVideoWithDecodeHint(f.asset({
    filename: "track.mp3", file: { type: "audio/mpeg" },
  }));
  const video = f.elements[0];
  video.readyState = 1;
  video.onloadeddata();
  video.onseeked();
  assert.equal(await pending, undefined);
  assert.equal(f.notifications.length, 0);
});

test("stalled probe warns once after the bounded timeout and keeps waiting", async () => {
  const f = fixture({ probeTimeoutMs: 50 });
  const pending = f.installed.loadVideoWithDecodeHint(f.asset());
  assert.equal(f.notifications.length, 0);
  f.fireTimer();
  assert.equal(f.notifications.length, 1);
  assert.equal(f.notifications[0].message, EXPECTED_MESSAGE);
  let settled = false;
  pending.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false, "a slow but valid file can still load");
  f.elements[0].onerror();
  assert.equal(await pending, undefined);
  assert.equal(f.notifications.length, 1);
});

test("metadata before the timeout suppresses the warning and keeps loading", async () => {
  const f = fixture();
  const pending = f.installed.loadVideoWithDecodeHint(f.asset());
  const video = f.elements[0];
  video.readyState = 1;
  f.fireTimer();
  assert.equal(f.notifications.length, 0);
  let settled = false;
  pending.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  video.videoWidth = 320;
  video.videoHeight = 240;
  video.onloadedmetadata();
  video.onseeked();
  const clip = await pending;
  assert.equal(clip.object.properties.resolution.join("x"), "320x240");
  assert.equal(f.notifications.length, 0);
});

test("missing file or url settles like the native gate without warning", () => {
  const f = fixture();
  assert.equal(f.installed.loadVideoWithDecodeHint(null), undefined);
  assert.equal(f.installed.loadVideoWithDecodeHint({}), undefined);
  assert.equal(f.installed.loadVideoWithDecodeHint({ file: { type: "video/mp4" } }), undefined);
  assert.equal(f.elements.length, 0);
  assert.equal(f.notifications.length, 0);
});

test("repeated imports of the same asset warn once; other assets warn again", async () => {
  const f = fixture();
  const first = f.installed.loadVideoWithDecodeHint(f.asset());
  f.elements[0].onerror();
  assert.equal(await first, undefined);
  const second = f.installed.loadVideoWithDecodeHint(f.asset());
  f.elements[1].onerror();
  assert.equal(await second, undefined);
  assert.equal(f.notifications.length, 1);
  const third = f.installed.loadVideoWithDecodeHint(f.asset({ key: "other-key", filename: "other.mov" }));
  f.elements[2].onerror();
  assert.equal(await third, undefined);
  assert.equal(f.notifications.length, 2);
  assert.match(f.notifications[1].message, /other\.mov/);
});

test("audio assets never warn, even on element error", async () => {
  const f = fixture();
  const pending = f.installed.loadVideoWithDecodeHint(f.asset({
    filename: "track.mp3", file: { type: "audio/mpeg" },
  }));
  f.elements[0].error = { code: 3 };
  f.elements[0].onerror();
  assert.equal(await pending, undefined);
  assert.equal(f.notifications.length, 0);
});

test("notification failure cannot block the import", async () => {
  const f = fixture({ notifyThrows: true });
  const pending = f.installed.loadVideoWithDecodeHint(f.asset());
  f.elements[0].onerror();
  assert.equal(await pending, undefined);
});

test("failed probe releases the element source", async () => {
  const f = fixture();
  const pending = f.installed.loadVideoWithDecodeHint(f.asset());
  f.elements[0].onerror();
  await pending;
  assert.deepEqual(f.elements[0].removed, ["src"]);
  assert.equal(f.elements[0].loadCalls, 1);
});

test("activate patches loadVideo and dispose restores it, keeping foreign patches", () => {
  const api = loadModule();
  const cleanups = [];
  const prototype = { loadVideo() { return "native"; }, generateThumbnail() { return "thumb"; } };
  const original = prototype.loadVideo;
  const host = {
    document: { createElement: () => { throw new Error("no probe in this test"); } },
    setTimeout: () => 0, clearTimeout: () => {},
    ZoidiumUI: { notify: () => {} },
  };
  api.activate({ PZ: { ui: { media: { prototype } } }, window: host, lifecycle: { onDispose(fn) { cleanups.push(fn); } } });
  assert.notEqual(prototype.loadVideo, original);
  function foreign() { return "foreign"; }
  prototype.loadVideo = foreign;
  cleanups.forEach((fn) => fn());
  // Foreign replacement wins because the module only restores its own patch.
  assert.equal(prototype.loadVideo, foreign);
});

test("activate restores the native loader on dispose", () => {
  const api = loadModule();
  const cleanups = [];
  const prototype = { loadVideo() { return "native"; }, generateThumbnail() { return "thumb"; } };
  const original = prototype.loadVideo;
  const host = {
    document: {}, setTimeout: () => 0, clearTimeout: () => {},
    ZoidiumUI: { notify: () => {} },
  };
  api.activate({ PZ: { ui: { media: { prototype } } }, window: host, lifecycle: { onDispose(fn) { cleanups.push(fn); } } });
  assert.notEqual(prototype.loadVideo, original);
  cleanups.forEach((fn) => fn());
  assert.equal(prototype.loadVideo, original);
});

test("activate without media prototype or document leaves everything alone", () => {
  const api = loadModule();
  let disposed = 0;
  const lifecycle = { onDispose() { disposed += 1; } };
  api.activate({ PZ: {}, window: {}, lifecycle });
  api.activate({ PZ: { ui: {} }, window: { document: {} }, lifecycle });
  assert.equal(disposed, 0);
});

function activatedMedia({ importResult = null, locate = null } = {}) {
  const api = loadModule();
  const cleanups = [];
  const probes = [];
  const prototype = {
    loadVideo() { return "native"; },
    generateThumbnail() { return "thumb"; },
    loadAudio() { return undefined; },
    async importAV(file) {
      await this.loadVideo({ file, key: "hash", url: "blob:x", filename: file.name });
      return importResult;
    },
  };
  const assetList = { async createFromFile(_type, file) { return { file, key: "hash", url: "blob:x", filename: file?.name }; } };
  if (locate) assetList.locate = locate;
  const native = { loadAudio: prototype.loadAudio, importAV: prototype.importAV, createFromFile: assetList.createFromFile };
  const host = {
    document: {
      createElement() {
        const element = { removeAttribute() {}, load() {} };
        probes.push(element);
        return element;
      },
    },
    setTimeout: () => 0, clearTimeout: () => {},
    File, Response,
    URL: { createObjectURL: () => "blob:copy", revokeObjectURL() {} },
    ZoidiumUI: { notify: () => {} },
  };
  const PZ = { ui: { media: { prototype } }, assetList: { prototype: assetList }, asset: { type: { AV: 2, IMAGE: 1 } } };
  api.activate({ PZ, window: host, lifecycle: { onDispose(fn) { cleanups.push(fn); } } });
  return { prototype, assetList, probes, native, host, dispose: () => cleanups.forEach(fn => fn()) };
}

test("an import with no readable stream yields an entry named after the file", async () => {
  const { prototype, probes } = activatedMedia();
  const file = { name: "Shockwave.mov", type: "video/quicktime" };
  const pending = prototype.importAV(file);
  await new Promise(setImmediate);
  probes[0].onerror();
  const entry = await pending;
  assert.equal(entry.properties.name, "Shockwave.mov");
  assert.equal(entry.baseType, "track");
  assert.deepEqual(Array.from(entry.data), []);
  assert.deepEqual(Array.from(entry.assets), ["hash"]);
});

test("a successful import returns the native entry unchanged", async () => {
  const native = { properties: { name: "ok.webm" }, data: [{}], baseType: "track", assets: ["hash"] };
  const { prototype, probes } = activatedMedia({ importResult: native });
  const pending = prototype.importAV({ name: "ok.webm", type: "video/webm" });
  await new Promise(setImmediate);
  probes[0].onerror();
  assert.equal(await pending, native);
});

// CM3's image import: the probe has no error handler, and a file whose type is
// not video, audio or image gives no entry at all.
function activatedImport() {
  const api = loadModule(), cleanups = [], notices = [], images = [];
  const assetList = function () {};
  assetList.prototype.createFromFile = async (_type, file) => ({ key: "hash:" + file.name, filename: file.name, url: "blob:" + file.name });
  const prototype = {
    loadVideo() {},
    loadImage(asset) { return new Promise(resolve => { this.decoded = () => resolve({ name: asset.filename }); }); },
    async importImage(file) {
      const asset = await new assetList().createFromFile(1, file);
      const clip = await this.loadImage(asset);
      return clip ? { data: [clip], assets: [asset.key] } : null;
    },
    async importFile(file) { return file.type.startsWith("image") ? this.importImage(file) : undefined; },
  };
  const native = { ...prototype };
  const host = { document: {}, setTimeout: () => 0, clearTimeout() {},
    Image: class { constructor() { images.push(this); } },
    ZoidiumUI: { notify: detail => notices.push(detail.message) },
    ZoidiumAssetRegistryParts: { typedMediaFile: file => (/\.png$/.test(file.name) && !file.type ? { ...file, type: "image/png" } : file) } };
  const PZ = { ui: { media: { prototype } }, assetList, asset: { type: { AV: 2, IMAGE: 1 } } };
  api.activate({ PZ, window: host, lifecycle: { onDispose(fn) { cleanups.push(fn); } } });
  const panel = Object.create(prototype);
  return { panel, prototype, native, notices, images, dispose: () => cleanups.forEach(fn => fn()) };
}

test("an image that cannot be decoded settles as an entry named after the file", async () => {
  const f = activatedImport();
  const pending = f.panel.importFile({ name: "Photo.heic", type: "image/heic" });
  await new Promise(setImmediate);
  assert.equal(f.images[0]?.src, "blob:Photo.heic");
  f.images[0].onerror();
  const entry = await pending;
  assert.equal(entry.properties.name, "Photo.heic");
  assert.deepEqual([Array.from(entry.data), Array.from(entry.assets)], [[], ["hash:Photo.heic"]]);
  assert.equal(f.notices.length, 1);
  assert.match(f.notices[0], /cannot decode "Photo\.heic"/);
});

test("the Import button reads a typeless image by its extension", async () => {
  const f = activatedImport();
  const pending = f.panel.importFile({ name: "Still.png", type: "" });
  await new Promise(setImmediate);
  f.panel.decoded();
  assert.deepEqual((await pending).data, [{ name: "Still.png" }]);
  assert.deepEqual(f.notices, []);
});

test("the Import button names an unsupported file instead of staying on Loading", async () => {
  const f = activatedImport();
  const entry = await f.panel.importFile({ name: "notes.txt", type: "text/plain" });
  assert.equal(entry.properties.name, "notes.txt");
  assert.deepEqual([Array.from(entry.data), Array.from(entry.assets)], [[], []]);
  assert.match(f.notices[0], /"notes\.txt" is not a video, audio, image or \.pz file/);
  f.dispose();
  assert.equal(f.prototype.importFile, f.native.importFile);
  assert.equal(f.prototype.importImage, f.native.importImage);
  assert.equal(f.prototype.loadImage, f.native.loadImage);
});

test("a video chosen in a property is probed, so a failure is reported", async () => {
  const { assetList, probes } = activatedMedia();
  await assetList.createFromFile(2, { name: "Shockwave.mov", type: "video/quicktime" });
  assert.equal(probes.length, 1);
});

test("other asset kinds and audio files are not probed", async () => {
  const { assetList, probes } = activatedMedia();
  await assetList.createFromFile(1, { name: "still.png", type: "image/png" });
  await assetList.createFromFile(2, { name: "sound.wav", type: "audio/wav" });
  await assetList.createFromFile(2, undefined);
  assert.equal(probes.length, 0);
});

test("the import's own asset creation does not probe a second time", async () => {
  const { prototype, assetList, probes } = activatedMedia({ importResult: { assets: [] } });
  prototype.importAV = (original => async function (file) {
    return original.call(this, file);
  })(prototype.importAV);
  const file = { name: "ok.webm", type: "video/webm" };
  const pending = prototype.importAV(file);
  await assetList.createFromFile(2, file);
  await new Promise(setImmediate);
  assert.equal(probes.length, 1, "only importAV's own loadVideo probe ran");
  probes[0].onerror();
  await pending;
});

test("importing the same bytes again warns again and keeps the asset reference", async () => {
  const notifications = [];
  const { prototype, assetList, probes, host } = activatedMedia();
  host.ZoidiumUI.notify = detail => notifications.push(detail);
  const existing = { file: { name: "first.mov" }, key: "hash", url: "blob:x", filename: "Shockwave.mov" };
  assetList.createFromFile = (original => async function (type, file) {
    await original.call(this, type, file);
    return existing;
  })(assetList.createFromFile);
  const attempt = async file => {
    prototype.importAV = (async function (nextFile) {
      const asset = await assetList.createFromFile(2, nextFile);
      await this.loadVideo(asset);
      return null;
    });
    const asset = await assetList.createFromFile(2, file);
    const pending = prototype.loadVideo(asset);
    await new Promise(setImmediate);
    probes.at(-1).onerror();
    await pending;
    return asset;
  };
  await attempt({ name: "Shockwave.mov", type: "video/quicktime" });
  await attempt({ name: "Shockwave.mov", type: "video/quicktime" });
  assert.equal(notifications.length, 2);
});

test("a failed import keeps the asset of a file the list already holds", async () => {
  const api = loadModule();
  const held = { file: { name: "first.mov" }, key: "hash", url: "blob:x", filename: "Shockwave.mov" };
  const elements = [];
  const assetList = { async createFromFile() { return held; } };
  const prototype = {
    loadVideo() { return "native"; }, generateThumbnail() { return "thumb"; }, loadAudio() { return undefined; },
    async importAV(file) {
      const asset = await assetList.createFromFile(2, file);
      await this.loadVideo(asset);
      return null;
    },
  };
  const host = {
    document: { createElement() { const e = { removeAttribute() {}, load() {} }; elements.push(e); return e; } },
    setTimeout: () => 0, clearTimeout: () => {}, ZoidiumUI: { notify() {} },
  };
  api.activate({ PZ: { ui: { media: { prototype } }, assetList: { prototype: assetList }, asset: { type: { AV: 2 } } },
    window: host, lifecycle: { onDispose() {} } });
  const pending = prototype.importAV({ name: "Shockwave.mov", type: "video/quicktime" });
  await new Promise(setImmediate);
  elements[0].onerror();
  const entry = await pending;
  assert.deepEqual(Array.from(entry.assets), ["hash"]);
  assert.equal(elements.length, 1, "the import's own asset creation does not probe twice");
});

test("dispose restores loadAudio, importAV and createFromFile", () => {
  const { prototype, assetList, native, dispose } = activatedMedia();
  assert.notEqual(prototype.loadAudio, native.loadAudio);
  assert.notEqual(prototype.importAV, native.importAV);
  assert.notEqual(assetList.createFromFile, native.createFromFile);
  dispose();
  assert.equal(prototype.loadAudio, native.loadAudio);
  assert.equal(prototype.importAV, native.importAV);
  assert.equal(assetList.createFromFile, native.createFromFile);
});

test("dispose keeps a foreign loadAudio patch", () => {
  const { prototype, dispose } = activatedMedia();
  function foreign() {}
  prototype.loadAudio = foreign;
  dispose();
  assert.equal(prototype.loadAudio, foreign);
});

function audioProbe(support) {
  const api = loadModule();
  const element = {
    removed: [], loads: 0, duration: 2.5,
    canPlayType: () => support,
    removeAttribute(name) { this.removed.push(name); },
    load() { this.loads += 1; },
  };
  const load = api.createLoadAudio({ createElement(tag) { assert.equal(tag, "audio"); return element; } });
  const asset = { file: { type: "video/mp4" }, url: "blob:x", filename: "clip.mp4", key: "hash" };
  return { load, asset, element };
}

test("an audio probe that errors settles empty and releases its source", async () => {
  const { load, asset, element } = audioProbe("maybe");
  const pending = load(asset);
  assert.equal(element.src, "blob:x");
  element.onerror();
  assert.equal(await pending, undefined);
  assert.deepEqual(Array.from(element.removed), ["src"]);
  assert.equal(element.loads, 1);
});

test("a playable audio probe returns the native clip fields", async () => {
  const { load, asset, element } = audioProbe("probably");
  const pending = load(asset);
  element.onloadeddata();
  assert.deepEqual(JSON.parse(JSON.stringify(await pending)), {
    type: 1, start: 0, length: 75, offset: 0, properties: { name: "clip.mp4", media: "hash" },
  });
  assert.equal(asset.length, 2.5);
});

test("an audio probe without a file or url settles like the video probe", () => {
  const { load } = audioProbe("maybe");
  assert.equal(load(undefined), undefined);
  assert.equal(load({}), undefined);
  assert.equal(load({ file: { type: "video/mp4" } }), undefined);
});

test("an unsupported type skips the audio probe like the native gate", () => {
  for (const support of ["", "no"]) {
    const { load, asset, element } = audioProbe(support);
    assert.equal(load(asset), undefined);
    assert.equal(element.src, undefined);
  }
});

function audioProbeWith(probe, support = "maybe") {
  const api = loadModule();
  const element = {
    removed: [], loads: 0, duration: 2.5, src: undefined,
    canPlayType: () => support,
    removeAttribute(name) { this.removed.push(name); },
    load() { this.loads += 1; },
  };
  const load = api.createLoadAudio({ createElement(tag) { assert.equal(tag, "audio"); return element; } }, probe);
  const asset = (bytes, overrides = {}) => Object.assign({
    file: Object.assign(fakeFile(bytes), { type: "video/mp4" }),
    url: "blob:x", filename: "clip.mp4", key: "hash",
  }, overrides);
  return { load, asset, element };
}

test("a video-only MP4 creates no audio clip and never loads the element", async () => {
  const { load, asset, element } = audioProbeWith(async () => false);
  assert.equal(await load(asset(mp4(["vide"]))), undefined);
  assert.equal(element.src, undefined, "the gate element never receives the asset URL");
  assert.equal(element.loads, 1, "the unused element is released");
});

test("a video-only WebM creates no audio clip", async () => {
  const { load, asset, element } = audioProbeWith(async () => false);
  assert.equal(await load(asset(webm([1]))), undefined);
  assert.equal(element.src, undefined);
});

test("an MP4 with an audio stream still returns the native clip fields", async () => {
  let probed = null;
  const { load, asset, element } = audioProbeWith(async (file) => { probed = file; return true; });
  const file = asset(mp4(["vide", "soun"]));
  const pending = load(file);
  await new Promise(setImmediate);
  assert.equal(probed, file.file);
  assert.equal(element.src, "blob:x");
  element.onloadeddata();
  assert.deepEqual(JSON.parse(JSON.stringify(await pending)), {
    type: 1, start: 0, length: 75, offset: 0, properties: { name: "clip.mp4", media: "hash" },
  });
  assert.equal(file.length, 2.5);
});

test("an unknown container keeps the native element probe", async () => {
  const { load, asset, element } = audioProbeWith(async () => null);
  const pending = load(asset(Buffer.from("RIFF0000WAVEfmt ")));
  await new Promise(setImmediate);
  assert.equal(element.src, "blob:x");
  element.onloadeddata();
  assert.equal((await pending).properties.name, "clip.mp4");
});

test("a failed probe keeps the native element probe", async () => {
  const { load, asset, element } = audioProbeWith(async () => { throw new Error("read failed"); });
  const pending = load(asset(mp4(["vide"])));
  await new Promise(setImmediate);
  assert.equal(element.src, "blob:x");
  element.onloadeddata();
  assert.equal((await pending).properties.name, "clip.mp4");
});

test("without a container probe the audio gate behaves as before", async () => {
  const { load, asset, element } = audioProbeWith(undefined);
  const pending = load(asset(mp4(["vide"])));
  assert.equal(element.src, "blob:x");
  element.onloadeddata();
  assert.equal((await pending).properties.name, "clip.mp4");
});


test("Locate attaches a detached copy of the chosen file", async () => {
  const held = { file: null, filename: "clip.mp4", size: 0, url: "blob:missing" };
  const { assetList } = activatedMedia({ locate: async function locate(next) { this.list.hash.file = next; } });
  const backing = new Blob(["original bytes"], { type: "video/mp4" });
  const file = { name: "clip.mp4", type: "video/mp4", lastModified: 12, size: backing.size, stream: () => backing.stream() };
  held.size = file.size;
  const instance = Object.create(assetList);
  instance.list = { hash: held };
  await instance.locate(file);
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  assert.ok(held.file);
  assert.notEqual(held.file, file);
  assert.equal(await held.file.text(), "original bytes");
  assert.equal(held.url, "blob:copy");
});

test("picked files are replaced by detached copies that survive later disk failures", async () => {
  const api = loadModule();
  let broken = false;
  const backing = new Blob(["original bytes"], { type: "video/mp4" });
  const file = {
    name: "clip.mp4", type: "video/mp4", lastModified: 1234, size: backing.size,
    stream() {
      if (broken) throw Object.assign(new Error("file changed"), { name: "NotReadableError" });
      return backing.stream();
    },
  };
  const asset = { file, filename: file.name, size: file.size, url: "blob:original" };
  const revoked = [];
  const host = {
    File, Response,
    URL: { createObjectURL: () => "blob:copy", revokeObjectURL: url => revoked.push(url) },
  };
  const copy = await api.schedulePickedFileCopy(asset, file, host);
  assert.ok(copy);
  assert.notEqual(copy, file);
  assert.equal(asset.file, copy);
  assert.equal(asset.filename, "clip.mp4");
  assert.equal(asset.size, file.size);
  assert.equal(asset.url, "blob:copy");
  // Media elements still seek through the URL they were opened with.
  assert.deepEqual(revoked, []);
  broken = true;
  assert.equal(await copy.text(), "original bytes");
});
