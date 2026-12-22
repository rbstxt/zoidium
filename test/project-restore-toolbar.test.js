"use strict";

// The project-name field in the CM3 toolbar, and the restore panel's page
// lifecycle.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");

function readSource(relative) {
  return fs.readFileSync(path.join(projectRoot, relative), "utf8");
}

class FakeClassList {
  constructor(element) {
    this.element = element;
  }

  tokens() {
    return new Set(String(this.element.className || "").split(/\s+/).filter(Boolean));
  }

  add(...names) {
    const values = this.tokens();
    names.forEach((name) => values.add(name));
    this.element.className = Array.from(values).join(" ");
  }

  contains(name) {
    return this.tokens().has(name);
  }
}

function matchToken(element, token) {
  if (token.startsWith("#")) return element.id === token.slice(1);
  if (token.startsWith(".")) return element.classList.contains(token.slice(1));
  return element.tagName === token.toUpperCase();
}

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.children = [];
    this.parent = null;
    this.id = "";
    this.className = "";
    this.classList = new FakeClassList(this);
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.textContent = "";
    this.title = "";
    this.value = "";
    this.type = "";
    this.name = "";
    this.disabled = false;
  }

  get parentElement() {
    return this.parent;
  }

  get firstElementChild() {
    return this.children[0] || null;
  }

  get lastElementChild() {
    return this.children[this.children.length - 1] || null;
  }

  set innerHTML(value) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    if (value) for (const child of parseMarkup(String(value)).children.slice()) this.appendChild(child);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  appendChild(child) {
    if (child.parent) child.remove();
    this.children.push(child);
    child.parent = this;
    return child;
  }

  insertBefore(child, before) {
    if (child.parent) child.remove();
    const index = before ? this.children.indexOf(before) : -1;
    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);
    child.parent = this;
    return child;
  }

  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  addEventListener(type, listener) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(listener);
  }

  insertAdjacentHTML(position, markup) {
    if (position !== "beforeend") throw new Error(`unsupported position: ${position}`);
    const holder = parseMarkup(String(markup));
    for (const child of holder.children.slice()) this.appendChild(child);
  }

  matchesSelector(selector) {
    const tokens = String(selector).split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;
    if (!matchToken(this, tokens[tokens.length - 1])) return false;
    let ancestor = this.parent;
    for (let index = tokens.length - 2; index >= 0; index -= 1) {
      while (ancestor && !matchToken(ancestor, tokens[index])) ancestor = ancestor.parent;
      if (!ancestor) return false;
      ancestor = ancestor.parent;
    }
    return true;
  }

  querySelectorAll(selector) {
    const found = [];
    const visit = (element) => {
      for (const child of element.children) {
        if (child.matchesSelector(selector)) found.push(child);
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

function parseMarkup(markup) {
  const holder = new FakeElement("div");
  const stack = [holder];
  const token = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|[^">])*)>|([^<]+)/g;
  let match;
  while ((match = token.exec(markup)) !== null) {
    if (match[3] !== undefined) {
      const text = match[3].trim();
      if (text) stack[stack.length - 1].textContent += text;
      continue;
    }
    const closing = match[0].startsWith("</");
    const tag = match[1].toLowerCase();
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const element = new FakeElement(tag);
    const classMatch = /class="([^"]*)"/.exec(match[2] || "");
    if (classMatch) {
      classMatch[1].split(/\s+/).filter(Boolean).forEach((name) => element.classList.add(name));
    }
    stack[stack.length - 1].appendChild(element);
    if (!match[0].endsWith("/>")) stack.push(element);
  }
  return holder;
}

function loadToolbarHarness() {
  const created = [];
  const globalListeners = {};
  const documentListeners = {};
  const observers = [];
  const menubarTabs = [];
  const intervals = [];
  const cleared = [];
  const toolbarParent = new FakeElement("div");
  toolbarParent.id = "controls";

  const body = new FakeElement("body");
  body.appendChild(toolbarParent);

  function makeToolbar() {
    const toolbar = new FakeElement("div");
    toolbar.classList.add("toolbarpanel");
    toolbar.appendChild(new FakeElement("button"));
    toolbar.appendChild(new FakeElement("button"));
    return toolbar;
  }

  const toolbar = makeToolbar();
  toolbarParent.appendChild(toolbar);

  const documentObject = {
    body,
    activeElement: null,
    createElement(tag) {
      const element = new FakeElement(tag);
      created.push(element);
      return element;
    },
    querySelector(selector) {
      return body.querySelector(selector);
    },
    querySelectorAll(selector) {
      return body.querySelectorAll(selector);
    },
    addEventListener(type, listener) {
      if (!documentListeners[type]) documentListeners[type] = [];
      documentListeners[type].push(listener);
    },
  };

  const editor = { project: { id: "project-1" }, confirmIfDirty: () => true };
  const projectFiles = {
    displayNameForUi: (name) => (name && String(name).trim()) || "project",
    getProjectName: () => "project",
    setProjectName: (target, value) => String(value || "project"),
    setRawProjectName: () => {},
    getProjectRevision: () => 0,
  };

  const headerLabel = new FakeElement("div");
  headerLabel.classList.add("proplabel");

  const sandbox = {
    crypto: require("node:crypto").webcrypto,
    PZ: { zoidium: { projectFiles } },
    CM: editor,
    document: documentObject,
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    ZoidiumUI: {
      createButton: () => new FakeElement("button"),
      createPageHeader: () => {
        const header = new FakeElement("div");
        header.appendChild(headerLabel);
        return header;
      },
      controls: { note: () => ({ element: new FakeElement("p") }) },
      createMenubarTab: (options) => {
        menubarTabs.push(options);
        return options;
      },
      confirm: async () => true,
    },
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
        observers.push(this);
      }
      observe(target, options) {
        this.target = target;
        this.options = options;
      }
    },
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = (init && init.detail) || {};
      }
    },
    Event: class Event {
      constructor(type, init) {
        this.type = type;
        this.bubbles = Boolean(init && init.bubbles);
      }
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: (callback) => {
      intervals.push(callback);
      return intervals.length;
    },
    clearInterval: (id) => { cleared.push(id); },
    addEventListener: (type, listener) => {
      if (!globalListeners[type]) globalListeners[type] = [];
      globalListeners[type].push(listener);
    },
    dispatchEvent: () => true,
    console,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const relative of [
    "zoidium/project-restore-store.js",
    "zoidium/project-restore-snapshots.js",
    "zoidium/project-restore-toasts.js",
    "zoidium/project-restore-actions.js",
    "zoidium/project-restore.js",
  ]) {
    vm.runInContext(readSource(relative), sandbox, { filename: relative });
  }

  function fireGlobal(type, event) {
    for (const listener of globalListeners[type] || []) listener(event);
  }

  function fieldInput() {
    return documentObject.querySelector(".zoidium-project-name input");
  }

  return {
    sandbox, editor, projectFiles, menubarTabs, observers, globalListeners, intervals, cleared,
    toolbar, documentObject, fireGlobal, fieldInput,
  };
}

test("the project-name field goes before the CM3 file buttons", () => {
  const harness = loadToolbarHarness();
  const [field, actions] = harness.toolbar.children;
  assert.equal(harness.toolbar.children.length, 2);
  assert.equal(field.className, "zoidium-project-name");
  assert.equal(actions.children.length, 2);
  const input = harness.fieldInput();
  assert.equal(input.value, "project");
});

test("a cancelled leave prompt keeps automatic backups running", () => {
  const harness = loadToolbarHarness();
  assert.equal(harness.intervals.length, 1, "expected the backup interval");
  harness.fireGlobal("beforeunload", { preventDefault() {} });
  assert.deepEqual(harness.cleared, []);
});

test("project name Enter does not blur during composition", () => {
  const input = loadToolbarHarness().fieldInput();
  let blurs = 0;
  input.blur = () => { blurs++; };
  const keydown = input.listeners.keydown[0];
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    keydown({ key: "Enter", ...composition, preventDefault() {}, stopPropagation() {} });
    assert.equal(blurs, 0);
  }
  keydown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
  assert.equal(blurs, 1);
});

test("finishing an old name edit cannot rename a newly opened project", () => {
  const h = loadToolbarHarness(), input = h.fieldInput();
  let name = "old";
  h.projectFiles.getProjectName = () => name;
  h.projectFiles.setRawProjectName = (_editor, value) => { name = value; };
  h.projectFiles.setProjectName = (_editor, value) => (name = value.trim() || "project");
  input.listeners.focus[0]();
  input.value = "unfinished"; input.listeners.input[0]();
  h.editor.project = { id: "new" }; name = "new project";
  input.listeners.blur[0]();
  assert.equal(name, "new project");
  assert.equal(input.value, "new project");
});

test("name changes reach the unfocused field of this editor only", () => {
  const harness = loadToolbarHarness();
  const input = harness.fieldInput();
  harness.fireGlobal("zoidium:project-name-changed", {
    detail: { editor: harness.editor, name: "  renamed  " },
  });
  assert.equal(input.value, "renamed");
  assert.equal(input.title, "renamed");

  harness.documentObject.activeElement = input;
  harness.fireGlobal("zoidium:project-name-changed", {
    detail: { editor: harness.editor, name: "while editing" },
  });
  assert.equal(input.value, "renamed", "expected the focused input to keep its text");
  harness.documentObject.activeElement = null;

  harness.fireGlobal("zoidium:project-name-changed", {
    detail: { editor: {}, name: "other editor" },
  });
  assert.equal(input.value, "renamed", "expected events from other editors to be ignored");
});

test("the restore panel keeps its header when the static markup is appended", () => {
  const harness = loadToolbarHarness();
  const panel = harness.menubarTabs[0].panel;
  assert.ok(panel, "expected the Restore panel to be created");
  assert.ok(
    panel.firstElementChild.classList.contains("zoidium-restore-header"),
    "expected the header to stay first",
  );
  assert.ok(panel.querySelector(".zoidium-restore-list"), "expected the static markup to be appended");
});


test("Restore builds action rows only while its panel is visible", () => {
  const harness = loadToolbarHarness();
  const state = harness.sandbox.__zoidiumRestoreParts.store.state;
  const panel = harness.menubarTabs[0].panel;
  const observer = harness.observers.find(value => value.target === panel);
  assert.equal(harness.observers.length, 1);
  assert.equal(observer.options.attributes, true);
  assert.equal(Array.from(observer.options.attributeFilter).join(), "style");
  state.snapshots = [{ id: "first", projectName: "Project", createdAt: 1, size: 100, assetCount: 0 }];
  observer.callback();
  assert.equal(state.list.children.length, 0);
  panel.style.display = "block";
  observer.callback();
  assert.equal(state.list.querySelectorAll(".zoidium-restore-entry").length, 1);
  assert.equal(state.list.querySelectorAll("button").length, 3);
  panel.style.display = "none";
  observer.callback();
  assert.equal(state.list.children.length, 0);
  assert.equal(state.snapshots.length, 1, "hiding the panel preserves restore points");
  state.snapshots.push({ ...state.snapshots[0], id: "second" });
  observer.callback();
  assert.equal(state.list.children.length, 0);
  panel.style.display = "block";
  observer.callback();
  assert.equal(state.list.querySelectorAll(".zoidium-restore-entry").length, 2);
});
