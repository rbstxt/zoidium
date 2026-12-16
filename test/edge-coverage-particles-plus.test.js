"use strict";

// Particles+: activation and disposal in any order, and particle objects whose
// project or texture cannot be read.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "../plugins/particles-plus/particles-plus.js"), "utf8");
const sprite = id => "data:image/png;base64," + Buffer.from(id).toString("base64");

function setup(ids = ["square", "star"]) {
  class Particle {
    constructor(project) {
      const callbacks = new Set();
      this.parentProject = project;
      this.properties = { texture: { parentObject: this, parentProject: project, value: null, get() { return this.value; },
        onChanged: { callbacks, watch: run => callbacks.add(run), unwatch: run => callbacks.delete(run) } } };
    }
    unload() { this.unloads = (this.unloads || 0) + 1; return "unloaded"; }
    toJSON() { return { texture: this.properties.texture.value }; }
  }
  const definition = { items: ["circle", "star"], changed() { return "native"; } };
  Particle.propertyDefinitions = { texture: definition };
  const controls = { generateTextureInput: () => [null] };
  const project = { particles: [], forEachItemOfType(_type, visit) { this.particles.forEach(item => visit(item)); } };
  const tracked = new Map();
  const PZ = { object3d: { particles: Particle }, ui: { controls }, zoidium: {
    trackPluginResource: (item, data) => tracked.set(item, data.sprite),
    untrackPluginResource: item => tracked.delete(item) } };
  const native = { unload: Particle.prototype.unload, toJSON: Particle.prototype.toJSON,
    changed: definition.changed, input: controls.generateTextureInput };
  const module = { exports: {} }, editor = { project }, panels = new Set();
  vm.runInNewContext(SOURCE, { module, WeakRef, console });
  const context = { PZ, editor, window: {}, document: {}, plugin: { id: "particles-plus" },
    manifest: { resources: ids.map(id => ({ id: "sprite-" + id, type: "image" })) },
    getAsset: (_kind, url) => sprite(/sprites\/(.+)\.png/.exec(url)[1]),
    ui: { registerAttributePanel(spec) { panels.add(spec); return () => panels.delete(spec); } },
    lifecycle: { onDispose() {} } };
  function assertRestored() {
    assert.equal(Particle.prototype.unload, native.unload);
    assert.equal(Particle.prototype.toJSON, native.toJSON);
    assert.equal(definition.changed, native.changed);
    assert.equal(controls.generateTextureInput, native.input);
    assert.deepEqual(definition.items, ["circle", "star"]);
    assert.equal(panels.size, 0);
    assert.equal(tracked.size, 0);
  }
  function add() { const particle = new Particle(project); project.particles.push(particle); return particle; }
  return { plugin: module.exports, context, editor, project, Particle, definition, panels, tracked, add, assertRestored };
}

test("repeated activation and disposal restores the host each time", () => {
  const env = setup();
  env.plugin.deactivate();
  env.assertRestored();
  for (let round = 0; round < 3; round++) {
    env.plugin.activate(env.context);
    env.plugin.activate(env.context);
    assert.deepEqual(env.definition.items, ["circle", "star", "square"], "an existing preset is not added again");
    assert.equal(env.panels.size, 1);
    env.plugin.deactivate();
    env.plugin.deactivate();
    env.assertRestored();
  }
  assert.equal(env.plugin.isInUse(), false);
});

test("a manifest without sprites and a failed panel leave no changes", () => {
  const empty = setup([]);
  assert.throws(() => empty.plugin.activate(empty.context), /no sprites/);
  empty.assertRestored();
  const failed = setup(), register = failed.context.ui.registerAttributePanel;
  failed.context.ui.registerAttributePanel = () => { throw new Error("panel"); };
  const particle = failed.add();
  assert.throws(() => failed.plugin.activate(failed.context), /panel/);
  failed.assertRestored();
  assert.equal(particle.properties.texture.onChanged.callbacks.size, 0);
  failed.context.ui.registerAttributePanel = register;
  failed.plugin.activate(failed.context);
  assert.equal(failed.panels.size, 1, "activation works after the failure");
  failed.plugin.deactivate();
  failed.assertRestored();
});

test("the saved marker follows the texture value, not the earlier choice", () => {
  const env = setup(), particle = env.add(), { texture } = particle.properties;
  env.plugin.activate(env.context);
  const marker = () => particle.toJSON()._zoidiumParticlesPlusSprite;
  assert.equal(marker(), undefined);
  texture.value = sprite("square");
  assert.equal(marker(), "square");
  assert.equal(env.plugin.isInUse(), true);
  texture.value = sprite("star");
  assert.equal(marker(), "star");
  for (const value of ["circle", null, undefined, 7, "data:image/png;base64,other"]) {
    texture.value = value;
    assert.equal(marker(), undefined, String(value));
    assert.equal(env.plugin.isInUse(), false);
  }
  env.plugin.deactivate();
  env.assertRestored();
});

test("repeated unload releases the particle once and still calls CM3", () => {
  const env = setup(), particle = env.add();
  particle.properties.texture.value = sprite("square");
  env.plugin.activate(env.context);
  assert.equal(env.tracked.get(particle), "square");
  assert.equal(particle.unload(), "unloaded");
  assert.equal(particle.unload(), "unloaded");
  assert.equal(particle.unloads, 2);
  assert.equal(env.tracked.size, 0);
  assert.equal(particle.properties.texture.onChanged.callbacks.size, 0);
  env.plugin.deactivate();
  env.assertRestored();
});

test("detached and damaged particles do not stop a project scan", () => {
  const env = setup(), detached = env.add(), broken = env.add(), bare = env.add(), good = env.add();
  Object.defineProperty(detached, "parentProject", { get() { throw new Error("detached"); } });
  broken.properties.texture.get = () => { throw new Error("expression"); };
  bare.properties = null;
  for (const particle of [detached, good]) particle.properties.texture.value = sprite("square");
  env.plugin.activate(env.context);
  assert.deepEqual(Array.from(env.tracked.keys()), [good]);
  assert.equal(env.plugin.isInUse(), true);
  for (const particle of [detached, broken, bare]) assert.doesNotThrow(() => particle.unload());
  for (const project of [null, undefined, {}]) {
    env.editor.project = project;
    assert.equal(env.plugin.isInUse(), false);
  }
  assert.equal(env.tracked.size, 0);
  assert.equal(good.properties.texture.onChanged.callbacks.size, 0);
  env.plugin.deactivate();
  env.assertRestored();
});

test("the native texture callback keeps its result and works on a detached property", () => {
  const env = setup();
  env.plugin.activate(env.context);
  const detached = Object.defineProperty({}, "parentObject", { get() { throw new Error("detached"); } });
  for (const receiver of [detached, {}, env.add().properties.texture]) {
    assert.equal(env.definition.changed.call(receiver), "native");
  }
  env.plugin.deactivate();
});
