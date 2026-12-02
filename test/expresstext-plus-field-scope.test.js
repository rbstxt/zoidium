"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./helpers/expresstext-host.cjs");
const { installFieldGuides } = require("../plugins/expresstext-plus/expresstext-field-guides.js");

// Across texts runs one continuous field across every letter of every text:
// letter positions come from the container's undeformed space, and the
// viewport guide draws one box in that same space. Per text keeps each text
// in its own space.

function plainField(h, values = {}) {
  return h.section("Plain", {
    plainEnable: 1,
    plainLetters: "",
    plainStrength: 100,
    plainPosition: [0, 0, 0],
    plainRotation: [100, 0, 0],
    plainScale: [1, 1, 1],
    plainDelay: 0,
    plainDelayOrder: 0,
    plainField: 1,
    plainFieldPosition: [0, 0, 0],
    plainFieldScale: [200, 100, 100],
    ...values,
  });
}

function letters(h, text) {
  return h.T.getSplitState(text).entries;
}

// Linear field, center 0 and X scale 200: weight = (x + 100) / 200.
function linearWeight(x) {
  return Math.min(1, Math.max(0, (x + 100) / 200));
}

test("across texts ramps the field in container space, matching the guide", () => {
  const h = fixture();
  let dispose;
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plainField(h);
    const texts = [-60, 0, 60].map((x) => {
      const text = h.text(h.container, "A");
      text.properties.position.set([x, 0, 0], 0);
      return text;
    });
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    // A one-letter text centers on itself, so its container-space X is its
    // own placement; the run's field sees all three on one ramp.
    const weights = texts.map((text) => {
      const [entry] = letters(h, text);
      const x = entry.base[0] + text.properties.position.get(0)[0];
      const weight = entry.anchor.rotation.x / 100;
      assert.ok(
        Math.abs(weight - linearWeight(x)) < 1e-6,
        `letter at ${x} reads the container-space field (${weight} vs ${linearWeight(x)})`
      );
      return weight;
    });
    assert.ok(weights[0] < weights[1] && weights[1] < weights[2], "weights ramp across texts");
    // One guide covers the whole run, drawn in the container's own space.
    dispose = installFieldGuides(h.PZ, h.THREE, { mainViewport: {}, playback: { currentFrame: 0 } });
    const helper = new h.THREE.BoxHelper(h.container.threeObj);
    assert.equal(helper.__expressFieldGuides.length, 1, "one guide for the whole run");
    const guide = helper.__expressFieldGuides[0];
    const origin = new h.THREE.Vector3(0, 0, 0).applyMatrix4(h.container.threeObj.matrixWorld);
    const center = new h.THREE.Vector3().setFromMatrixPosition(guide.matrixWorld);
    assert.deepEqual(center.toArray(), origin.toArray(), "guide sits at the field position");
    const span = new h.THREE.Vector3(1, 0, 0).applyMatrix4(guide.matrixWorld)
      .sub(origin).length();
    assert.ok(Math.abs(span - 200) < 1e-6, "guide spans the field scale along X");
    // Reading the guide gives the same weight as the evaluation.
    const lo = origin.x - span / 2;
    texts.forEach((text, index) => {
      const [entry] = letters(h, text);
      const world = new h.THREE.Vector3(...entry.base).applyMatrix4(text.threeObj.matrixWorld);
      const fromGuide = Math.min(1, Math.max(0, (world.x - lo) / span));
      assert.ok(
        Math.abs(weights[index] - fromGuide) < 1e-6,
        `letter ${index} matches the drawn guide (${fromGuide})`
      );
    });
  } finally {
    dispose?.();
    h.close();
  }
});

test("across texts keeps a single-text run and per text unchanged", () => {
  const h = fixture();
  try {
    plainField(h);
    // A lone text under an Across texts container: local base, as before.
    h.container.expressProperties.lettersMode.set(1, 0);
    const lone = h.text(h.container, "A");
    lone.properties.position.set([60, 0, 0], 0);
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    const local = letters(h, lone)[0];
    assert.ok(
      Math.abs(local.anchor.rotation.x / 100 - linearWeight(local.base[0])) < 1e-6,
      "a lone text keeps its own local field space"
    );
    // Per text: two texts far apart read the same local weight.
    h.container.expressProperties.lettersMode.set(0, 0);
    const second = h.text(h.container, "A");
    second.properties.position.set([400, 0, 0], 0);
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    const firstWeight = letters(h, lone)[0].anchor.rotation.x / 100;
    const secondWeight = letters(h, second)[0].anchor.rotation.x / 100;
    assert.ok(Math.abs(firstWeight - secondWeight) < 1e-9, "per text keeps local field space");
    assert.ok(
      Math.abs(secondWeight - linearWeight(letters(h, second)[0].base[0])) < 1e-6,
      "per text reads its own local base"
    );
  } finally {
    h.close();
  }
});
