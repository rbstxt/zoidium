"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { LOCAL_FILES, createHost, reopen, file, bundle } = require("./local-plugin-harness");
const { postInitScripts } = require("./uikit-files");
const { createStore } = require("../zoidium/local-plugin-store");
const { parseBundle, scriptId } = require("../zoidium/local-plugin-package");
const { earlySafeMode } = require("../zoidium/community-plugin-store");

async function open(options = {}) {
  const host = createHost({ storage: new Map([["zoidium.developer-mode", "true"]]), ...options });
  host.sandbox.events = [];
  return host.mount();
}
const local = (host) => host.manager.localPlugins;
const events = (host) => Array.from(host.sandbox.events);

test("a script can register an effect directly, like a browser console snippet", async () => {
  const host = await open();
  await local(host).importFile(file("glow.js", "\"use strict\";\nPZ.effect.fnList.myglow = Promise.resolve(function () {});\n// end"));
  assert.ok(host.sandbox.PZ.effect.fnList.myglow);
  assert.match(host.entry("local-script-glow").noteRow.textContent, /no deactivate\(\) hook.*after you reload/);
  assert.match(await local(host).remove(host.entry("local-script-glow")), /Removed "glow.js"\. Reload Zoidium to finish/);
});

for (const [form, source, expected] of [
  ["an exported module", "module.exports = { activate() { window.events.push('on'); }, deactivate() { window.events.push(this === module.exports ? 'off' : 'wrong this'); } };", ["on", "off"]],
  ["a returned object", "window.events.push('on'); return { deactivate() { window.events.push('off'); } };", ["on", "off"]],
  ["a returned function", "window.events.push('on'); return () => window.events.push('off');", ["on", "off"]],
  ["activate() that returns a cleanup", "exports.activate = async () => { window.events.push('on'); return () => window.events.push('off'); };", ["on", "off"]],
  ["context.lifecycle", "context.lifecycle.onDispose(() => window.events.push('off')); window.events.push('on ' + typeof context.ui + ' ' + plugin.id);", ["on object local-script-form", "off"]],
]) test(`a script cleans up through ${form}`, async () => {
  const host = await open();
  await local(host).importFile(file("form.js", source));
  const entry = host.entry("local-script-form");
  assert.equal(entry.noteRow.hidden, true, "no reload warning");
  assert.equal(await local(host).setEnabled(entry, false), "");
  assert.deepEqual(events(host), expected);
  await local(host).setEnabled(entry, true);
  await local(host).replaceFile(entry, file("form-v2.js", "window.events.push('v2')"));
  assert.deepEqual(events(host), [...expected, ...expected, "v2"], "each stop runs the cleanup once");
  assert.equal(entry.record.id, "local-script-form", "a renamed replacement keeps its identity");
});

test("a script that fails in activate() still runs its deactivate()", async () => {
  const host = await open();
  await local(host).importFile(file("half.js", "module.exports = { activate() { throw new Error('half'); }, deactivate() { window.events.push('undo'); } };"));
  assert.deepEqual(events(host), ["undo"]);
  assert.equal(host.phase("local-script-half"), "error");
});

test("ES module syntax gets a clear error", async () => {
  const host = await open();
  await local(host).importFile(file("esm.js", "export default { activate() {} };"));
  assert.match(host.entry("local-script-esm").state.lastError.message, /ES module syntax is not supported/);
});

test("scripts with similar names get separate IDs", () => {
  const taken = new Set(["local-script-my-effect"]);
  assert.equal(scriptId("My Effect!.js", (id) => taken.has(id)), "local-script-my-effect-2");
  assert.equal(scriptId("エフェクト.js", () => false), "local-script-file");
  assert.equal(scriptId("x".repeat(300) + ".js", () => false).length, 53);
});

const effectBundle = (version, extra = {}) => bundle({
  version, modules: [], nativeEffects: [{ id: "my-plugin-fx", name: "My FX", source: "./fx.js" }], ...extra,
}, {
  "/fx.js": `// SECRET_SOURCE_${version}
    this.load = async (data) => { this.data = data; this.version = "${version}"; };
    this.toJSON = () => ({ type: "my-plugin-fx", properties: this.data.properties });
    this.unload = () => { this.gone = true; };`,
});

function addEffect(host, project) {
  const effects = project.effects;
  const effect = host.sandbox.PZ.effect.create("my-plugin-fx");
  effect.parent = effects;
  effect.parentProject = project;
  effects.push(effect);
  return effect.load({ type: "my-plugin-fx", properties: { amount: 5 } });
}

// Array methods used by the manager, with the links that CM3 lists maintain.
function createProject(host) {
  const project = new host.sandbox.PZ.project();
  project.effects = [];
  project.effects.splice = function (index, count, item) {
    if (item) Object.assign(item, { parent: this, parentProject: project });
    return Array.prototype.splice.call(this, index, count, item);
  };
  host.sandbox.CM = { project };
  return project;
}

function installProjects(host) {
  host.sandbox.PZ.project = class {
    load() {}
    toJSON() { return { sequence: { effects: this.effects.map((effect) => effect.toJSON()) } }; }
  };
  host.run("./zoidium/project-compatibility.js");
  host.manager.installProjectPluginHooks();
}

test("saved projects name the local plugin but never contain its file", async () => {
  const host = createHost({ storage: new Map([["zoidium.developer-mode", "true"]]) });
  installProjects(host);
  await host.mount();
  await local(host).importFile(file("secret-bundle.json", effectBundle("1")));
  await local(host).importFile(file("secret-script.js", "const SECRET_SCRIPT = 1;"));
  const project = createProject(host);
  await addEffect(host, project);
  const saved = JSON.stringify(project.toJSON());
  const { plugins, sequence } = JSON.parse(saved);
  assert.deepEqual(plugins.map((plugin) => [plugin.id, plugin.version, plugin.effects]), [["my-plugin", "1", ["my-plugin-fx"]]]);
  assert.deepEqual(sequence.effects, [{ type: "my-plugin-fx", properties: { amount: 5 } }]);
  assert.doesNotMatch(saved, /SECRET|secret-|fx\.js|this\.load|local-script/);
  assert.doesNotMatch(JSON.stringify(host.manager.getDebugPlugins()), /SECRET|this\.load/);
});

test("a project that needs a stopped local plugin keeps its data and explains why", async () => {
  const first = await open();
  await local(first).importFile(file("bundle.json", effectBundle("1")));
  const host = reopen(first, { search: "?zoidium-safe-mode=1" });
  installProjects(host);
  await host.mount();
  host.manager.settleRegistryReady();
  const project = createProject(host);
  project.load({ plugins: [{ id: "my-plugin", name: "My Plugin", version: "1", effects: ["my-plugin-fx"] }, { id: "unknown", name: "Unknown" }] });
  await project._zoidiumPluginActivationPending;
  assert.equal(host.confirms.length, 0, "a project cannot offer to run a stopped plugin");
  assert.match(host.notices[0].message, /local plugin that is stopped/);
  assert.match(host.notices[1].message, /"Unknown", which is not installed in this Zoidium/);
  await addEffect(host, project);
  assert.deepEqual(JSON.parse(JSON.stringify(project.toJSON())).sequence.effects, [{ type: "my-plugin-fx", properties: { amount: 5 } }]);
});

test("replacing a bundle moves the open project's effects to the new code", async () => {
  const host = createHost({ storage: new Map([["zoidium.developer-mode", "true"]]) });
  installProjects(host);
  await host.mount();
  await local(host).importFile(file("bundle.json", effectBundle("1")));
  const project = createProject(host);
  await addEffect(host, project);
  const [old] = project.effects;
  const entry = host.entry("my-plugin");
  await assert.rejects(local(host).setEnabled(entry, false), /in use by the project/);
  assert.equal(entry.record.enabled, true);
  await assert.rejects(local(host).remove(entry), /in use by the project/);
  await local(host).replaceFile(entry, file("bundle.json", effectBundle("2")));
  assert.equal(host.phase("my-plugin"), "enabled");
  assert.equal(project.effects.length, 1);
  assert.equal(project.effects[0].version, "2");
  assert.equal(project.effects[0].data.properties.amount, 5);
  assert.equal(old.gone, true);
});

test("a plugin with 3D objects in the project keeps running until the reload", async () => {
  const host = await open();
  await local(host).importFile(file("bundle.json", bundle()));
  host.sandbox.CM = { project: {} };
  host.manager.trackPluginObject({ parentProject: host.sandbox.CM.project }, { id: "my-plugin", object: "thing" }, false);
  const entry = host.entry("my-plugin");
  assert.match(await local(host).replaceFile(entry, file("bundle.json", bundle({ version: "2" }))), /Reload Zoidium to start the new version/);
  assert.deepEqual(events(host), ["start"]);
  assert.equal(entry.record.version, "2");
  const message = await local(host).setDeveloperMode(false);
  assert.match(message, /Reload Zoidium to finish stopping: My Plugin/);
  assert.equal(host.storage.get("zoidium.developer-mode"), "false");
  const next = reopen(host);
  next.sandbox.events = [];
  await next.mount();
  assert.deepEqual(events(next), []);
});

test("finished frames stay uncached after any local plugin ran", async () => {
  const host = await open();
  assert.equal(host.sandbox.PZ.zoidium.previewCacheBlockers, undefined);
  await local(host).importFile(file("a.js", "1"));
  await local(host).importFile(file("b.js", "1"));
  const blockers = host.sandbox.PZ.zoidium.previewCacheBlockers;
  assert.equal(blockers.length, 1);
  assert.match(blockers[0](), /not verified for preview caching/);
});

test("a project that enables a local plugin stores the choice with its file", async () => {
  const host = await open();
  await local(host).importFile(file("bundle.json", bundle()));
  const entry = host.entry("my-plugin");
  await local(host).setEnabled(entry, false);
  host.manager.settleRegistryReady();
  await host.manager.activateProjectPlugins({}, [{ id: "my-plugin", name: "My Plugin" }]);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(entry.record.enabled, true);
  assert.equal(host.storage.has("zoidium.plugin.enabled.my-plugin"), false);
  assert.equal(host.manager.getDebugPlugins()[0].local, "bundle");
});

test("storage skips damaged records and reports a database that never answers", async () => {
  const good = { id: "a", name: "a", fileName: "a.js", source: "1", enabled: true, format: "script" };
  const host = await open();
  host.sandbox.indexedDB.tables.set("plugins", new Map([["bad", { id: "bad" }], ["a", good]]));
  const store = host.sandbox.ZoidiumLocalPluginStore.createStore();
  assert.deepEqual((await store.list()).map((record) => record.id), ["a"]);
  const silent = createStore({ indexedDB: { open: () => ({}) }, timeout: 5 });
  assert.deepEqual(await silent.list(), []);
  assert.match(silent.unavailable().message, /did not respond/);
  await silent.put(good);
  assert.deepEqual(await silent.list(), [good]);
});

test("every shipped bundle passes the local bundle reader, so copies of them are valid input", () => {
  const registry = JSON.parse(fs.readFileSync(path.join(__dirname, "../plugins/registry.json"), "utf8"));
  for (const plugin of registry.plugins) {
    const source = fs.readFileSync(path.join(__dirname, "..", plugin.bundle.split("?")[0]), "utf8");
    assert.equal(parseBundle(source).manifest.id, plugin.id);
  }
});

test("the safe mode address also stops isolated community packages", () => {
  assert.equal(earlySafeMode({ search: "?zoidium-safe-mode=1" }), true);
  assert.equal(earlySafeMode({ search: "?communitySafeMode=1" }), true);
  assert.equal(earlySafeMode({ search: "?zoidium-safe-mode=0" }), false);
});

test("the runtime loads the Developer Mode files in order and staging copies them", async () => {
  const scripts = postInitScripts().map((name) => "./" + name);
  const positions = [...LOCAL_FILES, "./plugins/plugin-manager.js"].map((name) => scripts.indexOf(name));
  assert.ok(positions.every((position, index) => position > (index ? positions[index - 1] : scripts.indexOf("./zoidium/plugin-manager-panel.js"))));
  const { copyProjectFiles } = require("../tools/runtime-resources-stage");
  const stage = await fs.promises.mkdtemp(path.join(os.tmpdir(), "zoidium-local-plugins-"));
  try {
    await copyProjectFiles(stage);
    for (const name of LOCAL_FILES) assert.ok(fs.existsSync(path.join(stage, name)), name);
  } finally {
    await fs.promises.rm(stage, { recursive: true, force: true });
  }
});
