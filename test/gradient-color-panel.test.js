"use strict";

// The gradient editor's color panel: typed channel values.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { FakeElement } = require("./fake-dom.js");
const { loadSharedTables } = require("./shared-test-apis.js");

function setup() {
  const doc = { activeElement: null };
  class Element extends FakeElement {
    constructor(tag) { super(tag); this.ownerDocument = doc; }
    append(...nodes) { nodes.forEach((child) => this.appendChild(child)); }
  }
  const win = { ZoidiumGradientModel: require("../zoidium/gradient-model.js"), ZoidiumSharedColor: loadSharedTables().color };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../zoidium/gradient-color-panel.js"), "utf8"), { window: win });
  const changes = [];
  const node = (tag, className) => { const el = new Element(tag); if (className) el.className = className; return el; };
  const panel = win.ZoidiumGradientColorPanel.create({
    doc, node, gesture() {}, change: (color) => changes.push(color.slice()),
    run: (fn) => fn(), start: () => true, finish() {},
  });
  panel.update([0.2, 0.4, 0.6, 1]);
  const inputs = panel.element.querySelectorAll(".pz-inputbox").filter((input) => input.type === "number");
  return { panel, inputs, changes };
}

test("clearing an R, G or B field keeps the channel instead of setting it to 0", () => {
  const { inputs, changes } = setup();
  assert.equal(inputs.length, 3);
  for (const text of ["", "  ", "abc"]) {
    inputs[1].value = text;
    inputs[1].onchange();
    assert.deepEqual(changes, [], `"${text}" changes nothing`);
    assert.equal(Number(inputs[1].value), 102, "the field shows the current value again");
  }
  inputs[1].value = "51";
  inputs[1].onchange();
  assert.equal(changes.length, 1);
  assert.equal(changes[0][1], 0.2);
  inputs[0].value = "0";
  inputs[0].onchange();
  assert.equal(changes[1][0], 0, "an explicit 0 still applies");
});
