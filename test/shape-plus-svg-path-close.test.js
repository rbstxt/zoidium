"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { parsePath } = require("../plugins/shape-plus/svg-path");

const shape = (paths) => paths.map((path) => ({ closed: path.closed, points: path.vertices.map((v) => v.point) }));

test("a drawing command after Z starts a new subpath at the closed subpath's start", () => {
  assert.deepEqual(shape(parsePath("M0 0 L10 0 L10 10 Z L20 20")), [
    { closed: true, points: [[0, 0], [10, 0], [10, 10]] },
    { closed: false, points: [[0, 0], [20, 20]] },
  ]);
  assert.deepEqual(shape(parsePath("M5 5 h10 v10 z l3 4 h2")), [
    { closed: true, points: [[5, 5], [15, 5], [15, 15]] },
    { closed: false, points: [[5, 5], [8, 9], [10, 9]] },
  ], "relative commands after Z measure from the subpath start");
  assert.deepEqual(shape(parsePath("M0 0 h10 v10 z m5 5 h1 v1 z")), [
    { closed: true, points: [[0, 0], [10, 0], [10, 10]] },
    { closed: true, points: [[5, 5], [6, 5], [6, 6]] },
  ], "an explicit move after Z is unchanged");
});
