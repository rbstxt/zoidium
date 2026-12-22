"use strict";

// Behaviour tests for Geometry+ primitives and the shared mesh object base.
// Shapes are built through the registered classes against the real r91 THREE
// host, then checked for finite geometry, valid indices and sensible normals.

const assert = require("node:assert/strict");
const test = require("node:test");
const { nativeHost } = require("./expressions-plus-harness.js");
const plugin = require("../plugins/geometry-plus/geometry-plus.js");
const base = require("../plugins/geometry-plus/mesh-object-base.js");
const { markGeometryDirty } = require("../plugins/geometry-plus/geometry-helpers.js");

function activateShapes() {
  const { PZ, THREE } = nativeHost();
  const classes = [];
  plugin.activate({
    PZ,
    window: { THREE },
    object3d: {
      registerClass: (entry) => {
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
  for (const [key, value] of Object.entries(values || {})) {
    assert.ok(object.properties[key], `property ${key}`);
    object.properties[key].set(value, 0);
  }
}

function faceArea(geometry, face) {
  const a = geometry.vertices[face.a];
  const b = geometry.vertices[face.b];
  const c = geometry.vertices[face.c];
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const vz = c.z - a.z;
  return Math.hypot(
    uy * vz - uz * vy,
    uz * vx - ux * vz,
    ux * vy - uy * vx
  ) / 2;
}

function assertMesh(geometry, label, options = {}) {
  assert.ok(geometry, `${label}: geometry`);
  assert.ok(geometry.vertices.length > 0, `${label}: vertices`);
  assert.ok(geometry.faces.length > 0, `${label}: faces`);
  for (const [index, vertex] of geometry.vertices.entries()) {
    assert.ok(
      Number.isFinite(vertex.x) &&
        Number.isFinite(vertex.y) &&
        Number.isFinite(vertex.z),
      `${label}: vertex ${index} finite`
    );
  }
  for (const [index, face] of geometry.faces.entries()) {
    for (const key of ["a", "b", "c"]) {
      const value = face[key];
      assert.ok(
        Number.isInteger(value) &&
          value >= 0 &&
          value < geometry.vertices.length,
        `${label}: face ${index} index ${key} in range`
      );
    }
    assert.ok(
      Number.isFinite(face.normal.x) &&
        Number.isFinite(face.normal.y) &&
        Number.isFinite(face.normal.z),
      `${label}: face ${index} normal finite`
    );
    if (options.area !== false) {
      assert.ok(
        faceArea(geometry, face) > 1e-9,
        `${label}: face ${index} has area`
      );
      assert.ok(
        Math.hypot(face.normal.x, face.normal.y, face.normal.z) > 1e-6,
        `${label}: face ${index} normal length`
      );
    }
    const normals = face.vertexNormals || [];
    assert.equal(normals.length, 3, `${label}: face ${index} vertex normals`);
    for (const normal of normals) {
      assert.ok(
        Number.isFinite(normal.x) &&
          Number.isFinite(normal.y) &&
          Number.isFinite(normal.z),
        `${label}: face ${index} vertex normal finite`
      );
    }
  }
  const layers = geometry.faceVertexUvs || [];
  for (const layer of layers) {
    for (const face of layer || []) {
      for (const uv of face || []) {
        assert.ok(
          Number.isFinite(uv.x) && Number.isFinite(uv.y),
          `${label}: UV finite`
        );
        if (options.uvRange) {
          assert.ok(
            uv.x >= -1e-6 && uv.x <= 1 + 1e-6 &&
              uv.y >= -1e-6 && uv.y <= 1 + 1e-6,
            `${label}: UV in 0..1`
          );
        }
      }
    }
  }
}

test("Geometry+ primitives stay finite, indexed and normalized at property bounds", () => {
  const { classes } = activateShapes();
  try {
    const cases = [
      { id: "rounded-box" },
      {
        id: "rounded-box",
        values: {
          size: [0, 0, 0],
          cornerRadius: -5,
          cornerSegments: 1,
          bevelSize: -2,
          bevelSegments: 0,
        },
      },
      {
        id: "rounded-box",
        values: {
          size: [-10, 10, 10],
          cornerRadius: 99,
          cornerSegments: 2.6,
          bevelSize: 99,
          bevelSegments: 1.2,
        },
      },
      { id: "polyhedron", uvRange: true },
      {
        id: "polyhedron",
        values: { shape: 1, radius: 5, detail: 2, shading: 1 },
        uvRange: true,
      },
      {
        id: "polyhedron",
        values: { shape: 99, radius: -5, detail: -2, shading: 2 },
        uvRange: true,
      },
      { id: "cone", uvRange: true },
      {
        id: "cone",
        values: {
          topRadius: 0,
          bottomRadius: 16,
          height: 0,
          segments: 3,
          endCaps: 1,
          shading: 0,
        },
        uvRange: true,
      },
      {
        id: "cone",
        values: {
          topRadius: 10,
          bottomRadius: 2,
          height: 32,
          segments: 64,
          endCaps: 0,
          shading: 1,
        },
        uvRange: true,
      },
      { id: "capsule" },
      {
        id: "capsule",
        values: {
          radius: 8,
          height: 0.1,
          segments: 2,
          radialSegments: 3,
          shading: 0,
        },
      },
      {
        id: "capsule",
        values: {
          radius: 8,
          height: 32,
          segments: 2.6,
          radialSegments: 3.4,
          shading: 1,
        },
      },
      {
        id: "capsule",
        values: { segments: 32, radialSegments: 64, shading: 1 },
      },
      { id: "tube" },
      {
        id: "tube",
        values: {
          outerRadius: 0.1,
          innerRadius: 999,
          height: 0.1,
          radialSegments: 3,
          endCaps: 1,
          shading: 1,
        },
      },
      {
        id: "tube",
        values: { radialSegments: 3.6, endCaps: 0, shading: 0 },
      },
      {
        id: "tube",
        values: { radialSegments: 64, endCaps: 0, shading: 1 },
      },
      { id: "gear" },
      {
        id: "gear",
        values: {
          teeth: 3,
          innerRadius: 0.1,
          outerRadius: 0.1,
          thickness: 0.1,
          toothWidth: 0.05,
          bevelSize: 0.3,
          bevelSegments: 0,
        },
        area: false,
      },
      {
        id: "gear",
        values: {
          teeth: 64,
          innerRadius: 10,
          outerRadius: 16,
          thickness: 6,
          toothWidth: 0.95,
          bevelSize: 10,
          bevelSegments: 8,
          shading: 1,
        },
      },
      { id: "helix", uvRange: true },
      {
        id: "helix",
        values: {
          radius: 0.1,
          height: 0.1,
          turns: 0.25,
          tubeRadius: 0.05,
          pathSegments: 8,
          radialSegments: 3,
          shading: 1,
        },
        uvRange: true,
      },
      {
        id: "helix",
        values: { pathSegments: 8.5, radialSegments: 3.5, shading: 0 },
        uvRange: true,
      },
      {
        id: "helix",
        values: {
          turns: 32,
          pathSegments: 256,
          radialSegments: 32,
          shading: 1,
        },
        uvRange: true,
      },
    ];
    for (const item of cases) {
      const object = createShape(classes, item.id);
      setValues(object, item.values);
      object.update(0);
      assertMesh(
        object.threeObj.geometry,
        `${item.id} ${JSON.stringify(item.values || {})}`,
        item
      );
    }
  } finally {
    plugin.deactivate();
  }
});

test("primitive segment properties round fractional values and clamp zeros", () => {
  const { classes } = activateShapes();
  try {
    const counts = (id, values) => {
      const object = createShape(classes, id);
      setValues(object, values);
      object.update(0);
      return {
        vertices: object.threeObj.geometry.vertices.length,
        faces: object.threeObj.geometry.faces.length,
      };
    };
    const same = (id, a, b) =>
      assert.deepEqual(counts(id, a), counts(id, b), `${id} ${JSON.stringify(a)}`);

    same("rounded-box", { cornerSegments: 2.6, bevelSegments: 1.4 }, {
      cornerSegments: 3,
      bevelSegments: 1,
    });
    same("polyhedron", { detail: 1.6, shape: 1 }, { detail: 2, shape: 1 });
    same("cone", { segments: 3.6 }, { segments: 4 });
    same("cone", { segments: 0 }, { segments: 3 });
    same("capsule", { segments: 2.6, radialSegments: 3.4 }, {
      segments: 3,
      radialSegments: 3,
    });
    same("capsule", { segments: 0, radialSegments: 0 }, {
      segments: 2,
      radialSegments: 3,
    });
    same("tube", { radialSegments: 3.6 }, { radialSegments: 4 });
    same("tube", { radialSegments: 0 }, { radialSegments: 3 });
    same("gear", { teeth: 3.6, bevelSegments: 1.4 }, {
      teeth: 4,
      bevelSegments: 1,
    });
    same("gear", { teeth: 0 }, { teeth: 3 });
    same("helix", { pathSegments: 8.6, radialSegments: 3.5 }, {
      pathSegments: 9,
      radialSegments: 4,
    });
    same("helix", { pathSegments: 0, radialSegments: 0 }, {
      pathSegments: 8,
      radialSegments: 3,
    });
  } finally {
    plugin.deactivate();
  }
});

test("mesh object base factories and shading helpers share the dirty marker", () => {
  const PZ = {
    property: {
      type: { NUMBER: 1, OPTION: 2 },
      create: (definition) => definition,
    },
  };
  const number = base.numericProperty(PZ, {
    name: "N",
    type: PZ.property.type.NUMBER,
    value: 3,
    changed: () => "old",
  });
  assert.equal(number.dynamic, true);
  assert.equal(number.changed, markGeometryDirty, "factory overrides changed");
  assert.equal(number.value, 3);

  const option = base.optionProperty(PZ, {
    name: "O",
    type: PZ.property.type.OPTION,
    items: "a;b",
    value: 1,
  });
  assert.equal(option.dynamic, true);
  assert.equal(option.changed, markGeometryDirty);
  assert.equal(option.items, "a;b");

  const shading = base.shadingProperty(PZ);
  assert.equal(shading.type, PZ.property.type.OPTION);
  assert.equal(shading.items, "flat;smooth");
  assert.equal(shading.value, 0);
  assert.equal(shading.changed, markGeometryDirty);

  assert.equal(base.applyShading(null, 0), null);
  const calls = [];
  const geometry = {
    computeFlatVertexNormals() {
      calls.push("flat");
    },
    computeVertexNormals() {
      calls.push("smooth");
    },
    computeFaceNormals() {
      calls.push("face");
    },
  };
  assert.equal(base.applyShading(geometry, 0), geometry);
  assert.equal(base.applyShading(geometry, 1), geometry);
  assert.deepEqual(calls, ["flat", "smooth"]);

  assert.equal(base.applyShading(geometry, 1, true), geometry);
  assert.deepEqual(calls, ["flat", "smooth", "face", "smooth"]);

  const faceOnly = {
    computeFaceNormals() {
      calls.push("face");
    },
  };
  assert.equal(base.applyShading(faceOnly, 0), faceOnly);
  assert.deepEqual(calls, ["flat", "smooth", "face", "smooth", "face"]);

  const parent = { geometryNeedsUpdate: false };
  markGeometryDirty.call({ parentObject: parent });
  assert.equal(parent.geometryNeedsUpdate, true);
  assert.doesNotThrow(() => markGeometryDirty.call({}));
});

test("GeometryObject updates transforms, caches geometry and rebuilds on edits", () => {
  const { classes } = activateShapes();
  try {
    const object = createShape(classes, "cone");
    const material = object.materials[0];
    const updatedFrames = [];
    material.update = (frame) => updatedFrames.push(frame);
    object.properties.position.set([1, 2, 3], 0);
    object.properties.rotation.set([0.1, 0.2, 0.3], 0);
    object.properties.scale.set([2, 3, 4], 0);
    object.properties.eulerOrder.set("ZYX", 0);

    object.update("not a frame");
    assert.equal(updatedFrames[updatedFrames.length - 1], 0);
    assert.deepEqual(
      [object.threeObj.position.x, object.threeObj.position.y, object.threeObj.position.z],
      [1, 2, 3]
    );
    assert.deepEqual(
      [object.threeObj.rotation.x, object.threeObj.rotation.y, object.threeObj.rotation.z],
      [0.1, 0.2, 0.3]
    );
    assert.equal(object.threeObj.rotation.order, "ZYX");
    assert.deepEqual(
      [object.threeObj.scale.x, object.threeObj.scale.y, object.threeObj.scale.z],
      [2, 3, 4]
    );

    const first = object.threeObj.geometry;
    object.update(0);
    assert.equal(object.threeObj.geometry, first, "unchanged signature reuses geometry");
    object.properties.topRadius.set(5, 0);
    object.update(0);
    assert.notEqual(object.threeObj.geometry, first, "property edit rebuilds geometry");
  } finally {
    plugin.deactivate();
  }
});

test("GeometryObject follows vector mutations and keyframed geometry values", () => {
  const { PZ, classes } = activateShapes();
  try {
    const box = createShape(classes, "rounded-box");
    box.update(0);
    const flatBox = box.threeObj.geometry;
    box.properties.size.get(0)[0] = 60;
    box.update(0);
    assert.notEqual(box.threeObj.geometry, flatBox, "in-place vector edits rebuild geometry");

    const cone = createShape(classes, "cone");
    cone.properties.bottomRadius.keyframes.push(new PZ.keyframe(30, 20, 1));
    cone.update(0);
    const wide = cone.threeObj.geometry;
    cone.update(10);
    assert.notEqual(cone.threeObj.geometry, wide, "interpolated values rebuild geometry");
  } finally {
    plugin.deactivate();
  }
});
