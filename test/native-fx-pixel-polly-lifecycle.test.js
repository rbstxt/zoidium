"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const math = require("../plugins/native-fx/effects/fxtrans-math.js");

test("CC Pixel Polly releases its copy pass geometry after rendering before the start", async () => {
  class Resource { constructor() { this.disposed = 0; } dispose() { this.disposed++; } }
  class Material extends Resource { constructor(options) { super(); Object.assign(this, options); } }
  class Vector { set() {} copy() {} }
  class Geometry extends Resource {}
  let copy;
  const THREE = {
    ShaderMaterial: Material, Vector2: Vector, BufferGeometry: Geometry,
    Scene: class { add() {} }, OrthographicCamera: class {},
    Mesh: class { constructor(geometry, material) { this.geometry = geometry; this.material = material; } },
  };
  const effect = { _zoidiumGetAsset() {}, properties: { addAll() {}, load() {} } };
  const context = vm.createContext({ THREE, effect, PZ: { property: { type: {} } },
    ZoidiumPluginApis: { modules: { createRequire: () => () => math }, gl: {
      createCopyPass: () => (copy = { uniforms: { tDiffuse: {} }, material: new Resource(),
        quad: { geometry: new Geometry() }, render() {} }),
    } },
  });
  const source = fs.readFileSync(path.join(__dirname, "../plugins/native-fx/effects/ccpixelpolly.js"), "utf8");
  new vm.Script(`(function () { ${source}\n}).call(effect);`).runInContext(context);
  await effect.load();
  effect.pass.render({}, {}, { width: 100, height: 100, texture: {} });
  effect.unload();
  assert.equal(copy.material.disposed, 1);
  assert.equal(copy.quad.geometry.disposed, 1);
});


test("CC Pixel Polly reuses static motion data and keeps exact vertices", async () => {
  class Attribute {
    constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.needsUpdate = false; }
    setUsage() { return this; }
  }
  class Geometry {
    constructor() { this.attributes = {}; this.index = null; }
    addAttribute(name, attribute) { this.attributes[name] = attribute; }
    setIndex(attribute) { this.index = attribute; }
    dispose() {}
  }
  class Vector {
    constructor(...values) { this.set(...values); }
    set(...values) { this.values = values; return this; }
    copy(value) { this.values = value.values ? value.values.slice() : [value.x, value.y]; return this; }
  }
  const THREE = {
    ShaderMaterial: class { constructor(options) { Object.assign(this, options); } dispose() {} },
    Vector2: Vector,
    BufferGeometry: Geometry,
    BufferAttribute: Attribute,
    Scene: class { add() {} },
    OrthographicCamera: class {},
    Mesh: class { constructor(geometry, material) { this.geometry = geometry; this.material = material; } },
    CustomBlending: 1,
    OneFactor: 2,
    OneMinusSrcAlphaFactor: 3,
    DynamicDrawUsage: 4,
  };
  let mathCalls = 0;
  const countingMath = new Proxy(math, {
    get(target, name) {
      const value = target[name];
      if (typeof value !== "function") return value;
      return (...args) => { mathCalls++; return value(...args); };
    },
  });
  const properties = {
    load() {},
    addAll(definitions) {
      for (const [key, definition] of Object.entries(definitions)) {
        properties[key] = { get: () => definition.objects ? definition.objects.map((item) => item.value) : definition.value };
      }
    },
  };
  const effect = {
    _zoidiumGetAsset() {},
    properties,
    parentProject: { sequence: { properties: { rate: { get: () => 30 } } } },
    parentLayer: { properties: { resolution: { get: () => [32, 24] } } },
  };
  const context = vm.createContext({ THREE, effect, PZ: { property: { type: {} } },
    ZoidiumPluginApis: { modules: { createRequire: () => () => countingMath }, gl: {
      createCopyPass: () => { throw new Error("the copy pass is not used after the start time"); },
    } },
  });
  const source = fs.readFileSync(path.join(__dirname, "../plugins/native-fx/effects/ccpixelpolly.js"), "utf8");
  new vm.Script(`(function () { ${source}\n}).call(effect);`).runInContext(context);
  await effect.load();
  effect.resize();
  effect.update(30);
  effect.pass.uniforms.uvScale.value.set(0.5, 0.5);
  const renderer = { setClearColor() {}, clearTarget() {}, render() {} };
  const readBuffer = { width: 64, height: 48, texture: {} };
  effect.pass.render(renderer, {}, readBuffer);

  const layerW = 32, layerH = 24, t = 1;
  const reference = math.pollyPlan({
    layerWidth: layerW, layerHeight: layerH, force: 100, gravity: 1, spinning: 0,
    forceCenter: [layerW / 2, layerH / 2], directionRandomness: 10, speedRandomness: 10,
    gridSpacing: 10, object: 0, enableDepthSort: true, randomSeed: 1, t,
    maxPieces: 8192,
  });
  const geometry = effect.pollyGeometry;
  const positions = geometry.attributes.position.array;
  const shades = geometry.attributes.aShade.array;
  for (let order = 0; order < reference.pieces.length; order++) {
    const piece = reference.pieces[order];
    const base = piece.index * 3;
    for (let vertex = 0; vertex < 3; vertex++) {
      const corner = piece.poly[vertex];
      const projected = math.projectCorner(
        corner[0] - piece.center[0], corner[1] - piece.center[1],
        piece, layerW, layerH, 2 * Math.max(layerW, layerH),
      );
      const index = base + vertex;
      assert.equal(positions[index * 2], Math.fround((projected.x / layerW) * 2 - 1));
      assert.equal(positions[index * 2 + 1], Math.fround(1 - (projected.y / layerH) * 2));
      assert.equal(shades[index], Math.fround(piece.shade));
    }
    assert.deepEqual(Array.from(geometry.index.array.slice(order * 3, order * 3 + 3)), [base, base + 2, base + 1]);
  }

  mathCalls = 0;
  effect.update(31);
  effect.pass.render(renderer, {}, readBuffer);
  assert.equal(mathCalls, 0, "a physics-static frame must not rebuild random motion data");

  const angles = effect.pollyMotion.angles;
  const order = effect.pollyMotion.order;
  effect.properties.force = { get: () => 50 };
  effect.update(32);
  effect.pass.render(renderer, {}, readBuffer);
  assert.ok(mathCalls > 0, "a Force edit rebuilds motion data");
  assert.equal(effect.pollyMotion.angles, angles, "motion buffers are reused across edits");
  assert.equal(effect.pollyMotion.order, order);
});
