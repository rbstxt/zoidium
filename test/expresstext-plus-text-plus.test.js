"use strict";

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const test = require("node:test");
const { fixture } = require("./helpers/expresstext-host.cjs");
const textPlus = require("../plugins/text-plus/text-plus.js");
const textPlusState = require("../plugins/text-plus/text-plus-utils.js").state;

function setup(textPlusFirst = false) {
  const wrappers = new Map();
  function activate(PZ, THREE) {
    textPlus.activate({ PZ, window: { THREE }, object3d: {
      registerClass({ name, factory }) {
        wrappers.set(name, factory);
        return () => wrappers.delete(name);
      },
    } });
  }
  const h = fixture(textPlusFirst ? activate : undefined);
  if (!textPlusFirst) activate(h.PZ, h.THREE);
  function wrapper(name, parent, values, materials = {}) {
    const object = wrappers.get(name)();
    parent.objects.push(object);
    object.load({ objects: [], ...materials });
    for (const [key, value] of Object.entries(values)) object.characterProperties[key].set(value, 0);
    return object;
  }
  function move(object, from, to) {
    from.objects.splice(from.objects.indexOf(object), 1);
    to.objects.push(object);
  }
  function update(root, frame) {
    root.update(frame);
    h.project.threeObj.updateMatrixWorld(true);
  }
  function plain(letters = "") {
    const section = h.section("Plain", { plainLetters: letters });
    const track = section.objects.find(row => row.definition.effectorKey === "plainPosition").objects[1];
    track.animated = true;
    track.keyframes.push(new h.PZ.keyframe(0, 0, 1));
    track.keyframes.push(new h.PZ.keyframe(12, 12, 1));
  }
  function close() {
    if (textPlusFirst) {
      h.close();
      textPlus.deactivate();
    } else {
      textPlus.deactivate();
      h.close();
    }
  }
  return { ...h, wrapper, move, update, plain, close };
}

const scenarios = [
  ["Character Transform", { charPosition: [3, 4, 0], charRotation: [0, 0, 0.7] }],
  ["Gradient Transform", { firstPosition: [3, 4, 0], lastPosition: [6, 7, 0] }],
  ["Character Shake", { shakePeriod: 24, shakePhase: 6, shakeAmplitude: 1.2 }],
  ["Selected Character Transform", { characterNumbers: "1", charPosition: [3, 4, 0] }],
  ["Selected Character Shake", { characterNumbers: "1", shakePeriod: 24, shakePhase: 6, shakeAmplitude: 1.2 }],
  ["Random Scatter", { amount: 1, positionMin: [3, 4, 0], positionMax: [3, 4, 0] }],
  ["Character Material", { characterNumbers: "1" }],
];

function split(text) {
  return textPlusState.splitStates.get(text);
}

function assertMatrix(actual, expected) {
  actual.elements.forEach((value, index) => {
    assert.ok(Math.abs(value - expected.elements[index]) < 1e-10,
      `matrix[${index}] was ${value}, expected ${expected.elements[index]}`);
  });
}

for (const [name, values] of scenarios) {
  test(`animated ExpressText+ and ${name} share glyphs in both scene orders`, async () => {
    const h = setup();
    try {
      const material = name === "Character Material";
      const wrapper = h.wrapper(name, h.project, values, material
        ? { frontMaterial: { type: "singlecolor" }, sideMaterial: { type: "singlecolor" } }
        : {});
      if (material) await Promise.all([wrapper.frontMaterials[0].loading, wrapper.sideMaterials[0].loading]);
      const text = h.text(wrapper);
      h.plain();
      h.update(wrapper, 0);
      const first = split(text).entries[0];
      const baseline = first.mesh.matrixWorld.clone();
      if (material) {
        assert.equal(first.mesh.material[0], wrapper.frontMaterials[0].threeObj);
        assert.equal(first.mesh.material[1], wrapper.sideMaterials[0].threeObj);
      } else {
        first.nodes[0].updateMatrixWorld(true);
        assert.notDeepEqual(first.nodes[0].matrix.elements, new h.THREE.Matrix4().elements);
      }
      for (const outerExpress of [true, false]) {
        if (outerExpress) h.move(wrapper, h.project, h.container);
        else {
          h.move(wrapper, h.container, h.project);
          h.move(text, wrapper, h.container);
          h.move(h.container, h.project, wrapper);
        }
        for (const frame of [8, 4, 8]) {
          h.update(outerExpress ? h.container : wrapper, frame);
          const entry = split(text).entries[0];
          const translation = new h.THREE.Matrix4().makeTranslation(0, frame, 0);
          const expected = outerExpress ? translation.multiply(baseline) : baseline.clone().multiply(translation);
          assertMatrix(entry.mesh.matrixWorld, expected);
          if (material) {
            assert.equal(entry.mesh.material[0], wrapper.frontMaterials[0].threeObj);
            assert.equal(entry.mesh.material[1], wrapper.sideMaterials[0].threeObj);
          }
          const meshes = [];
          (outerExpress ? h.container : wrapper).threeObj.traverseVisible(node => {
            if (node.isMesh && node.geometry?.vertices?.length) meshes.push(node);
          });
          assert.equal(meshes.length, 2);
          assert.ok(meshes.includes(entry.mesh));
        }
      }
    } finally { h.close(); }
  });
}

test("Across texts preserves indices for mixed and ExpressText+ glyphs", () => {
  const h = setup();
  try {
    h.container.expressProperties.lettersMode.set(1, 0);
    const wrapper = h.wrapper("Character Transform", h.container, {});
    const mixed = h.text(wrapper);
    const expressOnly = h.text();
    h.plain("3");
    h.update(h.container, 0);
    const expressMeshes = h.T.getSplitState(expressOnly).entries.map(entry => entry.mesh);
    const mixedMeshes = split(mixed).entries.map(entry => entry.mesh);
    const meshes = [...mixedMeshes, ...expressMeshes];
    const baseline = meshes.map(mesh => mesh.matrixWorld.elements[13]);
    h.update(h.container, 8);
    assert.deepEqual(meshes.map((mesh, index) => mesh.matrixWorld.elements[13] - baseline[index]), [0, 0, 8, 0]);
    h.move(wrapper, h.container, h.container);
    h.update(h.container, 8);
    assert.deepEqual(meshes.map((mesh, index) => mesh.matrixWorld.elements[13] - baseline[index]), [8, 0, 0, 0]);
  } finally { h.close(); }
});

for (const textPlusFirst of [false, true]) {
  test(`reparenting transfers glyph ownership with Text+ activated ${textPlusFirst ? "first" : "last"}`, () => {
    const h = setup(textPlusFirst);
    try {
      const wrapper = h.wrapper("Character Transform", h.container, { charPosition: [2, 0, 0] });
      const text = h.text();
      h.plain();
      h.update(h.container, 4);
      const expressSplit = h.T.getSplitState(text);
      const expressRoot = expressSplit.renderRoot;
      const expressY = expressSplit.entries[0].mesh.matrixWorld.elements[13];
      assert.ok(expressRoot.parent);
      h.move(text, h.container, wrapper);
      h.update(h.container, 4);
      assert.equal(expressRoot.parent, null);
      const textPlusRoot = split(text).renderRoot;
      assert.equal(textPlusRoot.parent, text.threeObj);
      assert.equal(split(text).entries[0].mesh.matrixWorld.elements[13], expressY);
      h.move(text, wrapper, h.container);
      h.update(h.container, 4);
      assert.equal(textPlusRoot.parent, null);
      assert.equal(split(text), undefined);
      assert.equal(h.T.getSplitState(text).renderRoot.parent, h.container.threeObj);
    } finally { h.close(); }
  });
}
