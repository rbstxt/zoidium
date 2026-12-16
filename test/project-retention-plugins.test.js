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
};

runProbes(__filename, probes);
