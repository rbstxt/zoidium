"use strict";

// "Over" curves of Form and Particular: turning one on must change the
// particles, and projects saved with the old flat default keep their look.

const assert = require("node:assert/strict");
const test = require("node:test");
const { loadSuite } = require("./trapcode-env");

const FLAT = [{ position: 0, color: "rgba(255,255,255,1)" }, { position: 1, color: "rgba(255,255,255,1)" }];
const CUSTOM = [{ position: 0, color: "rgba(255,255,255,0.2)" }, { position: 1, color: "rgba(255,255,255,0.9)" }];
const CASES = [
  ["form", "forms", "particle", "sizeOverEnabled", "sizeCurve"],
  ["form", "forms", "particle", "opacityOverEnabled", "opacityCurve"],
  ["particular", "systems", "particle", "sizeOverLifeEnabled", "sizeOverLife"],
  ["particular", "systems", "particle", "opacityOverLifeEnabled", "opacityOverLife"],
  ["particular", "systems", "displace", "disperseStrengthOver", "disperseStrengthCurve"],
];

function load(kind, list, saved) {
  const { PZ, THREE } = loadSuite(["trapcode-common.js", "particular.js", "form.js"]);
  THREE.Material = class {};
  const root = new PZ.object3d[kind]();
  root.load(saved ? { [list]: [{ properties: saved }] } : {});
  return { T: PZ.trapcode, item: root[list][0] };
}

function ends(T, curve) {
  return [T.curveValue(curve.get(0), 0), T.curveValue(curve.get(0), 1)];
}

for (const [kind, list, group, option, key] of CASES) {
  test(`${kind} ${key}: a new object gets a visible curve`, () => {
    const { T, item } = load(kind, list, null);
    assert.equal(item.properties[group][option].get(0), 0, "the option stays off");
    assert.deepEqual(ends(T, item.properties[group][key]), [1, 0]);
  });

  test(`${kind} ${key}: saved projects keep the curve they show`, () => {
    for (const saved of [{ [option]: 1, [key]: FLAT }, { [option]: 1 }]) {
      const { T, item } = load(kind, list, { [group]: saved });
      assert.deepEqual(ends(T, item.properties[group][key]), [1, 1]);
    }
    for (const on of [0, 1]) {
      const { item } = load(kind, list, { [group]: { [option]: on, [key]: CUSTOM } });
      assert.deepEqual(item.properties[group][key].get(0), CUSTOM);
    }
  });

  test(`${kind} ${key}: a saved flat default that is off becomes visible when turned on`, () => {
    for (const saved of [{ [group]: { [option]: 0, [key]: FLAT } }, { [group]: {} }, {}]) {
      const { T, item } = load(kind, list, saved);
      assert.deepEqual(ends(T, item.properties[group][key]), [1, 0]);
    }
  });
}

test("Form draws the same palettes for a saved flat curve and for an unused one", () => {
  for (const saved of [null, { particle: { sizeOverEnabled: 1, sizeCurve: FLAT } }]) {
    const { item } = load("form", "forms", saved);
    item.update(0);
    assert.ok(Array.from(item.palettes.sizeOver.image.data).every((value) => value === 255));
  }
  const { item } = load("form", "forms", null);
  item.properties.particle.sizeOverEnabled.set(1);
  item.update(0);
  const data = item.palettes.sizeOver.image.data;
  assert.equal(data[0], 255);
  assert.equal(data[255 * 4], 0);
});
