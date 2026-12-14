"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "..", "plugins", "core", "text-shape-winding.js"),
  "utf8"
);

function install() {
  class Shape {
    constructor() {
      this.curves = [];
      this.holes = [];
    }
  }
  class Path {
    constructor() {
      this.curves = [];
    }
  }
  function ShapePath() {
    this.subPaths = [];
  }
  ShapePath.prototype.toShapes = function originalToShapes() {
    return { original: true, args: Array.from(arguments) };
  };
  const ShapeUtils = {
    area(points) {
      let total = 0;
      for (let index = points.length - 1, next = 0; next < points.length; index = next++) {
        total += points[index].x * points[next].y - points[next].x * points[index].y;
      }
      return total / 2;
    },
  };
  const THREE = { ShapePath, Shape, Path, ShapeUtils };
  const context = { THREE, console };
  vm.runInNewContext(source, context);
  return { THREE, ShapePath, Shape, Path };
}

function subPath(name, points) {
  const curves = [{ name }];
  return {
    curves,
    getPoints() {
      return points.map(([x, y]) => ({ x, y }));
    },
  };
}

function shapePath(THREE, contours) {
  const path = new THREE.ShapePath();
  path.subPaths = contours.map(([name, points]) => subPath(name, points));
  return path;
}

test("no-argument conversion groups holes and islands by non-zero winding", () => {
  const { THREE } = install();
  const outer = [
    [0, 0], [10, 0], [10, 10], [0, 10],
  ];
  const hole = [
    [2, 2], [2, 8], [8, 8], [8, 2],
  ];
  const island = [
    [4, 4], [6, 4], [6, 6], [4, 6],
  ];
  const islandHole = [
    [4.5, 4.5], [4.5, 5.5], [5.5, 5.5], [5.5, 4.5],
  ];
  const shapes = shapePath(THREE, [
    ["outer", outer], ["hole", hole], ["island", island], ["island-hole", islandHole],
  ]).toShapes();

  assert.equal(shapes.length, 2);
  assert.deepEqual(shapes[0].curves, [{ name: "outer" }]);
  assert.deepEqual(shapes[0].holes.map(item => item.curves), [[{ name: "hole" }]]);
  assert.deepEqual(shapes[1].curves, [{ name: "island" }]);
  assert.deepEqual(shapes[1].holes.map(item => item.curves), [[{ name: "island-hole" }]]);
});

test("redundant same-winding contours are excluded and orientation alone decides holes", () => {
  const { THREE } = install();
  const outer = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const sameWinding = [[2, 2], [8, 2], [8, 8], [2, 8]];
  const redundant = shapePath(THREE, [["outer", outer], ["inner", sameWinding]]).toShapes();
  assert.equal(redundant.length, 1);
  assert.equal(redundant[0].holes.length, 0);

  const reversedOuter = [[0, 0], [0, 10], [10, 10], [10, 0]];
  const reversedHole = [[2, 2], [8, 2], [8, 8], [2, 8]];
  const reversed = shapePath(THREE, [
    ["reversed-outer", reversedOuter], ["reversed-hole", reversedHole],
  ]).toShapes();
  assert.equal(reversed.length, 1);
  assert.deepEqual(reversed[0].holes.map(item => item.curves), [[{ name: "reversed-hole" }]]);
});

test("a concave contour finds an interior point outside its bounding box center", () => {
  const { THREE } = install();
  // Open-right C shape: its bounding-box center (5, 5) lies in the gap.
  const outer = [
    [0, 0], [10, 0], [10, 2], [2, 2],
    [2, 8], [10, 8], [10, 10], [0, 10],
  ];
  const hole = [[4, 8.2], [4, 9.8], [8, 9.8], [8, 8.2]];
  const shapes = shapePath(THREE, [["outer", outer], ["hole", hole]]).toShapes();
  assert.equal(shapes.length, 1);
  assert.deepEqual(shapes[0].holes.map(item => item.curves), [[{ name: "hole" }]]);
});

test("empty and degenerate contours are skipped and explicit legacy arguments still delegate", () => {
  const { THREE } = install();
  const path = new THREE.ShapePath();
  path.subPaths = [
    subPath("short", [[0, 0], [1, 0]]),
    subPath("flat", [[0, 0], [1, 0], [2, 0]]),
  ];
  assert.equal(path.toShapes().length, 0);
  const oneArg = path.toShapes(true);
  assert.equal(oneArg.original, true);
  assert.deepEqual(Array.from(oneArg.args), [true]);
  const twoArgs = path.toShapes(false, true);
  assert.equal(twoArgs.original, true);
  assert.deepEqual(Array.from(twoArgs.args), [false, true]);

  const empty = new THREE.ShapePath();
  assert.equal(empty.toShapes().length, 0);
});

test("installing the patch twice keeps the first wrapper", () => {
  const { THREE, ShapePath } = install();
  const first = ShapePath.prototype.toShapes;
  vm.runInNewContext(source, { THREE, console });
  assert.equal(ShapePath.prototype.toShapes, first);
  assert.equal(ShapePath.prototype.__zoidiumTextShapeWindingPatch, true);
});
