"use strict";
// The Slider row's range bar opens a native edit only when its value moves.
// A press that never moves the thumb fires no input or change event, so an
// edit opened on pointerdown would stay open and freeze the bar's display.
const test = require("node:test"), assert = require("node:assert/strict");
const { FakeElement } = require("./fake-dom");

class Element extends FakeElement {
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
}
const { installPropertyControls } = require("../plugins/shader-plus/property-controls.js");
const { KINDS } = require("../plugins/shader-plus/kinds.js");

function setup(editor = null) {
  const doc = { createElement: tag => { const el = new Element(tag); el.ownerDocument = doc; return el; }, activeElement: null };
  const log = [];
  let stored = 0.25;
  const property = {
    definition: KINDS.slider.create(),
    get: () => stored,
    set: value => { stored = value; log.push("set " + value); },
  };
  const C = {
    generateInput() { const box = doc.createElement("div"); box.pz_update = () => {}; return box; },
    editStart() { log.push("start"); this.parentElement.pz_frame = 0; },
    editFinish(_p, discard) { log.push(discard ? "discard" : "finish"); },
  };
  const PZ = { ui: { controls: C }, property: { type: { NUMBER: 0, VECTOR4: 3 } } };
  const created = new Map();
  installPropertyControls({ PZ, doc, register: (id, type, create) => created.set(id, create), editor: () => editor });
  const box = created.get("shader-plus/slider")(property);
  const range = box.children.find(child => child.classList.contains("zsp-range"));
  return { box, range, log, setStored: value => { stored = value; } };
}

test("a press on the Slider bar that never moves the thumb opens no edit", () => {
  const { box, range, log, setStored } = setup();
  range.dispatch("pointerdown", { stopPropagation() {} });
  assert.deepEqual(log, [], "a press alone changes nothing, so no edit is open");
  // An undo or keyframe change elsewhere must still move the bar.
  setStored(0.75);
  box.pz_update(0);
  assert.equal(Number(range.value), 0.75);
});

test("moving the Slider bar opens one edit and closes it on change", () => {
  const { range, log } = setup();
  range.dispatch("pointerdown", { stopPropagation() {} });
  range.value = "0.4"; range.dispatch("input", {});
  range.value = "0.6"; range.dispatch("input", {});
  range.dispatch("change", {});
  assert.deepEqual(log, ["start", "set 0.4", "set 0.6", "finish"]);
});

test("undo, redo and save reach the editor while the Slider bar has the focus", () => {
  const keys = [];
  const { box, range } = setup({ keydown(event) { keys.push(event.key); assert.equal(event.target, box); event.preventDefault(); } });
  const press = event => { let prevented = false; range.dispatch("keydown", { preventDefault() { prevented = true; }, ...event }); return prevented; };
  for (const key of ["z", "y", "s"]) assert.equal(press({ key, ctrlKey: true }), true);
  for (const event of [{ key: "ArrowRight" }, { key: "z" }, { key: "z", ctrlKey: true, altKey: true }, { key: "c", ctrlKey: true }]) assert.equal(press(event), false);
  assert.deepEqual(keys, ["z", "y", "s"]);
});
