"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { fixture } = require("./helpers/expresstext-host.cjs");
const geometryPlus = require("../plugins/geometry-plus/geometry-plus.js");
const { cacheStats, clearDelayCache } = require("../plugins/expresstext-plus/expresstext-delay-cache.js");
const { FIRST_SPLINE_LABEL, createSplineObjectControl } = require("../plugins/expresstext-plus/expresstext-editor-rows.js");
const { makeDocument } = require("./fake-dom.js");

function withScene(fn) {
  const h = fixture();
  const classes = [];
  geometryPlus.activate({
    PZ: h.PZ,
    window: { THREE: h.THREE },
    object3d: {
      registerClass(definition) {
        classes.push(definition);
        return () => {};
      },
    },
  });
  const scene = {
    h,
    spline(name = "Spline") {
      const definition = classes.find((item) => item.type === "zoidium:geometry-plus/spline");
      const object = definition.factory();
      object.properties.load();
      object.load({});
      object.properties.name.set(name, 0);
      h.project.objects.push(object);
      return object;
    },
    wire(name = "Wire") {
      const object = new h.PZ.object3d.shape();
      h.project.objects.push(object);
      object.load({ objectType: 7, properties: {} });
      object.properties.name.set(name);
      return object;
    },
  };
  try {
    fn(scene);
  } finally {
    geometryPlus.deactivate();
    h.close();
  }
}

function entries(h, text) {
  return h.T.getSplitState(text).entries;
}

function assertPoint(actual, expected, label, tolerance = 1e-6) {
  for (let axis = 0; axis < 3; axis++) {
    assert.ok(
      Math.abs(actual[axis] - expected[axis]) < tolerance,
      `${label}: axis ${axis} expected ${expected[axis]}, got ${actual[axis]}`
    );
  }
}

function anchorPoint(entry) {
  return [entry.anchor.position.x, entry.anchor.position.y, entry.anchor.position.z];
}

function defaultSampler() {
  return geometryPlus._test.createSplineSampler(
    [
      [-20, 0, 0],
      [0, 20, 0],
      [20, 0, 0],
    ],
    "Cubic",
    false,
    1
  );
}

// Expected places: equal steps of distance along a finely sampled curve.
function evenPoints(count, place = (point) => point, sampler = defaultSampler()) {
  const fine = Array.from({ length: 20001 }, (_, i) => place(sampler(i / 20000)));
  const lengths = [0];
  for (let i = 1; i < fine.length; i++) lengths.push(lengths[i - 1] + Math.hypot(...fine[i].map((v, axis) => v - fine[i - 1][axis])));
  return Array.from({ length: count }, (_, i) => fine[lengths.findIndex((length) => length >= lengths.at(-1) * i / (count - 1) - 1e-9)]);
}

test("Spline object picker lists scene paths and holds its value at every frame", () => {
  withScene(({ h, spline, wire }) => {
    spline("First spline");
    spline("Target spline");
    wire();
    const section = h.section("Spline", {});
    const property = section.objects.find((row) => row.definition.effectorKey === "splineObject");
    const document = makeDocument();
    const control = createSplineObjectControl(h.PZ, property, { document });
    const select = control.children[0];

    control.pz_update(5);
    assert.equal(select.children[0].textContent, FIRST_SPLINE_LABEL);
    assert.deepEqual(select.children.map((option) => option.textContent), [
      FIRST_SPLINE_LABEL,
      "First spline",
      "Target spline",
      "Wire",
    ]);
    assert.equal(select.value, "");
    assert.equal(select.disabled, false);

    property.set("Target spline", 0);
    control.pz_update(5);
    assert.equal(select.value, "Target spline", "the picker reads the evaluated value away from frame 0");

    property.set("Missing spline", 0);
    control.pz_update(5);
    const missing = select.children.at(-1);
    assert.equal(missing.textContent, "Missing spline (missing)");
    assert.equal(missing.disabled, true);
    assert.equal(select.value, "Missing spline");
  });
});

test("Geometry+ spline path spreads letters evenly along the curve", () => {
  withScene(({ h, spline }) => {
    const object = spline();
    object.properties.point2.set([-15, 5, 0], 0);
    const text = h.text(h.container, "AAAAA");
    h.section("Spline", { splinePath: 3 });
    h.container.update(0);

    const sampler = geometryPlus._test.createSplineSampler([[-20, 0, 0], [-15, 5, 0], [20, 0, 0]], "Cubic", false, 1);
    const expected = evenPoints(5, undefined, sampler);
    entries(h, text).forEach((entry, index) => assertPoint(anchorPoint(entry), expected[index], `letter ${index + 1}`, 0.02));
  });
});

test("Spline object position rotation and scale transform the path", () => {
  withScene(({ h, spline }) => {
    const object = spline();
    object.properties.position.set([10, 20, 30], 0);
    object.properties.rotation.set([0, 0, Math.PI / 2], 0);
    object.properties.scale.set([2, 3, 4], 0);
    const text = h.text(h.container, "AAAA");
    h.section("Spline", { splinePath: 3 });
    h.container.update(0);

    const expected = evenPoints(4, ([x, y, z]) => [10 - 3 * y, 20 + 2 * x, 30 + 4 * z]);
    entries(h, text).forEach((entry, index) => assertPoint(anchorPoint(entry), expected[index], `letter ${index + 1}`, 0.02));
  });
});

test("Spline samples convert into transformed text space", () => {
  withScene(({ h, spline }) => {
    spline();
    const text = h.text(h.container, "AB");
    h.container.properties.position.set([60, 0, 0], 0);
    text.properties.position.set([40, 0, 0], 0);
    text.properties.scale.set([2, 2, 2], 0);
    h.section("Spline", { splinePath: 3 });
    h.container.update(0);

    const sampler = defaultSampler();
    entries(h, text).forEach((entry, index, list) => {
      const world = sampler(index / (list.length - 1));
      assertPoint(
        anchorPoint(entry),
        [(world[0] - 100) / 2, world[1] / 2, world[2] / 2],
        `text-space letter ${index + 1}`
      );
    });
  });
});

test("Spline object lookup uses the object name", () => {
  withScene(({ h, spline }) => {
    spline("First spline");
    const target = spline("Target spline");
    target.properties.point2.set([0, 60, 0], 0);
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3, splineObject: "Target spline" });
    h.container.update(0);

    const middle = anchorPoint(entries(h, text)[1]);
    assertPoint(middle, [0, 60, 0], "named spline control point");
  });
});

test("Paths with the same name can be picked one by one", () => {
  withScene(({ h, spline }) => {
    spline("Path").properties.point2.set([0, 20, 0], 0);
    spline("Path").properties.point2.set([0, 60, 0], 0);
    const text = h.text(h.container, "AAA");
    const section = h.section("Spline", { splinePath: 3, splineObject: "Path" });
    const property = section.objects.find((row) => row.definition.effectorKey === "splineObject");
    const select = createSplineObjectControl(h.PZ, property, { document: makeDocument() }).children[0];
    assert.deepEqual(select.children.slice(1).map((option) => [option.value, option.textContent]),
      [["Path", "Path (1)"], ["Path (2)", "Path (2)"]]);
    h.container.update(0);
    assertPoint(anchorPoint(entries(h, text)[1]), [0, 20, 0], "a plain name keeps the first path");
    property.set(select.children[2].value, 0);
    h.container.update(0);
    assertPoint(anchorPoint(entries(h, text)[1]), [0, 60, 0], "the second path");
  });
});

test("A missing Spline object leaves letters unchanged", () => {
  withScene(({ h }) => {
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3, splineObject: "No such spline" });
    h.container.update(0);

    const state = h.T.getSplitState(text);
    state.entries.forEach((entry, index) => {
      assertPoint(anchorPoint(entry), entry.base, `letter ${index + 1} position`);
      assertPoint(
        [entry.anchor.rotation.x, entry.anchor.rotation.y, entry.anchor.rotation.z],
        [0, 0, 0],
        `letter ${index + 1} rotation`
      );
    });
  });
});

test("Animated control points evaluate equally forward backward and direct", () => {
  withScene(({ h, spline }) => {
    const object = spline();
    const x = object.properties.point2.objects[0];
    x.keyframes[0].value = 0;
    x.keyframes.push(new h.PZ.keyframe(40, 10, 1));
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3 });

    const read = (frame) => {
      h.container.update(frame);
      return anchorPoint(entries(h, text)[1]);
    };
    const forward = [];
    for (let frame = 0; frame <= 10; frame++) forward[frame] = read(frame);
    const backward = [];
    for (let frame = 10; frame >= 0; frame--) backward[frame] = read(frame);
    for (let frame = 0; frame <= 10; frame++) {
      assertPoint(backward[frame], forward[frame], `backward frame ${frame}`);
    }
    assert.notDeepEqual(forward[0], forward[10], "the control point animation changes the curve");

    for (const frame of [10, 0, 7, 3, 7, 0, 10]) {
      assertPoint(read(frame), forward[frame], `direct frame ${frame}`);
    }
  });
});

test("Editing an animated control point invalidates the Delay cache", () => {
  withScene(({ h, spline }) => {
    const object = spline();
    const x = object.properties.point3.objects[0];
    x.keyframes[0].value = 0;
    x.keyframes.push(new h.PZ.keyframe(40, 10, 1));
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3 });
    h.section("Delay", { delayStrength: 0 });
    clearDelayCache();
    const layers = h.T.collectExpressObjects(text);

    const readLastX = () => {
      h.T.updateExpressRendering(text, h.T.getSplitState(text), layers, 5);
      return entries(h, text)[2].anchor.position.x;
    };
    assert.ok(Math.abs(readLastX() - 20) < 1e-6, "first evaluation reaches the animated curve");
    const firstStats = cacheStats();
    assert.ok(firstStats.targetMisses > 0, "the Delay cache stores the curve targets");
    assert.ok(Math.abs(readLastX() - 20) < 1e-6, "same-frame evaluation can use the cache");
    assert.deepEqual(cacheStats(), firstStats, "an unchanged frame reuses the cached chase");

    x.keyframes[1].value = 80;
    assert.ok(Math.abs(readLastX() - 40) < 1e-6, "edited keyframe replaces the cached curve");
    assert.ok(cacheStats().targetMisses > firstStats.targetMisses, "the edit rebuilds the cache generation");
  });
});

test("Wire path centers letters on the centered curve endpoints", () => {
  withScene(({ h, wire }) => {
    const object = wire();
    object.properties.geometryProperties.path_loops.set(2);
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3, splineObject: "Wire" });
    h.container.update(0);

    const points = entries(h, text).map(anchorPoint);
    assertPoint(points[0], [10, 0, -9.5], "first letter", 0.02);
    assertPoint(points[2], [8.09, -5.88, 9.5], "last letter", 0.02);
    assert.ok(Math.abs(points[1][2]) < 0.02, "letters spread along the arc instead of stopping at control points");
  });
});

test("Wire position rotation and scale transform the path", () => {
  withScene(({ h, wire }) => {
    const object = wire();
    object.properties.geometryProperties.path_loops.set(2);
    object.properties.position.set([10, 20, 30], 0);
    object.properties.rotation.set([0, 0, Math.PI / 2], 0);
    object.properties.scale.set([2, 3, 4], 0);
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3, splineObject: "Wire" });
    h.container.update(0);

    assertPoint(anchorPoint(entries(h, text)[0]), [10, 40, -8], "transformed first letter", 0.02);
  });
});

test("An empty Spline object still prefers a Geometry+ Spline over a Wire", () => {
  withScene(({ h, spline, wire }) => {
    wire();
    const object = spline("Geometry spline");
    object.properties.point2.set([0, 60, 0], 0);
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3, splineObject: "" });
    h.container.update(0);

    assertPoint(anchorPoint(entries(h, text)[1]), [0, 60, 0], "Geometry+ control point");
  });
});

test("Editing a Wire setting invalidates the Delay cache", () => {
  withScene(({ h, wire }) => {
    const object = wire();
    const loops = object.properties.geometryProperties.path_loops;
    loops.set(2);
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3, splineObject: "Wire" });
    h.section("Delay", { delayStrength: 0 });
    clearDelayCache();
    const layers = h.T.collectExpressObjects(text);

    const readLastZ = () => {
      h.T.updateExpressRendering(text, h.T.getSplitState(text), layers, 5);
      return entries(h, text)[2].anchor.position.z;
    };
    assert.ok(Math.abs(readLastZ() - 9.5) < 0.02, "first evaluation reaches the Wire end");
    const firstStats = cacheStats();
    assert.ok(firstStats.targetMisses > 0, "the Delay cache stores the Wire targets");
    assert.ok(Math.abs(readLastZ() - 9.5) < 0.02, "same-frame evaluation can use the cache");
    assert.deepEqual(cacheStats(), firstStats, "an unchanged frame reuses the cached chase");

    loops.set(3);
    assert.ok(Math.abs(readLastZ() - 14.5) < 0.02, "edited Wire length replaces the cached curve");
    assert.ok(cacheStats().targetMisses > firstStats.targetMisses, "the edit rebuilds the cache generation");
  });
});

test("Existing spline path values and labels are unchanged", () => {
  const labels = require("../plugins/expresstext-plus/expresstext-constants.js").SPLINE_PATH_LABELS;
  assert.deepEqual(labels.slice(0, 3), ["Line", "Circle", "Helix"]);
  assert.equal(labels[3], "Spline / Wire");
});

test("Bezier handle edits move letters and invalidate the Delay cache", () => {
  withScene(({ h, spline }) => {
    const { properties } = spline();
    properties.points.set(2);
    properties.interpolation.set("Bezier");
    properties.point1.set([0, 0, 0], 0);
    properties.point2.set([8, 0, 0], 0);
    const text = h.text(h.container, "AAA");
    h.section("Spline", { splinePath: 3 });
    h.section("Delay", { delayStrength: 0 });
    clearDelayCache();
    const layers = h.T.collectExpressObjects(text);
    const middle = () => {
      h.T.updateExpressRendering(text, h.T.getSplitState(text), layers, 5);
      return anchorPoint(entries(h, text)[1]);
    };
    assertPoint(middle(), [4, 0, 0], "straight span");
    const misses = cacheStats().targetMisses;
    properties.handles.set([[[0, 0, 0], [0, 4, 0]], [[0, 4, 0], [0, 0, 0]]]);
    assertPoint(middle(), [4, 3, 0], "arched span", 0.01);
    assert.ok(cacheStats().targetMisses > misses);
  });
});
