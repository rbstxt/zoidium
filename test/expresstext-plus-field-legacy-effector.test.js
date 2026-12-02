"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./helpers/expresstext-host.cjs");
const { installFieldGuides, guideAnchors } = require("../plugins/expresstext-plus/expresstext-field-guides.js");

// Legacy effector objects (a plain 3D Group carrying an effector flag) predate
// the container's Letters scope. They keep each text's own field space, so the
// guide and the evaluation must agree: one box on each text in the subtree, and
// the same local weight for every letter that layer reaches.

const PLAIN_ROTATION_X = -180;

function legacyEffector(h, values = {}) {
  const definition = h.T.getExpressDefinitions().find((entry) => entry.kind === "plain");
  const Class = h.T.createExpressObjectClass(h.PZ, definition);
  const instance = new Class();
  instance.load({ objects: [], properties: {}, expressProperties: {} });
  const props = instance.expressProperties;
  const rows = {
    plainEnable: 1,
    plainLetters: "",
    plainStrength: 100,
    plainPosition: [0, 0, 0],
    plainRotation: [PLAIN_ROTATION_X, 0, 0],
    plainScale: [1, 1, 1],
    plainDelay: 0,
    plainDelayOrder: 0,
    plainField: 1,
    plainFieldPosition: [13.6, 0, 0],
    plainFieldScale: [100, 100, 100],
    ...values,
  };
  for (const [key, value] of Object.entries(rows)) props[key].set(value, 0);
  return instance;
}

// Read one guide's linear weight at a world point (guide = unit box, so the
// local X runs -0.5..0.5 along the field's own X axis).
function guideWeightAt(h, guide, worldPoint) {
  const inverse = new h.THREE.Matrix4().getInverse(guide.matrixWorld);
  const local = worldPoint.clone().applyMatrix4(inverse);
  return Math.min(1, Math.max(0, local.x + 0.5));
}

function glyphWorld(h, text) {
  const state = h.T.getSplitState(text);
  state.renderRoot.updateMatrixWorld(true);
  return new h.THREE.Vector3(...state.entries[0].base).applyMatrix4(state.renderRoot.matrixWorld);
}

test("a legacy effector keeps its local field space and its per-text guide", () => {
  const h = fixture();
  let dispose;
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    const effector = legacyEffector(h);
    h.container.objects.push(effector);
    const child = h.text(effector, "A");
    child.properties.position.set([40, 0, 0], 0);
    const sibling = h.text(h.container, "A");
    sibling.properties.position.set([-30, 0, 0], 0);
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    // The legacy layer keeps local space: both reaches read the same local
    // weight, matching the base commit.
    const childWeight = h.T.getSplitState(child).entries[0].anchor.rotation.x / PLAIN_ROTATION_X;
    const siblingWeight = h.T.getSplitState(sibling).entries[0].anchor.rotation.x / PLAIN_ROTATION_X;
    assert.ok(Math.abs(childWeight - 0.364) < 1e-4, `legacy child keeps 0.364 (${childWeight})`);
    assert.ok(Math.abs(siblingWeight - 0.364) < 1e-4, `legacy sibling keeps 0.364 (${siblingWeight})`);
    assert.ok(Math.abs(childWeight - siblingWeight) < 1e-9, "the legacy layer uses one local rule");
    // The legacy guide stays per text (one box on each text it reaches), and
    // each box agrees with that text's rendered weight.
    dispose = installFieldGuides(h.PZ, h.THREE, { mainViewport: {}, playback: { currentFrame: 0 } });
    const helper = new h.THREE.BoxHelper(effector.threeObj);
    const guides = helper.__expressFieldGuides;
    assert.equal(guides.length, 1, "one guide for the single text in the legacy subtree");
    const childGuide = guideWeightAt(h, guides[0], glyphWorld(h, child));
    assert.ok(Math.abs(childGuide - childWeight) < 1e-6, `legacy guide agrees with the child (${childWeight} vs ${childGuide})`);
  } finally {
    dispose?.();
    h.close();
  }
});

test("the legacy layer's guide anchors match the rule the evaluation uses", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    h.section("Plain", {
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
    });
    const effector = legacyEffector(h);
    h.container.objects.push(effector);
    h.text(effector, "A");
    h.text(h.container, "A");
    h.container.update(0);
    // A legacy effector object always measures per text.
    const legacyTexts = h.T.containerTexts(effector);
    assert.equal(guideAnchors(effector, legacyTexts, 0).length, legacyTexts.length, "legacy guide stays per text");
    // The inline section shares one guide with the run of contributing texts.
    const runTexts = h.T.containerTexts(h.container);
    assert.equal(guideAnchors(h.container, runTexts, 0).length, 1, "inline section draws one guide");
  } finally {
    h.close();
  }
});

for (const legacyFirst of [true, false]) {
  test(`an inline field shares its guide across legacy and direct texts (legacy first: ${legacyFirst})`, () => {
    const h = fixture();
    let dispose;
    try {
      h.container.expressProperties.lettersMode.set(1, 0);
      h.section("Plain", {
        plainRotation: [PLAIN_ROTATION_X, 0, 0],
        plainField: 1,
        plainFieldPosition: [13.6, 0, 0],
        plainFieldScale: [100, 100, 100],
      });
      const effector = legacyEffector(h, { plainEnable: 0 });
      const addSibling = () => h.text(h.container, "A");
      let sibling = legacyFirst ? null : addSibling();
      h.container.objects.push(effector);
      const child = h.text(effector, "A");
      child.properties.position.set([40, 0, 0], 0);
      sibling ||= addSibling();
      sibling.properties.position.set([-30, 0, 0], 0);
      h.container.update(0);
      h.project.threeObj.updateMatrixWorld(true);
      dispose = installFieldGuides(h.PZ, h.THREE, { mainViewport: {}, playback: { currentFrame: 0 } });
      const [guide] = new h.THREE.BoxHelper(h.container.threeObj).__expressFieldGuides;
      for (const [text, expected] of [[sibling, 0.064], [child, 0.764]]) {
        const weight = h.T.getSplitState(text).entries[0].anchor.rotation.x / PLAIN_ROTATION_X;
        assert.ok(Math.abs(weight - expected) < 1e-9, `rendered weight is ${expected} (${weight})`);
        const guided = guideWeightAt(h, guide, glyphWorld(h, text));
        assert.ok(Math.abs(guided - weight) < 1e-9, `inline guide agrees with render (${guided} vs ${weight})`);
      }
      effector.expressProperties.plainEnable.set(1, 0);
      h.container.update(0);
      for (const [text, expected] of [[sibling, 0.064], [child, 0.764]]) {
        const combined = h.T.getSplitState(text).entries[0].anchor.rotation.x / PLAIN_ROTATION_X;
        assert.ok(Math.abs(combined - expected - 0.364) < 1e-9, "the legacy layer adds its local weight");
      }
    } finally {
      dispose?.();
      h.close();
    }
  });
}
