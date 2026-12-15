"use strict";
// Fit frames keys and their handles. Runs editor-core with a stub environment,
// so it needs no CM3 cache.
const test = require("node:test");
const assert = require("node:assert/strict");

function fitGraph(keyframes) {
  const PZ = { ui: { panel: function () {} } };
  require("../plugins/graph-plus/editor-core.js")({ PZ, totalFrames: () => 100 });
  const group = { pz_object: { keyframes }, style: {}, pz_valueScale: 1,
    _keys: { children: keyframes.map(pz_object => ({ pz_object })) } };
  const graph = Object.assign(Object.create(PZ.ui.graph.prototype), {
    editor: {}, width: 1000, height: 500, propGroups: () => [group], updateViewBox() {},
  });
  graph.fitAll(false);
  return { top: graph.centerY - graph.height * graph.zoomY / 2, bottom: graph.centerY + graph.height * graph.zoomY / 2 };
}

test("Fit keeps a key in view whose handles reach only one side of it", () => {
  // Graph y is the negated value: handles 50 above the key sit at y = -50.
  const above = fitGraph([{ frame: 10, value: 0, controlPoints: [[-5, 50], [5, 50]] }]);
  assert.ok(above.top <= -50, "the handle tips stay in view");
  assert.ok(above.bottom >= 0, "the key itself stays in view");
  const below = fitGraph([{ frame: 10, value: 0, controlPoints: [[-5, -50], [5, -50]] }]);
  assert.ok(below.top <= 0, "the key itself stays in view");
  assert.ok(below.bottom >= 50, "handles below the key stay in view");
});
