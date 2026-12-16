"use strict";

// The What's new window after an update: which versions it lists, how the choice
// to hide it is kept, and that every shipped version has notes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { FakeElement } = require("./fake-dom");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const SEEN = "zoidium.whats-new", TOUR = "zoidium.welcome-tour.completed";

function release(version) {
  return { version, date: "2026-12-16", added: ["Note **" + version + "**"], changed: [], fixed: [] };
}

function load({ version = 343, stored = {}, host = "dev.zoidium.pages.dev", userAgent = "", enabled = true, blocked = false, notes } = {}) {
  const storage = new Map(Object.entries(stored));
  const windows = [];
  const links = [];
  const context = {
    console, JSON, Date,
    document: {
      readyState: "complete",
      createElement: (tag) => new FakeElement(tag),
      createTextNode: (text) => { const node = new FakeElement("#text"); node.textContent = text; return node; },
    },
    location: { hostname: host },
    navigator: { userAgent },
    innerHeight: 900,
    open: (url) => links.push(url),
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => { if (blocked) throw new Error("blocked"); storage.set(key, String(value)); },
    },
    ZOIDIUM_RUNTIME: { assetVersion: version },
    ZoidiumReleaseNotes: notes || [343, 342, 341, 340].map(release),
    ZoidiumSettings: { showsUpdateNotes: () => enabled },
    ZoidiumUI: {
      controls: {
        button: (spec) => ({ element: new FakeElement("button"), spec }),
        note: (text) => { const element = new FakeElement("p"); element.textContent = text; return { element }; },
        checkbox: (spec) => { const element = new FakeElement("label"); element.spec = spec; return { element }; },
      },
      getWindow: () => null,
      openWindow(config) {
        const win = { config, body: new FakeElement("div"), setFooter(buttons) { win.footer = buttons; }, close() { win.closed = true; } };
        config.mount(win.body, win);
        windows.push(win);
        return win;
      },
    },
  };
  context.window = context;
  vm.runInNewContext(read("zoidium/whats-new.js"), context);
  return { context, windows, links, seen: () => JSON.parse(storage.get(SEEN) || "null")?.seen };
}

function all(node, className, found = []) {
  if (String(node.className).split(" ").includes(className)) found.push(node);
  (node.children || []).forEach((child) => all(child, className, found));
  return found;
}
const versions = (win) => all(win.body, "zoidium-whats-new-release").map((node) => Number(/\d+/.exec(node.children[0].textContent)[0]));
const checkbox = (win) => win.body.children.find((child) => child.spec)?.spec;

test("an update lists every version since the last acknowledged one", () => {
  const state = load({ stored: { [SEEN]: '{"seen":341}', [TOUR]: "true" } });
  assert.deepEqual(versions(state.windows[0]), [343, 342]);
  assert.equal(state.seen(), 341);
});

test("the window returns until the checkbox hides it, and again after the next update", () => {
  const stored = { [SEEN]: '{"seen":342}', [TOUR]: "true" };
  const first = load({ stored });
  first.windows[0].close();
  assert.equal(first.seen(), 342);
  assert.equal(checkbox(first.windows[0]).value, false);
  checkbox(first.windows[0]).onChange(true);
  assert.equal(first.seen(), 343);
  checkbox(first.windows[0]).onChange(false);
  assert.equal(first.seen(), 342);
  const hidden = { ...stored, [SEEN]: '{"seen":343}' };
  assert.equal(load({ stored: hidden }).windows.length, 0);
  const next = load({ version: 344, stored: hidden, notes: [344, 343].map(release) });
  assert.deepEqual(versions(next.windows[0]), [344]);
});

test("the first run with this window starts from the last known release of the channel", () => {
  const stored = { [TOUR]: "true" };
  const dev = load({ version: 341, stored });
  assert.deepEqual(versions(dev.windows[0]), [341]);
  assert.equal(dev.seen(), 340);
  const main = load({ version: 341, stored, host: "zoidium.pages.dev" });
  assert.deepEqual(versions(main.windows[0]), [341, 340]);
  const desktop = load({ version: 341, stored, host: "127.0.0.1", userAgent: "Chrome/140 Electron/40.0" });
  assert.deepEqual(versions(desktop.windows[0]), [341, 340]);
  assert.deepEqual(versions(load({ version: 341, stored, host: "localhost" }).windows[0]), [341]);
});

test("a first visit and disabled update notes stay quiet and count the version as seen", () => {
  const visit = load();
  assert.equal(visit.windows.length, 0);
  assert.equal(visit.seen(), 343);
  const off = load({ enabled: false, stored: { [SEEN]: '{"seen":341}', [TOUR]: "true" } });
  assert.equal(off.windows.length, 0);
  assert.equal(off.seen(), 343);
});

test("blocked storage and older builds never open the window", () => {
  assert.equal(load({ blocked: true, stored: { [TOUR]: "true" } }).windows.length, 0);
  assert.equal(load({ version: 341, stored: { [SEEN]: '{"seen":343}', [TOUR]: "true" } }).windows.length, 0);
});

test("Settings can open the window at any time without the startup choice", () => {
  const state = load({ enabled: false, stored: { [SEEN]: '{"seen":343}', [TOUR]: "true" } });
  const win = state.context.ZoidiumWhatsNew.open();
  assert.deepEqual(versions(win), [343]);
  assert.equal(checkbox(win), undefined);
  win.footer[0].onClick();
  assert.deepEqual(state.links, ["/docs/changelog/"]);
});

test("the desktop app links to the public changelog", () => {
  const state = load({ host: "127.0.0.1", stored: { [TOUR]: "true" } });
  state.windows[0].footer[0].onClick();
  assert.deepEqual(state.links, ["https://zoidium.pages.dev/docs/changelog/"]);
});

test("the shipped version has release notes, newest first", () => {
  const context = {};
  context.window = context;
  vm.runInNewContext(read("zoidium/release-notes.js"), context);
  const list = JSON.parse(JSON.stringify(context.ZoidiumReleaseNotes));
  const current = Number(/assetVersion: (\d+)/.exec(read("zoidium/runtime-config.js"))[1]);
  assert.ok(list.some((entry) => entry.version === current), "add an entry for " + current + " to zoidium/release-notes.js");
  list.forEach((entry, index) => {
    if (index) assert.ok(entry.version < list[index - 1].version);
    assert.match(entry.date, /^\d{4}-\d\d-\d\d$/);
    const items = [...entry.added || [], ...entry.changed || [], ...entry.fixed || []];
    assert.ok(items.length);
    items.forEach((item) => assert.equal(item.split("**").length % 2, 1, "unbalanced ** in: " + item));
  });
});
