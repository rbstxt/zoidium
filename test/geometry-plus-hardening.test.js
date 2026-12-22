"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { nativeHost } = require("./expressions-plus-harness.js");
const plugin = require("../plugins/geometry-plus/geometry-plus.js");
const { markGeometryDirty } = require("../plugins/geometry-plus/geometry-helpers.js");

function activateShapes() {
  const { PZ, THREE } = nativeHost();
  const classes = [];
  plugin.activate({
    PZ,
    window: { THREE },
    object3d: {
      registerClass(entry) {
        classes.push(entry);
        return () => {};
      },
    },
  });
  return { PZ, THREE, classes };
}

function createShape(classes, id) {
  const entry = classes.find((item) => item.type.endsWith("/" + id));
  assert.ok(entry, `registered class ${id}`);
  const object = entry.factory();
  object.properties.load();
  object.materials.push({ load() {}, update() {}, unload() {} });
  object.load({});
  return object;
}

function setValues(object, values) {
  for (const [key, value] of Object.entries(values || {})) object.properties[key].set(value, 0);
}

function counts(classes, id, values) {
  const object = createShape(classes, id);
  setValues(object, values);
  object.update(0);
  return { vertices: object.threeObj.geometry.vertices.length, faces: object.threeObj.geometry.faces.length };
}

test("partial Geometry+ activation unregisters classes that were already added", () => {
  const { PZ, THREE } = nativeHost();
  const registered = [], unregistered = [];
  assert.throws(() => plugin.activate({
    PZ,
    window: { THREE },
    object3d: {
      registerClass(entry) {
        const id = entry.type.split("/").pop();
        registered.push(id);
        if (registered.length === 3) throw new Error("registration failed");
        return () => unregistered.push(id);
      },
    },
  }), /registration failed/);
  assert.deepEqual(registered, ["rounded-box", "polyhedron", "cone"]);
  assert.deepEqual(unregistered, ["rounded-box", "polyhedron"]);
  assert.doesNotThrow(() => plugin.deactivate());
});

test("Geometry+ segment maxima cap extreme persisted parameters", () => {
  const { classes } = activateShapes();
  try {
    const same = (id, extreme, bounded) => assert.deepEqual(
      counts(classes, id, extreme),
      counts(classes, id, bounded),
      `${id} ${JSON.stringify(extreme)}`
    );
    same("rounded-box", { cornerSegments: 40, bevelSegments: 10 }, { cornerSegments: 32, bevelSegments: 8 });
    same("polyhedron", { detail: 40 }, { detail: 5 });
    same("cone", { segments: 100 }, { segments: 64 });
    same("capsule", { segments: 40, radialSegments: 80 }, { segments: 32, radialSegments: 64 });
    same("tube", { radialSegments: 80 }, { radialSegments: 64 });
    same("gear", { teeth: 100, bevelSegments: 10 }, { teeth: 64, bevelSegments: 8 });
    same("helix", { pathSegments: 300, radialSegments: 40 }, { pathSegments: 256, radialSegments: 32 });
    same("spline", { pathSegments: 300, radialSegments: 40 }, { pathSegments: 256, radialSegments: 32 });

    const turns = (value) => {
      const object = createShape(classes, "helix");
      setValues(object, { turns: value, pathSegments: 8, radialSegments: 3 });
      object.update(0);
      return object.threeObj.geometry.vertices.map((vertex) => [vertex.x, vertex.y, vertex.z]);
    };
    assert.deepEqual(turns(40), turns(32));
  } finally { plugin.deactivate(); }
});

test("Geometry+ malformed values stay finite and do not abort updates", () => {
  const { classes } = activateShapes();
  try {
    assert.deepEqual(plugin._test.normalize3([Infinity, 0, 0], [9, 9, 9]), [9, 9, 9]);
    assert.equal(plugin._test.sampleThicknessGradient([
      null,
      { position: 1, color: "rgba(255,255,255,1)" },
    ], 0.5), 0.5);

    const spline = createShape(classes, "spline");
    spline.properties.point1.get = () => null;
    assert.doesNotThrow(() => spline.update(0));
    assert.ok(spline.threeObj.geometry.vertices.length > 0);
    assert.ok(spline.threeObj.geometry.vertices.every((v) => [v.x, v.y, v.z].every(Number.isFinite)));

    const cone = createShape(classes, "cone");
    for (const [key, values] of [
      ["position", [null, null, null]],
      ["rotation", ["bad", "bad", "bad"]],
      ["scale", [2, "bad", 4]],
    ]) {
      cone.properties[key].objects.forEach((component, index) => {
        component.get = () => values[index];
      });
    }
    cone.properties.eulerOrder.get = () => 42;
    assert.doesNotThrow(() => cone.update(0));
    assert.deepEqual(Array.from(cone.threeObj.position.toArray()), [0, 0, 0]);
    assert.deepEqual(Array.from(cone.threeObj.rotation.toArray()).slice(0, 3), [0, 0, 0]);
    assert.deepEqual(Array.from(cone.threeObj.scale.toArray()), [2, 1, 4]);
    assert.equal(cone.threeObj.rotation.order, "XYZ");
  } finally { plugin.deactivate(); }
});

test("Geometry+ unload releases geometry state and materials after a dispose failure", () => {
  const { classes } = activateShapes();
  try {
    const shape = createShape(classes, "cone");
    const material = shape.materials[0];
    let unloaded = 0;
    material.unload = () => { unloaded += 1; };
    shape.update(0);
    shape.threeObj.geometry.dispose = () => { throw new Error("dispose failed"); };
    assert.throws(() => shape.unload(), /dispose failed/);
    assert.equal(shape.threeObj.geometry, null);
    assert.equal(shape.geometryNeedsUpdate, true);
    assert.equal(unloaded, 1);

    const detached = {};
    Object.defineProperty(detached, "parentObject", {
      get() { throw new TypeError("detached"); },
    });
    assert.doesNotThrow(() => markGeometryDirty.call(detached));
  } finally { plugin.deactivate(); }
});

test("Spline point values survive reducing and restoring the point count", () => {
  const { classes } = activateShapes();
  try {
    const spline = createShape(classes, "spline");
    spline.properties.point3.set([7, 8, 9], 0);
    spline.properties.points.set(2);
    assert.equal(spline.properties.point3, undefined, "inactive points stay out of the serialized property list");
    spline.properties.points.set(3);
    assert.deepEqual(Array.from(spline.properties.point3.get(0)), [7, 8, 9]);
  } finally { plugin.deactivate(); }
});

test("A trimmed closed spline uses its end caps", () => {
  const { classes } = activateShapes();
  try {
    const countsFor = (caps) => {
      const spline = createShape(classes, "spline");
      setValues(spline, {
        closed: 1,
        start: 0.25,
        end: 0.75,
        pathSegments: 4,
        radialSegments: 3,
        caps,
      });
      spline.update(0);
      return {
        vertices: spline.threeObj.geometry.vertices.length,
        faces: spline.threeObj.geometry.faces.length,
      };
    };
    assert.notDeepEqual(countsFor("Both"), countsFor("None"));
  } finally { plugin.deactivate(); }
});
