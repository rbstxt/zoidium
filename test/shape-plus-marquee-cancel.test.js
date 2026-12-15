"use strict";
// Escape during an item marquee restores the item selection the press
// cleared (or a Shift marquee added to), the same way it restores anchors.
const test = require("node:test"),
  assert = require("node:assert/strict");
const { createPointer } = require("../plugins/shape-plus/editor-pointer.js");
class Target extends EventTarget {
  setPointerCapture() {}
  hasPointerCapture() { return false; }
  releasePointerCapture() {}
  focus() {}
  getBoundingClientRect() { return { left: 0, top: 0 }; }
  fire(type, extra = {}) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId: 1, button: 0, isPrimary: true, clientX: 0, clientY: 0, buttons: 1, ...extra });
    this.dispatchEvent(event);
  }
}
function harness() {
  const owner = new Target(), canvas = new Target();
  canvas.ownerDocument = { defaultView: owner };
  canvas.style = {};
  const item = id => ({ id, kind: "rectangle", evaluate: () => ({ properties: {} }) });
  const layer = { contents: ["a", "b", "c"].map(item) };
  const s = {
    layer, tool: "select", editor: { playback: { speed: 1 } },
    selection: new Set(), treeSelection: new Set(["a", "b"]), activeId: "b",
    valid: () => true, localFrame: () => 0, refresh() {}, message() {},
    gesture: { active: false, begin: () => true, finish() {} },
    active: () => layer.contents.find(entry => entry.id === s.activeId),
    canvasApi: {
      scoped: work => work(), hit: () => null, itemAt: () => null, active: () => null,
      // Only "c" lies under the marquee drawn below.
      outlines: id => id === "c" ? [id] : [],
      cssPoints: () => [{ point: [50, 50] }],
      cursorFor: () => ({ css: "default" }),
    },
  };
  const pointer = createPointer(s, canvas);
  return { s, canvas, pointer };
}
for (const shiftKey of [false, true])
  test(`Escape restores the item selection after a ${shiftKey ? "Shift " : ""}marquee`, () => {
    const { s, canvas, pointer } = harness();
    canvas.fire("pointerdown", { clientX: 10, clientY: 10, shiftKey });
    canvas.fire("pointermove", { clientX: 90, clientY: 90, shiftKey });
    assert.deepEqual([...s.treeSelection], shiftKey ? ["a", "b", "c"] : ["c"]);
    pointer.cancel();
    assert.deepEqual([...s.treeSelection], ["a", "b"]);
    assert.equal(s.activeId, "b");
    pointer.dispose();
  });
test("releasing a marquee keeps what it picked", () => {
  const { s, canvas, pointer } = harness();
  canvas.fire("pointerdown", { clientX: 10, clientY: 10 });
  canvas.fire("pointermove", { clientX: 90, clientY: 90 });
  canvas.fire("pointerup", { clientX: 90, clientY: 90 });
  assert.deepEqual([...s.treeSelection], ["c"]);
  assert.equal(s.activeId, "c");
  pointer.dispose();
});
