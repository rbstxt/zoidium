"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./helpers/expresstext-host.cjs");
const { cacheStats, clearDelayCache } = require("../plugins/expresstext-plus/expresstext-delay-cache.js");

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

function renderedWeights(h, text, frame) {
  h.container.update(frame);
  h.project.threeObj.updateMatrixWorld(true);
  return h.T.getSplitState(text).entries.map(entry => entry.anchor.rotation.x / PLAIN_ROTATION_X);
}

function assertPlacementEdit(h, text, edit) {
  h.container.expressProperties.lettersMode.set(1, 0);
  plain(h);
  delay(h);
  h.text(h.container, "A");
  clearDelayCache();
  const before = renderedWeights(h, text, 20);
  edit();
  const warm = renderedWeights(h, text, 20);
  clearDelayCache();
  const cold = renderedWeights(h, text, 20);
  assert.notDeepEqual(cold, before);
  assert.deepEqual(warm, cold);
}

test("editing an earlier placement keyframe invalidates the parked Delay trail", () => {
  const h = fixture();
  try {
    const text = h.text(h.container, "A");
    const row = text.properties.position.objects[0];
    sweep(h, row, -60, 40);
    row.keyframes.splice(1, 0, new h.PZ.keyframe(40, 10, 1));
    assertPlacementEdit(h, text, () => { row.keyframes[0].value = 20; });
  } finally {
    h.close();
  }
});

test("editing a Group's rotation order invalidates the parked Delay trail", () => {
  const h = fixture();
  try {
    const group = h.group();
    group.properties.rotation.set([0.54, 0.83, 0.36], 0);
    group.properties.scale.set([2.5, 1.05, 0.6], 0);
    const text = h.text(group, "AB");
    text.properties.position.set([28, 1, -20], 0);
    assertPlacementEdit(h, text, () => { group.properties.eulerOrder.set("YXZ", 0); });
  } finally {
    h.close();
  }
});

test("an opaque placement reader never reuses a parked Delay trail", () => {
  const h = fixture();
  try {
    const text = h.text(h.container, "A");
    let start = -60;
    text.properties.position.objects[0].get = frame => frame < 10 ? start + (40 - start) * frame / 10 : 40;
    assertPlacementEdit(h, text, () => { start = 20; });
  } finally {
    h.close();
  }
});

test("a validated moving chain reuses historical Delay targets and gates during a hold", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    const section = plain(h);
    const rotation = rowOf(section, "plainRotation");
    sweep(h, rotation, -80, -150);
    delay(h, { delayField: 1, delayFieldScale: [500, 100, 100] });
    const group = h.group();
    const moving = group.properties.position.objects[0];
    sweep(h, moving, -60, 20);
    moving.keyframes.splice(1, 0, new h.PZ.keyframe(20, 10, 1));
    const text = h.text(group, "AB");
    h.text(h.container, "AB");
    clearDelayCache();
    renderedWeights(h, text, 16);
    const cached = cacheStats();
    assert.ok(cached.targetMisses >= 4 * 17, "all four letters cache their sampled targets");
    assert.ok(cached.paramMisses >= 4 * 17, "all four letters cache their sampled gate weights");
    const warm = renderedWeights(h, text, 17);
    const continued = cacheStats();
    assert.equal(continued.targetMisses - cached.targetMisses, 4);
    assert.equal(continued.paramMisses - cached.paramMisses, 4);
    clearDelayCache();
    assert.deepEqual(warm, renderedWeights(h, text, 17));
  } finally {
    h.close();
  }
});

// More glyphs than one generation's letter cache holds. A shared finite field
// keys a single generation for the whole run, so the cache must partition its
// letters per text: otherwise a hold evicts every glyph before reuse and the
// whole Delay window replays on every frame.
const MANY_VALUE = "ABABABABABABA"; // 13 glyphs per text

function sweepKeys(h, row, frames, values) {
  row.animated = true;
  row.keyframes[0].frame = frames[0];
  row.keyframes[0].value = values[0];
  for (let index = 1; index < frames.length; index += 1) {
    row.keyframes.push(new h.PZ.keyframe(values[index], frames[index], 1));
  }
}

function manyGlyphScene(h) {
  h.container.expressProperties.lettersMode.set(1, 0);
  const group = h.group();
  const text = h.text(group, MANY_VALUE);
  const others = [-25, 25, 75].map((x) => {
    const sibling = h.text(h.container, MANY_VALUE);
    sibling.properties.position.set([x, 0, 0], 0);
    return sibling;
  });
  const section = plain(h, { plainFieldScale: [350, 100, 100] });
  sweepKeys(h, rowOf(section, "plainRotation"),
    [0, 60, 120, 180, 210, 300], [-80, -110, -90, -150, -130, -160]);
  delay(h, { delayField: 1, delayFieldScale: [500, 100, 100] });
  // The wrapper parks at frame 210, so frames 221-232 are a pure hold.
  sweepKeys(h, group.properties.position.objects[0],
    [0, 30, 60, 90, 120, 150, 180, 210, 300], [0, -24, 12, -30, 18, -24, 5, 20, 20]);
  return { text, others };
}

test("a hold with more glyphs than one generation reuses every text's Delay samples", () => {
  const h = fixture();
  try {
    const { text, others } = manyGlyphScene(h);
    clearDelayCache();
    for (let frame = 216; frame <= 220; frame += 1) renderedWeights(h, text, frame);
    const glyphsBuilt = [text, ...others].reduce(
      (count, item) => count + h.T.getSplitState(item).entries.length, 0);
    assert.ok(glyphsBuilt > 48,
      `the scene builds ${glyphsBuilt} glyphs, more than one generation holds`);
    const warm = cacheStats();
    for (let frame = 221; frame <= 232; frame += 1) renderedWeights(h, text, frame);
    const after = cacheStats();
    const targets = after.targetMisses - warm.targetMisses;
    const params = after.paramMisses - warm.paramMisses;
    // One new sample per glyph per held frame, with no full-window replay.
    assert.ok(targets <= glyphsBuilt * 12, `held targets stay bounded: ${targets} for ${glyphsBuilt} glyphs`);
    assert.ok(params <= glyphsBuilt * 12, `held gates stay bounded: ${params} for ${glyphsBuilt} glyphs`);
    // Scrubbing back to an earlier frame reuses cached samples for all 4 texts.
    renderedWeights(h, text, 218);
    const scrubbed = cacheStats();
    assert.ok(scrubbed.targetHits > after.targetHits, "held targets come from the cache");
    assert.ok(scrubbed.paramHits > after.paramHits, "held gates come from the cache");
  } finally {
    h.close();
  }
});
