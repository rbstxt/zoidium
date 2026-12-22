"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../plugins/core/property-groups-drag.js"), "utf8");
function fixture() {
  const timers = [];
  const prototype = { itemDragStart() {}, itemDragUpdate() {}, itemDragEnd() {} };
  const api = { move: () => false, duplicate: () => false, locked: () => false, nativeLocked: () => false,
    propertyLocked: () => false, isList: () => true, name: () => "" };
  const window = { PZ: { zoidium: { propertyGroups: api }, ui: { edit: { prototype } } },
    setTimeout(callback) { timers.push(callback); return timers.length; } };
  vm.runInNewContext(source, { window });
  const listeners = new Set();
  const heading = { zpg: { list: [], name: "Look" },
    addEventListener(type, callback, options) { if (type === "click") listeners.add({ callback, options }); },
    removeEventListener(type, callback) { for (const entry of listeners) if (entry.callback === callback) listeners.delete(entry); } };
  function click() {
    let prevented = false;
    const event = { preventDefault() { prevented = true; }, stopImmediatePropagation() {} };
    for (const entry of Array.from(listeners)) {
      entry.callback(event);
      if (entry.options?.once) listeners.delete(entry);
    }
    return prevented;
  }
  const drag = { item: heading, moved: true, zpgHandled: true, zpgDrop: null, indicatorEl: { remove() {} },
    ctx: { selectItems() {}, editor: {} } };
  return { prototype, drag, timers, click };
}
test("a dragged group heading swallows the click from its own release only", () => {
  const { prototype, drag, timers, click } = fixture();
  prototype.itemDragEnd.call(drag, { type: "mouseup" });
  // The browser sends a release over the heading as a click in the same event.
  assert.equal(click(), true, "the release does not toggle the group");
  for (const run of timers.splice(0)) run();
  assert.equal(click(), false, "the next click on the heading works");
});
test("a heading released elsewhere keeps its next click", () => {
  const { prototype, drag, timers, click } = fixture();
  // Dropped where the order does not change: the heading stays in place and
  // the release, away from the heading, sends it no click.
  prototype.itemDragEnd.call(drag, { type: "mouseup" });
  for (const run of timers.splice(0)) run();
  assert.equal(click(), false, "the toggle or Settings click is not swallowed");
});

test("Escape cancels a native tree drag without committing the drop", () => {
  let nativeEnds = 0, removed = 0, selected = 0;
  const prototype = { itemDragStart() {}, itemDragUpdate() {}, itemDragEnd() { nativeEnds += 1; } };
  const api = { move: () => false, duplicate: () => false, locked: () => false, nativeLocked: () => false,
    propertyLocked: () => false, isList: () => false, name: () => "" };
  const window = { PZ: { zoidium: { propertyGroups: api }, ui: { edit: { prototype } } } };
  vm.runInNewContext(source, { window });
  const drag = {
    item: { pz_object: {} },
    operation: 2,
    indicatorEl: { remove() { removed += 1; } },
    ctx: { columnAdjust: { style: { pointerEvents: "none" } }, selectItems() { selected += 1; } },
  };
  prototype.itemDragEnd.call(drag, { type: "keydown", key: "Escape" });
  assert.equal(nativeEnds, 0);
  assert.equal(drag.operation, 0);
  assert.equal(removed, 1);
  assert.equal(selected, 1);
  assert.equal(drag.ctx.columnAdjust.style.pointerEvents, "");
});
