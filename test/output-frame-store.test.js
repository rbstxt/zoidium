"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { FrameStore, cacheableFrame, framesCacheable, playheadProblem, usageReason, revisionOf, sizeMiB } = require("../plugins/core/output-frame-store.js");

function viewportState({ frame = 0, length = 350, reason = null, keyReason = null } = {}) {
  return { __zoidiumOutputFrames: { reason, keyReason }, options: { widget2dObjects: [] },
    editor: { playback: { currentFrame: frame, speed: 0 }, project: { sequence: { length } } } };
}

function entry(bytes = 16, complete = true, frame = 0) {
  return { bytes, complete, frame, released: 0, dispose() { this.released += 1; } };
}

test("memory for a new frame comes from the frame farthest from the playhead", () => {
  const cache = new FrameStore(48), entries = [10, 11, 12].map(frame => entry(16, true, frame));
  for (const item of entries) cache.put(item.frame, item);
  cache.focus = 11;
  cache.put(13, entry(16, true, 13));
  assert.deepEqual(Array.from(cache.entries.keys()), [11, 12, 13]);
  cache.focus = 9;
  cache.resize(16);
  assert.deepEqual(Array.from(cache.entries.keys()), [11]);
  assert.deepEqual(entries.map(item => item.released), [1, 0, 1]);
  cache.clear();
  assert.equal(entries[1].released, 1);
});

test("reserve evicts before allocation and rejects oversized frames", () => {
  const cache = new FrameStore(16), a = entry();
  cache.put("a", a);
  assert.equal(cache.reserve(32), false);
  assert.equal(a.released, 0);
  assert.equal(cache.reserve(16), true);
  assert.equal(cache.bytes, 0);
  assert.equal(a.released, 1);
});

test("cacheability and playhead problems cover both sequence edges", () => {
  assert.equal(cacheableFrame(0, 350), true);
  assert.equal(cacheableFrame(349, 350), true);
  assert.equal(cacheableFrame(350, 350), false, "the ring length is not a frame");
  assert.equal(cacheableFrame(-1, 350), false);
  assert.equal(cacheableFrame(1.5, 350), false);
  assert.equal(cacheableFrame(0, 0), false, "an empty sequence has no frames");
  assert.equal(playheadProblem(349, 350), null);
  assert.equal(playheadProblem(350, 350), "The playhead is past the last frame");
  assert.equal(playheadProblem(-1, 350), "The playhead is not on a cacheable frame");
  assert.equal(playheadProblem(0.5, 350), "The playhead is not on a cacheable frame");
  assert.equal(playheadProblem(0, 0), "The sequence is empty");
  assert.equal(framesCacheable(350, 349, 349), true);
  assert.equal(framesCacheable(350, 349, 350), false, "the published frame must be inside the sequence");
  assert.equal(framesCacheable(350, 350, 349), false, "the restored playhead must be inside the sequence");
});

test("the status reports a stale deferral only while a full key is waiting", () => {
  const look = (overrides = {}) => usageReason({ limit: 1, effectiveLimit: 1, viewport: viewportState(),
    deferredReason: "deferred", deferral: false, ...overrides });
  assert.equal(look({ deferral: true, viewport: viewportState({ reason: "deferred" }) }), "deferred");
  assert.equal(look({ viewport: viewportState({ reason: "deferred" }) }), null,
    "an idle, paused editor is due a full validation");
  assert.equal(look({ viewport: viewportState({ keyReason: "Plugin x is not verified", reason: "deferred" }) }),
    "Plugin x is not verified", "a held rejection outranks the deferral");
  assert.equal(look({ viewport: viewportState({ frame: 350 }) }), "The playhead is past the last frame");
  assert.equal(look({ viewport: viewportState({ frame: -1 }) }), "The playhead is not on a cacheable frame");
  assert.equal(look({ viewport: viewportState({ length: 0, frame: 0 }) }), "The sequence is empty");
});

test("unprepared and expired generations cannot store partial output", () => {
  const cache = new FrameStore(32), a = entry(16, false), b = entry();
  assert.equal(cache.put("a", a), false);
  const generation = cache.generation;
  cache.clear();
  assert.equal(cache.put("b", b, generation), false);
  assert.equal(a.released, 1);
  assert.equal(b.released, 1);
  assert.equal(cache.bytes, 0);
});

function scene() {
  const asset = { url: "blob:one", file: {}, sha256: "hash", size: 10 };
  const sequence = { videoTracks: [{ enabled: true, clips: [{ start: 0, length: 180,
    object: { properties: { position: { value: [0, 0], keys: [] }, text: "Hello" }, effects: [] } }] }],
    properties: { resolution: [1920, 1080], rate: 30 } };
  const project = { sequence, assets: { list: { one: asset } }, media: [] };
  const viewport = { editor: { project }, compositor: {}, renderer: {
    context: { drawingBufferWidth: 960, drawingBufferHeight: 540 }, shadowMap: { enabled: true, type: 1 },
  } };
  const ids = new WeakMap(); let next = 0;
  const id = o => {
    if (!o || typeof o !== "object") return o;
    if (!ids.has(o)) ids.set(o, ++next);
    return ids.get(o);
  };
  const plugins = [{ id: "native-fx", version: "10", enabled: true, phase: "enabled" }];
  const key = () => revisionOf(viewport, plugins, id, 0);
  return { sequence, viewport, project, plugins, asset, key };
}

test("approved Material+ keeps asynchronous graphs and environments live-only", () => {
  const s = scene();
  s.project.plugins = [{ id: "material-plus" }];
  const material = { type: "pbrplus", properties: { useNodeGraph: 0 } };
  // Saved compositions store materials in media rather than the main sequence.
  s.project.media = [{ comp: { id: "nested" }, data: [{ clips: [{ object: { objects: [{ material }] } }] }] }];
  const plugins = [{ id: "material-plus", enabled: true, version: "43" }];
  const approved = new Map([["material-plus", "43"]]);
  let reason;
  const revision = () => revisionOf(s.viewport, plugins, value => value, 0, approved, message => { reason = message; });
  assert.ok(revision());
  material.properties.useNodeGraph = "1";
  assert.equal(revision(), null);
  assert.match(reason, /Material\+ node graphs/);
  material.type = "nodes";
  material.properties = {};
  assert.equal(revision(), null);
  assert.match(reason, /Material\+ node graphs/);
  material.type = "pbrplus";
  material.properties.environment = "environment-image";
  assert.equal(revision(), null);
  assert.match(reason, /Material\+ environment images/);
  delete material.properties.environment;
  material.properties.reflReflection = 1;
  assert.equal(revision(), null);
  assert.match(reason, /Material\+ scene reflections/);
});

for (const [name, message] of [["reflection", /scene reflections/], ["reflReflection", /scene reflections/],
  ["useNodeGraph", /node graphs/]]) {
  test(`serialized ${name} follows CM3 static option values`, () => {
    const s = scene();
    s.project.plugins = [{ id: "material-plus" }];
    const properties = {};
    s.sequence.videoTracks[0].clips[0].object.objects = [{ material: { type: "pbrplus", properties } }];
    let reason;
    const revision = () => revisionOf(s.viewport, s.plugins, value => value, 0, null, value => { reason = value; });
    for (const value of [undefined, 0, "0", { value: 0 }, { value: "0" }, { keyframes: [{ frame: 0, value: 1 }] }]) {
      properties[name] = value;
      assert.ok(revision(), JSON.stringify(value));
    }
    for (const value of [1, "1", true, [1], { value: 1 }, { value: "1" }, { value: true }, { value: [1] }]) {
      properties[name] = value;
      assert.equal(revision(), null, JSON.stringify(value));
      assert.match(reason, message);
    }
  });
}

test("approved Shape+ keeps vector text with asynchronous fonts live-only", () => {
  const s = scene();
  s.project.plugins = [{ id: "shape-plus" }];
  const layer = s.sequence.videoTracks[0].clips[0].object;
  layer.type = "zoidium:shape-plus/shape-layer";
  layer.contents = [{ kind: "group", contents: [{ kind: "rectangle" }] }];
  const plugins = [{ id: "shape-plus", enabled: true, version: "50" }];
  let reason;
  const revision = () => revisionOf(s.viewport, plugins, value => value, 0,
    new Map([["shape-plus", "50"]]), message => { reason = message; });
  assert.ok(revision());
  layer.contents[0].contents[0] = { kind: "text", properties: { font: "my-font" } };
  assert.equal(revision(), null);
  assert.match(reason, /Shape\+ text fonts/);
});

test("serialized blockers only inspect the corresponding plugin render records", () => {
  const s = scene();
  const layer = s.sequence.videoTracks[0].clips[0].object;
  s.project.plugins = [{ id: "shape-plus" }];
  layer.effects = [{ type: "nodes" }, { type: "zoidium:shape-plus/shape-layer", contents: [{ kind: "text" }] }];
  layer.objects = [{ material: { type: "nodes" } }];
  assert.ok(s.key(), "Shape+ alone does not reject a Material+ type");
  s.project.plugins.push({ id: "material-plus" });
  delete layer.objects;
  s.project.media = [{ data: [{ clips: [{ object: { objects: [{ material: { type: "nodes" } }] } }] }] }];
  assert.ok(s.key(), "effects and ordinary media data are outside the render records");
  layer.objects = [{ type: 0, frontMaterial: { type: "nodes" } }];
  assert.ok(s.key(), "an unrelated object does not serialize a front material");
  layer.objects[0].type = "zoidium:text-plus/character-material";
  assert.equal(s.key(), null, "Text+ character material slots are render records");
});

test("an open composition rejects the same serialized Main project until the editor returns to Main", t => {
  const s = scene();
  let editing = false, reason;
  const original = global.PZ;
  t.after(() => { global.PZ = original; });
  global.PZ = { precomp: { isEditing: project => project === s.project && editing } };
  const revision = () => revisionOf(s.viewport, s.plugins, value => value, 0, null, message => { reason = message; });
  const main = revision();
  editing = true;
  assert.equal(revision(), null);
  assert.match(reason, /Precomp\+ composition is open/);
  editing = false;
  assert.equal(revision(), main);
});

test("active Animated GIF keeps a referenced image live-only before and after decoding", async t => {
  const { loadGifSupport, makeFakeHost, makeFakeCanvas, gifArrayBuffer } = require("./gif-support-fixture");
  const s = scene(), { PZ } = makeFakeHost();
  const original = global.PZ;
  t.after(() => { global.PZ = original; });
  global.PZ = PZ;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { GifSupport } = loadGifSupport({ fetch: async () => {
    await pending;
    return { ok: true, arrayBuffer: async () => gifArrayBuffer() };
  } });
  const disposers = [];
  await GifSupport.activate({ PZ, document: { createElement: () => makeFakeCanvas() },
    editor: { project: s.project }, lifecycle: { onDispose: fn => disposers.push(fn) } });
  t.after(() => disposers.reverse().forEach(fn => fn()));
  s.plugins.push({ id: "gif-support", enabled: true });
  Object.assign(s.asset, { filename: "upload", url: "https://example.invalid/a.GiF?image=1", references: 0, data: new Map() });
  assert.ok(s.key(), "an imported GIF without a render reference is eligible");
  const data = {};
  const image = new PZ.asset.image({ ...s.asset, data });
  s.asset.data.set(PZ.asset.image, data);
  let reason;
  const revision = () => revisionOf(s.viewport, s.plugins, value => value, 0, null, message => { reason = message; });
  const root = s.sequence.videoTracks[0].clips[0].object;
  const nested = { material: { type: "custom", properties: { normalMap: "one" } } };
  s.project.media.push({ comp: { id: "nested" }, data: [{ clips: [{ object: nested }] }] });
  assert.ok(revision(), "a composition outside the render graph is eligible");
  root.type = 2;
  root.compId = "nested";
  assert.equal(revision(), null, "a stored composition can use the asset before a native wrapper takes a reference");
  delete root.compId;
  root.objects = [nested];
  s.asset.references = 1;
  assert.equal(revision(), null, "filename or URL detection works before decode starts");
  assert.match(reason, /Animated GIF/);
  image.getTexture();
  assert.equal(data.image.width, 1);
  assert.equal(revision(), null, "the 1x1 placeholder is live-only");
  release();
  await data.loading;
  assert.equal(data.gif.frames.length, 2);
  assert.equal(revision(), null, "decoded GIFs are also live-only");
  s.asset.url = "blob:renamed";
  assert.equal(revision(), null, "an already decoded GIF still serves its frames after a rename");
  disposers.reverse().forEach(fn => fn());
  disposers.length = 0;
  s.plugins.pop();
  assert.equal(revision(), null, "the decoder record outlives the active plugin");
});

test("Layer Input can bring a disabled GIF track into the render graph", t => {
  const s = scene();
  s.plugins.push({ id: "gif-support", enabled: true });
  s.asset.filename = "moving.gif";
  const active = s.sequence.videoTracks[0];
  const source = { enabled: false, _zoidiumLayerInputId: "source", clips: [
    { object: { type: 3, properties: { childProperties: { image: "one" } } } },
  ] };
  const unrelated = { enabled: false, _zoidiumLayerInputId: "other", clips: [] };
  s.sequence.videoTracks.push(unrelated, source);
  const effect = { type: "layerinput", properties: { source: "track:id:other" } };
  active.clips[0].object.effects = [effect];
  assert.ok(s.key());
  effect.properties.source = "track:id:source";
  assert.equal(s.key(), null);
  effect.properties.source = { value: "track:[0,1,2]" };
  s.project.addressLookup = address => address.join(",") === "0,1,2" ? source : null;
  assert.equal(s.key(), null, "legacy addresses can also sample a disabled track");
  effect.properties.source = "";
  assert.ok(s.key());

  // Custom shader properties can retain their positional token after the
  // live Layer Input binding was pinned and the tracks were reordered.
  const shaderInput = { definition: { _zoidiumLayerSource: true }, value: "track:[0,1,1]",
    get() { return this.value; } };
  active.clips[0].object.effects = [{ type: 1, customProperties: [shaderInput] }];
  s.project.addressLookup = () => unrelated;
  const saved = global.PZ;
  t.after(() => { global.PZ = saved; });
  global.PZ = { layerInput: { getSourceToken: (_consumer, property) => property === shaderInput ? "track:id:source" : "" } };
  assert.equal(s.key(), null, "a pinned shader input can still sample the GIF after a reorder");
});

test("stored compositions inspect wrapped and keyframed asset and Layer Input fields", t => {
  const s = scene();
  s.plugins.push({ id: "gif-support", enabled: true });
  s.asset.filename = "moving.gif";
  const original = global.PZ;
  t.after(() => { global.PZ = original; });
  global.PZ = { property: { type: { ASSET: 8 } }, object3d: { form: { instance: {
    particleDefinitions: { texture: { type: 8 }, label: { type: 7 } },
  } } } };
  const gif = { enabled: false, _zoidiumLayerInputId: "gif", clips: [
    { object: { type: 3, properties: { childProperties: { image: "one" } } } },
  ] };
  s.sequence.videoTracks.push(gif);
  const image = { type: 3, properties: { childProperties: { image: null } } };
  const input = { type: { type: 9, _zoidiumLayerSource: true }, properties: { name: "track:id:gif" }, value: "" };
  const shader = { type: 1, customProperties: [input] };
  const particle = { label: "one" };
  const comp = { comp: { id: "nested" }, data: [{ clips: [
    { properties: { name: { keyframes: [{ value: "one" }] } }, object: image },
    { object: { type: 2, objects: [], effects: [{ type: 0, objects: [shader] }] } },
    { object: { type: 4, objects: [{ type: "zoidium:trapcode-suite/form", forms: [{ properties: { particle } }] }] } },
  ] }] };
  s.project.media.push(comp);
  Object.assign(s.sequence.videoTracks[0].clips[0].object, { type: 2, compId: "nested" });
  assert.ok(s.key(), "clip and custom property names do not contribute dependencies");

  image.properties.childProperties.image = { value: "one" };
  assert.equal(s.key(), null, "wrapped Image references contribute dependencies");
  image.properties.childProperties.image = { keyframes: [{ frame: 11, value: { value: "one" } }] };
  assert.equal(s.key(), null, "Image keyframes contribute dependencies");
  image.properties.childProperties.image = null;
  input.keyframes = [{ frame: 11, value: { value: "track:id:gif" } }];
  assert.equal(s.key(), null, "Layer Input keyframes contribute dependencies");
  delete input.keyframes;
  particle.texture = { value: "one" };
  assert.equal(s.key(), null, "registered asset metadata identifies the Form texture");
});

test("revision validation follows nested project JSON without visiting runtime geometry", () => {
  const s = scene();
  const object = s.sequence.videoTracks[0].clips[0].object;
  const plain = { type: 0, properties: object.properties, effects: object.effects };
  let serialized = 0;
  object.toJSON = () => { serialized++; return plain; };
  Object.defineProperty(object, "geometry", {
    enumerable: true,
    get() { throw new Error("Runtime geometry is outside project JSON"); },
  });
  const key = s.key();
  assert.equal(serialized, 1);
  assert.deepEqual(JSON.parse(key)[0].sequence.videoTracks[0].clips[0].object, plain);
  plain.effects.push({ type: "community-example" });
  assert.equal(s.key(), null, "serialized community effects still block caching");
});

// Every editing surface writes the serialized content. No notification or
// history label is used, so uncommitted scrubs and third-party edits count too.
const edits = {
  "property panel": s => { s.sequence.videoTracks[0].clips[0].object.properties.position.value[0] = 4; },
  "timeline drag": s => { s.sequence.videoTracks[0].clips[0].start = 12; },
  "keyframes": s => { s.sequence.videoTracks[0].clips[0].object.properties.position.keys.push({ frame: 30, value: [10, 0] }); },
  "graph editor": s => { s.sequence.videoTracks[0].clips[0].object.properties.position.expression = "time * 3"; },
  "plugin window": s => { s.sequence.videoTracks[0].clips[0].object.properties.text = "Updated"; },
  "effect insertion": s => { s.sequence.videoTracks[0].clips[0].object.effects.push({ type: "echo", properties: { count: 4 } }); },
  "track toggle": s => { s.sequence.videoTracks[0].enabled = false; },
  "asset replacement": s => { s.asset.file = {}; },
  "asset loading": s => { s.asset.url = "blob:two"; },
  "resolution": s => { s.sequence.properties.resolution = [1280, 720]; },
  "drawing buffer": s => { s.viewport.renderer.context.drawingBufferWidth = 800; },
  "aspect ratio": s => { s.viewport.compositor.__zoidiumRenderSettings = { mode: "contain" }; },
  "preview settings": s => { s.viewport.renderer.gammaOutput = true; },
  "plugin version": s => { s.plugins[0].version = "11"; },
  "plugin disable": s => { s.plugins[0].enabled = false; },
  "project open": s => { s.project.media.push({ name: "New asset" }); },
};
for (const [name, edit] of Object.entries(edits)) test("full output revision observes " + name, () => {
  const s = scene(), before = s.key(); edit(s); assert.notEqual(s.key(), before);
});

test("finished frame revisions distinguish shadow and temporal modes and undo", () => {
  const s = scene(), layer = s.sequence.videoTracks[0].clips[0].object;
  layer.zoidiumShadowMode = "current";
  layer.effects = [{ type: "echo", zoidiumTemporalMode: "current" }];
  const current = s.key();
  layer.zoidiumShadowMode = "legacy";
  const oldShadow = s.key();
  assert.notEqual(oldShadow, current);
  layer.effects[0].zoidiumTemporalMode = "legacy";
  const legacy = s.key();
  assert.notEqual(legacy, oldShadow);
  layer.effects[0].zoidiumTemporalMode = "current";
  assert.equal(s.key(), oldShadow);
  layer.zoidiumShadowMode = "current";
  assert.equal(s.key(), current);
});

test("undo/redo serializations return to exactly their former content key", () => {
  const s = scene(), before = s.key();
  edits["property panel"](s); const edited = s.key();
  s.sequence.videoTracks[0].clips[0].object.properties.position.value[0] = 0;
  assert.equal(s.key(), before);
  edits["property panel"](s); assert.equal(s.key(), edited);
});

test("font completion changes the key even without serialized edits", () => {
  const s = scene();
  assert.notEqual(revisionOf(s.viewport, s.plugins, () => 1, 0), revisionOf(s.viewport, s.plugins, () => 1, 1));
});

test("the size setting is clamped to 0..16384 MiB", () => {
  assert.equal(sizeMiB(0), 0); assert.equal(sizeMiB(-3), 0);
  assert.equal(sizeMiB(NaN), 512); assert.equal(sizeMiB(100000), 16384);
});


test("tiny frames also have a bounded entry count", () => {
  const cache = new FrameStore(100, 2), a = entry(4), b = entry(4), c = entry(4);
  cache.put("a", a); cache.put("b", b); cache.put("c", c);
  assert.equal(cache.entries.size, 2); assert.equal(a.released, 1);
});

test("round trip comparison ignores key order and retains array order", () => {
  const { canonicalJSON } = require("../plugins/core/output-frame-store.js");
  assert.equal(canonicalJSON({ x: 1, y: [2, 3] }), canonicalJSON({ y: [2, 3], x: 1 }));
  assert.notEqual(canonicalJSON([1, 2]), canonicalJSON([2, 1]));
});


test("private graph preserves native numeric and string clip link keys", () => {
  const { restoreLinkKeys } = require("../plugins/core/output-frame-store.js");
  const source = { clipLinks: { links: { 0: { key: 0 }, alpha: { key: "alpha" } } } };
  const target = { clipLinks: { links: { 0: { key: "0" }, alpha: { key: "alpha" } } } };
  restoreLinkKeys(source, target);
  assert.equal(target.clipLinks.links[0].key, 0);
  assert.equal(source.clipLinks.links[0].key, 0);
  assert.equal(target.clipLinks.links.alpha.key, "alpha");
});


test("unknown required plugins and unverified versions fail closed", () => {
  const s = scene(); s.project.plugins = [{ id: "native-fx" }];
  const approved = new Map([["native-fx", "10"]]);
  assert.ok(revisionOf(s.viewport, s.plugins, () => 1, 0, approved));
  s.plugins[0].version = "11";
  assert.equal(revisionOf(s.viewport, s.plugins, () => 1, 0, approved), null);
  s.project.plugins = [{ id: "other" }];
  assert.equal(revisionOf(s.viewport, s.plugins, () => 1, 0, approved), null);
});


test("native font completion invalidates output without a property edit", () => {
  const { assetsComplete } = require("../plugins/core/output-frame-store.js");
  const s = scene(), data = { zoidiumFont3dState: "loading" };
  s.asset.data = new Map([["font", data]]);
  const pending = s.key(); assert.equal(assetsComplete(s.project), false);
  data.zoidiumFont3dState = "ready"; data.font3d = {};
  assert.notEqual(s.key(), pending); assert.equal(assetsComplete(s.project), true);
  data.zoidiumFont3dState = "failed"; assert.equal(assetsComplete(s.project), false);
});

test("incomplete and failed image loads cannot become retained output", () => {
  const { assetsComplete } = require("../plugins/core/output-frame-store.js");
  const s = scene(), image = { tagName: "IMG", complete: false, naturalWidth: 0 };
  s.asset.data = new Map([["image", { el: image }]]);
  const pending = s.key(); assert.equal(assetsComplete(s.project), false);
  image.complete = true; assert.equal(assetsComplete(s.project), false);
  image.naturalWidth = 100; assert.equal(assetsComplete(s.project), true);
  assert.notEqual(s.key(), pending);
});

test("playing, seeking, unready or differently decoded videos fail the completeness gate", () => {
  const { decoderComplete } = require("../plugins/core/output-frame-store.js");
  const s = { lastFrame: 30, currentItem: { start: 0, media: {} },
    el: { paused: true, seeking: false, readyState: 2, currentTime: 1, src: "blob:video" },
    __zoidiumVideoExportState: { sourceId: "blob:video", requestedTime: 1, observedTime: 1 } };
  assert.equal(decoderComplete(s), true);
  assert.equal(decoderComplete({ ...s, el: { ...s.el, currentTime: 1.333333 },
    __zoidiumVideoExportState: { sourceId: "blob:video", requestedTime: 40 / 30, observedTime: 1.333333 } }), true);
  assert.equal(decoderComplete({ ...s, el: { ...s.el, currentTime: 0.499999 },
    __zoidiumVideoExportState: { sourceId: "blob:video", requestedTime: 0.5005, observedTime: 0.499999 } }), true);
  assert.equal(decoderComplete({ ...s, el: { ...s.el, currentTime: 0.500001 },
    __zoidiumVideoExportState: { sourceId: "blob:video", requestedTime: 0.5005, observedTime: 0.499999 } }), false);
  for (const change of [{ paused: false }, { seeking: true }, { readyState: 1 }, { currentTime: 0.5 }]) {
    assert.equal(decoderComplete({ ...s, el: { ...s.el, ...change } }), false);
  }
  assert.equal(decoderComplete({ ...s, __zoidiumVideoExportState: null }), false);
  assert.equal(decoderComplete({ ...s, lastFrame: -1 }), true, "padding preload is not an active input");
});

test("track visibility is keyed even when the host serializer omits it", () => {
  const s = scene();
  s.sequence.toJSON = function () { return { properties: this.properties, clips: this.videoTracks[0].clips }; };
  const before = s.key(); s.sequence.videoTracks[0].enabled = false;
  assert.notEqual(s.key(), before);
});


test("the raised byte and entry limits retain more than 512 frames", () => {
  const cache = new FrameStore(16384 * 1024 * 1024);
  for (let i = 0; i < 8193; i++) cache.put(i, entry(4));
  assert.equal(cache.entries.size, 8192);
  assert.equal(cache.get(0), undefined);
  assert.ok(cache.get(8192));
  assert.equal(cache.bytes, 8192 * 4);
});

test("memory pressure evicts at least ten percent and cannot be reset by preferences or clear", () => {
  const cache = new FrameStore(1000);
  const frames = Array.from({ length: 10 }, () => entry(100));
  frames.forEach((frame, i) => cache.put(i, frame));
  assert.equal(cache.memoryPressure(), 1000);
  assert.equal(cache.effectiveLimit, 900);
  assert.equal(cache.bytes, 900);
  assert.equal(frames[0].released, 1);
  cache.clear(); cache.resize(2000);
  assert.equal(cache.effectiveLimit, 900);
  cache.resize(500);
  assert.equal(cache.effectiveLimit, 500);
  cache.resize(2000);
  assert.equal(cache.effectiveLimit, 900);
  cache.put("large", entry(901));
  assert.equal(cache.entries.size, 0);
});

test("context loss drops dead textures without disposal and bounds recovery", () => {
  const cache = new FrameStore(1000), frames = [entry(100), entry(100)];
  frames.forEach((frame, i) => cache.put(i, frame));
  const generation = cache.generation;
  cache.loseContext();
  assert.equal(cache.bytes, 0);
  assert.equal(cache.entries.size, 0);
  assert.deepEqual(frames.map(f => f.released), [0, 0]);
  assert.equal(cache.reserve(1), false);
  assert.equal(cache.put("late", frames[0], generation), false);
  assert.equal(frames[0].released, 0);
  cache.loseContext(); // The event and isContextLost() can describe one loss.
  cache.restoreContext();
  assert.equal(cache.effectiveLimit, 100);
  assert.equal(cache.put("recovered", entry(100)), true);
  cache.loseContext(); cache.restoreContext(); cache.clear(); cache.resize(10000);
  assert.equal(cache.effectiveLimit, 0);
  assert.equal(cache.reserve(1), false);
});

test("failure with no retained frames disables optional allocations for the session", () => {
  const cache = new FrameStore();
  cache.memoryPressure(); cache.resize(16384 * 1024 * 1024);
  assert.equal(cache.reserve(16), false);
});

test("large preferences preserve the default and enforce the byte limit before allocation", () => {
  const MiB = 1024 * 1024, cache = new FrameStore();
  assert.equal(cache.limit, 512 * MiB);
  assert.equal(cache.maxEntries, 8192);
  cache.resize(sizeMiB(16384) * MiB);
  const a = entry(8192 * MiB), b = entry(8192 * MiB);
  assert.equal(cache.put("a", a), true);
  assert.equal(cache.put("b", b), true);
  assert.equal(cache.bytes, 16384 * MiB);
  assert.equal(cache.reserve(1), true);
  assert.equal(a.released, 1);
  assert.equal(cache.bytes, 8192 * MiB);
  assert.equal(cache.reserve(16384 * MiB + 1), false);
  assert.equal(b.released, 0);
});

test("an evicted target transfers ownership only after a complete fresh capture", () => {
  const cache = new FrameStore(32), a = entry(), b = entry(16, true, 1);
  cache.put("a", a); cache.put("b", b);
  const reservation = cache.take(16, () => true);
  assert.equal(reservation.recycled, b);
  assert.equal(cache.entries.has("b"), false);
  assert.equal(b.complete, false);
  assert.equal(cache.bytes, 16);
  assert.equal(b.released, 0);
  assert.equal(cache.put("c", b), false);
  assert.equal(b.released, 1);
});

for (const field of ["renderer", "width", "height", "format", "type"]) {
  test("incompatible recycled " + field + " is disposed before allocation", () => {
    const cache = new FrameStore(16), a = entry();
    const expected = { renderer: {}, width: 2, height: 2, format: "RGBA", type: "byte" };
    Object.assign(a, expected);
    a[field] = field === "renderer" ? {} : "different";
    cache.put("a", a);
    const reservation = cache.take(16, value => Object.keys(expected).every(key => value[key] === expected[key]));
    assert.equal(reservation.recycled, null);
    assert.equal(a.released, 1);
  });
}

test("a recycled target from an expired generation cannot be published", () => {
  const cache = new FrameStore(16), a = entry();
  cache.put("a", a);
  const generation = cache.generation;
  const { recycled } = cache.take(16, () => true);
  cache.clear();
  recycled.complete = true;
  assert.equal(cache.put("new", recycled, generation), false);
  assert.equal(a.released, 1);
  assert.equal(cache.entries.size, 0);
});


test("community data never enters finished-frame or private prefetch approval", () => {
  const s = scene();
  assert.equal(typeof s.key(), "string");
  s.sequence.videoTracks[0].clips[0].object.effects.push({ type: "community-" + "a".repeat(32) + "-fx-gain" });
  assert.equal(s.key(), null);
});


test("video prefetch excludes only decode windows in projects without temporal sampling", () => {
  const { videoPrefetchBlocked } = require("../plugins/core/output-frame-store.js");
  const sequence = { properties: { motionBlur: { get: () => 0 } }, videoSchedules: [
    { padding: 60, items: [{ start: 300, length: 30, media: {} }] },
  ] };
  for (const frame of [0, 1, 150, 239, 330, 400]) assert.equal(videoPrefetchBlocked(sequence, frame, false), false, "frame " + frame);
  for (const frame of [240, 299, 300, 329]) assert.equal(videoPrefetchBlocked(sequence, frame, false), true, "frame " + frame);
  assert.equal(videoPrefetchBlocked(sequence, 0, true), true, "samplers can request distant video frames");
  sequence.properties.motionBlur.get = () => 1;
  assert.equal(videoPrefetchBlocked(sequence, 330, false), true, "motion blur can sample across boundaries");
  sequence.videoSchedules[0].items[0].media = null;
  assert.equal(videoPrefetchBlocked(sequence, 300, true), false, "procedural items have no decoder");
});

test("unknown video schedule bounds never enable private decoding", () => {
  const { videoPrefetchBlocked } = require("../plugins/core/output-frame-store.js");
  for (const item of [{ media: {} }, { start: NaN, length: 20, media: {} }, { start: 300, length: -1, media: {} }]) {
    assert.equal(videoPrefetchBlocked({ videoSchedules: [{ padding: 60, items: [item] }] }, 0, false), true);
  }
  assert.equal(videoPrefetchBlocked({ videoSchedules: [{ items: [{ start: 300, length: 30, media: {} }] }] }, 0, false), true);
});
