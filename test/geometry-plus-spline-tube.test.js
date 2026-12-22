"use strict";

// Behaviour tests for Geometry+ value helpers, spline sampling and the tube
// builders. The builders run against the real r91 THREE host so face normals,
// vertex indices and UV layers are checked on real geometry objects.

const assert = require("node:assert/strict");
const test = require("node:test");
const { nativeHost } = require("./expressions-plus-harness.js");
const plugin = require("../plugins/geometry-plus/geometry-plus.js");

function activate() {
  const { PZ, THREE } = nativeHost();
  plugin.activate({
    PZ,
    window: { THREE },
    object3d: { registerClass: () => () => {} },
  });
  return { THREE, T: plugin._test };
}

function closeEnough(actual, expected, epsilon = 1e-9) {
  assert.equal(actual.length, expected.length);
  for (const [index, value] of actual.entries()) {
    assert.ok(
      Math.abs(value - expected[index]) < epsilon,
      `index ${index}: ${value} ~= ${expected[index]}`
    );
  }
}

function assertGeometrySane(geometry, label) {
  geometry.computeFaceNormals();
  geometry.computeVertexNormals();
  assert.ok(geometry.vertices.length > 0, `${label}: has vertices`);
  const vertices = geometry.vertices;
  for (const [index, vertex] of vertices.entries()) {
    assert.ok(
      Number.isFinite(vertex.x) &&
        Number.isFinite(vertex.y) &&
        Number.isFinite(vertex.z),
      `${label}: vertex ${index} is finite`
    );
  }
  assert.ok(geometry.faces.length > 0, `${label}: has faces`);
  for (const [index, face] of geometry.faces.entries()) {
    for (const key of ["a", "b", "c"]) {
      const value = face[key];
      assert.ok(
        Number.isInteger(value) && value >= 0 && value < vertices.length,
        `${label}: face ${index} index ${key}=${value} in range`
      );
    }
    assert.ok(
      Number.isFinite(face.normal.x) &&
        Number.isFinite(face.normal.y) &&
        Number.isFinite(face.normal.z),
      `${label}: face ${index} normal finite`
    );
    for (const normal of face.vertexNormals || []) {
      assert.ok(
        Number.isFinite(normal.x) &&
          Number.isFinite(normal.y) &&
          Number.isFinite(normal.z),
        `${label}: face ${index} vertex normal finite`
      );
    }
  }
  const uvLayers = geometry.faceVertexUvs || [];
  for (const layer of uvLayers) {
    for (const face of layer || []) {
      for (const uv of face || []) {
        assert.ok(
          Number.isFinite(uv.x) && Number.isFinite(uv.y),
          `${label}: UV finite`
        );
      }
    }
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

test("Geometry+ value helpers coerce finite numbers and copies without mutating input", () => {
  const { T } = activate();
  try {
    assert.equal(T.numberValue("42", 5), 42);
    assert.equal(T.numberValue("", 5), 0);
    assert.equal(T.numberValue("abc", 5), 5);
    assert.equal(T.numberValue(NaN, 5), 5);
    assert.equal(T.numberValue(Infinity, 5), 5);
    assert.equal(T.numberValue(undefined, 5), 5);

    const fallback = [4, 5, 6];
    const missing = T.vectorValue(null, fallback);
    assert.deepEqual(missing, [4, 5, 6]);
    assert.notEqual(missing, fallback, "non-array fallback is a fresh copy");
    missing[0] = 99;
    assert.deepEqual(fallback, [4, 5, 6]);

    const input = [1, "2", "bad"];
    const snapshot = input.slice();
    assert.deepEqual(T.vectorValue(input, [9, 9, 9]), [1, 2, 9]);
    assert.deepEqual(input, snapshot, "input array unchanged");

    assert.equal(T.integerValue(2.4, 7, 1), 2);
    assert.equal(T.integerValue(2.5, 7, 1), 3);
    assert.equal(T.integerValue(4.6, 1, 0), 5);
    assert.equal(T.integerValue(-4, 5, 3), 3);
    assert.equal(T.integerValue("bad", 5, 2), 5);
  } finally {
    plugin.deactivate();
  }
});

test("spline sampling stays finite, clamps amounts and handles equal and closed points", () => {
  const { T } = activate();
  try {
    const points = [
      [0, 0, 0],
      [10, 0, 0],
      [10, 10, 2],
      [0, 10, 0],
    ];
    const snapshot = JSON.stringify(points);
    for (const interpolation of ["Linear", "Cubic", "Akima", "B-Spline", "Unknown"]) {
      for (const closed of [false, true]) {
        const start = T.sampleSplineCurve(points, interpolation, 0, closed, 1);
        const end = T.sampleSplineCurve(points, interpolation, 1, closed, 1);
        for (const amount of [-1, 0, 0.25, 0.5, 0.75, 1, 2]) {
          const point = T.sampleSplineCurve(
            points,
            interpolation,
            amount,
            closed,
            1
          );
          assert.equal(point.length, 3);
          assert.ok(point.every(Number.isFinite), `${interpolation} ${amount}`);
        }
        closeEnough(
          T.sampleSplineCurve(points, interpolation, -1, closed, 1),
          start
        );
        closeEnough(
          T.sampleSplineCurve(points, interpolation, 2, closed, 1),
          end
        );
        if (closed) closeEnough(start, end, 1e-6);
      }
    }
    assert.equal(JSON.stringify(points), snapshot, "control points unchanged");

    const equal = [
      [3, -2, 5],
      [3, -2, 5],
    ];
    for (const interpolation of ["Linear", "Cubic", "Akima", "B-Spline"]) {
      for (const closed of [false, true]) {
        for (const amount of [0, 0.5, 1]) {
          closeEnough(
            T.sampleSplineCurve(equal, interpolation, amount, closed, 1),
            [3, -2, 5]
          );
        }
      }
    }
    closeEnough(T.sampleHermiteSpan(equal[0], equal[1], equal[1], equal[0], 0.5, 1), [3, -2, 5]);
    const linearClosed = [
      [0, 0, 0],
      [10, 0, 0],
      [10, 10, 0],
    ];
    closeEnough(T.sampleLinearSpline(linearClosed, 1, true), [0, 0, 0]);
    closeEnough(T.sampleLinearSpline(linearClosed, 0.5, true), [10, 5, 0]);
    closeEnough(T.sampleLinearSpline(linearClosed, 0.5, false), [10, 0, 0]);
  } finally {
    plugin.deactivate();
  }
});

test("color parsing and thickness gradients tolerate malformed stops without mutation", () => {
  const { T } = activate();
  try {
    assert.deepEqual(T.parseRgbaColor(""), { r: 0, g: 0, b: 0, a: 1 });
    assert.deepEqual(T.parseRgbaColor("not-a-color"), {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
    });
    assert.deepEqual(T.parseRgbaColor("rgb(10,20,30)"), {
      r: 10,
      g: 20,
      b: 30,
      a: 1,
    });
    assert.deepEqual(T.parseRgbaColor("rgba(10,20,30,0.5)"), {
      r: 10,
      g: 20,
      b: 30,
      a: 0.5,
    });

    const stops = [
      { position: 1, color: "rgba(255,255,255,1)" },
      { position: 0, color: "rgba(0,0,0,1)" },
    ];
    const snapshot = JSON.stringify(stops);
    assert.equal(T.sampleThicknessGradient(stops, 0.5), 0.5);
    assert.equal(T.sampleThicknessGradient(stops, -1), 0);
    assert.equal(T.sampleThicknessGradient(stops, 2), 1);
    assert.equal(JSON.stringify(stops), snapshot, "stops not sorted in place");

    const malformed = [{ position: 0, color: "bad" }];
    assert.equal(Number.isFinite(T.sampleThicknessGradient(malformed, 0.5)), true);
    assert.equal(T.sampleThicknessGradient(malformed, 0.5), 0);
    assert.equal(T.sampleThicknessGradient([], 0.5), 1);
    assert.equal(T.sampleThicknessGradient(null, 0.5), 1);
    assert.equal(T.sampleThicknessGradient([{ position: "bad", color: "" }], 0.25), 0);
  } finally {
    plugin.deactivate();
  }
});

test("smooth lathe geometry is continuous across the radial seam", () => {
  const { T } = activate();
  try {
    const geometry = T.createLatheProfileGeometry(
      [
        { radius: 1, y: -1 },
        { radius: 1, y: 1 },
      ],
      8
    );
    for (let index = 1; index < geometry.vertices.length; index++) {
      const first = geometry.vertices[0];
      const vertex = geometry.vertices[index];
      assert.ok(
        Math.hypot(first.x - vertex.x, first.y - vertex.y, first.z - vertex.z) > 1e-9,
        "the seam uses one shared vertex"
      );
    }
    geometry.computeFaceNormals();
    geometry.computeVertexNormals();
    const seamNormals = [];
    for (const face of geometry.faces) {
      for (const [corner, vertex] of [face.a, face.b, face.c].entries()) {
        if (vertex === 0) seamNormals.push(face.vertexNormals[corner]);
      }
    }
    assert.equal(seamNormals.length, 3, "both sides of the seam share vertex 0");
    for (const normal of seamNormals.slice(1)) {
      assert.deepEqual(normal.toArray(), seamNormals[0].toArray());
    }
  } finally {
    plugin.deactivate();
  }
});

test("tube builders round fractional and zero segment counts into valid geometry", () => {
  const { T } = activate();
  try {
    const lathe = T.createLatheProfileGeometry(
      [
        { radius: 0, y: -1 },
        { radius: 1, y: 0 },
        { radius: 0, y: 1 },
      ],
      3.5
    );
    assert.equal(lathe.vertices.length, 6, "fractional 3.5 rounds to 4 segments");
    assert.equal(lathe.faces.length, 8);
    assertGeometrySane(lathe, "fractional lathe");

    const latheZero = T.createLatheProfileGeometry(
      [
        { radius: 0, y: -1 },
        { radius: 1, y: 0 },
        { radius: 0, y: 1 },
      ],
      0
    );
    assert.equal(latheZero.vertices.length, 5, "zero clamps to 3 segments");
    assert.equal(latheZero.faces.length, 6);
    assertGeometrySane(latheZero, "zero lathe");

    const hollow = T.createHollowCylinderGeometry(2, 1, 4, 3.5, true);
    assert.equal(hollow.vertices.length, 16);
    assert.equal(hollow.faces.length, 32);
    assertGeometrySane(hollow, "fractional hollow");

    const splineTube = T.createSplineTubeGeometry(
      [
        [0, 0, 0],
        [10, 0, 0],
      ],
      [1, 1],
      3.5,
      "None"
    );
    assert.equal(splineTube.vertices.length, 8);
    assert.equal(splineTube.faces.length, 8);
    assertGeometrySane(splineTube, "fractional spline tube");

    const helix = T.createHelixGeometry(14, 32, 3, 2, 8.5, 3.5);
    assertGeometrySane(helix, "fractional helix");
    for (const face of helix.faceVertexUvs[0]) {
      for (const uv of face) {
        assert.ok(uv.x >= 0 && uv.x <= 1 && uv.y >= 0 && uv.y <= 1, "helix UV in range");
      }
    }
  } finally {
    plugin.deactivate();
  }
});

test("spline tubes keep round rings and non-degenerate faces around sharp bends", () => {
  const { T } = activate();
  try {
    const bent = T.createSplineTubeGeometry(
      [
        [0, 0, 0],
        [10, 0, 0],
        [10, 0, 10],
      ],
      [1, 1, 1],
      4,
      "Both",
      "Round"
    );
    assertGeometrySane(bent, "bent spline tube");
    for (const [index, face] of bent.faces.entries()) {
      assert.ok(
        faceArea(bent, face) > 1e-6,
        `face ${index} has area`
      );
      assert.ok(
        Math.hypot(face.normal.x, face.normal.y, face.normal.z) > 1e-6,
        `face ${index} has a normal`
      );
    }

    const equal = T.createSplineTubeGeometry(
      [
        [5, 5, 5],
        [5, 5, 5],
      ],
      [1, 1],
      4,
      "Both",
      "Round"
    );
    assertGeometrySane(equal, "equal point spline tube");

    const shortRadii = T.createSplineTubeGeometry(
      [
        [0, 0, 0],
        [10, 0, 0],
        [20, 0, 0],
      ],
      [1],
      4,
      "None"
    );
    assertGeometrySane(shortRadii, "missing radii spline tube");

    for (const caps of ["None", "Start", "End", "Both"]) {
      for (const style of ["Flat", "Round"]) {
        const geometry = T.createSplineTubeGeometry(
          [
            [0, 0, 0],
            [10, 0, 0],
          ],
          [1, 1],
          4,
          caps,
          style
        );
        assertGeometrySane(geometry, `caps ${caps}/${style}`);
      }
    }
  } finally {
    plugin.deactivate();
  }
});
