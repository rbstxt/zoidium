"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { beginHandle } = require("../plugins/shape-plus/editor-controls.js");

// A gradient fill whose start point handle sits at the layer origin. The
// canvas maps local points 1:1 to CSS pixels until the view loses its
// mapping, as it does when perspective view turns on during a drag.
function gradientState() {
  const item = {
    id: "g1",
    kind: "gradientFill",
    properties: { startPoint: { id: "start" }, endPoint: { id: "end" } },
    evaluate: () => ({ properties: { startPoint: [0, 0], endPoint: [50, 0] } }),
  };
  const state = {
    mapped: true,
    writes: [],
    began: 0,
    activeId: "g1",
    layer: { contents: [item] },
    localFrame: () => 0,
    gesture: {
      active: false,
      begin() { state.began += 1; this.active = true; return true; },
      finish() { this.active = false; },
    },
    canvasApi: {
      screen: (point) => point.slice(0, 2),
      local: (css) => (state.mapped ? css.slice(0, 2) : null),
    },
    setValue(property, value) { state.writes.push({ property: property.id, value }); },
  };
  return state;
}

test("a handle drag skips moves while the view has no mapping, then follows the pointer again", () => {
  const state = gradientState();
  const drag = beginHandle(state, [0, 0], (event) => event.point);
  assert.ok(drag, "the start point handle is picked");
  state.mapped = false;
  assert.doesNotThrow(() => drag.move({ point: [20, 10] }));
  assert.deepEqual(state.writes, []);
  assert.equal(state.began, 0, "no undo step starts for a move that changed nothing");
  state.mapped = true;
  drag.move({ point: [30, 5] });
  assert.deepEqual(state.writes, [{ property: "start", value: [30, 5] }]);
  drag.end();
});
