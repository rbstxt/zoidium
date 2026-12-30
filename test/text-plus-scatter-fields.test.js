"use strict";

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const test = require("node:test");
const geometry = require("../plugins/text-plus/text-plus-geometry.js");
const spatial = require("../plugins/text-plus/text-plus-spatial.js");
const { state } = require("../plugins/text-plus/text-plus-utils.js");
const { makeTextObject, withFakeThree } = require("./text-scale-harness.js");

function property(value) {
  return { get: () => value };
}

function scatterProperties(values = {}) {
  const defaults = {
    amount: 1,
    pivot: 0,
    positionMin: [10, 0, 0],
    positionMax: [10, 0, 0],
    rotationMin: [0, 0, 0],
    rotationMax: [0, 0, 0],
    scaleMin: [1, 1, 1],
    scaleMax: [1, 1, 1],
    seed: 1,
    field: 2,
    fieldPosition: [-5, 0, 0],
    fieldRotation: [0, 0, 0],
    fieldScale: [20, 100, 100],
    fieldFalloff: 0,
    fieldCurve: 0,
    fieldInvert: 0,
    fieldSweep: 100,
    fieldNoiseScale: 100,
    fieldNoiseEvolution: 0,
    ...values,
  };
  return Object.fromEntries(
    Object.entries(defaults).map(([name, value]) => [name, property(value)])
  );
}

function scatterLayer(THREE, texts, characterProperties) {
  const threeObj = new THREE.Object3D();
  for (const text of texts) threeObj.add(text.threeObj);
  return {
    zoidiumTextPlusMode: "random-scatter",
    zoidiumTextPlusObject: true,
    threeObj,
    objects: texts,
    characterProperties,
  };
}

test("a box field gives full scatter inside and exact neutral transforms outside", () => {
  withFakeThree((THREE) => {
    const text = makeTextObject(THREE, { textScale: [1, 1, 1], text: "AB" });
    const properties = scatterProperties();
    const layer = scatterLayer(THREE, [text], properties);
    try {
      geometry.syncTextRendering(text, 0, [layer]);
      const splitState = state.splitStates.get(text);
      const compiled = spatial.prepareRandomScatterFields([layer], 0)[0];
      assert.deepEqual(
        splitState.entries.map((entry) => spatial.sampleScatterField(compiled, entry, layer)),
        [1, 0]
      );
      assert.deepEqual(
        splitState.entries.map((entry) => entry.nodes[0].matrix.elements.slice(12, 15)),
        [[10, 0, 0], [0, 0, 0]]
      );

      properties.fieldInvert = property(1);
      geometry.updateCharacterRendering(text, splitState, [layer], 0);
      assert.deepEqual(
        splitState.entries.map((entry) => entry.nodes[0].matrix.elements.slice(12, 15)),
        [[0, 0, 0], [10, 0, 0]]
      );
    } finally {
      geometry.restoreTextRendering(text);
    }
  });
});

test("sibling split texts share one scatter field volume", () => {
  withFakeThree((THREE) => {
    const first = makeTextObject(THREE, { textScale: [1, 1, 1], text: "AB" });
    const second = makeTextObject(THREE, { textScale: [1, 1, 1], text: "AB" });
    second.threeObj.position.set(40, 0, 0);
    const layer = scatterLayer(THREE, [first, second], scatterProperties());
    try {
      geometry.syncTextRendering(first, 0, [layer]);
      geometry.syncTextRendering(second, 0, [layer]);
      spatial.prepareRandomScatterFields([layer], 0);
      assert.ok(layer._fieldBounds.min[0] < -10);
      assert.ok(layer._fieldBounds.max[0] > 50);
      assert.ok(layer._fieldBounds.min[1] < -12);
      assert.ok(layer._fieldBounds.max[1] > 12);
    } finally {
      geometry.restoreTextRendering(first);
      geometry.restoreTextRendering(second);
    }
  });
});

test("missing field keys keep the zero-cost identity scatter path", () => {
  withFakeThree((THREE) => {
    const text = makeTextObject(THREE, { textScale: [1, 1, 1], text: "AB" });
    const properties = scatterProperties();
    for (const key of Object.keys(properties)) {
      if (key.startsWith("field")) delete properties[key];
    }
    const layer = scatterLayer(THREE, [text], properties);
    try {
      geometry.syncTextRendering(text, 0, [layer]);
      const splitState = state.splitStates.get(text);
      assert.equal(spatial.prepareRandomScatterFields([layer], 0)[0], null);
      assert.equal(layer._fieldBounds, null);
      assert.deepEqual(
        splitState.entries.map((entry) => entry.nodes[0].matrix.elements.slice(12, 15)),
        [[10, 0, 0], [10, 0, 0]]
      );
    } finally {
      geometry.restoreTextRendering(text);
    }
  });
});

test("a linear sweep ramps across the shared bounds", () => {
  withFakeThree((THREE) => {
    const text = makeTextObject(THREE, { textScale: [1, 1, 1], text: "AB" });
    const properties = scatterProperties({
      field: 1,
      fieldPosition: [0, 0, 0],
      fieldFalloff: 100,
      fieldSweep: 50,
    });
    const layer = scatterLayer(THREE, [text], properties);
    try {
      geometry.syncTextRendering(text, 0, [layer]);
      const splitState = state.splitStates.get(text);
      const compiled = spatial.prepareRandomScatterFields([layer], 0)[0];
      const weights = splitState.entries.map((entry) => spatial.sampleScatterField(compiled, entry, layer));
      assert.ok(weights[0] > weights[1], `expected left-to-right ramp, got ${weights}`);
      assert.ok(weights.every((weight) => weight > 0 && weight < 1), `expected interior weights, got ${weights}`);
    } finally {
      geometry.restoreTextRendering(text);
    }
  });
});

test("noise fields are deterministic and evolve continuously", () => {
  withFakeThree((THREE) => {
    const text = makeTextObject(THREE, { textScale: [1, 1, 1], text: "AB" });
    const properties = scatterProperties({
      field: 5,
      fieldFalloff: 100,
      fieldNoiseEvolution: 0,
    });
    const layer = scatterLayer(THREE, [text], properties);
    try {
      geometry.syncTextRendering(text, 0, [layer]);
      const splitState = state.splitStates.get(text);
      const sample = () => {
        const compiled = spatial.prepareRandomScatterFields([layer], 0)[0];
        return splitState.entries.map((entry) => spatial.sampleScatterField(compiled, entry, layer));
      };
      const first = sample();
      assert.deepEqual(sample(), first);
      properties.fieldNoiseEvolution = property(7.31);
      const evolved = sample();
      assert.notDeepEqual(evolved, first);
      assert.ok(first.concat(evolved).every((weight) => weight >= 0 && weight <= 1));
    } finally {
      geometry.restoreTextRendering(text);
    }
  });
});

