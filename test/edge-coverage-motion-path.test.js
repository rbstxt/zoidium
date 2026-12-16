"use strict";

// Motion Path: key insertion on randomized curves, planners on channels with
// missing keys, and screen mappings for degenerate layers and cameras.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const curves = require("../plugins/motion-path/curves.js");
const edit = require("../plugins/motion-path/path-edit.js");
const projection = require("../plugins/motion-path/projection.js");

const skip = !fs.existsSync(path.join(
  process.env.ZOIDIUM_RESOURCE_DIR || path.join(__dirname, "../.zoidium-resources"), "three.r91.min.js",
)) && "the CM3 resource cache is not staged";

const easings = [null, s => s, s => s * s];
const key = (frame, value, tween = 1, controlPoints = [[-10, 0], [10, 0]], continuousTangent = true) =>
  ({ frame, value, tween, controlPoints: controlPoints.map(pair => pair.slice()), continuousTangent });
const channel = (keys, extra) => ({ animated: true, editable: true, keys, ...extra });
const finiteKeys = keys => keys.every(entry =>
  [entry.frame, entry.value, ...entry.controlPoints.flat()].every(Number.isFinite));
const plain = value => JSON.parse(JSON.stringify(value));

// A fixed sequence, so a failure always names the same curve.
function randomizer(seed) {
  let state = seed;
  return (min, max) => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
    return min + ((state ^ (state >>> 13)) >>> 0) / 0x100000000 * (max - min);
  };
}
function randomChannel(random) {
  let frame = 0;
  return Array.from({ length: 5 }, (_, i) => {
    if (i) frame += 1 + Math.floor(random(0, 40));
    const tween = [0, 1, 256 | 1, 256 | 1, 256 | 2][Math.floor(random(0, 5))];
    // Offsets longer than the segment make CM3 scale both handles.
    return key(frame, random(-500, 500), tween,
      [[-random(0, 60), random(-200, 200)], [random(0, 60), random(-200, 200)]]);
  });
}

test("inserted keys keep the value of randomized curves at every frame", () => {
  const random = randomizer(7);
  for (let round = 0; round < 60; round++) {
    const keys = randomChannel(random), source = plain(keys), last = keys.at(-1).frame;
    const frames = Array.from({ length: 4 }, () => Math.round(random(-5, last + 5)));
    const next = curves.insertKeys(keys, frames, easings);
    assert.ok(finiteKeys(next));
    assert.deepEqual(keys, source, "the input does not change");
    for (let i = 1; i < next.length; i++) assert.ok(next[i - 1].frame < next[i].frame);
    for (let frame = -8; frame <= last + 8; frame += 0.5) {
      const before = curves.evaluate(keys, frame, easings), after = curves.evaluate(next, frame, easings);
      assert.ok(Math.abs(before - after) < 1e-5, `round ${round}, frame ${frame}: ${before} and ${after}`);
    }
    assert.deepEqual(curves.insertKeys(next, frames, easings), next, "a second insertion changes nothing");
  }
});

test("a dragged handle lands on its target on randomized curves", () => {
  const random = randomizer(11);
  let edits = 0;
  for (let round = 0; round < 60; round++) {
    const keys = randomChannel(random), index = Math.floor(random(0, keys.length)), side = round % 2;
    const target = random(-300, 300);
    const [planned] = edit.setHandle([channel(keys)], keys[index].frame, side, [target],
      { easings, breakTangent: round % 3 === 0 });
    if (!planned) continue;
    assert.ok(finiteKeys(planned));
    assert.deepEqual(planned.map(entry => [entry.frame, entry.value]), keys.map(entry => [entry.frame, entry.value]));
    const handle = curves.handleComponent(planned, index, side, easings);
    if (!handle || handle.kind === "hold") continue;
    assert.ok(Math.abs(handle.value - target) < 1e-6);
    edits++;
  }
  assert.ok(edits > 20);
});

test("planners accept empty, static, locked and unkeyed channels", () => {
  const channels = [channel([]), channel([], { animated: false }), channel([key(0, 1)], { editable: false }),
    channel([key(5, 1)])];
  const before = plain(channels);
  assert.deepEqual(edit.pathFrames(channels), [0, 5]);
  assert.deepEqual(edit.pathFrames([]), []);
  const info = edit.keyInfo(channels, 5, easings);
  assert.ok([...info.in.vector, ...info.out.vector].every(value => value === 0));
  for (const plan of [edit.setHandle(channels, 99, 1, [1, 1, 1, 1], { easings }), edit.pullHandles(channels, 99, easings),
    edit.toggleKey(channels, 99, easings)]) {
    assert.deepEqual(plan, [null, null, null, null]);
  }
  assert.deepEqual(edit.moveKeys(channels, [99], [1, 1, 1, 1]).map(keys => keys && plain(keys)),
    [[], [], null, plain([key(5, 1)])]);
  assert.deepEqual(edit.materialize(channels[1], [3], easings).map(entry => entry.value), [0]);
  assert.equal(edit.materialize(channels[2], [3], easings), null);
  assert.equal(curves.evaluate([], 0, easings), undefined);
  assert.deepEqual(plain(channels), before);
});

test("a saved and reloaded channel has no differences", () => {
  const keys = randomChannel(randomizer(3));
  assert.deepEqual(edit.diff(plain(keys), curves.cloneKeys(keys)), { create: [], change: [] });
  // Older projects do not store continuousTangent. CM3 reads it as on.
  const legacy = plain(keys).map(({ continuousTangent, ...rest }) => rest);
  assert.deepEqual(edit.diff(legacy, curves.cloneKeys(legacy)), { create: [], change: [] });
});

test("a handle without a time offset has no mirror and stays finite", () => {
  const entry = key(0, 0, 257, [[0, 0], [0, 25]]);
  edit.mirror(entry, 1);
  assert.deepEqual(entry.controlPoints, [[0, 0], [0, 25]]);
  assert.deepEqual(edit.constrain([0, 0, 0], true), [0, 0, 0]);
  assert.deepEqual(edit.constrain([], true), []);
});

test("client and layer positions map back exactly, and collapsed ones have no mapping", () => {
  const rect = { left: 13, top: -7, width: 960, height: 600 };
  const mapping = projection.sequenceMapping(rect, [1920, 1080]);
  const layer = projection.layerTransform([40, -25], [-0.5, 3], 1.1);
  const ndc = projection.layerNdc(mapping, [640, 360], layer);
  for (const point of [[0, 0], [1, -1], [-0.3, 0.8]]) {
    const back = ndc.toNdc(...ndc.toClient(point));
    back.forEach((value, i) => assert.ok(Math.abs(value - point[i]) < 1e-9));
  }
  for (const [box, size] of [[{ ...rect, width: 0 }, [1920, 1080]], [{ ...rect, height: 0 }, [1920, 1080]],
    [rect, [0, 0]], [rect, [NaN, 1]], [{ ...rect, width: NaN }, [1920, 1080]]]) {
    assert.equal(projection.sequenceMapping(box, size), null);
  }
  for (const scale of [[0, 1], [1, 0], [NaN, 1]]) {
    const collapsed = projection.layerTransform([0, 0], scale, 0);
    assert.equal(collapsed.inverse, null);
    assert.equal(projection.layerNdc(mapping, [640, 360], collapsed), null);
  }
  assert.equal(projection.layerNdc(mapping, [0, 360], layer), null);
});

test("3D drag planes return the anchor, and points behind the camera have no position", { skip }, () => {
  const { THREE } = require("./helpers/editor-identity-host.cjs").host();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(0, 5, 80);
  camera.updateMatrixWorld(true);
  const options = { parent: new THREE.Matrix4().makeRotationY(0.4),
    view: new THREE.Matrix4().getInverse(camera.matrixWorld), projection: camera.projectionMatrix,
    ndc: projection.canvasNdc({ left: 0, top: 0, width: 1600, height: 900 }) };
  const space = projection.cameraSpace(THREE, options), anchor = [4, -3, 12];
  const back = space.plane(anchor)(...space.toClient(anchor));
  back.forEach((value, i) => assert.ok(Math.abs(value - anchor[i]) < 1e-3));
  assert.equal(space.toClient([0, 0, 500]), null);
  const collapsed = projection.cameraSpace(THREE, { ...options, parent: new THREE.Matrix4().makeScale(0, 0, 0) });
  const hit = collapsed.plane([0, 0, 0])(10, 10);
  assert.ok(hit === null || hit.every(Number.isFinite));
});

test("ancestor transforms use safe values for unreadable properties", { skip }, () => {
  const { THREE, PZ } = require("./helpers/editor-identity-host.cjs").host();
  const read = value => ({ get: () => value });
  const broken = { get() { throw new Error("expression"); } };
  for (const properties of [{ position: read([NaN, 0, 0]), rotation: broken, scale: read(null) },
    { position: read([1, 2]), rotation: read("0"), scale: read([1, Infinity, 1]) }]) {
    const matrix = projection.localMatrix(THREE, { properties }, 0);
    assert.deepEqual(Array.from(matrix.elements), Array.from(new THREE.Matrix4().elements));
  }
  const parent = new PZ.object3d();
  // A damaged hierarchy can contain itself. The walk must still end.
  Object.defineProperty(parent, "parentObject", { get: () => parent });
  assert.ok(projection.ancestorMatrix(THREE, PZ, parent, 0).elements.every(Number.isFinite));
  assert.deepEqual(Array.from(projection.ancestorMatrix(THREE, PZ, { parentObject: null }, 0).elements),
    Array.from(new THREE.Matrix4().elements));
});
