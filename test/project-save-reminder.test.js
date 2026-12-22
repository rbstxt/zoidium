"use strict";

// Coverage for zoidium/project-save-reminder.js: the Save-button dot badge,
// its tooltip lines, the threshold setting, and state transitions (new,
// opened, edited, saved, restore). The script runs
// unmodified in a fake browser; every assertion goes through its real event
// listeners, timers, and badge element. The toolbar Save button is faked with
// the same title CM3 assigns it ("save (ctrl-s)").

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "zoidium", "project-save-reminder.js"),
  "utf8",
);

class Observable {
  constructor() {
    this.watchers = [];
  }

  watch(callback) {
    this.watchers.push(callback);
  }

  unwatch(callback) {
    this.watchers = this.watchers.filter((value) => value !== callback);
  }

  update() {
    for (const watcher of this.watchers.slice()) watcher();
  }
}

class FakeClassList {
  constructor(element) {
    this.element = element;
    this.tokens = new Set();
  }

  add(...names) {
    names.forEach((name) => this.tokens.add(name));
    this.element.writes.class += 1;
    this.sync();
  }

  remove(...names) {
    names.forEach((name) => this.tokens.delete(name));
    this.element.writes.class += 1;
    this.sync();
  }

  toggle(name, on) {
    if (on) this.add(name);
    else this.remove(name);
  }

  contains(name) {
    return this.tokens.has(name);
  }

  sync() {
    this.element.className = Array.from(this.tokens).join(" ");
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.children = [];
    this.parent = null;
    this.classList = new FakeClassList(this);
    // Real DOM keeps className and classList in sync; the reminder sets
    // className directly, so the fake mirrors that here.
    let className = "";
    Object.defineProperty(this, "className", {
      get() {
        return className;
      },
      set(value) {
        className = String(value);
        this.classList.tokens = new Set(className.split(/\s+/).filter(Boolean));
      },
      configurable: true,
    });
    this.attributes = {};
    this.listeners = {};
    this.value = "";
    this.type = "";
    this.writes = { text: 0, class: 0, display: 0, title: 0 };
    let text = "";
    Object.defineProperty(this, "textContent", {
      get() {
        return text;
      },
      set(value) {
        this.writes.text += 1;
        text = String(value);
      },
      configurable: true,
    });
    let titleValue = "";
    Object.defineProperty(this, "title", {
      get() {
        return titleValue;
      },
      set(value) {
        this.writes.title += 1;
        titleValue = String(value);
      },
      configurable: true,
    });
    const writes = this.writes;
    let displayValue = "";
    this.style = {};
    Object.defineProperty(this.style, "display", {
      get() {
        return displayValue;
      },
      set(value) {
        writes.display += 1;
        displayValue = String(value);
      },
      configurable: true,
    });
  }

  appendChild(child) {
    this.children.push(child);
    child.parent = this;
    return child;
  }

  removeChild(child) {
    this.children = this.children.filter((value) => value !== child);
    child.parent = null;
    return child;
  }

  addEventListener(type, listener) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(listener);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  matchesClass(selector) {
    if (selector.startsWith(".")) return this.classList.contains(selector.slice(1));
    return this.tagName === selector.toUpperCase();
  }

  querySelector(selector) {
    const parts = String(selector).split(/\s+/).filter(Boolean);
    const last = parts[parts.length - 1];
    const visit = (element) => {
      for (const child of element.children) {
        if (child.matchesClass(last)) return child;
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    return visit(this);
  }

  querySelectorAll(selector) {
    const found = [];
    const visit = (element) => {
      for (const child of element.children) {
        if (selector === "button[title]" && child.tagName === "BUTTON" && child.getAttribute("title")) {
          found.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  fire(type, event) {
    for (const listener of (this.listeners[type] || []).slice()) listener(event || {});
  }
}

function makeProject() {
  return { ui: { dirty: false, onChanged: new Observable() } };
}

const SAVE_TITLE = "save (ctrl-s)";

function makeToolbarButton(title) {
  const button = new FakeElement("button");
  button.setAttribute("title", title);
  button.title = title;
  return button;
}

function createHarness({ stored = null } = {}) {
  let now = 0;
  const intervals = [];
  const globalListeners = {};
  const toasts = [];
  const backing = stored === null ? {} : { "zoidium.save-reminder": stored };

  const editor = { project: makeProject() };

  const actions = new FakeElement("div");
  actions.classList.add("zoidium-project-actions");
  actions.appendChild(makeToolbarButton("new (ctrl-m)"));
  actions.appendChild(makeToolbarButton("open (ctrl-o)"));
  const saveButton = makeToolbarButton(SAVE_TITLE);
  actions.appendChild(saveButton);
  const note = new FakeElement("div");
  note.classList.add("zoidium-restore-note");

  const sandbox = {
    // project-files.js answers null until the project has a disk file.
    PZ: { zoidium: { projectFiles: { isProjectUnsaved: (target) => target.project.ui.dirty } } },
    CM: editor,
    document: {
      createElement: (tag) => new FakeElement(tag),
      querySelector: (selector) => ({ ".zoidium-project-actions": actions, ".zoidium-restore-note": note })[selector] || null,
    },
    localStorage: {
      getItem: (key) => (Object.hasOwn(backing, key) ? backing[key] : null),
      setItem: (key, value) => { backing[key] = String(value); },
    },
    setInterval(callback, ms) { intervals.push({ callback, ms, due: now + ms }); },
    addEventListener(type, listener) {
      (globalListeners[type] ||= []).push(listener);
    },
    __zoidiumRestoreParts: { toasts: { showToast(detail) { toasts.push(detail); } } },
  };
  sandbox.window = sandbox;
  sandbox.Date = class extends Date {
    static now() { return now; }
  };

  vm.runInNewContext(SOURCE, sandbox, { filename: "project-save-reminder.js" });

  function advance(ms) {
    const end = now + ms;
    for (const [timer] = intervals; timer.due <= end; timer.due += timer.ms) {
      now = timer.due;
      timer.callback();
    }
    now = end;
  }

  function fire(type, detail) {
    for (const listener of globalListeners[type] || []) listener({ type, detail: { editor, ...detail } });
  }

  function edit() {
    editor.project.ui.dirty = true;
    editor.project.ui.onChanged.update();
  }

  function save(detail) {
    editor.project.ui.dirty = false;
    fire("zoidium:project-saved", { project: editor.project, ...detail });
  }

  function badge() {
    return saveButton.querySelector(".zoidium-save-reminder-dot");
  }

  function setting() {
    return note.querySelector(".zoidium-save-reminder-setting select");
  }

  function resetWrites() {
    saveButton.writes.title = 0;
    badge().writes.display = 0;
  }

  return { editor, saveButton, toasts, backing, intervals, advance, fire, edit, save, badge, setting, resetWrites };
}

function badgeTitle(h) {
  return h.saveButton.title;
}

test("a new project shows a muted badge and names the state in the tooltip", () => {
  const h = createHarness();
  const dot = h.badge();
  assert.ok(dot, "expected the badge to be installed on the Save button");
  assert.equal(dot.style.display, "", "expected a visible badge for a never-saved project");
  assert.ok(!dot.classList.contains("is-overdue"));
  assert.equal(dot.getAttribute("aria-hidden"), "true");
  const lines = badgeTitle(h).split("\n");
  assert.equal(lines[0], SAVE_TITLE, "expected the button label and shortcut first");
  assert.equal(lines[1], "Not saved to disk");
  assert.match(lines[2], /stay in this browser only/);
  assert.ok(h.saveButton.classList.contains("zoidium-save-reminder-host"));

  h.edit();
  h.advance(20 * 60000);
  assert.ok(!h.badge().classList.contains("is-overdue"));
  assert.match(badgeTitle(h), /Not saved to disk/);
});

test("opened projects start clean; an edit starts the unsaved count", () => {
  const h = createHarness();
  h.fire("zoidium:project-changed", { reason: "open" });
  assert.equal(h.badge().style.display, "none", "expected no dot when the project is saved");
  assert.equal(badgeTitle(h), SAVE_TITLE, "expected the plain button tooltip when saved");

  h.edit();
  assert.equal(h.badge().style.display, "");
  assert.match(badgeTitle(h), /Unsaved · 0 min/);
  assert.ok(badgeTitle(h).startsWith(SAVE_TITLE + "\n"));

  h.advance(9 * 60000 + 30000);
  assert.match(badgeTitle(h), /Unsaved · 9 min/);
  assert.ok(!h.badge().classList.contains("is-overdue"));

  h.advance(30000);
  assert.match(badgeTitle(h), /Unsaved · 10 min/);
  assert.ok(h.badge().classList.contains("is-overdue"));
});

test("saving clears the badge and later edits count from the save", () => {
  const h = createHarness();
  h.edit();
  h.save();
  assert.equal(h.badge().style.display, "none");
  assert.equal(badgeTitle(h), SAVE_TITLE);
  h.advance(12 * 60000);
  h.edit();
  assert.match(badgeTitle(h), /Unsaved · 0 min/);
});

test("a save that still leaves changes keeps the elapsed time", () => {
  const h = createHarness();
  h.fire("zoidium:project-changed", { reason: "open" });
  h.edit();
  h.advance(3 * 60000);
  h.fire("zoidium:project-saved", { project: h.editor.project });
  assert.match(badgeTitle(h), /Unsaved · 3 min/);
});

test("a completed save of a retired project says nothing about its replacement", () => {
  const h = createHarness();
  const retired = h.editor.project;
  h.editor.project = makeProject();
  h.fire("zoidium:project-changed", { reason: "new" });
  h.fire("zoidium:project-saved", { project: retired });
  assert.match(badgeTitle(h), /Not saved to disk/);
});

test("a project change clears the unsaved timer and releases the old watcher", () => {
  const h = createHarness();
  h.fire("zoidium:project-changed", { reason: "open" });
  h.edit();
  h.advance(25 * 60000);
  assert.match(badgeTitle(h), /Unsaved · 25 min/);

  const previous = h.editor.project;
  h.editor.project = makeProject();
  h.fire("zoidium:project-changed", { reason: "open" });
  assert.equal(h.badge().style.display, "none");
  assert.equal(badgeTitle(h), SAVE_TITLE);
  assert.equal(previous.ui.onChanged.watchers.length, 0);

  h.fire("zoidium:project-changed", { reason: "new" });
  assert.match(badgeTitle(h), /Not saved to disk/);
});

test("a restore restarts the count instead of inheriting the old timer", () => {
  const h = createHarness();
  h.fire("zoidium:project-changed", { reason: "open" });
  h.edit();
  h.advance(25 * 60000);
  assert.ok(h.badge().classList.contains("is-overdue"));

  h.editor.project = makeProject();
  h.editor.project.ui.dirty = null;
  h.fire("zoidium:project-changed", { reason: "restore" });
  assert.match(badgeTitle(h), /Unsaved · 0 min/);
  assert.ok(!h.badge().classList.contains("is-overdue"));

  // A restore of a never-saved project stays on Not saved to disk.
  const fresh = createHarness();
  fresh.fire("zoidium:project-changed", { reason: "restore" });
  assert.match(badgeTitle(fresh), /Not saved to disk/);
});

test("the setting turns the reminder off and chooses the threshold", () => {
  const h = createHarness();
  const select = h.setting();
  assert.equal(select.value, "10");

  h.fire("zoidium:project-changed", { reason: "open" });
  h.edit();

  select.value = "0";
  select.fire("change");
  assert.equal(h.backing["zoidium.save-reminder"], "0");
  assert.match(h.toasts[0].message, /Save reminder: Off/);
  assert.equal(h.badge().style.display, "none");
  assert.equal(badgeTitle(h), SAVE_TITLE, "expected no tooltip line when off");
  h.advance(60 * 60000);
  assert.equal(h.badge().style.display, "none");

  select.value = "20";
  select.fire("change");
  assert.equal(h.badge().style.display, "");
  assert.match(badgeTitle(h), /Unsaved · 60 min/);
  assert.ok(h.badge().classList.contains("is-overdue"));
});

test("stored settings fall back to the 10-minute default and stay off when off", () => {
  for (const stored of ["banana", "7", "-5", "", "   "]) {
    const h = createHarness({ stored });
    assert.equal(h.setting().value, "10", `stored ${JSON.stringify(stored)}`);
    assert.equal(h.badge().style.display, "");
  }
  const off = createHarness({ stored: "0" });
  assert.equal(off.setting().value, "0");
  assert.equal(off.badge().style.display, "none");
  assert.equal(badgeTitle(off), SAVE_TITLE);
});

test("events from another editor are ignored", () => {
  const h = createHarness();
  h.fire("zoidium:project-changed", { editor: {}, reason: "open" });
  h.fire("zoidium:project-saved", { editor: {}, project: h.editor.project });
  assert.match(badgeTitle(h), /Not saved to disk/);
});

test("the 30-second tick repaints only when the minute changes", () => {
  const h = createHarness();
  assert.deepEqual(h.intervals.map((timer) => timer.ms), [30000]);
  h.fire("zoidium:project-changed", { reason: "open" });
  h.edit();
  h.resetWrites();
  h.advance(30000);
  assert.equal(h.saveButton.writes.title, 0, "expected no repaint for an unchanged minute");
  h.advance(30000);
  assert.match(badgeTitle(h), /Unsaved · 1 min/);
  assert.equal(h.saveButton.writes.title, 1);
});
