"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { nativeHost, cache, core } = require("./expressions-plus-harness");

const skip = !fs.existsSync(core) && "needs the CM3 resource cache";
const part = (name, z) => `o ${name}\nv -1 -1 ${z}\nv 1 -1 ${z}\nv 0 1 ${z}\n`;
const box = part("One", 0) + "f 1 2 3\n" + part("Two", 4) + "f 4 5 6\n";

class FileReader {
  readAsText(blob) { blob.text().then(result => this.onload({ target: { result } })); }
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => this.onload({ target: { result } })); }
}

// CM3's own importOBJ() and asset list, with the registry on top.
function importer() {
  const { PZ, THREE, context } = nativeHost(), live = new Set();
  Object.assign(context, {
    Blob, FileReader, crypto: globalThis.crypto, WeakRef, FinalizationRegistry, window: { addEventListener() {} },
    navigator: {}, document: {}, CSS: { supports: () => true }, Image: class {},
    URL: { createObjectURL(blob) { const url = "blob:" + live.size; live.add(url); return url; }, revokeObjectURL: url => live.delete(url) },
    ZoidiumPluginApis: { props: { cloneJson: value => JSON.parse(JSON.stringify(value)) } },
  });
  context.console.time = context.console.timeEnd = () => {};
  vm.runInContext(fs.readFileSync(path.join(cache, "ui-1.0.72.js"), "utf8"), context);
  PZ.zoidium = { define(name, api) { this[name] = api; } };
  vm.runInContext(fs.readFileSync(require.resolve("../plugins/core/object3d-registry.js"), "utf8"), context);
  const project = new PZ.project();
  async function importObj(text) {
    const editor = { project, showFilePicker(done) { done({ currentTarget: { files: [new File([text], "model.obj")] } }); } };
    return PZ.ui.edit.importOBJ.call({ editor });
  }
  return { PZ, THREE, project, live, importObj, keys: () => Object.keys(project.assets.list) };
}
const geometries = model => model.objects.map(object => object.properties.geometryProperties.customGeometry);

test("importing the same OBJ again adds no asset and no Blob URL", { skip }, async () => {
  const { importObj, keys, live } = importer();
  const first = geometries(await importObj(box));
  assert.equal(new Set(first).size, 2, "two different parts");
  assert.deepEqual([keys().length, live.size], [2, 2]);
  for (let i = 0; i < 3; i += 1) assert.deepEqual(geometries(await importObj(box)), first);
  assert.deepEqual([keys().length, live.size], [2, 2]);
});

test("different OBJ files keep their own assets, uuids and vertices", { skip }, async () => {
  const { importObj, THREE, keys } = importer();
  const assets = [...geometries(await importObj(box)), ...geometries(await importObj(part("One", 7) + "f 1 2 3\n"))];
  assert.equal(keys().length, 3);
  const saved = await Promise.all(assets.map(async asset => JSON.parse(await asset.file.text())));
  assert.equal(new Set(saved.map(json => json.uuid)).size, 3);
  for (const json of saved) assert.match(json.uuid, /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/);
  assert.deepEqual(saved.map(json => new THREE.BufferGeometryLoader().parse(json).attributes.position.array[2]), [0, 4, 7]);
});

test("a geometry file that the user picks keeps its bytes", { skip }, async () => {
  const { PZ, project } = importer();
  const text = '{"metadata":{"type":"BufferGeometry"},"uuid":"00000000-0000-4000-8000-000000000000","data":{}}';
  const file = new File([text], "shape.json", { type: "application/json" });
  assert.equal((await project.assets.createFromFile(PZ.asset.type.GEOMETRY, file)).file, file);
  const other = new Blob(['{"uuid":1}'], { type: "application/json" });
  assert.equal((await project.assets.createFromFile(PZ.asset.type.GEOMETRY, other)).file, other);
});
