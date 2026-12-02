"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { harness, flush } = require("./helpers/output-frame-harness.js");
const { loadGifSupport, makeFakeCanvas, gifArrayBuffer } = require("./gif-support-fixture.js");

const root = path.resolve(__dirname, "..");
const resources = process.env.ZOIDIUM_RESOURCE_DIR || path.join(root, ".zoidium-resources");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const native = { skip: !fs.existsSync(path.join(resources, "core-1.0.102.js")) };

function host() {
  const context = vm.createContext({ console, setTimeout, clearTimeout, Blob, URL, AbortController, TextDecoder,
    WeakRef, ISNODE: false, PZ: {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  context.window = context;
  for (const file of ["three.r91.min.js", "core-1.0.102.js"]) {
    vm.runInContext(fs.readFileSync(path.join(resources, file), "utf8"), context, { filename: file });
  }
  context.PZ.asset.shader.prototype.getShader = async function () { return ""; };
  return context;
}

function pluginLoader(context, directory) {
  const modules = new Map();
  function load(specifier) {
    if (!modules.has(specifier)) {
      const file = "plugins/" + directory + "/" + specifier.slice(2);
      const module = { exports: {} };
      modules.set(specifier, module);
      vm.runInContext("(function (module, exports, require, PZ) {\n" + read(file) + "\n})",
        context, { filename: file })(module, module.exports, load, context.PZ);
    }
    return modules.get(specifier).exports;
  }
  return load;
}

function installPrecomp(context) {
  pluginLoader(context, "precomp-plus")("./comps.js");
  return context.PZ.precomp.install(null);
}

function clip(object, start = 0) {
  return { start, length: 30, properties: {}, object: { properties: {}, effects: [], ...object } };
}
const track = (...clips) => ({ type: 0, clips });
const precomp = id => clip({ type: 2, compId: id, objects: [] });
const composition = (id, tracks, assets = []) => ({ comp: { id }, assets, properties: { name: id }, data: tracks });

async function loadProject(project, tracks, assets = {}, media = []) {
  project.load({ assets, media, sequence: { length: 48, properties: { rate: 30 }, videoTracks: tracks, audioTracks: [] } });
  await Promise.all(project.media.map(item => item.loading));
}

function installViewport(t, PZ, project, plugins, sample, renderSequence = PZ.compositor.prototype.renderSequence) {
  const h = harness({ prefetch: true });
  const previous = global.PZ;
  global.PZ = PZ;
  t.after(() => { h.api.dispose(); global.PZ = previous; });
  h.PZ.zoidium.getDebugPlugins = () => plugins;
  h.viewport.editor.project = project;
  h.PZ.project = PZ.project;
  h.PZ.media = PZ.media;
  h.PZ.asset = PZ.asset;
  let current, destination;
  const target = { texture: {} };
  function render(sequence, frame) {
    current = null;
    sequence.update(frame);
    renderSequence.call({
      _sequence: sequence, readBuffer: { width: 4 }, accumBuffers: [target, target], screenBuffers: [target, target],
      renderer: { clearTarget() {}, setClearColor() {} }, clear() {}, swapAccumBuffers() {},
      mixPass: { render() {} }, copyPass: { uniforms: { tDiffuse: {}, opacity: {} }, render() {} },
      renderLayer(layer) {
        if (layer instanceof PZ.layer.composite) layer.objects.forEach(sampleLayer);
        else sampleLayer(layer);
      },
    }, frame);
    function sampleLayer(layer) { current = sample(layer) ?? current; }
    return current;
  }
  h.Compositor.prototype.renderSequence = function (frame) {
    (h.counts.privateFrames ||= []).push(frame);
    render(this.sequence, frame);
  };
  h.viewport.renderer.setTexture2D = texture => { destination = texture; };
  h.viewport.renderer.context.copyTexSubImage2D = () => { destination.sample = current; };
  h.viewport.editor.playback.currentFrame = 11;
  Object.defineProperty(h.viewport, "draws", { get() { render(project.sequence, h.viewport.editor.playback.currentFrame); return true; } });
  return { h, current: () => current, render };
}

async function assertLiveOnly(h, reason) {
  await h.warm();
  assert.match(h.api.usage().reason || "", reason);
  assert.equal(h.api.debug.stores, 0);
  h.cool();
  for (const [id, tick] of [...h.timers]) { h.timers.delete(id); tick(); }
  await flush();
  h.viewport._render();
  assert.equal(h.api.debug.hits, 0);
  assert.equal(h.api.debug.prefetched, 0);
}

test("a closed Precomp with a wrapped PBR+ graph stays live while a worker response is delayed", native, async t => {
  const context = host(), { PZ } = context;
  t.after(installPrecomp(context));
  const disposers = [], jobs = [];
  let material;
  t.after(() => { material?.unload(); disposers.reverse().forEach(fn => fn()); });
  context.document = { createElement: () => makeFakeCanvas() };
  context.Worker = class {
    postMessage(job) { jobs.push({ worker: this, job }); }
    terminate() {}
  };
  for (const file of ["shared/color", "shared/random", "shared/props", "plugin-apis"]) {
    vm.runInContext(read("zoidium/" + file + ".js"), context);
  }
  const options = { window: context, PZ, document: context.document, apis: context.ZoidiumPluginApis,
    getAsset: (_kind, name) => read(name.slice(2).split("?")[0]), lifecycle: { onDispose: fn => disposers.push(fn) },
    plugin: { id: "material-plus", version: "43" } };
  const load = options.apis.modules.createRequire(options.getAsset, { root: "./plugins/material-plus/" });
  load("./node-material.js").activate(options);
  load("./pbr-plus.js").activate(options);
  const evaluate = load("./graph-runtime.js")({}, null);
  const finish = async () => {
    const { worker, job } = jobs.shift();
    worker.onmessage({ data: { id: job.id, outputs: evaluate.evaluate(job.graph, job.size, job.time, { images: job.images }) } });
    await flush();
  };
  const graph = { nodes: [{ id: "noise", type: "noise", params: { seed: 7, scale: 3, contrast: 1.4, speedX: 1.25 } },
    { id: "out", type: "output", params: {} }], links: [{ from: "noise", fromPort: "out", to: "out", toPort: "color" }] };
  const properties = { useNodeGraph: { value: 1 }, bakeResolution: 0, graph: JSON.stringify(graph) };
  const scene = clip({ type: 4, objects: [{ type: 6, objectType: 1 }, { type: 0, objectType: 1,
    material: { type: "pbrplus", properties } }] });
  const project = new PZ.project();
  await loadProject(project, [track(precomp("pbr"))], {}, [composition("pbr", [track(scene)])]);
  const layer = project.sequence.videoTracks[0].clips[0].object;
  material = layer.nestedTracks()[0].clips[0].object.objects[1].material;
  await material.loading;
  await flush();
  assert.equal(material.properties.useNodeGraph.get(), 1);
  assert.equal(jobs.length, 1);
  await finish();

  const plugins = [{ id: "precomp-plus", version: "26", enabled: true }, { id: "material-plus", version: "43", enabled: true }];
  const serialize = project.toJSON.bind(project);
  project.toJSON = () => ({ ...serialize(), plugins });
  assert.deepEqual(JSON.parse(JSON.stringify(project)).media[0].data[0].clips[0].object.objects[1].material.properties.useNodeGraph, { value: 1 });
  const { h, current } = installViewport(t, PZ, project, plugins, child => {
    const pixels = child.objects?.[1]?.material.pzGraphTextures.color?.image._last.data;
    return pixels && require("node:crypto").createHash("sha256").update(pixels).digest("hex");
  });
  h.viewport.editor.playback.speed = 1;
  await assertLiveOnly(h, /Material\+ node graphs/);
  assert.equal(jobs.length, 1);
  const oldBake = current();
  assert.ok(oldBake);
  await finish();
  h.viewport._render();
  assert.notEqual(current(), oldBake);
  assert.equal(h.api.debug.hits, 0);
  assert.equal(h.api.debug.stores, 0);
});

async function gifProject(t, { closed = false, withBox = false, unused = false } = {}) {
  const context = host(), { PZ } = context;
  if (closed) t.after(installPrecomp(context));
  const project = new PZ.project();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { GifSupport } = loadGifSupport({ fetch: async () => {
    await pending;
    return { ok: true, arrayBuffer: async () => gifArrayBuffer() };
  } });
  const disposers = [];
  const disable = () => disposers.splice(0).reverse().forEach(fn => fn());
  await GifSupport.activate({ PZ, editor: { project }, document: { createElement: () => makeFakeCanvas() },
    lifecycle: { onDispose: fn => disposers.push(fn) } });
  t.after(disable);
  const key = "animated";
  const image = clip({ type: 3, properties: { childProperties: { image: key } } }, 7);
  const assets = { [key]: { source: PZ.asset.source.FILE, sha256: key, filename: "animation.gif",
    file: new Blob([gifArrayBuffer()], { type: "image/gif" }) } };
  const tracks = unused ? [] : [track(closed ? precomp("gif") : image)];
  if (withBox) {
    const material = fs.readFileSync(path.join(resources, "material/singlecolor.js"), "utf8");
    PZ.material.fnList.singlecolor = Promise.resolve(vm.runInContext("(function () {\n" + material + "\n})", context));
    tracks.unshift(track(clip({ type: 4, objects: [{ type: 6, objectType: 1 }, { type: 0, objectType: 1 }] })));
  }
  await loadProject(project, tracks, assets, closed ? [composition("gif", [track(image)], [key])] : []);
  const imageTrack = unused ? null : project.sequence.videoTracks.at(-1);
  const outer = imageTrack?.clips[0].object;
  const live = closed ? outer.nestedTracks()[0].clips[0].object : outer;
  return { context, PZ, project, imageTrack, live, release, disable, key, image };
}

for (const mode of ["during decode in Main", "during decode in a closed composition", "after a clip-local seek"]) {
  test("a render-used GIF stays live-only when disabled " + mode, native, async t => {
    const closed = mode.includes("composition");
    const { PZ, project, live, release, disable } = await gifProject(t, { closed });
    const plugins = [{ id: "gif-support", enabled: true, version: "8" }];
    if (closed) plugins.push({ id: "precomp-plus", enabled: true, version: "26" });
    const { h, current, render } = installViewport(t, PZ, project, plugins,
      layer => layer.texture?.image._last?.data.slice(0, 3).join() ?? "blank");
    const data = live.image.data;
    const sought = mode.startsWith("after");
    if (sought) {
      release();
      await data.loading;
    }
    const expected = sought ? "0,0,255" : "blank";
    assert.equal(render(project.sequence, 11), expected);
    const displayed = live.texture.image;
    disable();
    plugins[0].enabled = false;
    release();
    await data.loading;
    assert.equal(data.gif.frames.length, 2);
    assert.equal(live.texture.image, displayed, "disabling preserves the live wrapper's output");
    assert.notEqual(live.texture.image, data.image, "a new native wrapper would get a different canvas");
    await assertLiveOnly(h, /Animated GIF/);
    h.api.debug.disabled = true;
    h.viewport._render();
    assert.equal(current(), expected);
  });
}

test("a disabled GIF track permits a cache hit until it is enabled", native, async t => {
  const { PZ, project, imageTrack, live, release } = await gifProject(t, { withBox: true });
  release();
  await live.image.data.loading;
  const box = project.sequence.videoTracks[0].clips[0].object;
  await box.objects[1].material.loading;
  const plugins = [{ id: "gif-support", enabled: true, version: "8" }];
  const { h, current } = installViewport(t, PZ, project, plugins,
    layer => layer === box ? layer.objects[1].threeObj.geometry.vertices.length : null);
  imageTrack.enabled = false;
  await h.warm();
  assert.equal(imageTrack.layer, null);
  assert.equal(current(), 8);
  const stores = h.api.debug.stores;
  assert.equal(stores, 1, h.api.usage().reason);
  h.viewport._render();
  assert.equal(h.api.debug.hits, 1);
  assert.equal(h.counts.displayTextures.at(-1).sample, 8);
  imageTrack.enabled = true;
  h.viewport._render();
  assert.equal(imageTrack.layer, live);
  assert.match(h.api.usage().reason, /Animated GIF/);
  assert.equal(h.api.debug.stores, stores);
  assert.equal(h.api.debug.hits, 1);
});

async function groupedGifShader(t, { disabled }) {
  const { context, PZ, project, imageTrack, live, release } = await gifProject(t, { withBox: true });
  const nativeRender = PZ.compositor.prototype.renderSequence;
  const layerInput = pluginLoader(context, "layer-input")("./layer-input.js");
  const document = { createElement: () => ({ remove() {} }), getElementById: () => null, head: { appendChild() {} } };
  layerInput.activate({ PZ, window: context, document, editor: { project } });
  t.after(layerInput.deactivate);
  const consumer = project.sequence.videoTracks[0];
  imageTrack._zoidiumLayerInputId = "gif";
  const other = new PZ.track.video();
  other._zoidiumLayerInputId = "other";
  project.sequence.videoTracks.push(other);
  const box = consumer.clips[0].object;
  const group = PZ.effect.create(0);
  box.effects.push(group);
  const token = "track:[0,1,1]";
  group.load({ properties: {}, objects: [{ type: 1, properties: {
    fragShader: "precision highp float; uniform sampler2D Input; varying vec2 vUvScaled; void main(){gl_FragColor=texture2D(Input,vUvScaled);}",
  }, customProperties: [{ type: { custom: true, type: PZ.property.type.LIST, value: "", items: [],
    _zoidiumLayerSource: true, _zoidiumShaderLayerSource: true, _zoidiumLayerInputMode: "source" },
  properties: { name: "Input" }, value: token }] }] });
  const shader = group.objects[0], input = shader.customProperties[0];
  if (disabled) group.properties.enabled.set(0, 0);
  await shader.loading;
  await box.objects[1].material.loading;
  release();
  await live.image.data.loading;
  assert.equal(PZ.layerInput.getSourceToken(shader, input), "track:id:gif");
  imageTrack.enabled = false;
  other.enabled = false;
  project.sequence.videoTracks.splice(1, 2, other, imageTrack);
  project.sequence.ui.onTrackMoved.update();
  PZ.layerInput.validateProject(project);
  assert.equal(project.addressLookup([0, 1, 1]), other);
  assert.equal(input.get(), token);
  assert.equal(PZ.layerInput.getSourceToken(shader, input), "track:id:gif");
  return { PZ, project, box, group, nativeRender };
}

test("a grouped shader stays live-only when its pinned GIF track is muted and reordered", native, async t => {
  const { PZ, project, nativeRender } = await groupedGifShader(t, { disabled: false });
  const { h } = installViewport(t, PZ, project, [{ id: "gif-support", enabled: true, version: "8" }], () => null, nativeRender);
  await assertLiveOnly(h, /Animated GIF/);
  assert.equal(h.counts.copies ?? 0, 0);
  assert.equal(h.counts.privateFrames?.length ?? 0, 0);
});

test("a native effect group that stays off does not let its GIF input block caching", native, async t => {
  const { PZ, project, box, group, nativeRender } = await groupedGifShader(t, { disabled: true });
  group.update(0);
  assert.equal(group.enabled, false);
  const sample = layer => layer === box ? layer.objects[1].threeObj.geometry.vertices.length : null;
  const { h } = installViewport(t, PZ, project, [{ id: "gif-support", enabled: true, version: "8" }], sample, nativeRender);
  await h.warm();
  assert.equal(h.api.debug.stores, 1, h.api.usage().reason);
  h.viewport._render();
  assert.equal(h.api.debug.hits, 1);
  assert.equal(h.counts.displayTextures.at(-1).sample, 8);
  group.properties.enabled.set(1, 0);
  h.api.touch();
  h.viewport._render();
  assert.match(h.api.usage().reason, /Animated GIF/);
  assert.equal(h.api.debug.stores, 1);
  assert.equal(h.api.debug.hits, 1);
});

test("a GIF asset key in a clip name permits a cache hit, but an Image property blocks caching", native, async t => {
  const { PZ, project, key, image, release } = await gifProject(t, { withBox: true, unused: true });
  t.after(release);
  const boxClip = project.sequence.videoTracks[0].clips[0];
  boxClip.properties.name.set(key);
  const box = boxClip.object;
  await box.objects[1].material.loading;
  const plugins = [{ id: "gif-support", enabled: true, version: "8" }];
  const sample = layer => layer === box ? layer.objects[1].threeObj.geometry.vertices.length : null;
  const { h } = installViewport(t, PZ, project, plugins, sample);
  await h.warm();
  assert.equal(h.api.debug.stores, 1, h.api.usage().reason);
  h.viewport._render();
  assert.equal(h.api.debug.hits, 1);
  assert.equal(h.counts.displayTextures.at(-1).sample, 8);

  const imageTrack = new PZ.track.video();
  project.sequence.videoTracks.push(imageTrack);
  const imageClip = new PZ.clip.video(3);
  imageTrack.clips.push(imageClip);
  imageClip.load(image);
  assert.equal(imageClip.object.imageProperties.image.get(), key);
  h.api.touch();
  h.viewport._render();
  assert.match(h.api.usage().reason, /Animated GIF/);
  assert.equal(h.api.debug.stores, 1);
  assert.equal(h.api.debug.hits, 1);
});
