"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { importSVG } = require("../plugins/shape-plus/svg-import");

function points(svg) {
  const find = (node) => (node.kind === "path" ? [node] : (node.contents || []).flatMap(find));
  const flat = importSVG(svg).flatMap(find)[0].properties.path.keyframes[0].value;
  const out = [];
  for (let i = 0; i < flat.length; i += 6) out.push([flat[i], flat[i + 1]]);
  return out;
}
const has = (list, x, y) => list.some((p) => Math.abs(p[0] - x) < 1e-9 && Math.abs(p[1] - y) < 1e-9);

test("a rect with only rx uses the given rx for ry before limiting each to half the size", () => {
  const tall = points('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="100" rx="20"/></svg>');
  assert.ok(has(tall, 10, 20) && has(tall, 0, 80), "corners are 5 wide and 20 tall, as browsers draw them");
  assert.ok(!has(tall, 10, 5), "ry is not cut down to the clamped rx");
  const wide = points('<svg xmlns="http://www.w3.org/2000/svg"><rect width="100" height="10" ry="20"/></svg>');
  assert.ok(has(wide, 20, 0) && has(wide, 100, 5), "an ry alone sets rx the same way");
  const even = points('<svg xmlns="http://www.w3.org/2000/svg"><rect width="40" height="40" rx="4"/></svg>');
  assert.ok(has(even, 4, 0) && has(even, 40, 4), "ordinary rounded rects are unchanged");
});
