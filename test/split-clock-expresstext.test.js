"use strict";
// Shake, Random noise, Formula and the Delay chase must not restart in the
// second part of a split clip. The part begins at frame CUT of the old clip.
const test = require("node:test");
const assert = require("node:assert/strict");
const { T, keyedProps } = require("./expresstext-plus-helpers.js");

const CUT = 40;
const list = { order: [0, 1, 2], total: 3 };
const sections = offset => ({
  shake: [{ shakeFrequency: 1.3, shakeDelay: 2, shakePosition: [10, 4, 0] }],
  "shake noise": [{ shakeMode: 1, shakeFrequency: 2, shakePosition: [10, 4, 0] }],
  random: [{ randomMode: 2, randomAnimationSpeed: 80, randomSeed: 3, randomPositionMin: [-9, -9, -9], randomPositionMax: [9, 9, 9] }],
  formula: [{ formulaExpression: "sin(t*90+u*360)", formulaPosition: [0, 12, 0] }],
  plain: [{ plainPosition: frame => [Math.sin((frame + offset) / 9) * 30, 0, 0] }],
});
// `plain` has no clock: only its keys move. The Delay chase follows it.
function pose(name, offset, frame, index, withDelay) {
  const stack = sections(offset)[name].map(rows => ({ kind: name.split(" ")[0], props: keyedProps(rows) }));
  if (withDelay) stack.push({ kind: "delay", props: keyedProps({ delayStrength: 80, delayMode: withDelay }) });
  const out = T.evaluateStack(stack, T.staticProps({ rotationOrder: "XYZ" }), frame, index, list, [index * 20, 0, 0],
    { rate: 30, clock: offset });
  return out.position.map(v => Math.round(v * 1e6) / 1e6);
}

for (const name of Object.keys(sections(0))) {
  for (const delay of [0, 1, 2]) {
    test(`a cut keeps ${name}${delay ? `, delay mode ${delay}` : ""}`, () => {

      for (const frame of [CUT, CUT + 1, CUT + 2.5, CUT + 33]) for (const index of [0, 2]) {
        const expected = pose(name, 0, frame, index, delay);
        assert.notDeepEqual(expected, pose(name, 0, 0, index, delay), "the pose moves with time");
        assert.deepEqual(pose(name, CUT, frame - CUT, index, delay), expected, `frame ${frame}, letter ${index}`);
      }
    });
  }
}
