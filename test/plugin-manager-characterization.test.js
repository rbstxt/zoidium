"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const { managerSource } = require("./plugin-manager-source");
const source = managerSource();
function section(begin, end, names, sandbox = {}) {
  return vm.runInNewContext(source.slice(source.indexOf(begin), source.indexOf(end)) + `\n({${names}})`, sandbox);
}
test("manager bundle assets normalize paths and ignore inherited assets", () => {
  const api = section("  function pluginAssetKey", "  function validateManifest", "pluginAssetKey,createPluginAssetResolver,bundledText,bundledJson");
  assert.equal(api.pluginAssetKey("./plugins\\fixture/main.js?v=2#x"), "/plugins/fixture/main.js");
  const text = Object.create({ "/inherited": "unsafe" });
  text["/main.js"] = "module source";
  const assets = { text, json: { "/preset.json": { value: 3 } } };
  const get = api.createPluginAssetResolver(assets);
  assert.equal(get("text", "./main.js?v=2"), "module source");
  assert.equal(get("text", "/inherited"), undefined);
  assert.equal(api.bundledText(assets, "main.js"), "module source");
  assert.equal(api.bundledJson(assets, "preset.json").value, 3);
  assert.throws(() => api.bundledText(assets, "missing", "fixture"), /Missing bundled text asset: fixture/);
});
test("manager effect and group loaders require bundle assets", async () => {
  const api = section("  function createLazyEffectData", "  async function loadPluginPackage",
    "createLazyEffectData,loadGroupData", {
      ZoidiumPluginApis: { props: { cloneJson: (value) => JSON.parse(JSON.stringify(value)) } },
    });
  const plugin = { id: "fixture", name: "Fixture", author: "Author", version: 1 };
  await assert.rejects(
    api.createLazyEffectData(plugin, { id: "effect" }, new Map(), null)(),
    /requires bundle assets: fixture\/effect/,
  );
  await assert.rejects(
    api.createLazyEffectData(plugin, { id: "effect" }, new Map(), undefined)(),
    /requires bundle assets: fixture\/effect/,
  );
  await assert.rejects(
    api.loadGroupData(plugin, { id: "group" }, new Map(), null),
    /requires bundle assets: fixture\/group/,
  );
});
const PLUGIN = { id: "fixture", name: "Fixture", author: "Author", version: 7 };
const identityApi = () => section("  function pluginIdentity", "  function createLazyEffectData",
  "pluginIdentity,migrateEffectData,installEffectIdentity");
const plain = (value) => JSON.parse(JSON.stringify(value));

test("manager moves a shader comment marker into the effect's identity field", () => {
  const api = identityApi();
  const marker = '// @zoidium-plugin {"id":"fixture","name":"Fixture","author":"Author","version":"7","effect":"effect"}';
  const data = { type: 1, properties: { fragShader: "void main() {}\n" + marker + "\n// edited below\n", enabled: 1 } };
  const migrated = api.migrateEffectData(data);
  assert.deepEqual(plain(migrated.zoidiumPlugin), plain(api.pluginIdentity(PLUGIN, { id: "effect" })));
  assert.equal(migrated.properties.fragShader, "void main() {}\n// edited below\n");
  assert.equal(migrated.properties.enabled, 1);
  assert.ok(data.properties.fragShader.includes(marker), "the caller's data is not changed");
  const broken = { type: 1, properties: { fragShader: "// @zoidium-plugin {broken}\n" } };
  assert.equal(api.migrateEffectData(broken).properties.fragShader, broken.properties.fragShader);
  assert.equal(api.migrateEffectData(broken).zoidiumPlugin, undefined);
});

test("a shader effect keeps its identity through load, save, and a copy of the saved data", () => {
  const api = identityApi();
  const effectType = {
    create(type) {
      return {
        type,
        load(data) { this.shader = data?.properties.fragShader; },
        toJSON() { return { type: this.type, properties: { fragShader: this.shader } }; },
      };
    },
  };
  api.installEffectIdentity({ effect: effectType });
  const effect = effectType.create(1);
  effect.load({ type: 1, zoidiumPlugin: api.pluginIdentity(PLUGIN, { id: "effect" }),
    properties: { fragShader: "void main() {}" } });
  effect.shader = "void main() { /* edited by the user */ }";
  const copy = effectType.create(1);
  copy.load(plain(effect));
  assert.deepEqual(plain(copy).zoidiumPlugin, { id: "fixture", effect: "effect", version: "7" });
  // Undo of a delete passes the removed effect itself as the data.
  const restored = effectType.create(1);
  restored.load({ zoidiumPlugin: effect.zoidiumPlugin, properties: { fragShader: effect.shader } });
  assert.deepEqual(plain(restored).zoidiumPlugin, plain(copy).zoidiumPlugin);
  const custom = effectType.create(1);
  custom.load({ type: 1, properties: { fragShader: "void main() {}" } });
  assert.equal("zoidiumPlugin" in plain(custom), false);
});
