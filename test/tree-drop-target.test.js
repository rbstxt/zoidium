"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const source = fs.readFileSync(require("node:path").join(__dirname, "../plugins/core/tree-drop-target.js"), "utf8");

function setup(names, grabbed, targetName, operation = 1, accepts = true) {
  class Item {}
  class List extends Array {}
  class Singleton extends List {}
  const order = List.from(names, name => Object.assign(new Item(), { name }));
  const grabbedItem = order.find(item => item.name === grabbed);
  const destination = new List();
  destination.type = accepts ? Item : class Other {};
  const target = { pz_object: order.find(item => item.name === targetName), offsetHeight: 24,
    parentElement: { pz_object: order, insertBefore() {} }, nextElementSibling: { pz_object: destination } };
  const prototype = {
    itemDrag() {},
    itemDragUpdate() { this.operation = operation; this.indicatorEl.style.height = "3px"; },
    itemDragEnd() { return this.operation; },
  };
  const PZ = { objectList: List, objectSingleton: Singleton, ui: { edit: { prototype } } };
  vm.runInNewContext(source, { PZ });
  const drag = { item: { pz_object: grabbedItem }, target, indicatorEl: { style: {} } };
  return { prototype, drag, destination, PZ };
}

for (const [names, grabbed, target, operation, expected] of [
  [["A", "G"], "A", "G", 1, 3],
  [["G", "A"], "A", "G", 2, 3],
  [["A", "S", "G"], "A", "G", 1, 1],
  [["G", "S", "A"], "A", "G", 2, 2],
  [["A", "G"], "A", "G", 2, 2],
  [["G", "A"], "A", "G", 1, 1],
  // CM3 moves only the grabbed row, so another selected row in between makes this a real reorder.
  [["A", "B", "G"], "A", "G", 1, 1],
  [["A", "B", "G"], "B", "G", 1, 3],
]) test(`grabbed ${grabbed} in ${names}, operation ${operation} becomes ${expected}`, () => {
  const { prototype, drag } = setup(names, grabbed, target, operation);
  prototype.itemDragUpdate.call(drag);
  assert.equal(drag.operation, expected);
  assert.equal(drag.indicatorEl.style.height, expected === 3 ? "24px" : "3px");
  assert.equal(prototype.itemDragEnd.call(drag, {}), expected);
});

test("incompatible types, occupied singletons and copy gestures retain the native operation", () => {
  for (const mode of ["type", "singleton", "copy"]) {
    const { prototype, drag, destination, PZ } = setup(["A", "G"], "A", "G", 1, mode !== "type");
    if (mode === "singleton") {
      Object.setPrototypeOf(destination, PZ.objectSingleton.prototype);
      destination.push({});
    }
    if (mode === "copy") drag.zoidiumCopy = true;
    prototype.itemDragUpdate.call(drag);
    assert.equal(drag.operation, 1, mode);
  }
});

test("an empty singleton accepts the row", () => {
  const { prototype, drag, destination, PZ } = setup(["A", "G"], "A", "G", 1);
  Object.setPrototypeOf(destination, PZ.objectSingleton.prototype);
  prototype.itemDragUpdate.call(drag);
  assert.equal(drag.operation, 3);
});

test("a row from another list keeps the native operation", () => {
  const { prototype, drag } = setup(["A", "G"], "A", "G", 1);
  drag.item.pz_object = {};
  prototype.itemDragUpdate.call(drag);
  assert.equal(drag.operation, 1);
});

test("Alt pressed at release keeps the inside operation that was shown", () => {
  const { prototype, drag } = setup(["A", "G"], "A", "G", 1);
  prototype.itemDragUpdate.call(drag);
  assert.equal(prototype.itemDragEnd.call(drag, { altKey: true }), 3);
});

test("installation is idempotent", () => {
  const { prototype, PZ } = setup(["A", "G"], "A", "G");
  const wrapped = prototype.itemDragUpdate;
  vm.runInNewContext(source, { PZ });
  assert.equal(prototype.itemDragUpdate, wrapped);
});

test("the native after indicator between the row and child list does not hide the destination", () => {
  const { prototype, drag } = setup(["G", "A"], "A", "G", 2);
  drag.indicatorEl.nextElementSibling = drag.target.nextElementSibling;
  drag.target.nextElementSibling = drag.indicatorEl;
  prototype.itemDragUpdate.call(drag);
  assert.equal(drag.operation, 3);
});

test("Alt-copy counts the original row when placing a sibling copy", () => {
  class Item {}
  class List extends Array {}
  const order = List.from(["A", "B", "C"], name => Object.assign(new Item(), { name }));
  const parent = { pz_object: order, children: [], insertBefore() {} };
  parent.children = order.map(item => ({ tagName: "LI", pz_object: item, parentElement: parent }));
  let command = null;
  const prototype = {
    itemDrag() {},
    itemDragUpdate() {},
    itemDragEnd() {
      const siblings = Array.prototype.filter.call(parent.children,
        row => "LI" === row.tagName && row !== this.item);
      const newIdx = siblings.indexOf(this.target) + (2 === this.operation ? 1 : 0);
      this.ctx.createObject({ newIdx });
    },
  };
  const PZ = { objectList: List, objectSingleton: class extends List {}, ui: { edit: { prototype } } };
  vm.runInNewContext(source, { PZ });
  const drag = {
    item: parent.children[0],
    target: parent.children[2],
    operation: 2,
    ctx: { createObject(params) { command = params; } },
  };
  prototype.itemDragEnd.call(drag, { altKey: true });
  assert.equal(command.newIdx, 3, "the copy follows C after the original A");
});
