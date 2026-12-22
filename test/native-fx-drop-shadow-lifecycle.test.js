"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("Drop Shadow releases the GPU resources created by each load", async () => {
  const resources = [];
  class Resource {
    constructor() { this.disposed = 0; resources.push(this); }
    dispose() { this.disposed++; }
  }
  class Material extends Resource {
    constructor(options) { super(); Object.assign(this, options); this.defines = {}; }
    clone() { return new Material({ uniforms: this.uniforms }); }
  }
  class Geometry extends Resource {}
  class Target extends Resource {
    constructor(width, height) { super(); this.width = width; this.height = height; }
    setSize(width, height) { this.width = width; this.height = height; }
  }
  class ShaderPass {
    constructor(material) { this.material = material; this.uniforms = material.uniforms; this.quad = { geometry: new Geometry() }; }
    render(renderer, ...args) { renderer.render(this, ...args); }
  }
  class Vector {
    constructor(...values) { this.set(...values); }
    set(...values) { [this.x, this.y, this.z, this.w] = values; return this; }
    copy(value) { return this.set(value.x, value.y, value.z, value.w); }
  }
  const THREE = {
    ShaderMaterial: Material, ShaderPass, Vector2: Vector, Vector3: Vector,
    OrthographicCamera: class {}, Scene: class { add() {} },
    Mesh: class { constructor(geometry, material) { this.geometry = geometry; this.material = material; } },
    PlaneBufferGeometry: Geometry,
  };
  const PZ = {
    property: { type: { OPTION: 1, COLOR: 2, NUMBER: 3 } },
    asset: { type: { SHADER: 1 }, shader: class { async getShader() { return "shader"; } } },
  };
  const effect = {
    properties: { addAll() {}, load() {} },
    parentProject: { assets: { createFromPreset() {}, load() {}, unload() {} } },
  };
  const context = vm.createContext({ THREE, PZ, effect,
    ZoidiumPluginApis: { gl: { createRenderTarget: (_three, width, height) => new Target(width, height) } } });
  const source = fs.readFileSync(path.join(__dirname, "../plugins/native-fx/effects/dropshadow.js"), "utf8");
  new vm.Script(`(function () { ${source}\n}).call(effect);`).runInContext(context);
  await effect.load();
  const renders = [];
  const renderer = { render(...args) { renders.push(args); } };
  const input = { width: 64, height: 48, texture: {} };
  const output = { width: 64, height: 48, texture: {} };
  effect.cachedResolution = [64, 48];
  effect.pass.uniforms.uvScale.value.set(0.5, 0.5);
  effect.pass.render(renderer, output, input);
  assert.equal(renders.length, 6, "shadow, four blur passes and composite");
  assert.equal(effect.shadowBuffer.width, 32, "scratch follows the layer fraction");
  assert.equal(effect.shadowBuffer.height, 24);
  const values = { color: [0, 0, 0], opacity: 0, angle: 135, distance: 10, blur: 10, enabled: 1 };
  for (const [name, value] of Object.entries(values)) effect.properties[name] = { get: () => value };
  effect.update(0);
  assert.equal(effect.pass.enabled, false, "zero opacity leaves the layer alone");
  effect.unload();
  assert.equal(resources.length, 9);
  assert.ok(resources.every((resource) => resource.disposed === 1),
    `undisposed resources: ${resources.filter((resource) => !resource.disposed).length}`);
});

test("Drop Shadow ignores a detached project on evaluation, load and unload", async () => {
  const PZ = {
    property: { type: { OPTION: 1, COLOR: 2, NUMBER: 3 } },
    asset: { type: { SHADER: 1 } },
  };
  const effect = {
    properties: { addAll() {} },
    get parentProject() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
  };
  const context = vm.createContext({ THREE: {}, PZ, effect, ZoidiumPluginApis: {} });
  const source = fs.readFileSync(path.join(__dirname, "../plugins/native-fx/effects/dropshadow.js"), "utf8");
  new vm.Script("(function () { " + source + "\n}).call(effect);").runInContext(context);
  assert.equal(effect.vertShader, undefined);
  await assert.doesNotReject(effect.load());
  assert.doesNotThrow(() => effect.unload());
});
