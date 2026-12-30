"use strict";

require("./migrate-test-apis.js").ensureMainRealmApis();
const test = require("node:test");
const assert = require("node:assert/strict");
const { nearest, replacePoints } = require("../plugins/geometry-plus/spline-viewport.js");

test("pick the correct span in screen space and insert at the curve depth", () => {
  const sample = u => [u * 100, 4, u * u];
  const project = ([x, y]) => ({ x: 2 * x, y: 2 * y });
  assert.deepEqual(nearest(sample, project, { x: 125, y: 10 }, 4, 5), { index: 4, value: sample(0.625) });
  assert.equal(nearest(sample, project, { x: 125, y: 14 }, 4, 5), null);
});

test("a scaled canvas and turned parent map a view-plane drag into local axes", () => {
  const fields = globalThis.ZoidiumPluginApis.fields;
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const world = [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 5, 6, 7, 1];
  const rect = { left: 10, top: 10, width: 400, height: 200 };
  const plane = x => fields.viewPlanePoint([x, 110], rect, identity, identity, [5, 6, 7], [0, 0, 1]);
  assert.deepEqual(Array.from(fields.localDelta(plane(210), plane(310), world)), [0, -0.25, 0]);
});

test("undo and redo a deletion without losing the next point's animation", () => {
  const commands = [];
  const track = { objects: [{ animated: true, keyframes: [{ frame: 12, value: 7 }] }] };
  const props = {
    point2: { x: 2 }, point3: track,
    points: { value: 3, set(n) { this.value = n; if (n < 3) delete props.point3; } },
    addAll(changed) { Object.assign(this, changed); },
  };
  const owner = { properties: props, activePointCount: () => props.points.value };
  const editor = { project: { addressLookup: () => owner }, history: { pushCommand: fn => commands.push(fn) } };
  const create = () => ({ load(data) { Object.assign(this, data); } });
  replacePoints(editor, create, [], 2, [track]);
  assert.equal(props.points.value, 2);
  assert.deepEqual(props.point2.objects, track.objects);
  commands.pop()();
  assert.equal(props.points.value, 3);
  assert.equal(props.point2.x, 2);
  assert.deepEqual(props.point3.objects, track.objects);
  commands.pop()();
  assert.equal(props.points.value, 2);
  assert.deepEqual(props.point2.objects, track.objects);
});
