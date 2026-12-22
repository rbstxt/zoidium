"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { createHost, reopen, file, bundle, waitFor } = require("./local-plugin-harness");

const KEY = "zoidium.developer-mode";

async function open(options = {}) {
  const host = createHost({ storage: new Map([[KEY, "true"]]), ...options });
  host.sandbox.events = [];
  return host.mount();
}
async function again(host, options) {
  const next = reopen(host, options);
  next.sandbox.events = [];
  return next.mount();
}
const local = (host) => host.manager.localPlugins;
const events = (host) => Array.from(host.sandbox.events);

test("Developer Mode is off by default and does not touch storage or accept files", async () => {
  let opened = 0;
  const host = await createHost({ indexedDB: { open() { opened += 1; throw new Error("must stay closed"); } } }).mount();
  assert.equal(local(host).developerMode(), false);
  assert.equal(opened, 0);
  assert.equal(host.storage.has(KEY), false);
  await assert.rejects(local(host).importFile(file("a.js", "1")), /Turn on Developer Mode/);
});

test("the confirmation and the permanent banner both name the risk", async () => {
  let answer = false;
  const host = await createHost({ confirm: () => answer }).mount();
  await local(host).setDeveloperMode(true);
  assert.equal(local(host).developerMode(), false, "declining keeps it off");
  assert.equal(host.storage.has(KEY), false);
  answer = true;
  await local(host).setDeveloperMode(true);
  assert.equal(host.storage.get(KEY), "true");
  for (const copy of [host.confirms[0].message, host.text()]) {
    assert.match(copy, /full access inside Zoidium and CM3/);
    assert.match(copy, /not sandboxed/);
    assert.match(copy, /expose your project data and transmit personally identifiable information externally/);
    assert.match(copy, /at your own risk/);
    assert.match(copy, /Only load code that you wrote or trust/);
  }
  assert.equal(host.confirms[0].danger, true, "Cancel has the focus");
});

test("the panel switch drives Developer Mode and returns to off when declined", async () => {
  const host = await createHost({ confirm: () => false }).mount();
  const toggle = host.panel.children[0].children[0].children[1].children[0].children[0];
  toggle.checked = true;
  toggle.dispatch("change");
  await waitFor(() => host.confirms.length === 1 && !toggle.disabled);
  assert.equal(toggle.checked, false);
  assert.equal(local(host).developerMode(), false);
});

test("enabling Developer Mode brings the import button into view", async () => {
  const host = await createHost().mount();
  const section = host.panel.children[0];
  const toggle = section.children[0].children[1].children[0].children[0];
  const importButton = section.querySelector(".zoidium-local-actions").children[0];
  let scrolled = false;
  importButton.scrollIntoView = () => { scrolled = section.open; };

  toggle.checked = true;
  toggle.dispatch("change");
  await waitFor(() => host.confirms.length === 1 && !toggle.disabled);
  assert.equal(scrolled, true);
  assert.equal(importButton.disabled, false);
});

test("a bundle starts on import, survives a reload, and stops with Developer Mode", async () => {
  const host = await open();
  assert.match(await local(host).importFile(file("bundle.json", bundle())), /Loaded "My Plugin"/);
  assert.deepEqual(events(host), ["start"]);
  assert.equal(host.phase("my-plugin"), "enabled");

  const second = await again(host);
  assert.deepEqual(events(second), ["start"], "auto-start");
  await local(second).setDeveloperMode(false);
  assert.deepEqual(events(second), ["start", "stop"]);
  assert.equal(second.manager.pluginStates.has("my-plugin"), false);

  const third = await again(second);
  assert.deepEqual(events(third), [], "no auto-start while Developer Mode is off");
  assert.equal(local(third).entries.size, 1, "the plugin is kept");
  assert.match(third.text(), /kept on this device but do not run/);
  await local(third).setDeveloperMode(true);
  assert.deepEqual(events(third), ["start"], "the enabled choice returns with Developer Mode");
});

test("a stopped plugin can be removed while Developer Mode is off", async () => {
  const host = await open();
  await local(host).importFile(file("bundle.json", bundle()));
  await local(host).setDeveloperMode(false);
  await local(host).remove(host.entry("my-plugin"));
  assert.equal(local(host).entries.size, 0);
  assert.equal(local(await again(host)).entries.size, 0);
});

for (const [name, options] of [
  ["?zoidium-safe-mode=1", { search: "?zoidium-safe-mode=1" }],
  ["?communitySafeMode=1", { search: "?layout=a&communitySafeMode=1" }],
  ["the desktop safe mode switch", { globals: { ZoidiumDesktopCommunity: { safeMode: true } } }],
]) test(`${name} runs no local plugin and still allows repairs`, async () => {
  const first = await open();
  await local(first).importFile(file("bundle.json", bundle()));
  await local(first).importFile(file("script.js", "window.events.push('script')"));
  const host = await again(first, options);
  assert.deepEqual(events(host), []);
  assert.match(host.text(), /Safe mode is on/);
  assert.equal(host.manager.pluginStates.size, 0);
  await local(host).setEnabled(host.entry("my-plugin"), false);
  await local(host).remove(host.entry("local-script-script"));
  await local(host).importFile(file("later.js", "window.events.push('later')"));
  assert.deepEqual(events(host), []);
  const normal = await again(host);
  assert.deepEqual(events(normal), ["later"], "only the repaired set starts");
});

test("disabling and enabling a bundle calls its hooks and persists", async () => {
  const host = await open();
  await local(host).importFile(file("bundle.json", bundle()));
  await local(host).setEnabled(host.entry("my-plugin"), false);
  assert.equal(host.phase("my-plugin"), "disabled");
  assert.deepEqual(events(host), ["start", "stop"]);
  assert.equal(host.storage.has("zoidium.plugin.enabled.my-plugin"), false, "the choice lives with the stored file");
  const next = await again(host);
  assert.deepEqual(events(next), []);
  await local(next).setEnabled(next.entry("my-plugin"), true);
  assert.deepEqual(events(await again(next)), ["start"]);
});

test("replacing a bundle swaps the code and keeps the enabled state", async () => {
  const host = await open();
  await local(host).importFile(file("bundle.json", bundle()));
  const next = bundle({ version: "2", name: "Renamed" });
  next.assets.text["/main.js"] = "window.events.push('start 2'); module.exports = { activate() {} };";
  assert.match(await local(host).replaceFile(host.entry("my-plugin"), file("bundle.json", next)), /Updated "Renamed"/);
  assert.deepEqual(events(host), ["start", "stop", "start 2"]);
  assert.equal(host.manager.pluginStates.get("my-plugin").plugin.version, "2");
  assert.equal(host.phase("my-plugin"), "enabled");
  await local(host).setEnabled(host.entry("my-plugin"), false);
  await local(host).replaceFile(host.entry("my-plugin"), file("bundle.json", bundle()));
  assert.equal(host.phase("my-plugin"), "disabled", "a disabled plugin stays disabled");
  assert.deepEqual(events(host), ["start", "stop", "start 2"]);
  await assert.rejects(local(host).replaceFile(host.entry("my-plugin"), file("bundle.json", bundle({ id: "other" }))), /different plugin/);
  await assert.rejects(local(host).replaceFile(host.entry("my-plugin"), file("a.js", "1")), /different plugin/);
});

test("a failed replacement keeps the plugin enabled, so the next fix starts", async () => {
  const host = await open();
  await local(host).importFile(file("bundle.json", bundle()));
  const broken = bundle();
  broken.assets.text["/main.js"] = "throw new Error('typo');";
  await local(host).replaceFile(host.entry("my-plugin"), file("bundle.json", broken));
  assert.equal(host.phase("my-plugin"), "error");
  assert.equal(host.entry("my-plugin").record.enabled, true);
  await local(host).replaceFile(host.entry("my-plugin"), file("bundle.json", bundle()));
  assert.equal(host.phase("my-plugin"), "enabled");
});

test("an invalid replacement leaves the running plugin alone", async () => {
  const host = await open();
  await local(host).importFile(file("bundle.json", bundle()));
  await assert.rejects(local(host).replaceFile(host.entry("my-plugin"), file("bundle.json", "{")), /not valid JSON/);
  assert.deepEqual(events(host), ["start"]);
  assert.equal(host.phase("my-plugin"), "enabled");
});

test("importing the same plugin again asks before it replaces", async () => {
  let answer = false;
  const host = await open({ confirm: () => answer });
  await local(host).importFile(file("bundle.json", bundle()));
  await local(host).importFile(file("bundle.json", bundle({ version: "2" })));
  assert.equal(host.entry("my-plugin").record.version, "1");
  answer = true;
  await local(host).importFile(file("bundle.json", bundle({ version: "2" })));
  assert.equal(host.entry("my-plugin").record.version, "2");
  assert.equal(local(host).entries.size, 1);
});

test("reload from disk reads the stored handle and respects a denied permission", async () => {
  let current = file("live.js", "window.events.push('one'); return () => window.events.push('end');");
  let permission = "granted";
  const handle = { queryPermission: async () => "prompt", requestPermission: async () => permission, getFile: async () => current };
  const first = await open();
  await local(first).importFile(current, handle);
  const host = await again(first);
  const entry = host.entry("local-script-live");
  current = file("live.js", "window.events.push('two')");
  assert.match(await local(host).reloadFromDisk(entry), /Updated "live.js"/);
  assert.deepEqual(events(host), ["one", "end", "two"]);
  assert.equal(entry.record.handle, handle, "the handle stays usable");
  permission = "denied";
  await assert.rejects(local(host).reloadFromDisk(entry), /did not allow access/);
  permission = "granted";
  handle.getFile = async () => { throw new Error("gone"); };
  await assert.rejects(local(host).reloadFromDisk(entry), /could not be read.*gone/);
  assert.deepEqual(events(host), ["one", "end", "two"]);
  assert.deepEqual(events(await again(host)), ["two"], "the reloaded source is stored");
});

test("colliding, reserved, and malformed bundles are refused before any code runs", async () => {
  const host = await open();
  const refuse = async (content, expected, name = "bundle.json") =>
    assert.rejects(local(host).importFile(file(name, content)), expected);
  await refuse(bundle({ id: "native-fx" }), /"native-fx" belongs to a plugin that ships with Zoidium/);
  await refuse(bundle({ id: "community-abc" }), /reserved prefix/);
  await refuse(bundle({ id: "local-script-a" }), /reserved prefix/);
  await refuse(bundle({ id: "Bad ID" }), /lowercase/);
  await refuse(bundle({ id: 7 }), /lowercase/);
  await refuse(bundle({ name: "" }), /needs a name/);
  await refuse(bundle({ modules: [] }), /no features/);
  await refuse(bundle({ modules: [{ id: "main" }] }), /Invalid module entry/);
  await refuse(bundle({ schemaVersion: 2 }), /Invalid plugin manifest/);
  await refuse({ ...bundle(), schemaVersion: 2 }, /not a Zoidium plugin bundle/);
  await refuse({ ...bundle(), assets: [] }, /not a Zoidium plugin bundle/);
  await refuse("[]", /not a Zoidium plugin bundle/);
  await refuse("null", /not a Zoidium plugin bundle/);
  await refuse("{ nope", /not valid JSON/);
  await refuse(" ", /empty/);
  await refuse(bundle({}, { "/b.js": 5 }), /invalid text asset/);
  await refuse(bundle({ nativeEffects: [{ id: "echo", name: "Echo", source: "./e.js" }] }), /effect ID "echo" is already in use/);
  await refuse(bundle({ materialTypes: [{ id: "matcap", name: "M" }] }), /material ID "matcap" is already in use/);
  await refuse("x", /Choose a Zoidium plugin bundle/, "plugin.txt");
  await assert.rejects(local(host).importFile({ name: "a.js", size: 65 * 1024 * 1024, text() { throw new Error("must not read"); } }), /larger than 64 MiB/);
  assert.deepEqual(events(host), []);
  assert.equal(local(host).entries.size, 0);
});

test("prototype-polluting keys are refused at every depth", async () => {
  const host = await open();
  const source = JSON.stringify(bundle());
  for (const key of ["__proto__", "constructor", "prototype"]) {
    for (const polluted of [
      source.replace('{"schemaVersion":1', `{"${key}":{"polluted":true},"schemaVersion":1`),
      source.replace('"manifest":{', `"manifest":{"${key}":{"polluted":true},`),
      source.replace('"json":{}', `"json":{"/a.json":[{"deep":{"${key}":1}}]}`),
    ]) {
      assert.notEqual(polluted, source);
      await assert.rejects(local(host).importFile(file("bundle.json", polluted)), new RegExp(`forbidden key "${key}"`));
    }
  }
  assert.equal({}.polluted, undefined);
});

test("one failing plugin never blocks another local plugin or startup", async () => {
  const first = await open();
  await local(first).importFile(file("a.js", "window.events.push('a')"));
  await local(first).importFile(file("syntax.js", "this is not javascript"));
  await local(first).importFile(file("throws.js", "window.events.push('t'); throw new Error('boom')"));
  await local(first).importFile(file("rejects.js", "await null; throw new TypeError('later')"));
  await local(first).importFile(file("z.json", bundle()));
  const host = await again(first);
  assert.deepEqual(events(host), ["a", "t", "start"]);
  assert.equal(host.phase("local-script-a"), "enabled");
  assert.equal(host.phase("my-plugin"), "enabled");
  for (const [id, message] of [["syntax", /Unexpected/], ["throws", /boom/], ["rejects", /later/]]) {
    const entry = host.entry("local-script-" + id);
    assert.equal(entry.card.dataset.phase, "error");
    assert.match(entry.card.querySelector(".zoidium-plugin-error").textContent, message);
  }
});

test("a stored plugin whose ID now ships with Zoidium shows an error instead of running", async () => {
  const first = await open();
  await local(first).importFile(file("bundle.json", bundle()));
  const host = reopen(first);
  host.sandbox.events = [];
  await host.mount(["core", "my-plugin"]);
  assert.deepEqual(events(host), []);
  assert.match(host.entry("my-plugin").card.querySelector(".zoidium-plugin-error").textContent, /ships with Zoidium/);
});

test("a plugin that never finishes starting does not hold back the editor", async () => {
  const first = await open();
  await local(first).importFile(file("ok.js", "window.events.push('ok')"));
  const host = reopen(first);
  host.sandbox.events = [];
  const { tables } = first.sandbox.indexedDB;
  const record = tables.get("plugins").get("local-script-ok");
  tables.set("plugins", new Map([["local-script-hang", { ...record, id: "local-script-hang", name: "hang.js", fileName: "hang.js", source: "await new Promise(() => {})" }], [record.id, record]]));
  const create = host.manager.createLocalPluginController;
  host.manager.createLocalPluginController = (options) => create({ ...options, timeout: 20 });
  await host.mount();
  assert.deepEqual(events(host), ["ok"]);
  assert.match(host.entry("local-script-hang").noteRow.textContent, /still starting.*safe mode/);
  await assert.rejects(local(host).remove(host.entry("local-script-hang")), /still starting or stopping/);
});

test("without IndexedDB, plugins work until the page closes and the panel says so", async () => {
  const host = await open({ indexedDB: undefined });
  await local(host).importFile(file("a.js", "window.events.push('a')"));
  assert.deepEqual(events(host), ["a"]);
  assert.ok(local(host).storageFailure());
  const denied = await open({ indexedDB: { open() { throw new Error("denied by policy"); } } });
  assert.match(denied.text(), /last only until this page closes.*denied by policy/);
});

test("scripts that register one effect type are named in a message", async () => {
  const script = (name, type) => file(`${name}.js`,
    `PZ.effect.fnList["${type}"] = Promise.resolve(() => {}); PZ.ui.objectTypes.get(PZ.effect).push({ name: "${name}", type: "${type}" });`);
  const host = await open();
  await local(host).importFile(script("scribble", "custom"));
  await local(host).importFile(script("other", "own"));
  assert.deepEqual(host.notices, []);
  await local(host).importFile(script("vegas", "custom"));
  assert.equal(host.notices.length, 1);
  assert.match(host.notices[0].message, /"scribble\.js" and "vegas\.js" both use the effect type "custom"/);
});
