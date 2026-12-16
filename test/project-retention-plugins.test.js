"use strict";

// The same check as project-retention.test.js for the lists that plugins keep
// for their own cleanup. Every probe also turns the plugin off (or unloads the
// object) and checks that the open project is still cleaned up.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { collected, runProbes } = require("./project-retention-harness.js");

const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, String(name).replace(/^\.\//, "").split("?")[0]), "utf8");
const runAll = list => { for (const fn of list.reverse()) fn(); };

const probes = {
  async "easing-plus"() {
    const { createRequire, getAsset } = require("./easing-plus-bundle");
    const load = createRequire(getAsset, { root: "./plugins/easing-plus/" });
    function button(title) {
      const classes = new Set(["pz-tweens"]);
      return { title, dataset: {}, style: {}, children: [], attributes: {}, pz_set() {}, pz_update() {},
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
        getAttribute(name) { return this.attributes[name] ?? null; }, setAttribute(name, value) { this.attributes[name] = value; },
        removeAttribute(name) { delete this.attributes[name]; }, querySelector: () => null, querySelectorAll: () => [],
        addEventListener() {}, appendChild() {}, matches: () => false, closest: () => null };
    }
    const makeRow = project => {
      const interpolation = button("interpolation"), ease = button("easing");
      const row = { pz_object: { project }, pz_update() {}, interpolation, ease, dataset: {}, children: [interpolation, ease],
        querySelector: selector => /interpolation/.test(selector) ? interpolation : /easing/.test(selector) ? ease : null,
        querySelectorAll: selector => /interpolation/.test(selector) ? [interpolation] : /easing/.test(selector) ? [ease] : [interpolation, ease] };
      interpolation.parentNode = ease.parentNode = row;
      return row;
    };
    const controls = { createKeyframeControls: project => makeRow(project) };
    globalThis.window = { PZ: { ui: { controls } } };
    globalThis.document = { querySelectorAll: () => [], createElement: () => button("") };
    const state = {}, host = load("./easing-host.js")(state, { curves: load("./easing-curves.js") });
    host.installEaseButtonLabels();
    const make = () => { const project = {}; return { project, row: controls.createKeyframeControls(project) }; };
    const owned = make(), patched = owned.row.pz_update, set = owned.row.ease.pz_set;
    assert.ok(owned.row.__easingPlusPatchedRowUpdate, "the row is patched");
    assert.equal(await collected(() => make().project), 10);
    assert.equal(owned.row.pz_update, patched);
    host.uninstallEaseButtonLabels();
    assert.notEqual(owned.row.pz_update, patched, "turning the plugin off restores the rows of the open project");
    assert.notEqual(owned.row.ease.pz_set, set);
  },

  async "camera-plus"() {
    const harness = require("./camera-plus-harness.js"), ctx = harness.createContext(), { PZ, THREE } = ctx;
    THREE.CameraHelper = function (camera) { this.camera = camera; };
    THREE.CameraHelper.prototype.update = function () {};
    const runtime = harness.loadRuntime(), toasts = [];
    runtime.activate(ctx.context);
    ctx.context.ui.notify = detail => toasts.push(detail);
    globalThis.CM = ctx.editor;
    const element = () => ({ style: {}, children: [], appendChild(child) { this.children.push(child); }, closest: () => null });
    const control = ctx.apis.propertyControls.registered.get("camera-plus/focus-tools");
    const open = ctx.editor.project;
    const make = () => {
      const project = { sequence: { videoTracks: [{ track3d: false, clips: [] }] } }, scene = new PZ.layer.scene();
      const camera = scene.push(ctx.registry.instantiate("zoidium:camera-plus/camera"));
      camera.project = project;
      // The focus row names the project that it already told about 3D tracks.
      ctx.editor.project = project;
      control.create(camera.properties.depthOfField.focusTools, { document: { createElement: element } });
      ctx.editor.project = open;
      // The harness records what it makes.
      for (const list of [ctx.registry.tracked, ctx.zoidiumUI.buttons, ctx.zoidiumUI.rows, ctx.zoidiumUI.lists]) list.length = 0;
      return { project, camera, helper: new THREE.CameraHelper(camera.threeObj) };
    };
    const owned = make(), viewport = { children: [owned.helper], remove(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; }, add() {} };
    owned.helper.parent = viewport;
    assert.equal(toasts.length, 1);
    assert.equal(await collected(() => make().project), 10);
    assert.equal(toasts.length, 11, "each project is told once");
    runtime.deactivate();
    assert.deepEqual(viewport.children, [], "turning the plugin off still removes the helper from the viewport");
  },

  async "image-plus"() {
    const { harness } = require("./material-node-harness.js");
    const plugin = require("../plugins/material-plus/image-plus.js"), h = harness();
    plugin.activate(h.context);
    const factory = await h.PZ.material.fnList.imageplus;
    const make = () => {
      const material = h.material("imageplus");
      factory.call(material);
      material.load();
      material.properties.texture.set("picture.png");
      material.update(0);
      return material;
    };
    const owned = make(), texture = owned.threeObj.map;
    assert.ok(texture);
    assert.equal(await collected(() => make().parentProject), 10);
    runAll(h.dispose);
    assert.equal(texture.disposed, true, "turning the plugin off still releases the open project");
  },

  async "uv-custom"() {
    const { harness } = require("./material-node-harness.js");
    const plugin = require("../plugins/material-plus/uv-custom.js"), h = harness(), THREE = h.context.window.THREE;
    THREE.ShaderMaterial = class { constructor(options) { Object.assign(this, options); } dispose() {} };
    plugin.activate(h.context);
    const factory = await h.PZ.material.fnList.uvcustom;
    const make = () => {
      const material = h.material("uvcustom");
      factory.call(material);
      material.load();
      material.update(0);
      return material;
    };
    const owned = make(), geometry = { __zoidiumUvNormalized: true, __zoidiumUvOriginal: {} };
    owned.parentObject = { threeObj: { geometry, material: owned.threeObj } };
    assert.equal(await collected(() => make().parentProject), 10);
    plugin.deactivate();
    assert.equal(geometry.__zoidiumUvNormalized, undefined, "turning the plugin off still restores the open project's geometry");
  },

  async "trapcode-lights"() {
    const { loadSuite, readSource } = require("./trapcode-env"), { PZ, THREE } = loadSuite([]);
    const NUMBER = PZ.property.type.NUMBER, vector = (name, type) => ({ dynamic: true, group: true, name, type,
      objects: ["X", "Y", "Z"].map(axis => ({ dynamic: true, name: name + "." + axis, type: NUMBER, value: 1 })) });
    PZ.object3d.light = class extends PZ.object3d { load() {} update() {} };
    PZ.object3d.light.propertyDefinitions = {
      name: { name: "Name", type: PZ.property.type.TEXT, value: "Light" }, color: vector("Color", PZ.property.type.COLOR),
      position: vector("Position", PZ.property.type.VECTOR3), target: vector("Target", PZ.property.type.VECTOR3),
      intensity: { dynamic: true, name: "Intensity", type: NUMBER, value: 1 }, angle: { dynamic: true, name: "Angle", type: NUMBER, value: 60 },
    };
    THREE.DataTexture = class { constructor(data, width, height) { this.image = { data, width, height }; } dispose() {} };
    THREE.ShaderChunk = { lights_pars_begin: "spotLight.decay" };
    THREE.ShaderLib = { standard: { uniforms: {}, fragmentShader: "standard" } };
    for (const name of ["trapcode-common.js", "lights-c4d.js"]) new Function("PZ", "THREE", readSource(name))(PZ, THREE);
    const types = new Map();
    PZ.trapcode.lights.install(PZ, { registerClass(entry) { types.set(entry.type, entry); return () => {}; } });
    const make = () => {
      const light = types.get("zoidium:trapcode-suite/ies-light").factory(), project = {};
      light.load(null);
      light.project = project;
      light.update(0);
      return { light, project };
    };
    const owned = make();
    assert.equal(owned.light.iesSlot, 0);
    assert.equal(await collected(() => make().project), 10);
    PZ.trapcode.lights.uninstall();
    assert.equal(owned.light.iesSlot, undefined, "turning the plugin off still releases the open project's lights");
  },

  async "s-glow"() {
    const support = require("../plugins/sglow-hq-v2-preview/support.js");
    class Compositor { renderLayer() { return "native"; } renderSequence() {} unload() {} setSize() {} }
    const PZ = { compositor: Compositor, effect: { group: class {} } }, native = Compositor.prototype.renderLayer;
    const make = () => {
      const project = {}, effect = { project };
      return { project, release: support.install(effect, PZ, {}, {}) };
    };
    // The first project installs the shared hooks, so it must be able to go too.
    assert.equal(await collected(() => make().project), 10);
    const owned = make();
    assert.notEqual(Compositor.prototype.renderLayer, native);
    owned.release();
    assert.equal(Compositor.prototype.renderLayer, native, "the last loaded effect still restores the compositor");
  },

  async "smart-motion-blur-lite"() {
    const { install } = require("../plugins/smart-motion-blur-lite/tooltips.js");
    const native = () => ({}), controls = { createControls: native }, PZ = { ui: { controls } };
    const make = () => {
      const project = {}, effect = { project, properties: { amount: { definition: { description: "Amount" }, project } } };
      return { project, effect, tooltips: install(PZ, effect) };
    };
    // The first effect installs the wrapper and is never unloaded.
    assert.equal(await collected(() => make().project), 10);
    const other = { createControls: native }, first = install({ ui: { controls: other } }, { properties: { amount: {} } });
    assert.notEqual(other.createControls, native);
    first.release();
    assert.equal(other.createControls, native, "the last unloaded effect still restores the rows");
  },

  async "tracery"() {
    require("./migrate-test-apis.js").ensureMainRealmApis();
    vm.runInThisContext(read("zoidium/plugin-apis.js"));
    const PZ = { property: { type: { NUMBER: 1, OPTION: 2, TEXT: 3, COLOR: 7 } }, tween: {} }, THREE = { Pass: class {} };
    const factory = new Function("PZ", "THREE", "ZoidiumPluginApis", read("plugins/openzoid-legacy/effects/tracery.js"));
    const make = () => {
      const project = {}, effect = { project, properties: { addAll() {}, load() {} }, _zoidiumGetAsset: (_kind, name) => read(name) };
      factory.call(effect, PZ, THREE, globalThis.ZoidiumPluginApis);
      return { project, effect };
    };
    // The first effect defines the pass class that every later one uses.
    assert.equal(await collected(() => make().project), 10);
    assert.equal(typeof THREE.TraceryPass, "function");
  },

  async "shape-text"() {
    const host = require("./shape-plus-host").PZ;
    class PropertyList extends host.propertyList {
      add(key, definition) { this[key] = new host.property(definition); this[key].parent = this; }
      remove(key) { delete this[key]; }
    }
    const engine = require("../plugins/shape-plus/text-engine.js"), createLoader = engine.createLoader;
    const fonts = { open: 0 };
    engine.createLoader = (...args) => {
      const load = createLoader(...args);
      return async () => {
        const real = await load();
        return { ...real, open(...input) {
          const font = real.open(...input), dispose = font.dispose;
          fonts.open += 1;
          font.dispose = function () { fonts.open -= 1; return dispose.apply(this, arguments); };
          return font;
        } };
      };
    };
    const PZ = { ...host, propertyList: PropertyList, project: class {}, asset: { type: { FONT: 1 }, source: { FILE: 1 }, font: class { constructor(asset) { this.asset = asset; } } } };
    const dispose = [], file = new Blob([fs.readFileSync(path.join(root, "test/fixtures/shape-text/RobotoFlex-subset.ttf"))]);
    const service = require("../plugins/shape-plus/text-service.js").createService({ PZ, getAsset: (_kind, name) => read(name), lifecycle: { onDispose: fn => dispose.push(fn) } });
    const { Content } = require("../plugins/shape-plus/model.js").createModel(PZ, service);
    const make = async () => {
      const project = { assets: { load: () => ({ source: 1, file }), unload() {} } }, node = new Content("text");
      node.tryGetParentOfType = () => project;
      node.load({ properties: { font: "fixture", sourceText: "AV" } });
      await node.prepare(0);
      assert.ok(node.evaluate(0).textLayout);
      return { project, node };
    };
    const owned = await make();
    assert.equal(await collected(async () => (await make()).project, 5), 5);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(fonts.open, 1, "the font data of a collected project is released");
    runAll(dispose);
    assert.equal(fonts.open, 0, "turning the plugin off still releases the open project");
    assert.equal(owned.node.textState.alive, false);
  },

  async "shape-masks"() {
    const { PZ } = require("./shape-plus-host.js"), { FIELD, FRAME_KEY } = require("../plugins/shape-plus/mask-model.js");
    class Resource { constructor(...args) { Object.assign(this, args[0]); } dispose() {} }
    const THREE = { ShaderMaterial: Resource, PlaneGeometry: Resource, DataTexture: class extends Resource {}, Vector2: class { set() {} },
      Scene: class { add() {} }, OrthographicCamera: class {}, Mesh: class { constructor(geometry, material) { Object.assign(this, { geometry, material }); } } };
    PZ.layer = { scene: class {} };
    PZ.compositor = class { renderEffects() {} unload() {} swapBuffers() {} };
    const { Content } = require("../plugins/shape-plus/model.js").createModel(PZ), dispose = [];
    const api = require("../plugins/shape-plus/mask-render.js").installMaskRender({ PZ, THREE, Content, onDispose: fn => dispose.push(fn) });
    const value = data => ({ animated: false, keyframes: [{ frame: 0, value: data, tween: 1 }] });
    const buffer = () => ({ width: 4, height: 4, texture: {}, viewport: { set() {} } });
    // Every export draws with a renderer and a compositor of its own.
    const make = unload => {
      const renderer = { drawn: 0, render() { this.drawn += 1; } }, layer = new PZ.layer.scene();
      const compositor = Object.assign(new PZ.compositor(), { renderer, readBuffer: buffer(), writeBuffer: buffer() });
      layer[FIELD] = [{ id: "m", kind: "path", mode: "add", feather: 0, opacity: 1, invert: 0, vertexIds: ["a", "b", "c"], vertexModes: {},
        properties: { name: "Mask", enabled: 1, closed: 1, path: value([0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 4, 4, 0, 0, 0, 0]) } }];
      layer[FRAME_KEY] = 0;
      layer.effects = { parentObject: layer };
      layer.properties = { resolution: { get: () => [4, 4] } };
      api.applyMasks(compositor, layer.effects, { x: 1, y: 1 });
      assert.equal(renderer.drawn, 1);
      if (unload) compositor.unload();
      return renderer;
    };
    make(false);
    assert.equal(await collected(() => make(true)), 10);
    runAll(dispose);
  },

  async "community-effects"() {
    const { instances } = require("../zoidium/community-effect-host.js"), E = require("../zoidium/community-effects.js");
    const manifest = require("../examples/community-filter/manifest.json"), { id } = manifest, hash = "sha256-" + "A".repeat(43) + "=";
    const bytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, manifest, assets: { "guest.js": read("examples/community-filter/guest.js") } }));
    const observable = () => { const list = new Set(); return { watch: fn => list.add(fn), unwatch: fn => list.delete(fn), update() { for (const fn of list) fn(); } }; };
    class Properties {
      constructor() { this.add("name", { value: "Effect" }); }
      add(key, definition) { let value = definition.value; this[key] = { definition, onChanged: observable(), get: () => value, set(next) { value = next; }, getAddress: () => key }; }
      addAll(list) { for (const [key, definition] of Object.entries(list)) this.add(key, definition); }
    }
    class Effect { constructor() { this.properties = new Properties(); } }
    Effect.create = type => Object.assign(new Effect(), { type });
    Effect.fnList = {};
    const PZ = globalThis.PZ = { effect: Effect, export: class { renderVideoFrame() {} getVideoFrame() {} }, property: { type: { NUMBER: 0, TEXT: 7 } }, ui: { objectTypes: { get: () => [] }, properties: class {} } };
    globalThis.localStorage = { getItem: () => "1" };
    const released = [], store = { view: () => ({ revision: 1, packages: [{ id, enabled: true, selected: hash, quarantine: "" }] }),
      beforeEvaluation: async () => ({ bytes, hash }), completeActivation: async () => {}, authorized: async () => true, quarantine: async () => {} };
    const controller = E.createController({ store, runtimeSource: "runtime", PZ, ui: { controls: {} },
      createRunner: async () => ({ binding: { packageId: id, packageHash: hash, runnerGeneration: 1 }, dispose() {}, request: async message => message }),
      makePass: () => ({ release() { released.push(1); } }) });
    await controller.activate(id);
    const type = manifest.effects[0].id, factory = await Effect.fnList[type];
    const make = async () => {
      const properties = { resolution: { get: () => [64, 64] }, rate: { get: () => 30 } }, effect = Effect.create(type);
      const project = { ui: { onChanged: observable() }, sequence: { properties }, effects: [effect], toJSON: () => ({}) };
      Object.assign(effect, { parent: {}, parentProject: project, parentLayer: { properties } });
      factory.call(effect);
      await effect.load();
      return { project, effect };
    };
    const owned = await make();
    assert.equal(instances.size, 1);
    assert.equal(await collected(async () => (await make()).project), 10);
    assert.deepEqual(Array.from(instances), [owned.effect], "the open project's effect stays listed");
    released.length = 0;
    await controller.dispose();
    assert.equal(released.length, 1, "turning the package off still releases the open project");
    owned.effect.unload();
    assert.equal(instances.size, 0);
  },
};

runProbes(__filename, probes);
