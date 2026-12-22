"use strict";

// Shared confirm dialog: built on openWindow and the shared footer buttons.
// Exercises confirm/cancel/Escape/close paths, danger focus, Enter handling
// and the Promise + callback contract through a fake DOM.

const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");

const { kitScripts, readScript } = require("./uikit-files");

class FakeClassList {
  constructor() {
    this.names = new Set();
  }
  add(...names) {
    for (const name of names) this.names.add(name);
  }
  remove(...names) {
    for (const name of names) this.names.delete(name);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this.names.has(name)) this.names.delete(name);
      else this.names.add(name);
    } else if (force) this.names.add(name);
    else this.names.delete(name);
  }
  contains(name) {
    return this.names.has(name);
  }
}

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag || "div").toUpperCase();
    this.children = [];
    this._className = "";
    this.classList = new FakeClassList();
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.parent = null;
    this.textContent = "";
    this.title = "";
    this.hidden = false;
    this.tabIndex = -1;
    this.type = "";
    this.disabled = false;
    this.focused = false;
    this.removed = false;
    this.isConnected = true;
  }
  get className() {
    return this._className;
  }
  set className(value) {
    this._className = String(value || "");
    for (const name of this._className.split(/\s+/)) {
      if (name) this.classList.add(name);
    }
  }
  setAttribute(key, value) {
    this.attributes[key] = String(value);
  }
  getAttribute(key) {
    return this.attributes[key];
  }
  appendChild(child) {
    this.children.push(child);
    child.parent = this;
    return child;
  }
  insertBefore(child, before) {
    const index = this.children.indexOf(before);
    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);
    child.parent = this;
    return child;
  }
  remove() {
    this.removed = true;
    if (this.parent) {
      this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = null;
    }
  }
  addEventListener(type, listener) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(listener);
  }
  removeEventListener(type, listener) {
    this.listeners[type] = (this.listeners[type] || []).filter((held) => held !== listener);
  }
  fire(type, event) {
    for (const listener of (this.listeners[type] || []).slice()) {
      listener.call(this, event || {});
    }
  }
  click() {
    this.fire("click", { preventDefault() {}, stopPropagation() {} });
  }
  focus() {
    this.focused = true;
  }
  blur() {}
  contains(target) {
    if (target === this) return true;
    return this.children.some((child) => child === target || (child.contains && child.contains(target)));
  }
  closest() {
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children || []) {
        if (selector === "button" && child.tagName === "BUTTON") found.push(child);
        if (selector === "p" && child.tagName === "P") found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function loadKit() {
  const document = {
    body: new FakeElement("body"),
    activeElement: null,
    head: new FakeElement("head"),
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (ns, tag) => new FakeElement(tag),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
  };
  const context = {
    document,
    console,
    innerWidth: 1280,
    innerHeight: 800,
    requestAnimationFrame(callback) { queueMicrotask(callback); },
    addEventListener() {},
    removeEventListener() {},
  };
  context.window = context;
  vm.createContext(context);
  for (const file of kitScripts()) vm.runInContext(readScript(file), context, { filename: file });
  return { api: context.ZoidiumUI, document, context };
}

function confirmWindow(document) {
  const layer = document.body.children[document.body.children.length - 1];
  const wins = (layer ? layer.children : []).filter(
    (child) => String(child.className).split(" ")[0] === "zoidium-window"
  );
  assert.equal(wins.length, 1, "expected one confirm window");
  return wins[0];
}

function footerButtons(win) {
  return win.querySelectorAll("button").filter((button) => button.textContent !== "");
}

test("ZoidiumUI.confirm is exposed and frozen", () => {
  const { api } = loadKit();
  assert.equal(typeof api.confirm, "function");
  assert.ok(Object.isFrozen(api));
});

test("confirm button resolves true and calls onConfirm", async () => {
  const { api, document } = loadKit();
  const calls = [];
  const promise = api.confirm({
    title: "Delete composition",
    message: 'Delete composition "Intro"?',
    confirmLabel: "Delete",
    cancelLabel: "Cancel",
    danger: true,
    onConfirm: () => calls.push("confirm"),
    onCancel: () => calls.push("cancel"),
  });
  assert.ok(promise && typeof promise.then === "function", "confirm returns a promise");
  const win = confirmWindow(document);
  const message = win.querySelectorAll("p")[0];
  assert.ok(message, "expected a message paragraph");
  assert.ok(message.classList.contains("zoidium-confirm-message"));
  assert.equal(message.textContent, 'Delete composition "Intro"?');
  const buttons = footerButtons(win);
  assert.deepEqual(buttons.map((button) => button.textContent), ["Cancel", "Delete"]);
  assert.ok(buttons[1].classList.contains("danger"), "danger confirm carries the danger variant");
  assert.equal(buttons[0].focused, true, "danger focuses the safe button");
  assert.equal(buttons[1].focused, false);
  buttons[1].click();
  assert.equal(await promise, true);
  assert.deepEqual(calls, ["confirm"]);
  assert.equal(win.removed, true);
});

test("cancel button resolves false and calls onCancel", async () => {
  const { api, document } = loadKit();
  const calls = [];
  const promise = api.confirm({
    title: "Save anyway?",
    message: "Save anyway?",
    confirmLabel: "Save anyway",
    onConfirm: () => calls.push("confirm"),
    onCancel: () => calls.push("cancel"),
  });
  const win = confirmWindow(document);
  const buttons = footerButtons(win);
  assert.ok(buttons[1].classList.contains("primary"), "plain confirm uses the primary variant");
  assert.equal(buttons[1].focused, true, "plain confirm focuses the confirm button");
  buttons[0].click();
  assert.equal(await promise, false);
  assert.deepEqual(calls, ["cancel"]);
});

test("closing the window resolves false", async () => {
  const { api, document } = loadKit();
  const promise = api.confirm({ message: "Delete this restore point?" });
  const win = confirmWindow(document);
  const registered = api.getWindow(win.dataset.windowId);
  assert.ok(registered, "confirm window is registered");
  registered.close();
  assert.equal(await promise, false);
});

test("Escape resolves false", async () => {
  const { api, document } = loadKit();
  const promise = api.confirm({ message: "Delete all restore points?" });
  const win = confirmWindow(document);
  win.fire("keydown", { key: "Escape", defaultPrevented: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(await promise, false);
  assert.equal(win.removed, true);
});

test("Tab and Shift+Tab wrap inside an open confirmation", async () => {
  const { api, document } = loadKit();
  const answer = api.confirm({ message: "Delete all restore points?", danger: true });
  const win = confirmWindow(document);
  const buttons = win.querySelectorAll("button");
  const [first, last] = [buttons[0], buttons.at(-1)];
  for (const [target, shiftKey, next] of [[last, false, first], [first, true, last]]) {
    let prevented = false;
    win.fire("keydown", { key: "Tab", target, shiftKey, stopPropagation() {}, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(next.focused, true);
  }
  win.fire("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(await answer, false);
});

test("composition keys do not resolve or close a confirm dialog", async () => {
  const { api, document } = loadKit();
  const promise = api.confirm({ message: "Continue?" });
  const win = confirmWindow(document);
  const message = win.querySelectorAll("p")[0];
  for (const key of ["Enter", "Escape"]) {
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      win.fire("keydown", { key, target: message, ...composition, preventDefault() {}, stopPropagation() {} });
      assert.equal(win.removed, false, `${key} must leave the dialog open`);
    }
  }
  footerButtons(win)[0].click();
  assert.equal(await promise, false);
});

test("window command forwarding ignores composition and selects", async () => {
  const { api, document, context } = loadKit();
  let calls = 0;
  context.CM = { keydown() { calls++; } };
  const promise = api.confirm({ message: "Continue?" });
  const win = confirmWindow(document);
  const target = { closest: selector => selector.includes("select") ? {} : null };
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { target }]) {
    win.fire("keydown", { key: "z", metaKey: true, target: { closest: () => null }, ...extra, preventDefault() {}, stopPropagation() {} });
    assert.equal(calls, 0);
  }
  footerButtons(win)[0].click();
  assert.equal(await promise, false);
});

test("window stops composing editor commands but passes ordinary Ctrl commands", async () => {
  const { api, document } = loadKit();
  const promise = api.confirm({ message: "Continue?" });
  const win = confirmWindow(document);
  for (const key of ["z", "y", "s"]) {
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      let stopped = 0;
      win.fire("keydown", { key, ctrlKey: true, target: { closest: () => null }, ...composition,
        preventDefault() {}, stopPropagation() { stopped++; } });
      assert.equal(stopped, 1);
    }
    let stopped = 0;
    win.fire("keydown", { key, ctrlKey: true, target: { closest: () => null },
      preventDefault() {}, stopPropagation() { stopped++; } });
    assert.equal(stopped, 0);
  }
  footerButtons(win)[0].click();
  await promise;
});

test("Enter confirms from the message body", async () => {
  const { api, document } = loadKit();
  const promise = api.confirm({ message: "Enable this plugin?" });
  const win = confirmWindow(document);
  const message = win.querySelectorAll("p")[0];
  win.fire("keydown", { key: "Enter", defaultPrevented: false, target: message, preventDefault() {}, stopPropagation() {} });
  assert.equal(await promise, true);
});

test("Enter on the focused cancel button leaves the choice to the button", async () => {
  const { api, document } = loadKit();
  const promise = api.confirm({ message: "Delete everything?", danger: true });
  const win = confirmWindow(document);
  const buttons = footerButtons(win);
  const cancel = buttons[0];
  // The keydown bubbles from the focused cancel button; the shared handler
  // leaves it to the button's own click, which cancels.
  win.fire("keydown", { key: "Enter", defaultPrevented: false, target: cancel, preventDefault() {}, stopPropagation() {} });
  cancel.click();
  assert.equal(await promise, false);
});

test("choose offers one button per choice and resolves the chosen id", async () => {
  const { api, document } = loadKit();
  const promise = api.choose({
    title: "Saving a restore point is taking longer than usual.",
    message: "Pick one.",
    choices: [
      { id: "cancel", label: "Cancel" },
      { id: "skip", label: "Continue without backup" },
      { id: "keep-waiting", label: "Keep waiting", primary: true },
    ],
  });
  const win = confirmWindow(document);
  const buttons = footerButtons(win);
  assert.deepEqual(buttons.map((button) => button.textContent), [
    "Cancel",
    "Continue without backup",
    "Keep waiting",
  ]);
  assert.ok(buttons[2].classList.contains("primary"), "the primary choice is styled");
  buttons[1].click();
  assert.equal(await promise, "skip");
  assert.equal(win.removed, true);
});

test("closing a choice dialog resolves null", async () => {
  const { api, document } = loadKit();
  const promise = api.choose({
    message: "Pick one.",
    choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
  });
  const win = confirmWindow(document);
  api.getWindow(win.dataset.windowId).close();
  assert.equal(await promise, null);
});

test("an aborted choice signal resolves null", async () => {
  const { api } = loadKit();
  const controller = new AbortController();
  const promise = api.choose({
    message: "Pick one.",
    choices: [{ id: "a", label: "A" }],
    signal: controller.signal,
  });
  controller.abort();
  assert.equal(await promise, null);
});

test("confirm removes its abort listener when the dialog settles", async () => {
  const { api, document } = loadKit();
  const listeners = [];
  const signal = {
    aborted: false,
    addEventListener(type, listener) { if (type === "abort") listeners.push(listener); },
    removeEventListener(type, listener) {
      if (type !== "abort") return;
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
  const promise = api.confirm({ message: "Continue?", signal });
  assert.equal(listeners.length, 1);
  footerButtons(confirmWindow(document))[1].click();
  assert.equal(await promise, true);
  assert.equal(listeners.length, 0);
});

test("choose removes its abort listener when a choice is made", async () => {
  const { api, document } = loadKit();
  const listeners = [];
  const signal = {
    aborted: false,
    addEventListener(type, listener) { if (type === "abort") listeners.push(listener); },
    removeEventListener(type, listener) {
      if (type !== "abort") return;
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
  const promise = api.choose({ message: "Pick.", choices: [{ id: "a", label: "A" }], signal });
  assert.equal(listeners.length, 1);
  footerButtons(confirmWindow(document))[0].click();
  assert.equal(await promise, "a");
  assert.equal(listeners.length, 0);
});

test("a throwing confirm callback still closes the dialog and settles the promise", async () => {
  const { api, document } = loadKit();
  const promise = api.confirm({
    message: "Continue?",
    onConfirm() { throw new Error("callback failed"); },
  });
  const win = confirmWindow(document);
  assert.throws(() => footerButtons(win)[1].click(), /callback failed/);
  const outcome = await Promise.race([
    promise,
    new Promise(resolve => setTimeout(() => resolve("pending"), 20)),
  ]);
  assert.equal(outcome, true);
  assert.equal(win.removed, true);
});
