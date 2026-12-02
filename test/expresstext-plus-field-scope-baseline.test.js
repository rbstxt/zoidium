"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./helpers/expresstext-host.cjs");
const baseline = require("./fixtures/expresstext-field-scope-baseline.json");

// One-text Across texts and multi-text Per text must keep the exact transform
// data they produced before the shared field space existed. The fixture was
// generated from the base commit with the same probe, so a changed bit here
// means an unintended render change.

const DEG = Math.PI / 180;

function plain(h, values = {}) {
  return h.section("Plain", {
    plainEnable: 1,
    plainLetters: "",
    plainStrength: 80,
    plainPosition: [3, -2, 5],
    plainRotation: [17, -22, 31],
    plainScale: [1.2, 0.8, 1],
    plainDelay: 0,
    plainDelayOrder: 0,
    plainField: 1,
    plainFieldPosition: [13.6, 4, -3],
    plainFieldScale: [140, 90, 60],
    plainInvertOdd: 1,
    ...values,
  });
}

function sample(h, texts, frame) {
  const out = [];
  h.container.update(frame);
  h.project.threeObj.updateMatrixWorld(true);
  for (const text of texts) {
    for (const entry of h.T.getSplitState(text).entries) {
      out.push({
        base: entry.base.slice(),
        position: [entry.anchor.position.x, entry.anchor.position.y, entry.anchor.position.z],
        rotation: [entry.anchor.rotation.x, entry.anchor.rotation.y, entry.anchor.rotation.z],
        rotationOrder: entry.anchor.rotation.order,
        scale: [entry.anchor.scale.x, entry.anchor.scale.y, entry.anchor.scale.z],
      });
    }
  }
  return { frame, letters: out };
}

test("one-text Across texts keeps the baseline transform data exactly", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plain(h);
    const group = h.group();
    const text = h.text(group, "AB");
    text.properties.position.set([37, -11, 6], 0);
    text.properties.rotation.set([0, 25 * DEG, -14 * DEG], 0);
    group.properties.rotation.set([9 * DEG, 0, 0], 0);
    group.properties.scale.set([1.5, 0.75, 2], 0);
    const frames = baseline.oneText.frames.map(({ frame }) => sample(h, [text], frame));
    assert.deepEqual(frames, baseline.oneText.frames, "one-text transform data matches the baseline");
  } finally {
    h.close();
  }
});

test("Per text keeps the baseline transform data exactly", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(0, 0);
    plain(h);
    const first = h.text(h.container, "AB");
    first.properties.position.set([-44, 8, 0], 0);
    const second = h.text(h.container, "A");
    second.properties.position.set([63, -5, 12], 0);
    second.properties.scale.set([1.4, 1.4, 1], 0);
    const frames = baseline.perText.frames.map(({ frame }) => sample(h, [first, second], frame));
    assert.deepEqual(frames, baseline.perText.frames, "per-text transform data matches the baseline");
  } finally {
    h.close();
  }
});
