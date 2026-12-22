"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { makeDocument } = require("./fake-dom.js");

function setup() {
  const document = makeDocument(), field = document.createElement("input");
  field.ownerDocument = document;
  document.defaultView = {
    getComputedStyle: element => ({ color: { red: "rgb(255, 0, 0)", transparent: "rgba(0, 0, 0, 0)" }[element.style.color] }),
  };
  class ColorPicker {
    constructor() {
      this.el = { ownerDocument: document };
      this.alpha = true;
      this.value = this.initialValue = [1, 1, 1, 1];
    }
    open() {
      this.picker = { querySelector: () => field, pz_update: value => { field.value = this.colorToStyle(value); } };
    }
    close(cancel) { if (cancel) this.value = this.initialValue; this.picker = null; }
    colorToStyle(value) { return String(value); }
    styleToColor(css) { return css.startsWith("rgba") ? [0, 0, 0, 1] : [1, 0, 0, 1]; }
    setValue(value) { this.value = value; }
  }
  const window = { document, PZ: { ui: { colorPicker: ColorPicker } } };
  vm.runInNewContext(fs.readFileSync("zoidium/ui-kit-popup-controls.js", "utf8"), { window });
  const picker = new ColorPicker();
  picker.open();
  return { picker, field };
}

test("the color field resolves CSS names and keeps transparent alpha", () => {
  const { picker, field } = setup();
  field.value = "red";
  field.onblur();
  assert.deepEqual(picker.value, [1, 0, 0, 1]);
  field.value = "transparent";
  field.onblur();
  assert.deepEqual(picker.value, [0, 0, 0, 0]);
});

test("Escape in the color field cancels the whole edit", () => {
  const { picker, field } = setup();
  field.value = "red";
  field.onblur();
  field.value = "transparent";
  field.dispatch("keydown", { key: "Escape" });
  assert.equal(picker.picker, null);
  assert.equal(field.onblur, null);
  assert.deepEqual(picker.value, [1, 1, 1, 1]);
});
