"use strict";
require("./migrate-test-apis.js").ensureMainRealmApis();

// Detach guards: Material+ image release (graph-images releaseImages and
// prepareImages) and surface unload/setImage must not throw when the
// material's clip was deleted (parentProject getter throws). Attached calls
// keep their previous asset load/unload behavior.

const assert = require("node:assert/strict");
const test = require("node:test");

const attachGraphImages = require("../plugins/material-plus/graph-images.js");
const installSurfaceMaterial = require("../plugins/material-plus/surface-material.js");

function detachedParentProject() {
  return {
    get parentProject() {
      throw new TypeError("Cannot read properties of null (reading 'parentObject')");
    },
  };
}

function graphWorld() {
  const calls = { unloaded: [], loaded: [] };
  const assets = {
    load(key) { calls.loaded.push(key); return { url: key }; },
    unload(asset) { calls.unloaded.push(asset); },
  };
  const PZ = {
    asset: {
      image: class {
        constructor(asset) { this.asset = asset; this.data = {}; }
        getImage() { return {}; }
        get loading() { return Promise.resolve(); }
      },
    },
  };
  const nodes = {};
  attachGraphImages(nodes, { PZ, document: {}, newBuffer: (size) => new Uint8Array(size) });
  return { nodes, assets, calls };
}

test("releaseImages unloads cached assets for an attached material", () => {
  const { nodes, assets, calls } = graphWorld();
  const asset = { url: "graph-asset" };
  const material = { parentProject: { assets } };
  nodes.getImageCache(material).one = { asset };
  nodes.releaseImages(material);
  assert.deepEqual(calls.unloaded, [asset]);
  assert.deepEqual(Object.keys(nodes.getImageCache(material)), []);
});

test("releaseImages does not throw for a detached material", () => {
  const { nodes, calls } = graphWorld();
  const material = Object.assign(detachedParentProject(), {});
  nodes.getImageCache(material).one = { asset: { url: "graph-asset" } };
  assert.doesNotThrow(() => nodes.releaseImages(material));
  assert.deepEqual(calls.unloaded, []);
  assert.deepEqual(Object.keys(nodes.getImageCache(material)), []);
});

test("prepareImages drops stale entries without a project for a detached material", async () => {
  const { nodes } = graphWorld();
  const material = Object.assign(detachedParentProject(), {});
  nodes.getImageCache(material).stale = {
    asset: { url: "stale" },
    disposed: false,
    loaded: { loading: Promise.resolve(), getImage: () => ({}) },
    loading: Promise.resolve(),
  };
  await assert.doesNotReject(nodes.prepareImages({ nodes: [{ params: {} }] }, material));
  assert.deepEqual(Object.keys(nodes.getImageCache(material)), []);
});

test("surface unload releases slot assets for an attached material", () => {
  const calls = [];
  const donor = {
    parentProject: { assets: { unload(asset) { calls.push(asset); } } },
    pzImages: { texture: { url: "slot" }, ao: null },
    pzTextures: { texture: { dispose() {} }, ao: null },
    pzGraphTextures: {},
    threeObj: { envMap: null, dispose() {} },
  };
  installSurfaceMaterial(donor, {});
  donor.unload();
  assert.deepEqual(calls, [{ url: "slot" }]);
  assert.equal(donor.pzImages.texture, null);
});

test("surface unload does not throw for a detached material", () => {
  const donor = Object.assign(detachedParentProject(), {
    pzImages: { texture: { url: "slot" }, ao: null },
    pzTextures: { texture: { dispose() {} }, ao: null },
    pzGraphTextures: {},
    threeObj: { envMap: null, dispose() {} },
  });
  installSurfaceMaterial(donor, {});
  assert.doesNotThrow(() => donor.unload());
  assert.equal(donor.pzImages.texture, null);
});

test("surface setImage does not throw for a detached material", () => {
  const donor = Object.assign(detachedParentProject(), {
    pzImages: { texture: { url: "slot" }, ao: null },
    pzTextures: { texture: { dispose() {} }, ao: null },
  });
  installSurfaceMaterial(donor, {});
  let result;
  assert.doesNotThrow(() => { result = donor.setImage("texture", "next-url"); });
  assert.equal(result, null);
  assert.equal(donor.pzImages.texture, null);
});

test("Image+ transparency follows the native option value", async () => {
  const { harness } = require("./material-node-harness.js");
  const h = harness();
  require("../plugins/material-plus/image-plus.js").activate(h.context);
  const material = h.material("imageplus");
  try {
    (await h.PZ.material.fnList.imageplus).call(material);
    material.load();
    material.properties.transparent.set("1");
    material.update(0);
    assert.equal(material.threeObj.transparent, true);
    material.properties.transparent.set("0");
    material.update(0);
    assert.equal(material.threeObj.transparent, false);
  } finally { material.unload(); for (const dispose of h.dispose.reverse()) dispose(); }
});

test("surface environment cleanup skips project assets for a detached material", () => {
  const installSurfaceControls = require("../plugins/material-plus/surface-controls.js");
  let disposed = 0;
  const PZ = {
    property: { type: new Proxy({}, { get: (_target, key) => String(key) }) },
    asset: { type: { IMAGE: "image" } },
  };
  const donor = Object.assign(detachedParentProject(), {
    props: {},
    properties: { environment: { get: () => "environment" } },
    threeObj: {},
    initReflection() {},
    updateDefines() {},
    pzEnvironment: { asset: { key: "old" }, texture: { dispose() { disposed += 1; } } },
  });
  installSurfaceControls(donor, { PZ, THREE: {}, document: {} });
  assert.doesNotThrow(() => donor.pzDisposeEnvironment());
  assert.equal(disposed, 1);
  assert.doesNotThrow(() => donor.pzLoadEnvironment());
});

test("Node Material updates and unloads without throwing for a detached material", async () => {
  const { harness } = require("./material-node-harness.js");
  const NodeMaterial = require("../plugins/material-plus/node-material.js");
  const h = harness();
  NodeMaterial.activate(h.context);
  const material = h.material("nodes");
  try {
    (await h.PZ.material.fnList.nodes).call(material);
    material.load();
    material.properties.useNodeGraph.set(0);
    Object.defineProperty(material, "parentProject", {
      configurable: true,
      get() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
    });
    assert.doesNotThrow(() => material.update(0));
    material.pzImages = { texture: { key: "slot" } };
    assert.doesNotThrow(() => material.unload());
  } finally { for (const dispose of h.dispose.reverse()) dispose(); }
});

test("PBR+ texture changes and unload ignore a detached project", async () => {
  const { harness } = require("./material-node-harness.js");
  const NodeMaterial = require("../plugins/material-plus/node-material.js");
  const Pbr = require("../plugins/material-plus/pbr-plus.js");
  const h = harness();
  NodeMaterial.activate(h.context);
  Pbr.activate(h.context);
  const material = h.material("pbrplus");
  try {
    (await h.PZ.material.fnList.pbrplus).call(material);
    material.load();
    Object.defineProperty(material, "parentProject", {
      configurable: true,
      get() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
    });
    assert.doesNotThrow(() => material.properties.texture.set("image"));
    assert.doesNotThrow(() => material.properties.environment.set("environment"));
    assert.doesNotThrow(() => material.unload());
  } finally { for (const dispose of h.dispose.reverse()) dispose(); }
});

test("Matcap load ignores a detached project", async () => {
  const { harness } = require("./material-node-harness.js");
  const Matcap = require("../plugins/material-plus/material-plus.js");
  const h = harness();
  class ShaderMaterial {
    constructor(options) { Object.assign(this, options); }
    dispose() {}
  }
  class Vector3 {
    constructor(x, y, z) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; }
  }
  Object.assign(h.context.window.THREE, { ShaderMaterial, Vector3 });
  Matcap.activate(h.context);
  const material = h.material("matcap");
  try {
    Object.defineProperty(material, "parentProject", {
      configurable: true,
      get() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
    });
    (await h.PZ.material.fnList.matcap).call(material);
    assert.doesNotThrow(() => material.load({ properties: { matcap: "image" } }));
    assert.equal(material.matcapAsset, null);
    assert.doesNotThrow(() => material.unload());
  } finally {
    for (const dispose of h.dispose.reverse()) dispose();
    Matcap.deactivate();
  }
});

test("Image+ unload and texture changes ignore a detached project", async () => {
  const { harness } = require("./material-node-harness.js");
  const ImagePlus = require("../plugins/material-plus/image-plus.js");
  const h = harness();
  ImagePlus.activate(h.context);
  const material = h.material("imageplus");
  try {
    (await h.PZ.material.fnList.imageplus).call(material);
    material.load();
    material.properties.texture.set("first-image");
    assert.ok(material.threeObj.map, "attached material loads its texture");
    Object.defineProperty(material, "parentProject", {
      configurable: true,
      get() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
    });
    assert.doesNotThrow(() => material.properties.texture.set("second-image"));
    assert.doesNotThrow(() => material.unload());
  } finally { for (const dispose of h.dispose.reverse()) dispose(); }
});
