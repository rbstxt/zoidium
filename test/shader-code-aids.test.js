"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { completions, symbols, wordAt } = require("../plugins/shader-plus/code-assist.js");
const { toggleComments, bracketEdit, enterEdit, createUndo } = require("../plugins/shader-plus/code-edit.js");
const { FakeElement } = require("./fake-dom.js");
const { installAids } = require("../plugins/shader-plus/code-aids.js");
test("code editor and find panel leave composing keys to the IME", () => {
  const input = new FakeElement("textarea"), body = new FakeElement("div"), pane = new FakeElement("div"), toolbar = new FakeElement("div");
  input.value = "abc"; input.selectionStart = input.selectionEnd = 3;
  input.setSelectionRange = (start, end) => { input.selectionStart = start; input.selectionEnd = end; };
  body.appendChild(toolbar);
  function node(tag, cls, text, parent = body) { const el = new FakeElement(tag); el.className = cls; el.textContent = text; parent.appendChild(el); return el; }
  const aids = installAids({ input, pane, body, toolbar, node, global: {}, entries: () => [], changed() {} });
  assert.equal(aids.key({ key: "f", ctrlKey: true }), true);
  const find = body.querySelector(".zsp-code-find");
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    assert.equal(aids.key({ key: "Enter", ...composition }), false);
    assert.equal(input.value, "abc");
    find.onkeydown({ key: "Escape", ...composition, preventDefault() {}, stopPropagation() {} });
    assert.equal(find.hidden, false);
  }
  aids.dispose();
});
test("completion ranks exact-case property prefixes before reference, builtins and local identifiers", () => {
  const entries = [{ name: "MixAmount", property: true }, { name: "mixHelper" }, { name: "mixColor", property: true }];
  assert.deepEqual(completions("float mixed;\nmi", 15, entries).map(e => e.name), ["mixColor", "mixHelper", "min", "mix", "mixed", "MixAmount"]);
});
test("reference helpers, GLSL and local identifiers complete without duplicates", () => {
  assert.ok(completions("zGra", 4, symbols(null)).some(e => e.name === "zGradient"));
  assert.deepEqual(completions("float myLocal; myL", 18, []).map(e => e.name), ["myLocal"]);
  assert.equal(completions("// zGra", 7, []).length, 0);
  assert.equal(new Set(completions("zC", 2, symbols(null)).map(e=>e.name)).size, completions("zC", 2, symbols(null)).length);
  assert.deepEqual(wordAt("zGradient(x)", 3), { start: 0, end: 9, word: "zGradient" });
});
test("comment toggle handles indentation, blank lines and selection ending on newline", () => {
  const source = "  a\n\n  b\nc";
  const commented = toggleComments(source, 0, 9);
  assert.equal(commented.text, "  // a\n\n  // b\nc");
  assert.equal(toggleComments(commented.text, commented.start, commented.end).text, source);
  assert.equal(toggleComments("a\nb", 0, 2).text, "// a\nb");
  assert.equal(toggleComments("  // a", 4, 4).text, "  a");
});
test("brackets wrap selections, skip closers, remove empty pairs and ignore comments", () => {
  assert.deepEqual(bracketEdit("abc", 0, 3, "("), { text: "(abc)", start: 1, end: 4 });
  assert.deepEqual(bracketEdit("()", 1, 1, ")"), { text: "()", start: 2, end: 2 });
  assert.deepEqual(bracketEdit("[]", 1, 1, "Backspace"), { text: "", start: 0, end: 0 });
  assert.equal(bracketEdit("// test", 7, 7, "("), null);
  assert.equal(bracketEdit("abc", 3, 3, "Backspace"), null);
});
test("Enter indents blocks and separates paired braces", () => {
  assert.deepEqual(enterEdit("  if (x) {}", 10, 10), { text: "  if (x) {\n    \n  }", start: 15, end: 15 });
  assert.deepEqual(enterEdit("  foo();", 8, 8), { text: "  foo();\n  ", start: 11, end: 11 });
});
test("editor undo is isolated, tracks selections, supports redo and resets on external change", () => {
  const h = createUndo({ text: "", start: 0, end: 0 });
  h.record({ text: "a", start: 1, end: 1 }); h.before({ start: 0, end: 1 }); h.record({ text: "b", start: 1, end: 1 });
  assert.deepEqual(h.undo(), { text: "a", start: 0, end: 1 }); assert.equal(h.redo().text, "b");
  h.reset({ text: "applied", start: 0, end: 0 }); assert.equal(h.undo(), null);
});
test("find buttons select in the focused code area", () => {
  const input = new FakeElement("textarea"), body = new FakeElement("div"), pane = new FakeElement("div"), toolbar = new FakeElement("div");
  input.value = "x a x b x"; input.selectionStart = input.selectionEnd = 0;
  // As in a browser: a click focuses the button, and a selection set on an
  // unfocused textarea during that click does not last.
  let focused = false;
  input.focus = () => { focused = true; };
  input.setSelectionRange = (start, end) => { if (focused) { input.selectionStart = start; input.selectionEnd = end; } };
  input.dispatchEvent = () => {};
  body.appendChild(toolbar);
  function node(tag, cls, text, parent = body) { const el = new FakeElement(tag); el.className = cls; el.textContent = text; parent.appendChild(el); return el; }
  const global = { Event: class { constructor(type) { this.type = type; } } };
  const aids = installAids({ input, pane, body, toolbar, node, global, entries: () => [], changed() {} });
  const find = body.querySelector(".zsp-code-find");
  find.children.find(child => child.getAttribute?.("aria-label") === "Find text").value = "x";
  find.children.find(child => child.getAttribute?.("aria-label") === "Replace text").value = "y";
  const click = label => { focused = false; find.children.find(child => child.textContent === label).onclick(); return input.selectionStart; };
  assert.deepEqual([click("Next"), click("Next"), click("Next"), click("Next")], [0, 4, 8, 0]);
  assert.deepEqual([click("Previous"), click("Previous")], [8, 4]);
  input.selectionStart = input.selectionEnd = 5;
  assert.equal(click("Replace"), 8, "the first click selects the next match");
  click("Replace");
  assert.equal(input.value, "x a x b y");
  aids.dispose();
});
test("find Previous from the first match wraps to the last one", () => {
  const input = new FakeElement("textarea"), body = new FakeElement("div"), pane = new FakeElement("div"), toolbar = new FakeElement("div");
  input.value = "x a x"; input.selectionStart = input.selectionEnd = 0;
  input.setSelectionRange = (start, end) => { input.selectionStart = start; input.selectionEnd = end; };
  input.dispatchEvent = () => {};
  body.appendChild(toolbar);
  function node(tag, cls, text, parent = body) { const el = new FakeElement(tag); el.className = cls; el.textContent = text; parent.appendChild(el); return el; }
  const global = { Event: class { constructor(type) { this.type = type; } } };
  const aids = installAids({ input, pane, body, toolbar, node, global, entries: () => [], changed() {} });
  const find = body.querySelector(".zsp-code-find");
  const button = label => find.children.find(child => child.textContent === label);
  find.children.find(child => child.placeholder === "Find" || child.getAttribute?.("aria-label") === "Find text").value = "x";
  input.setSelectionRange(4, 5);
  button("Previous").onclick();
  assert.deepEqual([input.selectionStart, input.selectionEnd], [0, 1]);
  button("Previous").onclick();
  assert.deepEqual([input.selectionStart, input.selectionEnd], [4, 5], "the search wraps instead of staying on the first match");
  aids.dispose();
});
