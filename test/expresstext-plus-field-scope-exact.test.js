"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./helpers/expresstext-host.cjs");
const { installFieldGuides } = require("../plugins/expresstext-plus/expresstext-field-guides.js");

// Across texts samples each letter in the run's exact undeformed space. The
// reference here is independent of the plugin's transform walk: it reads the
// inverse of the drawn guide's matrix and the rendered root's
// matrixWorld for the undeformed glyph centers. The Plain rotations must
// match the weights that guide describes.
//
// Object transform rows hold radians (CM3 copies them straight into THREE);
// effector rows hold degrees. The review's probes used the same convention.

const DEG = Math.PI / 180;
const PLAIN_ROTATION_X = -180;

function plainField(h, values = {}) {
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

// Open the viewport guide for the container and read its field frame: the
// inverse transform for the unit box drawn by the guide.
function openGuide(h, container, frame = 0) {
  const dispose = installFieldGuides(h.PZ, h.THREE, { mainViewport: {}, playback: { currentFrame: frame } });
  const helper = new h.THREE.BoxHelper(container.threeObj);
  const [guide] = helper.__expressFieldGuides;
  return { dispose, inverse: new h.THREE.Matrix4().getInverse(guide.matrixWorld) };
}

// Linear weight in the guide's own frame for one world point.
function guideWeight(frame, world) {
  const t = world.clone().applyMatrix4(frame.inverse).x + 0.5;
  return Math.min(1, Math.max(0, t));
}

// World positions of the undeformed glyph centers: the layout base through
// the rendered root's matrixWorld (THREE's hierarchy and native order).
function glyphWorlds(h, texts) {
  const out = [];
  h.project.threeObj.updateMatrixWorld(true);
  for (const text of texts) {
    const state = h.T.getSplitState(text);
    state.renderRoot.updateMatrixWorld(true);
    for (const entry of state.entries) {
      out.push(new h.THREE.Vector3(...entry.base).applyMatrix4(state.renderRoot.matrixWorld));
    }
  }
  return out;
}

function renderedWeights(h, texts) {
  const out = [];
  for (const text of texts) {
    for (const entry of h.T.getSplitState(text).entries) {
      out.push(entry.anchor.rotation.x / PLAIN_ROTATION_X);
    }
  }
  return out;
}

function assertMatchesGuide(h, texts) {
  const frame = openGuide(h, h.container);
  try {
    const rendered = renderedWeights(h, texts);
    const worlds = glyphWorlds(h, texts);
    worlds.forEach((world, index) => {
      const weight = guideWeight(frame, world);
      assert.ok(
        Math.abs(weight - rendered[index]) < 1e-6,
        `letter ${index} follows the guide (${rendered[index]} vs ${weight})`
      );
    });
    return rendered;
  } finally {
    frame.dispose?.();
  }
}

test("field weights follow the exact child-to-parent transform under rotation and non-uniform scale", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plainField(h, { plainFieldPosition: [13.6, 0, 0], plainFieldScale: [100, 100, 100] });
    const group = h.group();
    group.properties.rotation.set([0, 0, 45 * DEG], 0);
    group.properties.scale.set([3, 1, 1], 0);
    group.properties.eulerOrder.set("YXZ", 0);
    const first = h.text(group, "AB");
    first.properties.position.set([10, 0, 0], 0);
    first.properties.rotation.set([0, 0, 60 * DEG], 0);
    first.properties.eulerOrder.set("YXZ", 0);
    const second = h.text(h.container, "A");
    second.properties.position.set([-20, 0, 0], 0);
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    const rendered = assertMatchesGuide(h, [first, second]);
    // The review's exact numbers: the guide gives 0.5403 and 0.6030 for the
    // two AB letters. The old code rendered 0.6382 and 0.5295 instead, so the
    // pair ran backward against the ramp.
    assert.ok(Math.abs(rendered[0] - 0.5403) < 1e-4, `first AB letter is 0.5403 (${rendered[0]})`);
    assert.ok(Math.abs(rendered[1] - 0.6030) < 1e-4, `second AB letter is 0.6030 (${rendered[1]})`);
    assert.ok(rendered[0] < rendered[1], "the AB letters ramp forward, not backward");
  } finally {
    h.close();
  }
});

test("a YXZ text and a YXZ group keep the native rotation order", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plainField(h, { plainFieldPosition: [13.6, 0, 0], plainFieldScale: [200, 100, 100] });
    const group = h.group();
    group.properties.rotation.set([0, 71.3 * DEG, 0], 0);
    group.properties.scale.set([1, 2.5, 1], 0);
    group.properties.eulerOrder.set("YXZ", 0);
    const text = h.text(group, "AB");
    text.properties.position.set([24, 0, 0], 0);
    text.properties.rotation.set([0, 0, 62 * DEG], 0);
    text.properties.eulerOrder.set("YXZ", 0);
    const sibling = h.text(h.container, "A");
    sibling.properties.position.set([-31, 0, 0], 0);
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    assertMatchesGuide(h, [text, sibling]);
  } finally {
    h.close();
  }
});

test("the screenshot's four children under one Group stay on one continuous ramp", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plainField(h, { plainFieldPosition: [13.6, 0, 0], plainFieldScale: [100, 100, 100] });
    h.container.properties.position.set([5, -2, 8], 0);
    h.container.properties.rotation.set([0, 25 * DEG, 0], 0);
    const group = h.group();
    group.properties.position.set([-4, 3, 1], 0);
    group.properties.rotation.set([10 * DEG, -18 * DEG, 30 * DEG], 0);
    group.properties.scale.set([2, 1, 1], 0);
    group.properties.eulerOrder.set("YXZ", 0);
    const letters = [0, 1, 2, 3].map((index) => {
      const text = h.text(group, "A");
      text.properties.position.set([-12 + index * 8, 0, index % 2], 0);
      return text;
    });
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    const rendered = assertMatchesGuide(h, letters);
    for (let index = 1; index < rendered.length; index += 1) {
      assert.ok(rendered[index] > rendered[index - 1], "one continuous ramp across the four texts");
    }
  } finally {
    h.close();
  }
});

test("nested Groups apply noncommuting transforms in the same order as the guide", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plainField(h, { plainFieldPosition: [13.6, 0, 0], plainFieldScale: [100, 100, 100] });
    h.container.properties.rotation.set([0.1, 0.4, -0.3], 0);
    h.container.properties.scale.set([1.2, 0.6, 2.3], 0);
    const outer = h.group();
    outer.properties.eulerOrder.set("YXZ", 0);
    outer.properties.rotation.set([14 * DEG, -21 * DEG, 45 * DEG], 0);
    outer.properties.scale.set([3, 1, 1], 0);
    const inner = h.group(outer);
    inner.properties.eulerOrder.set("ZXY", 0);
    inner.properties.position.set([12, -7, 4], 0);
    inner.properties.rotation.set([0.2, 0.4, -0.35], 0);
    inner.properties.scale.set([0.9, 1.2, 1.1], 0);
    const text = h.text(inner, "AB");
    text.properties.position.set([10, 0, 0], 0);
    text.properties.rotation.set([0.3, -0.6, Math.PI / 3], 0);
    text.properties.eulerOrder.set("YXZ", 0);
    const sibling = h.text(h.container, "A");
    sibling.properties.position.set([-20, 0, 0], 0);
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    assertMatchesGuide(h, [text, sibling]);
  } finally {
    h.close();
  }
});
