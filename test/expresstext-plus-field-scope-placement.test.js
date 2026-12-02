"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./helpers/expresstext-host.cjs");
const { installFieldGuides } = require("../plugins/expresstext-plus/expresstext-field-guides.js");

// Across texts evaluates fields against each letter's container-space base,
// so placement, Group wrappers and text scale/rotation all feed the one ramp.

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

// Container-space X of a letter, through its text's composed placement.
function containerX(h, text, entry) {
  const world = h.T.textWorldOf(text, 0);
  const s = world.scale;
  const x = entry.base[0] * s[0];
  const y = entry.base[1] * s[1];
  const z = entry.base[2] * s[2];
  const [rx, ry, rz] = world.rotation;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const x1 = cz * x - sz * y;
  const y1 = sz * x + cz * y;
  const z1 = z;
  const x2 = cy * x1 + sy * z1;
  const z2 = -sy * x1 + cy * z1;
  const y2 = cx * y1 - sx * z2;
  const zz = sx * y1 + cx * z2;
  return world.position[0] + x2 + 0 * y2 + 0 * zz;
}

test("across texts folds group wrappers and text scale into one ramp", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plainField(h);
    // First text sits in a Group; the second is twice the size and moved.
    const group = h.group();
    group.properties.load?.({});
    const first = h.text(group, "A");
    first.properties.position.set([-40, 0, 0], 0);
    const second = h.text(h.container, "A");
    second.properties.position.set([80, 0, 0], 0);
    second.properties.scale.set([2, 2, 1], 0);
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    const entries = [first, second].map((text) => {
      const [entry] = h.T.getSplitState(text).entries;
      return { entry, x: containerX(h, text, entry) };
    });
    entries.sort((a, b) => a.x - b.x);
    const weights = entries.map(({ entry }) => entry.anchor.rotation.x / 100);
    const expected = entries.map(({ x }) => Math.min(1, Math.max(0, (x + 100) / 200)));
    assert.ok(entries[0].x < entries[1].x, "texts measure apart in container space");
    entries.forEach(({ x }, index) => {
      assert.ok(
        Math.abs(weights[index] - expected[index]) < 1e-6,
        `letter at ${x} follows the run field (${weights[index]} vs ${expected[index]})`
      );
    });
    assert.ok(weights[0] < weights[1], "one ramp spans both texts");
  } finally {
    h.close();
  }
});

test("across texts ramps Box and Sphere volumes across texts too", () => {
  const h = fixture();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    const texts = [-120, 0, 120].map((x) => {
      const text = h.text(h.container, "A");
      text.properties.position.set([x, 0, 0], 0);
      return text;
    });
    // Box: full inside half-extent, feathered to zero at the edge.
    plainField(h, { plainField: 2, plainFieldScale: [200, 200, 200] });
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    const box = texts.map((text) => h.T.getSplitState(text).entries[0].anchor.rotation.x / 100);
    assert.deepEqual(box, [0, 1, 0], "box covers only the letters inside it");
    // Sphere: same, by radius.
    const section = h.container.customProperties[0];
    section.objects.find((row) => row.definition.effectorKey === "plainField").set(3, 0);
    h.container.update(0);
    const sphere = texts.map((text) => h.T.getSplitState(text).entries[0].anchor.rotation.x / 100);
    assert.deepEqual(sphere, [0, 1, 0], "sphere covers only the letters inside it");
  } finally {
    h.close();
  }
});

test("across texts guide follows the container transform, not a text", () => {
  const h = fixture();
  let dispose;
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    plainField(h);
    h.container.properties.position.set([15, -5, 3], 0);
    for (const x of [-60, 60]) {
      const text = h.text(h.container, "A");
      text.properties.position.set([x, 0, 0], 0);
    }
    h.container.update(0);
    h.project.threeObj.updateMatrixWorld(true);
    dispose = installFieldGuides(h.PZ, h.THREE, { mainViewport: {}, playback: { currentFrame: 0 } });
    const helper = new h.THREE.BoxHelper(h.container.threeObj);
    const guide = helper.__expressFieldGuides[0];
    const center = new h.THREE.Vector3().setFromMatrixPosition(guide.matrixWorld);
    const expected = new h.THREE.Vector3(0, 0, 0).applyMatrix4(h.container.threeObj.matrixWorld);
    assert.deepEqual(center.toArray(), expected.toArray(), "guide rides the container placement");
    assert.equal(helper.__expressFieldGuides.length, 1, "still one box");
  } finally {
    dispose?.();
    h.close();
  }
});
