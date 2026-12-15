"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function setup() {
  class Observable {
    callbacks = new Set();
    watch(callback) { this.callbacks.add(callback); }
    unwatch(callback) { this.callbacks.delete(callback); }
  }
  class Particle {
    constructor(project) {
      this.parentProject = project;
      const property = { parentObject: this, parentProject: project, value: null,
        onChanged: new Observable(), get() { return this.value; } };
      this.properties = { texture: property };
    }
    unload() { this.unloaded = true; }
    toJSON() { return {}; }
  }
  Particle.propertyDefinitions = { texture: { items: [], changed() {} } };
  const editor = { project: null };
  const pickers = [];
  const controls = {
    generateTextureInput() {
      const select = { onchange() {} };
      const container = { pz_update() {}, querySelector: () => select };
      pickers.push({ container, select, original: select.onchange, update: container.pz_update });
      return [container, null];
    },
  };
  const PZ = { object3d: { particles: Particle }, ui: { controls } };
  const context = { module: { exports: {} }, WeakRef, console };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../plugins/particles-plus/particles-plus.js"), "utf8"), context);
  const plugin = context.module.exports;
  const disposers = [];
  const activation = {
    PZ, editor, window: {}, document: {}, plugin: { id: "particles-plus" },
    manifest: { resources: [{ id: "sprite-square", type: "image" }] },
    getAsset: () => "data:image/png;base64,AA==",
    lifecycle: { onDispose: callback => disposers.push(callback) },
  };
  function project() {
    const value = { particles: [], forEachItemOfType(Type, visit) { this.particles.forEach(visit); } };
    value.particles.push(new Particle(value));
    editor.project = value;
    return value;
  }
  return { plugin, activation, project, pickers, editor, controls, Particle, disposers };
}

test("twenty project unloads release particle property observers and picker patches", () => {
  const env = setup();
  env.plugin.activate(env.activation);
  for (let index = 0; index < 20; index++) {
    const particle = env.project().particles[0];
    const property = particle.properties.texture;
    env.plugin.isInUse();
    assert.equal(property.onChanged.callbacks.size, 1);
    env.controls.generateTextureInput(property);
    const picker = env.pickers.at(-1);
    assert.notEqual(picker.select.onchange, picker.original);
    particle.unload();
    assert.equal(property.onChanged.callbacks.size, 0);
    assert.equal(picker.select.onchange, picker.original);
    assert.equal(picker.container.pz_update, picker.update);
    assert.equal(particle.unloaded, true);
  }
  env.disposers[0]();
});

test("project replacement prunes watchers even when the old object was not unloaded", () => {
  const env = setup();
  const old = env.project().particles[0];
  env.plugin.activate(env.activation);
  assert.equal(old.properties.texture.onChanged.callbacks.size, 1);
  env.project();
  env.plugin.isInUse();
  assert.equal(old.properties.texture.onChanged.callbacks.size, 0);
  env.plugin.deactivate();
  assert.equal(env.editor.project.particles[0].properties.texture.onChanged.callbacks.size, 0);
});

test("activation failure rolls back prototype and texture definition patches", () => {
  const env = setup();
  const unload = env.Particle.prototype.unload;
  env.activation.getAsset = () => null;
  assert.throws(() => env.plugin.activate(env.activation), /sprite missing/);
  assert.equal(env.Particle.prototype.unload, unload);
  assert.deepEqual(env.Particle.propertyDefinitions.texture.items, []);
  env.disposers[0]();
});

test("picker reflects an undone sprite selection", () => {
  const env = setup();
  const project = env.project();
  const property = project.particles[0].properties.texture;
  property.definition = env.Particle.propertyDefinitions.texture;
  property.set = function (value) { this.value = value; };
  project.assets = { createFromPreset: (_type, key) => ({ key }) };
  env.activation.PZ.asset = { type: { IMAGE: 0 } };
  env.controls.editStart = () => {};
  env.controls.editFinish = () => {};
  env.plugin.activate(env.activation);
  const [container] = env.controls.generateTextureInput(property);
  const picker = env.pickers.at(-1);
  picker.select.selectedIndex = property.definition.items.indexOf("square");
  picker.select.onchange();
  property.value = "/assets/textures/particles/circle.png";
  picker.select.selectedIndex = -1;
  container.pz_update();
  assert.equal(picker.select.selectedIndex, -1);
  env.plugin.deactivate();
});


test("a failed sprite asset creation leaves no open property edit", () => {
  const env = setup();
  const project = env.project();
  const property = project.particles[0].properties.texture;
  property.definition = env.Particle.propertyDefinitions.texture;
  property.set = function (value) { this.value = value; };
  const history = {
    operation: null,
    startOperation() { this.operation = []; },
    finishOperation() { this.operation = null; },
    discardOperation() { this.operation = null; },
  };
  env.controls.editStart = function () { history.startOperation(); };
  env.controls.editFinish = function (_property, discard) {
    if (discard) history.discardOperation();
    else history.finishOperation();
  };
  project.assets = {
    createFromPreset() { throw new Error("asset creation failed"); },
  };
  env.activation.PZ.asset = { type: { IMAGE: 0 } };
  env.plugin.activate(env.activation);
  const [container] = env.controls.generateTextureInput(property);
  const picker = env.pickers.at(-1);
  picker.select.selectedIndex = property.definition.items.indexOf("square");
  assert.throws(() => picker.select.onchange(), /asset creation failed/);
  assert.equal(history.operation, null, "the failed pick must not leave an open history operation");
  env.plugin.deactivate();
});

test("a detached texture property ignores a picker change", () => {
  const env = setup();
  const project = env.project();
  const property = project.particles[0].properties.texture;
  property.definition = env.Particle.propertyDefinitions.texture;
  property.set = function (value) { this.value = value; };
  env.controls.editStart = function () { throw new Error("a detached property must not start an edit"); };
  env.activation.PZ.asset = { type: { IMAGE: 0 } };
  env.plugin.activate(env.activation);
  const [container] = env.controls.generateTextureInput(property);
  const picker = env.pickers.at(-1);
  picker.select.selectedIndex = property.definition.items.indexOf("square");
  Object.defineProperty(property, "parentProject", {
    configurable: true,
    get() { throw new TypeError("detached property"); },
  });
  assert.doesNotThrow(() => picker.select.onchange());
  env.plugin.deactivate();
});

test("a texture file picker detaching while it reads does not reject", async () => {
  const env = setup();
  const project = env.project();
  const property = project.particles[0].properties.texture;
  property.definition = env.Particle.propertyDefinitions.texture;
  property.set = function (value) { this.value = value; };
  let fileControl = null;
  let resolveRead = null;
  env.controls.generateTextureInput = function () {
    const select = { onchange() {} };
    const container = { pz_update() {}, querySelector: () => select };
    fileControl = {
      onchange() {
        return new Promise((resolve) => {
          resolveRead = () => { property.value = "/assets/textures/custom.png"; resolve(); };
        });
      },
    };
    const fileInput = {
      querySelector: (selector) => (selector === 'input[type="file"]' ? fileControl : null),
    };
    return [container, fileInput];
  };
  env.plugin.activate(env.activation);
  const [container] = env.controls.generateTextureInput(property);
  assert.ok(fileControl);
  const pending = fileControl.onchange.call(fileControl);
  Object.defineProperty(property, "parentObject", {
    configurable: true,
    get() { throw new TypeError("detached property"); },
  });
  resolveRead();
  await assert.doesNotReject(pending);
  assert.ok(container);
  env.plugin.deactivate();
});
