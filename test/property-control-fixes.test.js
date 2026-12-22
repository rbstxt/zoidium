"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { host } = require("./helpers/editor-identity-host.cjs");

function setup() {
  const context = host();
  vm.runInContext(fs.readFileSync("plugins/core/property-control-fixes.js", "utf8"), context);
  return context;
}

test("a slow numeric drag accumulates distance before it changes the value", () => {
  const { PZ } = setup();
  const input = Object.create(PZ.ui.input.prototype);
  input.ctx = { step: 1, setValue() {} };
  input.value = 0;
  input.moved = false;
  input.startPt = { x: 0, y: 0 };
  input.currentPt = { x: 0, y: 0 };
  for (let x = 1; x <= 2; x += 1) {
    input.currentPt.x = x;
    input.dragUpdate();
  }
  assert.equal(input.moved, false);
  assert.equal(input.value, 0);
  for (let x = 3; x <= 60; x += 1) {
    input.currentPt.x = x;
    input.dragUpdate();
  }
  assert.equal(input.moved, true);
  assert.ok(Math.abs(input.value - 0.6) < 1e-9);
});

test("widget3d dragStart retains its own copy of a vector value", () => {
  const { PZ } = setup();
  const shared = [1, 0, 0];
  const widget = Object.create(PZ.ui.widget3d.prototype);
  Object.assign(widget, {
    mode: PZ.ui.widget3d.mode.POSITION,
    position: { frameOffset: 0, animated: false, get: () => shared },
    controls: { object: { position: {} } },
    editor: { playback: { currentFrame: 0 }, history: { startOperation() {} } },
    propertyOps: { startEdit() {} },
  });
  widget.dragStart();
  shared[0] = 45;
  assert.deepEqual(Array.from(widget.initialValue), [1, 0, 0]);
  assert.notEqual(widget.initialValue, shared);
});

test("startEdit recurses over animated vector group members", () => {
  const { PZ } = setup();
  const group = Object.create(PZ.property.dynamic.group.prototype);
  const child = value => ({
    animated: true,
    keyframes: [{ frame: 0, tween: 1 }],
    getClosestKeyframeIndex: () => 0,
    get: () => value,
    getAddress: () => [1],
  });
  const staticChild = { animated: false };
  group.objects = [child(1), staticChild, child(2)];
  const ops = Object.create(PZ.ui.properties.prototype);
  const created = [];
  ops.createKeyframe = command => created.push(command);
  ops.startEdit(group, 10);
  assert.deepEqual(created.map(command => [command.property, command.data.frame, command.data.value]),
    [[[1], 10, 1], [[1], 10, 2]]);
});
