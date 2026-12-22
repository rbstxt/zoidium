"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("plugins/core/timeline-keyframe-drag.js", "utf8");

function setup(methods = {}) {
  function Keyframes() {}
  Keyframes.prototype.initProxies = function () {
    this.proxies = this.ctx.container.querySelectorAll(".kfobject.selected").map(node => node.pz_object);
  };
  Object.assign(Keyframes.prototype, methods);
  vm.runInNewContext(source, { window: { PZ: { ui: { timeline: { keyframes: Keyframes } } } } });
  return Keyframes.prototype;
}

function selected(key) {
  const node = { pz_object: key, selected: true };
  node.classList = { remove(name) { if (name === "selected") node.selected = false; } };
  return node;
}

test("a keyframe displayed in two tracks gets one drag proxy", () => {
  const key = {}, other = {};
  const nodes = [selected(key), selected(other), selected(key), selected(other)];
  const drag = { ctx: { container: { querySelectorAll() { return nodes.filter(node => node.selected); } } } };
  setup().initProxies.call(drag, false);
  assert.deepEqual(drag.proxies, [key, other]);
});

test("clicking a keyframe without horizontal movement skips drag updates", () => {
  let updates = 0;
  const proto = setup({
    keyframeDragStart() {},
    keyframeDrag() {},
    keyframeDragUpdate() { updates += 1; },
    keyframeDragEnd() {},
  });
  const drag = { ctx: {} };
  proto.keyframeDragStart.call(drag, { pageX: 120, pageY: 40 });
  proto.keyframeDrag.call(drag, { pageX: 120, pageY: 42 });
  proto.keyframeDragUpdate.call(drag);
  assert.equal(updates, 0, "stationary press does not snap-move the keyframe");
  proto.keyframeDrag.call(drag, { pageX: 125, pageY: 42 });
  proto.keyframeDragUpdate.call(drag);
  assert.equal(updates, 1, "horizontal movement resumes drag updates");
  proto.keyframeDragEnd.call(drag, { type: "mouseup" });
});

test("Escape cancels a keyframe move, restores old frames, and records no history", () => {
  let endedNative = 0, unloaded = 0, finished = 0;
  const added = [];
  const proto = setup({
    keyframeDragStart() {},
    keyframeDrag() {},
    keyframeDragUpdate() {},
    keyframeDragEnd() { endedNative += 1; },
  });
  const key = { frame: 55 };
  const track = { pz_paramList: [{ oldFrame: 30, newFrame: 55 }] };
  const guide = { removed: false, parentElement: { removeChild(el) { el.removed = true; } } };
  const proxy = { parentElement: track, pz_object: key, pz_oldFrame: 30 };
  const drag = {
    guideEl: guide,
    moved: true,
    clone: false,
    kfobjects: [proxy],
    kftracks: [track],
    ctx: {
      selectNewKeyframes: false,
      unloadProxies() { unloaded += 1; proxy.parentElement = null; },
      addKeyframe(row, kf) { added.push({ row, frame: kf.frame, select: this.selectNewKeyframes }); },
      timeline: { editor: { history: { finishOperation() { finished += 1; } } } },
    },
  };
  proto.keyframeDragEnd.call(drag, { type: "keydown", key: "Escape" });
  assert.equal(endedNative, 0, "native commit does not run on Escape");
  assert.equal(guide.removed, true);
  assert.equal(unloaded, 1);
  assert.equal(key.frame, 30, "keyframe frame restored from pz_oldFrame");
  assert.deepEqual(added, [{ row: track, frame: 30, select: true }]);
  assert.equal(drag.ctx.selectNewKeyframes, false);
  assert.equal(track.pz_paramList, undefined);
  assert.equal(finished, 1);
});
