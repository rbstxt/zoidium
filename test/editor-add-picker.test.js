"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { makeDocument } = require("./fake-dom.js");

function setup() {
  const document = makeDocument(), opener = document.createElement("button");
  document.defaultView = { MouseEvent: class { constructor(type, options) { Object.assign(this, { type }, options); } } };
  opener.focus = () => { document.activeElement = opener; };
  const results = ["span", "li", "span", "span", "li", "span"].map(tag => document.createElement(tag));
  let chosen;
  class Edit {
    emptyMessage = { nextElementSibling: null };
    generateAdd() {
      const picker = document.createElement("div"), cancel = document.createElement("button");
      const filter = document.createElement("input"), list = document.createElement("ul");
      picker.ownerDocument = document;
      for (const child of [cancel, filter, list]) picker.appendChild(child);
      list.replaceChildren(...results);
      for (const row of results.filter(el => el.tagName === "LI")) {
        row.scrollIntoView = () => {};
        row.dispatchEvent = event => { chosen = [row, event.ctrlKey]; };
      }
      filter.onkeyup = () => list.replaceChildren(...(filter.value ? [] : results));
      cancel.onclick = () => {
        this.emptyMessage.nextElementSibling = null;
        document.activeElement = document.body;
      };
      cancel.click = () => cancel.onclick();
      document.activeElement = filter;
      this.emptyMessage.nextElementSibling = picker;
      return { picker, filter, cancel };
    }
  }
  vm.runInNewContext(fs.readFileSync("plugins/core/editor-add-picker.js", "utf8"), { window: { PZ: { ui: { edit: Edit } } } });
  const edit = new Edit(), { picker, filter, cancel } = edit.generateAdd({}, { currentTarget: opener });
  const key = (name, options) => ({ key: name, preventDefault() {}, stopPropagation() {}, ...options });
  return { edit, picker, filter, cancel, results, opener, document, key, get chosen() { return chosen; } };
}

test("an input-only search explains empty results and keeps arrow and Enter safe", () => {
  const { picker, filter, key } = setup();
  filter.value = "zzzzz";
  filter.oninput();
  assert.equal(picker.querySelector(".zoidium-add-picker-status").textContent, "No matches");
  for (const name of ["ArrowUp", "ArrowDown", "Enter"]) assert.doesNotThrow(() => filter.onkeydown(key(name)));
  filter.value = "";
  filter.oninput();
  assert.equal(picker.querySelector(".zoidium-add-picker-status").textContent, "");
});

test("arrows skip consecutive headings and Escape restores the button", () => {
  const f = setup();
  f.filter.onkeydown(f.key("ArrowDown"));
  assert.equal(f.results[1].classList.contains("active"), true);
  f.filter.onkeydown(f.key("ArrowDown"));
  f.filter.onkeydown(f.key("Enter", { ctrlKey: true }));
  assert.deepEqual(f.chosen, [f.results[4], true]);
  f.picker.dispatch("keydown", f.key("Escape"));
  assert.equal(f.edit.emptyMessage.nextElementSibling, null);
  assert.equal(f.document.activeElement, f.opener);
});
