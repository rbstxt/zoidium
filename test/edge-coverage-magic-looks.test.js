"use strict";

// Magic Looks: .cube text variants, the saved instance chain, and the project
// asset holds of an imported LUT.

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const pluginDir = path.join(__dirname, "../plugins/magic-looks");
const model = require("../plugins/magic-looks/looks-instances.js");
const Looks = {};
for (const file of ["looks-cube.js", "looks-color.js", "looks-tools.js", "looks-lut-assets.js"]) {
  new Function("Looks", fs.readFileSync(path.join(pluginDir, file), "utf8"))(Looks);
}
const { tools } = Looks;

const ROWS = ["0 0 0", "1 0 0", "0 1 0", "1 1 0", "0 0 1", "1 0 1", "0 1 1", "1 1 1"];
const cubeText = (rows = ROWS, eol = "\n") => ["LUT_3D_SIZE 2", ...rows].join(eol);

test("cube text parses the same with every line ending, a BOM and inline comments", () => {
  const expected = Looks.cube.parseCubeLut(cubeText());
  for (const text of [cubeText(ROWS, "\r\n"), cubeText(ROWS, "\r"), "﻿" + cubeText(),
    cubeText(ROWS.map(row => `\t${row.replaceAll(" ", "   ")}  # note`)), cubeText() + "\n\n \n",
    cubeText().replace("LUT_3D_SIZE", "lut_3d_size"), cubeText(ROWS.map(row => row.replaceAll("1", "+1.e0")))]) {
    assert.deepEqual(Looks.cube.parseCubeLut(text), expected);
  }
  assert.equal(Looks.cube.parseCubeLut('TITLE "A # B"\n' + cubeText()).title, "A # B");
});

test("cube input that is not a complete table is rejected", () => {
  for (const text of [null, undefined, 4, {}, "", "# only a comment", cubeText(ROWS.slice(1)),
    cubeText([...ROWS, "0 0 0"]), cubeText(["nan 0 0", ...ROWS.slice(1)]),
    cubeText(["0x1 0 0", ...ROWS.slice(1)]), cubeText(["0 0", ...ROWS.slice(1)]),
    "DOMAIN_MIN 1 1 1\nDOMAIN_MAX 0 0 0\n" + cubeText(), "DOMAIN_MIN 0 0 0\nDOMAIN_MAX 0 1 1\n" + cubeText()]) {
    assert.throws(() => Looks.cube.parseCubeLut(text), /Invalid \.cube LUT/);
  }
});

test("atlas sampling clamps colors outside the domain, including infinite ones", () => {
  const atlas = Looks.cube.buildAtlas(Looks.cube.parseCubeLut(
    "DOMAIN_MIN -1 -1 -1\nDOMAIN_MAX 3 3 3\n" + cubeText()));
  assert.deepEqual(Looks.cube.sampleAtlas(atlas, -Infinity, -5, -1), [0, 0, 0]);
  assert.deepEqual(Looks.cube.sampleAtlas(atlas, Infinity, 9, 3), [1, 1, 1]);
  assert.deepEqual(Looks.cube.sampleAtlas(atlas, 1, 1, 1), [0.5, 0.5, 0.5]);
});

test("every atlas layout holds all blue slices", () => {
  for (let size = Looks.cube.MIN_SIZE; size <= Looks.cube.MAX_SIZE; size++) {
    const layout = Looks.cube.layoutFor(size);
    assert.ok(layout.cols * layout.rows >= size, String(size));
    assert.ok(layout.width <= 2048 && layout.height <= 2048, `size ${size} fits a small GPU`);
  }
});

test("damaged chain text falls back, and unknown or repeated tools are dropped", () => {
  for (const text of [null, undefined, "", "{", "null", "{}", '"curves"', "7"]) {
    assert.deepEqual(tools.parseChain(text), tools.defaultChain());
  }
  assert.deepEqual(tools.parseChain('["curves","missing",null,3,"curves","__proto__","lut"]'), ["curves", "lut"]);
  assert.deepEqual(tools.parseChain("[]"), [], "an authored empty chain stays empty");
  const chain = tools.defaultChain().reverse();
  assert.deepEqual(tools.parseChain(tools.serializeChain(chain)), chain);
});

test("a saved chain never reuses an instance ID, even with a damaged counter", () => {
  for (const nextId of [undefined, null, NaN, -3, 0, 2, "9", 1.5, Infinity]) {
    const saved = { version: 1, nextId, order: [{ id: "i7", tool: "curves" }, { id: "i2", tool: "lut" }] };
    const next = model.append(saved, "curves", tools);
    assert.equal(next.order.at(-1).id, "i8", String(nextId));
    assert.equal(saved.order.length, 2, "the saved chain does not change");
  }
  const last = { version: 1, nextId: 5, order: [{ id: "i999999999", tool: "curves" }] };
  assert.throws(() => model.append(last, "curves", tools), /full/);
});

test("chain edits accept missing IDs and indexes outside the chain", () => {
  let chain = model.empty();
  for (const tool of ["curves", "lut", "contrast"]) chain = model.append(chain, tool, tools);
  const ids = value => value.order.map(item => item.id);
  assert.deepEqual(ids(model.move(chain, "i1", 99, tools)), ["i2", "i3", "i1"]);
  assert.deepEqual(ids(model.move(chain, "i3", -5, tools)), ["i3", "i1", "i2"]);
  assert.deepEqual(model.move(chain, "i9", 0, tools), chain);
  assert.deepEqual(model.remove(chain, "i9", tools), chain);
  assert.equal(model.selection(model.empty(), "i1", chain.order), undefined);
  assert.equal(model.selection(chain, undefined), "i1");
  assert.deepEqual(model.plan([]), []);
  assert.deepEqual(model.plan(chain.order, () => false), []);
});

function lutEffect(file) {
  const asset = { key: "lut-1", file, holds: 0 };
  const uniform = () => ({ value: { set(...values) { this.values = values; } } });
  const effect = {
    parentProject: { assets: { load() { asset.holds++; return asset; }, unload(item) { item.holds--; } } },
    properties: { lutData: { get: () => asset.key }, lutName: { get: () => Looks.cube.CUSTOM_NAME } },
    pass: { uniforms: { u_lutConfig: uniform(), u_lutDomMin: uniform(), u_lutDomMax: uniform(),
      u_lutAtlasR: {}, u_lutAtlasG: {}, u_lutAtlasB: {} } },
  };
  const textures = [];
  const THREE = { DataTexture: class { constructor() { this.disposals = 0; textures.push(this); }
    dispose() { this.disposals++; } } };
  return { asset, effect, textures, lut: Looks.lutAssets.create(effect, {}, THREE, null) };
}
const fileOf = text => ({ size: text.length, text: async () => text });

test("repeated disposal releases each LUT hold and texture once", async () => {
  const { asset, effect, textures, lut } = lutEffect(fileOf(cubeText()));
  await lut.prepare(0);
  await lut.prepare(0);
  assert.equal(asset.holds, 1);
  assert.equal(textures.length, 3);
  lut.dispose();
  lut.dispose();
  lut.update(0);
  await lut.reload(asset.key, asset);
  assert.equal(asset.holds, 0);
  assert.deepEqual(textures.map(texture => texture.disposals), [1, 1, 1]);
  assert.equal(effect._looksCubeAtlas, null);
  await assert.rejects(lut.importFile(fileOf(cubeText())), /unloaded/);
});

test("disposal while a LUT file loads uploads nothing", async () => {
  let finish;
  const { asset, effect, textures, lut } = lutEffect({ size: 1, text: () => new Promise(done => { finish = done; }) });
  const loading = lut.prepare(0);
  await Promise.resolve();
  lut.dispose();
  finish(cubeText());
  await loading;
  assert.equal(asset.holds, 0);
  assert.equal(textures.length, 0);
  assert.equal(effect._looksCubeAtlas, null);
});

test("missing, oversized and unreadable LUT files report an error and bypass the LUT", async () => {
  const failed = { size: 1, text: async () => { throw new Error("read failed"); } };
  for (const file of [null, { size: Looks.cube.MAX_TEXT_LENGTH + 1 }, failed, fileOf("not a LUT")]) {
    const { effect, textures, lut } = lutEffect(file);
    await lut.prepare(0);
    assert.ok(effect._looksCubeError);
    assert.deepEqual(effect.pass.uniforms.u_lutConfig.value.values, [0, 0, 0]);
    assert.equal(textures.length, 0);
    lut.dispose();
  }
});

test("an effect without a project waits for no LUT and refuses an import", async () => {
  const { effect, lut } = lutEffect(fileOf(cubeText()));
  Object.defineProperty(effect, "parentProject", { get() { throw new Error("detached"); } });
  await lut.prepare(0);
  assert.equal(effect._looksCubeAtlas, null);
  await assert.rejects(lut.importFile(fileOf(cubeText())), /unloaded/);
  assert.doesNotThrow(() => lut.dispose());
});
