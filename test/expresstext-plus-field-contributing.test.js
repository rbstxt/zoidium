"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./helpers/expresstext-host.cjs");
const { installFieldGuides, guideAnchors } = require("../plugins/expresstext-plus/expresstext-field-guides.js");

// The one-text rule counts texts that produce letters. An empty Text still sits
// in the outliner but must not turn a visible text's local field space into a
// shared one, and the guide must use the same count.

const PLAIN_ROTATION_X = -180;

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
    plainFieldScale: [200, 100, 100],
    ...values,
  });
}

function weightOf(h, text) {
  return h.T.getSplitState(text).entries[0].anchor.rotation.x / PLAIN_ROTATION_X;
}

test("an empty sibling does not change a visible text's local field weight", () => {
  const h = fixture();
  let dispose;
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plain(h);
    const visible = h.text(h.container, "A");
    visible.properties.position.set([40, 0, 0], 0);
    h.container.update(0);
    const alone = weightOf(h, visible);
    // Local space, so the letter's own base sits at 0: half the ramp.
    assert.ok(Math.abs(alone - 0.5) < 1e-6, `lone text reads its own local base (${alone})`);
    const bare = h.text(h.container, "");
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    const withEmpty = weightOf(h, visible);
    assert.ok(Math.abs(withEmpty - alone) < 1e-9, `empty sibling keeps the local weight (${alone} vs ${withEmpty})`);
    // One text produces letters, so the run keeps a per-text guide.
    const texts = h.T.containerTexts(h.container);
    assert.equal(texts.length, 2, "both objects are still in the outliner");
    assert.equal(guideAnchors(h.container, texts, 0).length, 2, "one local guide per text");
    dispose = installFieldGuides(h.PZ, h.THREE, { mainViewport: {}, playback: { currentFrame: 0 } });
    const helper = new h.THREE.BoxHelper(h.container.threeObj);
    assert.equal(helper.__expressFieldGuides.length, 2, "one local guide per text object");
    assert.ok(Math.abs(weightOf(h, visible) - alone) < 1e-9, "the guide render changed nothing");
    assert.equal(h.T.getSplitState(bare).entries.length, 0, "the empty text produced no letters");
  } finally {
    dispose?.();
    h.close();
  }
});

test("a second text that produces letters does switch to the shared run", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plain(h);
    const first = h.text(h.container, "A");
    first.properties.position.set([40, 0, 0], 0);
    h.container.update(0);
    const local = weightOf(h, first);
    const second = h.text(h.container, "A");
    second.properties.position.set([-40, 0, 0], 0);
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    const shared = weightOf(h, first);
    // The run now spans X -40..40: the first letter sits at (40+100)/200.
    assert.ok(Math.abs(shared - 0.7) < 1e-6, `shared run ramps from the container (${shared})`);
    assert.ok(Math.abs(local - 0.5) < 1e-6, "the lone text kept its local base before the sibling");
    assert.ok(Math.abs(shared - local) > 0.1, "the shared run changed the sampled point");
  } finally {
    h.close();
  }
});
