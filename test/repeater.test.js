"use strict";

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const test = require("node:test");
const { _test } = require("../plugins/scene-plus/scene-plus.js");

test("new repeaters start without an implicit Shape source", () => {
  const data = _test.defaultSourceData({ type: "zoidium:repeater/repeater" });
  assert.deepEqual(data.objects, []);
  assert.deepEqual(data.repeaterProperties, {});
  assert.equal(data.schemaVersion, 2);
  assert.deepEqual(
    _test.defaultSourceData({
      type: "zoidium:repeater/repeater",
      objects: [{ type: 0, objectType: 1 }],
    }).objects,
    [{ type: 0, objectType: 1 }]
  );
});

test("Repeater controls live in a separate named category", () => {
  class PropertyList {
    constructor(definitions, parent) {
      this.parent = parent;
      Object.assign(this, definitions || {});
    }

    load(data) {
      this.loadedData = data;
    }
  }

  class Group {
    constructor() {
      this.properties = new PropertyList({}, this);
      this.customProperties = [];
      this.objects = [];
      this.objects.onListChanged = { watch() {}, unwatch() {} };
      this.children = [this.properties, this.customProperties, this.objects];
    }

    load(data) {
      this.properties.load(data.properties);
    }

    toJSON() {
      return {
        properties: this.properties,
        customProperties: this.customProperties,
        objects: this.objects,
      };
    }
  }

  const PZ = {
    propertyList: PropertyList,
    property: { type: { NUMBER: 0, VECTOR3: 2 } },
    object3d: { group: Group },
  };
  const Repeater = _test.createRepeaterClass(
    PZ,
    {},
    "step",
    "zoidium:repeater/repeater"
  );
  const repeater = new Repeater();

  assert.equal(repeater.repeaterProperties._zoidiumCategoryName, "Repeater");
  assert.equal(
    Object.keys(repeater.repeaterProperties).includes("_zoidiumCategoryName"),
    false
  );
  assert.equal(repeater.children[1], repeater.repeaterProperties);
  assert.equal(repeater.properties.count, undefined);
  assert.equal(repeater.repeaterProperties.count.name, "Count");
  assert.equal(repeater.repeaterProperties.positionStep.name, "Position");
  assert.equal(repeater.repeaterProperties.rotationStep.name, "Rotation");
  assert.equal(repeater.repeaterProperties.scaleStep.name, "Scale");

  repeater.load({
    properties: {},
    repeaterProperties: { count: { animated: true } },
    objects: [],
  });
  assert.deepEqual(repeater.repeaterProperties.loadedData, {
    count: { animated: true },
  });
  const serialized = repeater.toJSON();
  assert.equal(serialized.schemaVersion, 2);
  assert.equal(serialized.repeaterProperties, repeater.repeaterProperties);
});

test("count is dynamic and is evaluated at the current frame", () => {
  const definitions = _test.makeProperties(
    { property: { type: { NUMBER: 0 } } },
    "step",
    () => {},
  );
  assert.equal(definitions.count.dynamic, true);

  const count = {
    get(frame) {
      return frame < 10 ? 2 : 4;
    },
  };
  assert.equal(_test.getCount(count, 0), 2);
  assert.equal(_test.getCount(count, 10), 4);
  assert.equal(_test.getCount({ get: () => 1000 }, 0), 128);
});

test("every Repeater scale control links its three axes", () => {
  const PZ = { property: { type: { NUMBER: 0, VECTOR3: 2 } } };
  const step = _test.makeProperties(PZ, "step", () => {});
  const linear = _test.makeProperties(PZ, "linear", () => {});
  const random = _test.makeProperties(PZ, "random", () => {});

  assert.equal(step.scaleStep.linkRatio, true);
  assert.equal(linear.scaleEnd.linkRatio, true);
  assert.equal(random.scaleMin.linkRatio, true);
  assert.equal(random.scaleMax.linkRatio, true);
});

test("Repeater labels stay short inside their category", () => {
  const PZ = { property: { type: { NUMBER: 0, VECTOR3: 2 } } };
  const step = _test.makeProperties(PZ, "step", () => {});
  const linear = _test.makeProperties(PZ, "linear", () => {});
  const random = _test.makeProperties(PZ, "random", () => {});
  const echo = _test.makeProperties(PZ, "echo", () => {});

  assert.equal(step.positionStep.name, "Position");
  assert.equal(step.rotationStep.name, "Rotation");
  assert.equal(step.scaleStep.name, "Scale");
  assert.equal(linear.positionEnd.name, "Position");
  assert.equal(linear.rotationEnd.name, "Rotation");
  assert.equal(linear.scaleEnd.name, "Scale");
  assert.equal(random.positionMin.name, "Min position");
  assert.equal(random.positionMax.name, "Max position");
  assert.equal(random.rotationMin.name, "Min rotation");
  assert.equal(random.rotationMax.name, "Max rotation");
  assert.equal(random.scaleMin.name, "Min scale");
  assert.equal(random.scaleMax.name, "Max scale");
  assert.equal(echo.delay.name, "Offset");
});

test("echo frames are derived from the requested frame, never playback history", () => {
  const definitions = _test.makeProperties(
    { property: { type: { NUMBER: 0 } } },
    "echo",
    () => {},
  );

  assert.equal(definitions.delay.dynamic, true);
  assert.equal(definitions.delay.value, 5);
  assert.deepEqual(_test.getEchoFrames(12, 4, 3), [12, 9, 6, 3]);
  assert.deepEqual(_test.getEchoFrames(2, 4, 3), [2, 0, 0, 0]);

  const requested = [12, 2, 7];
  const forward = requested.map((frame) => _test.getEchoFrame(frame, 2, 3));
  const reverse = requested
    .slice()
    .reverse()
    .map((frame) => _test.getEchoFrame(frame, 2, 3))
    .reverse();
  assert.deepEqual(reverse, forward);
});

test("echo material clones share particle textures but isolate time uniforms", () => {
  const texture = { isTexture: true, version: 1 };
  const clonedTexture = { isTexture: true, version: 0 };
  const material = {
    uniforms: {
      image: { value: texture },
      time: { value: 12 },
    },
    clone() {
      return {
        uniforms: {
          image: { value: clonedTexture },
          time: { value: this.uniforms.time.value },
        },
      };
    },
  };

  const clone = _test.cloneMaterial(material);
  assert.equal(clone.uniforms.image.value, texture);
  clone.uniforms.time.value = 6;
  assert.equal(material.uniforms.time.value, 12);
});

test("echo render clones retain particle render callbacks", () => {
  const onBeforeRender = function () {};
  const onAfterRender = function () {};
  const clonedNode = {
    children: [],
    traverse(callback) {
      callback(this);
    },
  };
  const source = {
    children: [],
    onBeforeRender,
    onAfterRender,
    clone() {
      return clonedNode;
    },
  };

  const clone = _test.cloneRenderTree(source);
  assert.equal(clone.onBeforeRender, onBeforeRender);
  assert.equal(clone.onAfterRender, onAfterRender);
});

test("step repeater uses the configured transform step", () => {
  const result = _test.getTransform(
    "step",
    3,
    5,
    {
      positionStep: [2, 3, 4],
      rotationStep: [0.1, 0.2, 0.3],
      scaleStep: [2, 0.5, 1],
    },
    1
  );

  assert.deepEqual(result.position, [6, 9, 12]);
  assert.ok(result.rotation.every((value, index) => Math.abs(value - [0.3, 0.6, 0.9][index]) < 1e-9));
  assert.deepEqual(result.scale, [8, 0.125, 1]);
});

test("linear repeater places copies evenly between both endpoints", () => {
  const controls = {
    positionEnd: [40, 20, 0],
    rotationEnd: [0, 0, Math.PI],
    scaleEnd: [2, 0.5, 1],
  };

  assert.deepEqual(_test.getTransform("linear", 0, 5, controls, 1), {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  });
  assert.deepEqual(_test.getTransform("linear", 2, 5, controls, 1), {
    position: [20, 10, 0],
    rotation: [0, 0, Math.PI / 2],
    scale: [1.5, 0.75, 1],
  });
  assert.deepEqual(_test.getTransform("linear", 4, 5, controls, 1), {
    position: controls.positionEnd,
    rotation: controls.rotationEnd,
    scale: controls.scaleEnd,
  });
});

test("random repeater is deterministic and stays inside its ranges", () => {
  const controls = {
    positionMin: [-2, -3, -4],
    positionMax: [2, 3, 4],
    rotationMin: [-1, -2, -3],
    rotationMax: [1, 2, 3],
    scaleMin: [0.5, 0.75, 1],
    scaleMax: [1.5, 1.25, 2],
  };
  assert.deepEqual(_test.getTransform("random", 0, 10, controls, 99), {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  });
  const first = _test.getTransform("random", 7, 10, controls, 99);
  const second = _test.getTransform("random", 7, 10, controls, 99);

  assert.deepEqual(first, second);
  for (let axis = 0; axis < 3; axis += 1) {
    assert.ok(first.position[axis] >= controls.positionMin[axis]);
    assert.ok(first.position[axis] <= controls.positionMax[axis]);
    assert.ok(first.rotation[axis] >= controls.rotationMin[axis]);
    assert.ok(first.rotation[axis] <= controls.rotationMax[axis]);
    assert.ok(first.scale[axis] >= controls.scaleMin[axis]);
    assert.ok(first.scale[axis] <= controls.scaleMax[axis]);
  }
});

test("Echo Repeater retains completed render clones at the same frame and rebuilds on source edits", () => {
  class Node {
    constructor() { this.children = []; }
    add(node) { this.children.push(node); }
    remove(node) { this.children = this.children.filter(child => child !== node); }
    traverse(callback) { callback(this); for (const child of this.children) child.traverse(callback); }
  }
  const PZ = { object3d: { group: class {} }, property: { type: { NUMBER: 0, VECTOR3: 2 } } };
  const Echo = _test.createRepeaterClass(PZ, { Object3D: Node }, "echo", "zoidium:repeater/echo-repeater");
  const echo = Object.assign(Object.create(Echo.prototype), {
    threeObj: new Node(), _instanceRoots: [], _cloneDirty: true,
    objects: [{ properties: { earlierKey: 1 }, threeObj: null }],
    repeaterProperties: { count: { get: () => 2 }, delay: { get: () => 5 } },
  });
  echo.rebuildEchoInstances(20);
  const first = echo._instanceRoots;
  echo.rebuildEchoInstances(20);
  assert.equal(echo._instanceRoots, first, "prepare and render reuse the same clones");
  echo.objects[0].properties.earlierKey = 2;
  echo.rebuildEchoInstances(20);
  assert.notEqual(echo._instanceRoots, first, "an earlier animated-key edit invalidates the clones");
  const edited = echo._instanceRoots;
  echo.rebuildEchoInstances(7);
  assert.notEqual(echo._instanceRoots, edited);
  echo.clearInstances();echo.rebuildEchoInstances(7);
  assert.equal(echo._instanceRoots.length, 2, "explicit clearing also invalidates the retained frame");
});

test("Echo Repeater refreshes when evaluated controls change at the same frame", () => {
  class Node {
    constructor() { this.children = []; }
    add(node) { this.children.push(node); }
    remove(node) { this.children = this.children.filter(child => child !== node); }
    traverse(callback) { callback(this); for (const child of this.children) child.traverse(callback); }
  }
  const PZ = { object3d: { group: class {} }, property: { type: { NUMBER: 0, VECTOR3: 2 } } };
  const Echo = _test.createRepeaterClass(PZ, { Object3D: Node }, "echo", "echo");
  let count = 2, delay = 5;
  const echo = Object.assign(Object.create(Echo.prototype), {
    threeObj: new Node(), _instanceRoots: [], _cloneDirty: true, objects: [],
    repeaterProperties: { count: { get: () => count }, delay: { get: () => delay } },
  });
  echo.rebuildEchoInstances(20);
  assert.deepEqual(echo._instanceRoots.map(item => item.sourceFrame), [20, 15]);
  count = 3;
  echo.rebuildEchoInstances(20);
  assert.deepEqual(echo._instanceRoots.map(item => item.sourceFrame), [20, 15, 10]);
  delay = 2;
  echo.rebuildEchoInstances(20);
  assert.deepEqual(echo._instanceRoots.map(item => item.sourceFrame), [20, 18, 16]);
});

// A source that finishes loading gets a geometry, a map or a new child without
// an authored edit. Echo clones copy those resources, so they go stale.
function echoFixture({ count = 2, delay = 5, update } = {}) {
  let nextId = 0;
  class Node {
    constructor() {
      this.uuid = String(++nextId);
      this.children = [];
      this.position = { set() {}, copy() {} };
      this.quaternion = { copy() {} };
      this.rotation = { set() {}, copy() {} };
      this.scale = { set() {}, copy() {} };
    }
    add(node) { this.children.push(node); }
    remove(node) { this.children = this.children.filter(child => child !== node); }
    traverse(callback) { callback(this); for (const child of this.children) child.traverse(callback); }
    clone() {
      const copy = new Node();
      copy.geometry = this.geometry; copy.material = this.material;
      for (const child of this.children) copy.add(child.clone());
      return copy;
    }
  }
  const PZ = { object3d: { group: class {} }, property: { type: { NUMBER: 0, VECTOR3: 2 } } };
  const Echo = _test.createRepeaterClass(PZ, { Object3D: Node }, "echo", "echo");
  const node = new Node();
  node.geometry = newResource("geometry");
  node.material = newMaterial();
  // Saved sources serialize authored data only, as CM3 objects do; runtime
  // geometry and textures never reach the echo key.
  const source = { threeObj: node, authored: 1, update: update || (() => {}) };
  source.toJSON = () => ({ authored: 1 });
  const echo = Object.assign(Object.create(Echo.prototype), {
    threeObj: new Node(), _instanceRoots: [], _cloneDirty: true, _cloneSignature: "",
    objects: [source], properties: { eulerOrder: { get: () => "XYZ" } },
    repeaterProperties: { count: { get: () => count }, delay: { get: () => delay } },
  });
  return { echo, node, source, cloneOf: (roots) => roots[0].clones[0].clone };
}

function newResource(uuid) {
  return { uuid, clone() { const copy = newResource(this.uuid); return copy; }, dispose() {} };
}

function newMaterial(uuid = "material-1") {
  const material = {
    uuid,
    map: null,
    uniforms: { image: { value: null }, time: { value: 0 } },
    clone() {
      const copy = newMaterial(this.uuid);
      copy.map = this.map;
      copy.uniforms.image.value = this.uniforms.image.value;
      copy.uniforms.time.value = this.uniforms.time.value;
      return copy;
    },
    dispose() {},
  };
  return material;
}

test("Echo Repeater rebuilds when a source geometry arrives after loading", () => {
  const { echo, node, cloneOf } = echoFixture();
  echo.rebuildEchoInstances(20);
  const first = echo._instanceRoots;
  assert.equal(cloneOf(first).geometry.uuid, node.geometry.uuid);
  echo.rebuildEchoInstances(20);
  assert.equal(echo._instanceRoots, first, "an unchanged source reuses its clones");
  // A font build or a late geometry upload completes without an authored edit.
  node.geometry = newResource("geometry-loaded");
  echo.rebuildEchoInstances(20);
  assert.notEqual(echo._instanceRoots, first, "the loaded geometry reaches the clones");
  assert.equal(cloneOf(echo._instanceRoots).geometry.uuid, "geometry-loaded");
});

test("Echo Repeater rebuilds when a texture arrives on an existing material", () => {
  const { echo, node, cloneOf } = echoFixture();
  echo.rebuildEchoInstances(20);
  const first = echo._instanceRoots;
  node.material.map = { isTexture: true, uuid: "texture-map" };
  echo.rebuildEchoInstances(20);
  assert.notEqual(echo._instanceRoots, first, "a plain map property reaches the clones");
  assert.equal(cloneOf(echo._instanceRoots).material.map.uuid, "texture-map");
});

test("Echo Repeater rebuilds when a ShaderMaterial uniform receives a texture", () => {
  const { echo, node, cloneOf } = echoFixture();
  echo.rebuildEchoInstances(20);
  const first = echo._instanceRoots;
  node.material.uniforms.image.value = { isTexture: true, uuid: "texture-uniform" };
  echo.rebuildEchoInstances(20);
  assert.notEqual(echo._instanceRoots, first, "a uniform texture reaches the clones");
  assert.equal(cloneOf(echo._instanceRoots).material.uniforms.image.value.uuid, "texture-uniform");
});

test("Echo Repeater rebuilds when a source child is added", () => {
  const { echo, node, cloneOf } = echoFixture();
  echo.rebuildEchoInstances(20);
  const first = echo._instanceRoots;
  node.add(new (node.constructor)());
  echo.rebuildEchoInstances(20);
  assert.notEqual(echo._instanceRoots, first, "a loaded child reaches the clones");
  assert.equal(cloneOf(echo._instanceRoots).children.length, 1);
});

test("Echo Repeater reuses clones when echoing a frame rebuilds a source per frame", () => {
  const { echo, node } = echoFixture({
    update(frame) { node.geometry = newResource("geometry-" + frame); },
  });
  echo.rebuildEchoInstances(20);
  const first = echo._instanceRoots;
  assert.equal(node.geometry.uuid, "geometry-20", "the source is restored to the current frame");
  echo.rebuildEchoInstances(20);
  assert.equal(echo._instanceRoots, first, "an earlier echo time must not keep invalidating clones");
  assert.equal(node.geometry.uuid, "geometry-20");
});
