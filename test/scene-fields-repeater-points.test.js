"use strict";
require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const test = require("node:test");
const fields = require("../plugins/scene-plus/scene-fields.js");
const { _test } = require("../plugins/scene-plus/scene-plus.js");
const { createRepeaterClass } = require("../plugins/scene-plus/scene-repeaters.js");

const DEG = Math.PI / 180;
const FULL_TURN = Math.PI * 2;
const PZ = {
  property: { type: { NUMBER: 0, VECTOR2: 1, VECTOR3: 2, VECTOR4: 3, COLOR: 4, GRADIENT: 5, OPTION: 6, TEXT: 7, ASSET: 8, LIST: 9, CURVE: 10, SHADER: 11 } },
  object3d: { group: class Group {} },
};
const property = value => ({ get: () => value });

test("field property definitions keep min, zero, step and axis settings", () => {
  const definitions = fields.fieldProperties(PZ);
  assert.deepEqual(Object.keys(definitions), [
    "field", "fieldPosition", "fieldRotation", "fieldScale", "fieldFalloff",
    "fieldCurve", "fieldInvert", "fieldSweep", "fieldNoiseScale", "fieldNoiseEvolution",
  ]);
  assert.equal(definitions.field.dynamic, true);
  assert.equal(definitions.field.items, "infinite;linear;box;sphere;cylinder;noise");
  assert.equal(definitions.field.value, 0);
  assert.equal(definitions.fieldCurve.items, "linear;smooth;ease in;ease out");
  assert.equal(definitions.fieldInvert.items, "off;on");
  assert.equal(definitions.fieldFalloff.min, 0);
  assert.equal(definitions.fieldFalloff.max, 100);
  assert.equal(definitions.fieldFalloff.decimals, 1);
  assert.equal(definitions.fieldSweep.min, 0);
  assert.equal(definitions.fieldSweep.max, 100);
  assert.equal(definitions.fieldNoiseScale.min, 0.01);
  assert.equal(definitions.fieldNoiseScale.max, 10000);
  assert.equal(definitions.fieldNoiseEvolution.min, undefined);
  assert.deepEqual(definitions.fieldPosition.objects.map(axis => [axis.name, axis.value, axis.step, axis.decimals]), [
    ["X", 0, 1, 1], ["Y", 0, 1, 1], ["Z", 0, 1, 1],
  ]);
  assert.equal("min" in definitions.fieldPosition.objects[0], false);
  for (const axis of definitions.fieldScale.objects) {
    assert.equal(axis.min, 0.01);
    assert.equal(axis.value, 100);
    assert.equal(axis.scaleFactor, undefined);
  }
  assert.equal(definitions.fieldRotation.scaleFactor, undefined, "field rotation is stored in degrees like the field math");
});

test("vector definitions copy axis names, limits, scale factors and zero decimals", () => {
  const definition = fields.vectorDefinition(PZ, {
    name: "Turn",
    value: [1.5, -2.25, 0],
    axisNames: ["Pitch", "Yaw", ""],
    min: [-1, 0, 0],
    max: [1, 2.5, 0],
    scaleFactor: DEG,
    step: 0.25,
    decimals: 0,
    linkRatio: true,
  });
  assert.equal(definition.name, "Turn");
  assert.equal(definition.group, true);
  assert.equal(definition.dynamic, true);
  assert.equal(definition.type, PZ.property.type.VECTOR3);
  assert.equal(definition.scaleFactor, DEG);
  assert.equal(definition.linkRatio, true);
  assert.deepEqual(definition.objects.map(axis => axis.name), ["Pitch", "Yaw", "Z"]);
  assert.deepEqual(definition.objects.map(axis => axis.value), [1.5, -2.25, 0]);
  assert.deepEqual(definition.objects.map(axis => [axis.min, axis.max]), [[-1, 1], [0, 2.5], [0, 0]]);
  for (const axis of definition.objects) {
    assert.equal(axis.scaleFactor, DEG);
    assert.equal(axis.step, 0.25);
    assert.equal(axis.decimals, 0);
  }
  const fallback = fields.vectorDefinition(PZ, { name: "Default", value: [0, 0, 0] });
  assert.equal(fallback.objects[0].step, 1);
  assert.equal(fallback.objects[0].decimals, 2);
  assert.equal("min" in fallback.objects[0], false);
  assert.equal("max" in fallback.objects[0], false);
  assert.equal(fallback.linkRatio, undefined);
});

test("property categories sit after the properties list and keep their hidden name", () => {
  const properties = { kind: "properties" };
  const owner = { properties, children: [properties, { kind: "other" }] };
  class PropertyList {
    constructor(definitions, parent) { this.definitions = definitions; this.parent = parent; }
  }
  const category = fields.createPropertyCategory({ propertyList: PropertyList }, owner, "Character", { font: { name: "Font" } });
  assert.ok(category instanceof PropertyList);
  assert.equal(category.definitions.font.name, "Font");
  assert.equal(category.parent, owner);
  assert.equal(owner.children[0], properties);
  assert.equal(owner.children[1], category);
  assert.equal(owner.children[2].kind, "other");
  assert.equal(category._zoidiumCategoryName, "Character");
  assert.equal(Object.keys(category).includes("_zoidiumCategoryName"), false);
});

test("field readers resolve frames, round option values and fall back on missing or broken properties", () => {
  const frames = [];
  const getter = (value, frame = 0) => ({ get(requested) { frames.push(requested); return typeof value === "function" ? value(requested) : value; } });
  const properties = {
    field: getter(2.6),
    fieldPosition: getter(-1.25),
    fieldRotation: getter([0.5, -0.25, 2]),
    fieldScale: getter([100, 50, 25]),
    fieldFalloff: getter(0),
    fieldCurve: getter(2.5),
    fieldInvert: getter(1),
    fieldSweep: getter(33.333),
    fieldNoiseScale: getter("250.5"),
    fieldNoiseEvolution: getter(-4.25),
    seed: getter(7.5),
  };
  properties.fieldPosition = { get: frame => { frames.push(frame); return [-1.25, 0, 3.5]; } };
  const field = fields.fieldFromProperties(properties, 12, true);
  assert.deepEqual(field, {
    legacy: true,
    rotation: [0.5, -0.25, 2],
    falloff: 0,
    curve: 3,
    invert: true,
    sweep: 33.333,
    noiseScale: 250.5,
    evolution: -4.25,
    seed: 7.5,
    type: 3,
    position: [-1.25, 0, 3.5],
    scale: [100, 50, 25],
  });
  assert.equal(frames.includes(12), true);

  assert.deepEqual(fields.fieldFromProperties({}, 0), {
    legacy: false,
    rotation: [0, 0, 0],
    falloff: 100,
    curve: 0,
    invert: false,
    sweep: 100,
    noiseScale: 100,
    evolution: 0,
    seed: 1,
    type: 0,
    position: [0, 0, 0],
    scale: [100, 100, 100],
  });

  const throwing = { get() { throw new Error("unloaded"); } };
  const broken = fields.fieldFromProperties({
    field: throwing,
    fieldPosition: getter("not a vector"),
    fieldRotation: throwing,
    fieldScale: getter([0, -2.5, 0.25]),
    fieldFalloff: getter("not a number"),
    fieldCurve: getter(Number.NaN),
    fieldInvert: getter(Infinity),
    fieldSweep: getter(undefined),
    fieldNoiseScale: throwing,
    fieldNoiseEvolution: getter(Number.NEGATIVE_INFINITY),
    seed: throwing,
  }, 3);
  assert.equal(broken.type, 0);
  assert.deepEqual(broken.position, [0, 0, 0]);
  assert.deepEqual(broken.rotation, [0, 0, 0]);
  assert.deepEqual(broken.scale, [0, -2.5, 0.25]);
  assert.equal(broken.falloff, 100);
  assert.equal(broken.curve, 0);
  assert.equal(broken.invert, false);
  assert.equal(broken.sweep, 100);
  assert.equal(broken.noiseScale, 100);
  assert.equal(broken.evolution, 0, "an infinite value falls back instead of propagating");

  assert.equal(fields.propertyValue(null, 0, 7), 7);
  assert.equal(fields.propertyValue({ value: 0 }, 0, 7), 0);
  assert.equal(fields.propertyValue({ value: -1.5 }, 0, 7), -1.5);
  assert.equal(fields.propertyValue({ get: () => undefined }, 0, 7), 7);
  assert.equal(fields.numberPropertyValue(getter(" -1.5 "), 0, 9), -1.5);
  assert.equal(fields.numberPropertyValue(getter("bad"), 0, 9), 9);
  assert.equal(fields.optionPropertyValue(getter(2.5), 0, 0), 3);
});

test("repeater property tables mark dirty on counts and echo offsets with zero, negative and fractional-safe defaults", () => {
  const dirty = [];
  const mark = owner => dirty.push(owner);
  const countModes = [["step", 5], ["linear", 5], ["random", 5], ["echo", 5], ["radial", 8]];
  for (const [mode, count] of countModes) {
    const properties = fields.makeProperties(PZ, mode, mark);
    assert.equal(properties.count.value, count, mode);
    assert.equal(properties.count.min, 1);
    assert.equal(properties.count.max, 128);
    properties.count.changed.call({ parentObject: mode });
    assert.equal(dirty.at(-1), mode);
  }
  const grid = fields.makeProperties(PZ, "grid", mark);
  assert.equal(grid.count, undefined);
  assert.deepEqual([grid.countX.value, grid.countY.value, grid.countZ.value], [3, 3, 1]);
  for (const name of ["countX", "countY", "countZ"]) {
    grid[name].changed.call({ parentObject: "grid" });
    assert.equal(dirty.at(-1), "grid");
  }
  assert.deepEqual(grid.spacing.objects.map(axis => axis.value), [50, 50, 50]);
  assert.equal(grid.centered.value, 1);
  const echo = fields.makeProperties(PZ, "echo", mark);
  assert.equal(echo.delay.name, "Offset");
  assert.equal(echo.delay.value, 5);
  assert.equal(echo.delay.min, 0);
  assert.equal(echo.delay.max, 100000);
  assert.equal(echo.delay.decimals, 3);
  echo.delay.changed.call({ parentObject: "echo" });
  assert.equal(dirty.at(-1), "echo");
  const radial = fields.makeProperties(PZ, "radial", mark);
  assert.equal(radial.sweep.value, FULL_TURN);
  assert.equal(radial.sweep.max, FULL_TURN * 2);
  assert.equal(radial.sweep.scaleFactor, DEG);
  assert.equal(radial.startAngle.scaleFactor, DEG);
  assert.equal(radial.rotationStep.scaleFactor, DEG);
  assert.deepEqual(radial.rotationStep.objects.map(axis => axis.scaleFactor), [DEG, DEG, DEG]);
  const linear = fields.makeProperties(PZ, "linear", mark);
  assert.deepEqual(linear.rotationEnd.objects.map(axis => axis.value), [0, 0, Math.PI / 2]);
  const random = fields.makeProperties(PZ, "random", mark);
  assert.equal(random.seed.dynamic, undefined);
  assert.deepEqual(random.positionMin.objects.map(axis => axis.value), [-10, -10, -10]);
  assert.deepEqual(random.scaleMax.objects.map(axis => axis.value), [1, 1, 1]);
});

function repeaterStub(mode, repeaterProperties) {
  const Repeater = createRepeaterClass(PZ, {}, mode, `zoidium:repeater/${mode}`);
  return Object.assign(Object.create(Repeater.prototype), {
    __zoidiumRepeater: true,
    _mode: mode,
    repeaterProperties,
  });
}

test("clone points clamp counts, round fractions, cap repeats and respect the evaluated frame", () => {
  assert.deepEqual(_test.repeaterPointPositions(null, 0), []);
  assert.deepEqual(_test.repeaterPointPositions({}, 0), []);
  assert.deepEqual(_test.repeaterPointPositions({ __zoidiumRepeater: false }, 0), []);

  const zero = repeaterStub("step", {
    count: property(0), positionStep: property([10, 0, 0]),
    rotationStep: property([0, 0, 0]), scaleStep: property([1, 1, 1]),
  });
  assert.deepEqual(_test.repeaterPointPositions(zero, 0), [[0, 0, 0]]);
  zero.repeaterProperties.count = property(-12);
  assert.deepEqual(_test.repeaterPointPositions(zero, 0), [[0, 0, 0]]);
  zero.repeaterProperties.count = property(2.6);
  assert.deepEqual(_test.repeaterPointPositions(zero, 0), [[0, 0, 0], [10, 0, 0], [20, 0, 0]]);
  zero.repeaterProperties.count = property(2.4);
  assert.deepEqual(_test.repeaterPointPositions(zero, 0), [[0, 0, 0], [10, 0, 0]]);
  zero.repeaterProperties.count = property(5);
  zero.repeaterProperties.positionStep = property([1.5, -2.25, 0.5]);
  assert.deepEqual(_test.repeaterPointPositions(zero, 0)[2], [3, -4.5, 1]);

  let frames = [];
  const animated = repeaterStub("linear", {
    count: { get(frame) { frames.push(frame); return frame > 5 ? 2 : 0; } },
    positionEnd: { get(frame) { return [frame, 0.5, 0]; } },
    rotationEnd: property([0, 0, 0]), scaleEnd: property([1, 1, 1]),
  });
  assert.deepEqual(_test.repeaterPointPositions(animated, 2), [[0, 0, 0]]);
  assert.deepEqual(_test.repeaterPointPositions(animated, 10), [[0, 0, 0], [10, 0.5, 0]]);
  assert.deepEqual(frames, [2, 10]);

  const echo = repeaterStub("echo", { count: property(-3), delay: property(2) });
  assert.deepEqual(_test.repeaterPointPositions(echo, 10), [[0, 0, 0]]);
  echo.repeaterProperties.count = property(2.6);
  assert.deepEqual(_test.repeaterPointPositions(echo, 10), [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);

  const grid = repeaterStub("grid", {
    countX: property(0), countY: property(-4), countZ: property(2.4),
    spacing: property([10, 20, 30]), centered: property(0),
  });
  assert.deepEqual(_test.repeaterPointPositions(grid, 0), [[0, 0, 0], [0, 0, 30]]);
  grid.repeaterProperties.countX = property(2.4);
  grid.repeaterProperties.countY = property(0);
  grid.repeaterProperties.countZ = property(-2);
  assert.deepEqual(_test.repeaterPointPositions(grid, 0), [[0, 0, 0], [10, 0, 0]]);

  const many = repeaterStub("step", {
    count: property(1000), positionStep: property([2, 0, 0]),
    rotationStep: property([0, 0, 0]), scaleStep: property([1, 1, 1]),
  });
  const points = _test.repeaterPointPositions(many, 0);
  assert.equal(points.length, 128);
  assert.deepEqual(points[127], [254, 0, 0]);

  const defaults = repeaterStub(undefined, {
    count: property(2), positionStep: property([3, 0, 0]),
    rotationStep: property([0, 0, 0]), scaleStep: property([1, 1, 1]),
  });
  assert.deepEqual(_test.repeaterPointPositions(defaults, 0), [[0, 0, 0], [3, 0, 0]]);
});

function fakeThree() {
  class BufferAttribute {
    constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.needsUpdate = false; }
  }
  class BufferGeometry {
    constructor() { this.attributes = {}; this.disposed = false; this.range = [0, Infinity]; }
    addAttribute(name, attribute) { this.attributes[name] = attribute; return this; }
    setDrawRange(start, count) { this.range = [start, count]; }
    dispose() { this.disposed = true; }
  }
  class Matrix4 {
    copy(other) { this.elements = (other.elements || []).slice(); return this; }
  }
  class Points {
    constructor(geometry, material) {
      this.geometry = geometry;
      this.material = material;
      this.parent = null;
      this.matrix = new Matrix4();
      this.matrixWorld = new Matrix4();
      this.layers = { mask: 0, set(bit) { this.mask = 1 << bit; } };
      this.onBeforeRender = null;
    }
  }
  return {
    BufferAttribute,
    BufferGeometry,
    Matrix4,
    Points,
    PointsMaterial: class { constructor(options) { Object.assign(this, options); this.disposed = false; } dispose() { this.disposed = true; } },
  };
}

function installPointsHarness() {
  const THREE = fakeThree();
  const scene = {
    children: [],
    add(object) { object.parent = this; this.children.push(object); },
    remove(object) {
      const index = this.children.indexOf(object);
      if (index >= 0) this.children.splice(index, 1);
      object.parent = null;
    },
  };
  const list = [];
  const listListeners = new Set();
  list.onListChanged = {
    watch(fn) { listListeners.add(fn); },
    unwatch(fn) { listListeners.delete(fn); },
  };
  const projectListeners = new Set();
  const editor = {
    mainViewport: { threeObj: scene, helper3d: { objects: list } },
    playback: { currentFrame: 0 },
    onProjectChanged: {
      watch(fn) { projectListeners.add(fn); },
      unwatch(fn) { projectListeners.delete(fn); },
    },
  };
  const refresh = () => { for (const fn of [...listListeners]) fn(); };
  const dispose = _test.installRepeaterPoints(THREE, editor);
  return { THREE, scene, list, editor, refresh, dispose, listListeners, projectListeners };
}

test("clone-position points shrink, cap and follow frame changes, then release on missing owners and disposal", () => {
  const harness = installPointsHarness();
  const { scene, list, editor, refresh } = harness;
  try {
    let count = 2;
    const step = Object.assign(repeaterStub("step", {
      count: { get: () => count },
      positionStep: { get: frame => [frame + 1, 0, 0] },
      rotationStep: property([0, 0, 0]), scaleStep: property([1, 1, 1]),
    }), {
      threeObj: { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1] }, parent: scene, updateMatrixWorld() {} },
    });
    list.push(step);
    refresh();
    assert.equal(scene.children.length, 1);
    const points = scene.children[0];
    assert.equal(points.geometry.attributes.position.array.length, 128 * 3);
    assert.equal(points.geometry.range[0], 0);
    assert.equal(points.geometry.range[1], 2);
    assert.equal(points.geometry.attributes.position.needsUpdate, true);
    assert.deepEqual(Array.from(points.geometry.attributes.position.array.slice(0, 3)), [0, 0, 0]);
    assert.deepEqual(Array.from(points.geometry.attributes.position.array.slice(3, 6)), [1, 0, 0]);

    editor.playback.currentFrame = 4;
    count = 5;
    points.onBeforeRender();
    assert.equal(points.geometry.range[1], 5);
    assert.deepEqual(Array.from(points.geometry.attributes.position.array.slice(12, 15)), [20, 0, 0]);
    count = 0;
    points.onBeforeRender();
    assert.equal(points.geometry.range[1], 1);
    count = -7;
    points.onBeforeRender();
    assert.equal(points.geometry.range[1], 1);
    count = 2.6;
    points.onBeforeRender();
    assert.equal(points.geometry.range[1], 3);
    count = 500;
    points.onBeforeRender();
    assert.equal(points.geometry.range[1], 128);
    assert.equal(points.geometry.attributes.position.array.length, 128 * 3);
    editor.playback.currentFrame = Number.NaN;
    count = 2;
    points.onBeforeRender();
    assert.equal(points.geometry.range[1], 2);
    assert.deepEqual(Array.from(points.geometry.attributes.position.array.slice(3, 6)), [1, 0, 0]);

    list.push({ threeObj: { parent: scene } });
    refresh();
    assert.equal(scene.children.length, 0);
    assert.equal(points.geometry.disposed, true);
    assert.equal(points.material.disposed, true);
    list.pop();
    refresh();
    assert.equal(scene.children.length, 1);
    const fresh = scene.children[0];
    assert.notEqual(fresh, points);
    assert.equal(fresh.layers.mask, 2);

    step._zoidiumMissingObject = true;
    fresh.onBeforeRender();
    assert.equal(scene.children.length, 0);
    assert.equal(fresh.geometry.disposed, true);
    step._zoidiumMissingObject = false;
    harness.dispose();
    harness.dispose();
    assert.equal(harness.listListeners.size, 0);
    assert.equal(harness.projectListeners.size, 0);
    assert.equal(scene.children.length, 0);
  } finally {
    harness.dispose();
  }
});
