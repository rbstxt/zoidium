"use strict";

// Easing+ curve storage: a curve that is written to CM3 handles must read back
// unchanged, and unusual keyframe data must never produce non-finite handles.

const assert = require("node:assert/strict");
const { afterEach, beforeEach, test } = require("node:test");

const curves = require("../plugins/easing-plus/easing-curves.js");
const clipboard = require("../plugins/easing-plus/easing-clipboard.js");

const BEZIER = 257;
const key = (frame, value, incoming = [-10, 0], outgoing = [10, 0], tween = BEZIER) =>
  ({ frame, value, tween, controlPoints: [incoming.slice(), outgoing.slice()] });
const close = (actual, expected, label, epsilon = 1e-9) => {
  assert.equal(actual.length, expected.length, label);
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= epsilon,
    `${label} [${i}]: ${value} and ${expected[i]}`));
};

let previousWindow;
beforeEach(() => { previousWindow = globalThis.window; globalThis.window = {}; });
afterEach(() => {
  if (previousWindow === undefined) delete globalThis.window;
  else globalThis.window = previousWindow;
  clipboard.forgetRememberedCurve();
});

function store(points, start, end) {
  const property = { keyframes: [start, end] };
  const plan = curves.planCurve(property, start, end, points);
  assert.ok(plan);
  start.controlPoints[1] = plan.points[0].outgoing;
  end.controlPoints[0] = plan.points[1].incoming;
  return property;
}

test("presets and full-length handles read back on rising, falling and negative segments", () => {
  const full = [[0, 0, 0, 1], [1, 0, 1, 1], [1, 4, 1, -3]].map(values =>
    ({ name: values.join(), points: curves.cubic(...values) }));
  // Durations avoid the one that stores exactly CM3's fresh [10, 0] handles.
  for (const preset of [...curves.PRESETS, ...full]) for (const [from, to] of [[0, 100], [100, -50], [-3, -2.5]]) {
    for (const duration of [1, 7, 33, 1800]) {
      const start = key(12, from), end = key(12 + duration, to);
      const property = store(preset.points, start, end);
      close(curves.readSegment(curves.curveFromSegment(property, start, end), 0),
        curves.readSegment(preset.points, 0), `${preset.name} ${from}..${to} in ${duration}`);
    }
  }
});

test("saved handles keep their shape through JSON and a move there and back", () => {
  const preset = curves.PRESETS.find(entry => entry.name === "Swift out");
  const start = key(0, 0), end = key(33, 80);
  const loaded = JSON.parse(JSON.stringify(store(preset.points, start, end)));
  const expected = JSON.parse(JSON.stringify(loaded));
  const move = frame => {
    const before = curves.snapshotChannelSegments(loaded);
    loaded.keyframes[1].frame = frame;
    curves.restoreChannelSegments(loaded, before);
  };
  move(71);
  close(curves.readSegment(curves.curveFromSegment(loaded, ...loaded.keyframes), 0),
    curves.readSegment(preset.points, 0), "shape after the move");
  move(33);
  loaded.keyframes.forEach((entry, i) => entry.controlPoints.forEach((pair, side) =>
    close(pair, expected.keyframes[i].controlPoints[side], "handles after the return move")));
});

test("unsorted and duplicate keyframes do not create invalid segments", () => {
  const channel = { keyframes: [key(30, 5, [-4, 1], [4, 1]), key(0, 0, [-4, 1], [4, 1]),
    key(30, 9, [-4, 1], [4, 1])] };
  const order = channel.keyframes.slice();
  const segments = curves.snapshotChannelSegments(channel);
  assert.equal(segments.length, 1, "the zero-length segment is ignored");
  assert.equal(segments[0].duration, 30);
  assert.deepEqual(channel.keyframes, order, "the authored order does not change");
});

test("incomplete keyframe data is skipped", () => {
  for (const channel of [null, {}, { keyframes: null }, { keyframes: [] }, { keyframes: [key(0, 0)] }]) {
    assert.deepEqual(curves.snapshotChannelSegments(channel), []);
    assert.doesNotThrow(() => curves.restoreChannelSegments(channel, [{}]));
  }
  const broken = [
    [key(0, NaN), key(10, 1, [-3, 0])],
    [key(0, 0, [0, 0], [NaN, 0]), key(10, 1)],
    [key(0, 0), key(10, 1, [-3, Infinity])],
    [{ frame: 0, value: 0 }, key(10, 1, [-3, 0])],
    [key(0, 0), { ...key(10, 1, [-3, 0]), tween: undefined }],
  ];
  for (const keyframes of broken) assert.deepEqual(curves.snapshotChannelSegments({ keyframes }), []);
});

test("a failed listener or a missing project does not interrupt a keyframe move", () => {
  const keyframes = [key(0, 0, [0, 0], [3, 2]), key(10, 10, [-3, -2], [0, 0])];
  const channel = { keyframes, onKeyframeChanged: { update() { throw new Error("listener"); } } };
  const snapshot = [{ channel, segments: curves.snapshotChannelSegments(channel) }];
  keyframes[1].frame = 20;
  assert.doesNotThrow(() => curves.restoreSnapshots(snapshot));
  assert.deepEqual(keyframes[0].controlPoints[1], [6, 2]);
  assert.deepEqual(curves.snapshotForAddress({ editor: { project: null } }, [0]).flatMap(x => x.segments), []);
  assert.deepEqual(curves.snapshotForAddress({ editor: { project: {
    addressLookup() { throw new Error("detached"); } } } }, [0]), []);
  assert.doesNotThrow(() => curves.restoreSnapshots(null));
});

test("handle writes clamp X to the segment and reject invalid input without changes", () => {
  const points = curves.cubic(0.25, 0.1, 0.25, 1), before = curves.clonePoints(points);
  for (const args of [[0, "in", 0.5, 0.5], [1, "out", 0.5, 0.5], [9, "in", 0.5, 0.5],
    [0, "out", NaN, 0], [1, "in", 0, Infinity]]) {
    assert.equal(curves.writeHandle(points, ...args), null);
  }
  for (const values of [null, [], [0, 0, 1], [0, 0, 1, NaN], [0, 0, 1, "1"]]) {
    assert.equal(curves.writeSegment(points, 0, values), false);
  }
  assert.equal(curves.readSegment([points[0]], 0), null);
  assert.deepEqual(points, before);
  assert.equal(curves.writeSegment(points, NaN, [-4, 3, 7, -2]), true);
  assert.deepEqual(curves.readSegment(points, 99), [0, 3, 1, -2]);
});

test("the value scale is finite and positive for any property definition", () => {
  for (const definition of [undefined, {}, { value: 0 }, { value: "text" }, { value: NaN },
    { min: 3, max: 3 }, { min: -Infinity, max: Infinity, step: 0 }, { min: 5, max: -5 }, { step: -0.5 }]) {
    for (const keyframes of [[], [{ value: NaN }], [{ value: 4 }, { value: 4 }], [{ value: [1, 2] }]]) {
      const scale = curves.valueScaleFor({ definition, keyframes }, 0);
      assert.ok(Number.isFinite(scale) && scale > 0, JSON.stringify(definition));
    }
  }
});

test("remembered curves are copies and invalid curves keep the last one", () => {
  const source = [2, 5, -1, -5], remembered = clipboard.rememberCurve(source);
  assert.deepEqual(remembered, [1, 5, 0, -5]);
  remembered[0] = 0.5;
  source[1] = 0;
  assert.deepEqual(clipboard.rememberedCurve(), [1, 5, 0, -5]);
  for (const value of [null, [], [0, 0, 1, NaN], [0, 0, 1, "1"]]) {
    assert.equal(clipboard.rememberCurve(value), null);
  }
  assert.deepEqual(clipboard.rememberedCurve(), [1, 5, 0, -5]);
  clipboard.forgetRememberedCurve();
  clipboard.forgetRememberedCurve();
  assert.equal(clipboard.rememberedCurve(), null);
});

test("curve text keeps exact numbers in exponent form", () => {
  for (const values of [[0, 1e-9, 1, -2.5e21], [0.1 + 0.2, -0, 1, Number.MIN_VALUE]]) {
    const parsed = clipboard.parseCurve(clipboard.formatCurve(values));
    parsed.forEach((value, i) => assert.ok(value === values[i]));
  }
  assert.equal(clipboard.parseCurve("cubic-bezier(0, 1e999, 1, 1)"), null);
  assert.equal(clipboard.parseCurve("[0, null, 1, 1]"), null);
});
