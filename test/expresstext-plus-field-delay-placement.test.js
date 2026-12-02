"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./helpers/expresstext-host.cjs");

// A Delay step samples the field at the step frame, not at the output frame.
// Moving a child through a stationary field must therefore produce the same
// trail as holding the child still and moving the field by the opposite
// amount: the relative X is identical at every step. This covers the Plain
// target and the Delay layer's own Field gate.

const PLAIN_ROTATION_X = -180;
const FRAMES = [0, 5, 10, 15, 20];
const FROM = -60;
const TO = 60;

function plain(h, values = {}) {
  return h.section("Plain", {
    plainEnable: 1,
    plainLetters: "",
    plainStrength: 100,
    plainPosition: [0, 0, 0],
    plainRotation: [PLAIN_ROTATION_X, 0, 0],
    plainScale: [1, 1, 1],
    plainDelay: 0,
    plainDelayOrder: 0,
    plainField: 1,
    plainFieldPosition: [0, 0, 0],
    plainFieldScale: [100, 100, 100],
    ...values,
  });
}

function delay(h, values = {}) {
  return h.section("Delay", {
    delayEnable: 1,
    delayStrength: 100,
    delayMode: 1,
    delayPosition: 1,
    delayScale: 1,
    delayRotation: 1,
    delayLetters: "",
    ...values,
  });
}

// One axis row of a vector section, found by its stamped effector key.
function rowOf(section, key, axis = 0) {
  return section.objects.find((row) => row.definition.effectorKey === key).objects[axis];
}

// Sweep a row from `from` at frame 0 to `to` at frame 20. The row already
// carries one default keyframe at frame 0; retarget it, then add the far end.
function sweep(h, row, from, to) {
  row.animated = true;
  row.keyframes[0].frame = 0;
  row.keyframes[0].value = from;
  row.keyframes.push(new h.PZ.keyframe(to, 20, 1));
}

// Run the scenario and return the moving child's weight per frame plus the
// stationary sibling's weight per frame.
function run({ moveChild, gateDelay }) {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    const plainSection = plain(h);
    const delaySection = delay(h, gateDelay
      ? { delayField: 1, delayFieldPosition: [0, 0, 0], delayFieldScale: [100, 100, 100] }
      : {});
    const moving = h.text(h.container, "A");
    const still = h.text(h.container, "A");
    // Child movement and field movement describe the same relative X, so both
    // the Plain target and the Delay gate see the same sweep.
    if (moveChild) {
      sweep(h, moving.properties.position.objects[0], FROM, TO);
    } else {
      sweep(h, rowOf(plainSection, "plainFieldPosition"), -FROM, -TO);
      if (gateDelay) sweep(h, rowOf(delaySection, "delayFieldPosition"), -FROM, -TO);
    }
    const out = { moving: {}, still: {} };
    for (const frame of FRAMES) {
      h.container.update(frame);
      h.project.threeObj.updateMatrixWorld(true);
      out.moving[frame] = h.T.getSplitState(moving).entries[0].anchor.rotation.x / PLAIN_ROTATION_X;
      out.still[frame] = h.T.getSplitState(still).entries[0].anchor.rotation.x / PLAIN_ROTATION_X;
    }
    return out;
  } finally {
    h.close();
  }
}

function assertSameTrail(movingChild, movingField, label) {
  for (const frame of FRAMES) {
    assert.ok(
      Math.abs(movingChild.moving[frame] - movingField.moving[frame]) < 1e-9,
      `${label}: moving child matches moving field at frame ${frame} (${movingChild.moving[frame]} vs ${movingField.moving[frame]})`
    );
  }
  // The trail must lag the static ramp: the last frame is not the current
  // target, and the values grow monotonically across the sweep.
  const weights = FRAMES.map((frame) => movingChild.moving[frame]);
  for (let index = 1; index < weights.length; index += 1) {
    assert.ok(weights[index] > weights[index - 1], `${label}: trail grows across the sweep`);
  }
  assert.ok(weights[weights.length - 1] < 0.95, `${label}: the trail still trails its target`);
  assert.ok(weights[0] < 0.1, `${label}: the trail starts near zero`);
}

test("Plain Delay samples moving child placement at each step", () => {
  const movingChild = run({ moveChild: true, gateDelay: false });
  const movingField = run({ moveChild: false, gateDelay: false });
  assertSameTrail(movingChild, movingField, "plain target");
  // The stationary sibling keeps its own middle-of-field weight.
  for (const frame of FRAMES) {
    assert.ok(Math.abs(movingChild.still[frame] - 0.5) < 1e-6, "stationary sibling holds the middle weight");
  }
});

test("Delay Field gate samples moving child placement at each step", () => {
  const movingChild = run({ moveChild: true, gateDelay: true });
  const movingField = run({ moveChild: false, gateDelay: true });
  assertSameTrail(movingChild, movingField, "delay field gate");
  for (const frame of FRAMES) {
    assert.ok(Math.abs(movingChild.still[frame] - 0.5) < 1e-6, "stationary sibling holds the middle weight");
  }
});
