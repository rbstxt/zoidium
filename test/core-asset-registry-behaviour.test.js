"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const zlib = require("node:zlib");
const { webcrypto } = require("node:crypto");
const { fixture } = require("./asset-registry-fixture.js");
const { retainedFixture } = require("./asset-retention-fixture.js");
const plain = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function directCategory(f, owner, name, property) {
  const category = new f.PZ.propertyList();
  Object.defineProperty(category, "_zoidiumCategoryName", { value: name });
  property.parent = category;
  category[name] = property;
  f.child(owner, category);
  return category;
}

test("usage paths include plugin categories that are direct children of their owner", () => {
  const f = fixture();
  f.asset("font", { filename: "font.ttf", file: { size: 4, type: "font/ttf" } });
  const clip = f.child(f.project.sequence, new f.Clip("Title"));
  const text = f.child(clip, new f.Obj("Text"));
  f.properties(text, {});
  directCategory(f, text, "Character", new f.Property("Font Family", "font", 8, f.PZ.asset.type.FONT));
  const item = f.api.snapshot().items[0];
  assert.equal(item.usages.length, 1);
  assert.deepEqual(plain(item.usages[0].path), ["Title", "Text", "Character", "Font Family"]);
});

test("assets used by layer inputs, masked layers, closed nested compositions and node graphs are found", () => {
  const f = fixture();
  f.asset("input", { filename: "source.png" });
  f.asset("masked", { filename: "masked.png" });
  f.asset("closed", { filename: "closed.png" });
  f.asset("graph", { filename: "graph.png" });
  f.asset("unused", { filename: "unused.png" });
  f.asset("/assets/textures/particles/unused-preset.png", { source: 3, file: null, url: "/assets/textures/particles/unused-preset.png" });

  const inputLayer = f.child(f.project.sequence, new f.Clip("Input layer"));
  const effect = f.child(inputLayer, new f.Obj("Layer Input"));
  f.properties(effect, {
    source: new f.Property("Source Layer", "", 9),
    sourceImage: new f.Property("Source Image", "input", 8, f.PZ.asset.type.IMAGE),
  });

  const masked = f.child(f.project.sequence, new f.Clip("Masked layer"));
  const maskedObject = f.child(masked, new f.Obj("Masked object"));
  maskedObject.zoidiumMasks = [{ id: "mask-1", kind: "path", mode: "add", properties: { name: "Mask 1" } }];
  f.properties(maskedObject, { image: new f.Property("Image", "masked", 8, f.PZ.asset.type.IMAGE) });

  const material = f.child(f.project.sequence, new f.Obj("Node Material"));
  f.properties(material, {
    graph: new f.Property("Graph", JSON.stringify({ nodes: [{ id: "img", name: "Image node", params: { asset: "graph" } }] }), 7),
    nodeImage: new f.Property("Selected node image", "graph", 8, f.PZ.asset.type.IMAGE),
  });
  f.adapter("material-plus");

  const closedTrack = [{ properties: { name: "Nested composition", image: "closed" } }];
  f.PZ.precomp = {
    entries: () => [{ id: "main", name: "Main", isMain: true, length: 30 }, { id: "nested", name: "Nested", length: 30 }],
    referenceSources: () => [
      { id: "main", name: "Main", editing: false, tracks: [{ properties: { name: "Placement" }, object: { type: 2, compId: "nested" } }] },
      { id: "nested", name: "Nested", editing: false, tracks: closedTrack },
    ],
  };

  const snapshot = f.api.snapshot();
  const byId = new Map(snapshot.items.map(item => [item.id, item]));
  assert.equal(byId.has("/assets/textures/particles/unused-preset.png"), false, "unused built-in files stay hidden");
  assert.deepEqual(plain(byId.get("input").usages.map(usage => usage.path)), [["Input layer", "Layer Input", "Source Image"]]);
  assert.equal(byId.get("masked").usages.length, 1);
  assert.deepEqual(plain(byId.get("masked").usages[0].path), ["Masked layer", "Masked object", "Image"]);
  assert.equal(byId.get("graph").usages.length, 1);
  assert.equal(byId.get("graph").usages[0].plugin, "material-plus/graph-images");
  assert.equal(byId.get("closed").usages.length, 1);
  assert.equal(byId.get("closed").usages[0].revealable, false);
  assert.deepEqual(plain(byId.get("closed").usages[0].composition), { id: "nested", name: "Nested" });
  assert.equal(byId.get("unused").usages.length, 0);
  const nestedUsages = byId.get("comp:nested").usages;
  assert.equal(nestedUsages.length, 1);
  assert.equal(nestedUsages[0].kind, "composition");
  assert.equal(nestedUsages[0].revealable, false);
  assert.deepEqual(plain(nestedUsages[0].path), ['Comp "Main"', "Placement"]);
  assert.equal(snapshot.counts.unused, 1);
});

test("a stale composition usage cannot reveal an unrelated object at the reused address", () => {
  const f = fixture();
  const clip = f.child(f.project.sequence, new f.Clip("V1 Intro"));
  const layer = f.child(clip, new f.Obj("Intro"));
  layer.type = 2;
  layer.compId = "intro";
  f.PZ.precomp = { entries: () => [{ id: "intro", name: "Intro", isMain: false, length: 30 }] };
  const usage = f.api.snapshot().items[0].usages[0];
  assert.equal(usage.kind, "composition");
  assert.equal(usage.revealable, true);

  const impostor = f.child(f.project.sequence, new f.Obj("Unrelated"));
  const lookup = f.project.addressLookup;
  f.project.addressLookup = address => (address && address[0] === usage.address[0] ? impostor : lookup.call(f.project, address));
  layer.parent = null;

  let selectionCalls = 0;
  const classes = () => { const set = new Set(); return { add: key => set.add(key), contains: key => set.has(key) }; };
  const clipEl = { pz_object: clip, classList: classes(), dispatchEvent() { throw new Error("Reveal entered clip drag"); } };
  const ownerRow = { pz_object: impostor, classList: classes(), firstElementChild: {}, parentElement: null };
  const propRow = { pz_object: impostor, scrollIntoView() {}, parentElement: null };
  class Tracks {
    deselectClips() { selectionCalls++; }
    selectClips() { selectionCalls++; }
  }
  class Edit {
    constructor() { this.list = { contains: row => row === ownerRow }; this.options = { selectionFilter: () => true }; }
    deselectItems() { selectionCalls++; }
    selectItems() { selectionCalls++; }
  }
  f.PZ.ui = { timeline: { tracks: Tracks }, edit: Edit };
  f.editor.windows = [{ panel: { timeline: new Tracks(), objects: new Edit() } }];
  f.sandbox.document = {
    querySelectorAll(selector) {
      if (selector === ".clip") return [clipEl];
      if (selector === ".elevatortabs a") return [];
      return [ownerRow, propRow];
    },
  };
  assert.equal(f.api.reveal(usage), false);
  assert.equal(selectionCalls, 0);

  // A plugin reference may give the address of a property inside its owner.
  layer.parent = clip;
  ownerRow.pz_object = layer;
  f.project.addressLookup = () => ({ parent: layer });
  f.api.reveal(usage);
  assert.ok(selectionCalls > 0, "the owner of the addressed property is selected");
});

test("decode and duration statuses distinguish audio failures and ignore zero or negative durations", () => {
  const f = fixture();
  const audio = f.asset("voice", { filename: "voice.wav", file: { size: 3, type: "audio/wav" } });
  const video = f.asset("clip", { filename: "clip.mp4", file: { size: 3, type: "video/mp4" } });
  const fractional = f.asset("fractional", { filename: "sound.wav", file: { size: 3, type: "audio/wav" }, length: 12.5 });
  const zero = f.asset("zero", { filename: "zero.wav", file: { size: 3, type: "audio/wav" }, length: 0 });
  const negative = f.asset("negative", { filename: "negative.wav", file: { size: 3, type: "audio/wav" }, length: -4 });
  f.sandbox.ZoidiumVideoDecodeStatus = {
    get: asset => (asset === audio || asset === video ? "failed" : null),
  };
  const items = new Map(f.api.snapshot().items.map(item => [item.id, item]));
  assert.equal(items.get("voice").status, "failed");
  assert.equal(items.get("voice").error, "This browser cannot decode the audio.");
  assert.equal(items.get("clip").error, "This browser cannot decode the video.");
  assert.equal(items.get("fractional").status, "ready");
  assert.equal(items.get("fractional").info.duration, 12.5);
  assert.equal(items.get("zero").status, "unknown");
  assert.equal(items.get("zero").info.duration, undefined);
  assert.equal(items.get("negative").status, "unknown");
  assert.equal(items.get("negative").info.duration, undefined);
});

test("embedded export keeps its own name and only IES text receives the .ies suffix", async () => {
  const f = fixture();
  const texts = [
    { key: "doc:1", name: "script.txt", bytes: "plain text" },
    { key: "ies:bare", name: "light", bytes: "IESNA:LM-63-2002\n" },
    { key: "ies:named", name: "Lamp.IES", bytes: "IESNA:LM-63-2002\n" },
  ];
  f.api.registerReferences({
    id: "embedded",
    collect(_project, emit) {
      for (const entry of texts) {
        emit({ key: entry.key, bytes: entry.bytes, item: { kind: entry.key.startsWith("ies:") ? "ies" : "text", source: "embedded", name: entry.name, mime: "text/plain" } });
      }
    },
  });
  f.api.snapshot();
  const doc = await f.api.exportFile("doc:1");
  assert.equal(await doc.blob.text(), "plain text");
  assert.equal(doc.filename, "script.txt");
  assert.equal((await f.api.exportFile("ies:bare")).filename, "light.ies");
  assert.equal((await f.api.exportFile("ies:named")).filename, "Lamp.IES");
});

test("concurrent reload of an embedded adapter item shares one operation", async () => {
  const f = fixture();
  let reloads = 0;
  f.api.registerReferences({
    id: "embedded",
    collect(_project, emit) { emit({ key: "custom", item: { kind: "custom", source: "embedded", name: "Custom" } }); },
    async reload(key) {
      assert.equal(key, "custom");
      reloads += 1;
    },
  });
  const first = f.api.reload("custom");
  const second = f.api.reload("custom");
  assert.equal(second, first);
  assert.equal(reloads, 1);
  assert.equal((await first).ok, true);
  assert.equal((await second).ok, true);
  await flush();
  f.flush();
  assert.equal(f.api.snapshot().items[0].status, "ready");
});

function presetFixture() {
  const f = retainedFixture();
  f.sandbox.crypto = webcrypto;
  const blobUrls = f.sandbox.URL;
  f.sandbox.URL = class extends URL {
    static createObjectURL(file) { return blobUrls.createObjectURL(file); }
    static revokeObjectURL(url) { return blobUrls.revokeObjectURL(url); }
  };
  const served = new Map();
  f.sandbox.fetch = async url => {
    const bytes = served.get(url);
    return bytes ? { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(bytes).buffer } : { ok: false, status: 404 };
  };
  function preset(url, bytes) {
    served.set(url.slice(1), bytes);
    return f.project.assets.list[url] = { key: url, url, filename: "", source: 3, file: null, data: new Map(), references: 1, mediaReferences: 0 };
  }
  return { ...f, preset };
}

test("Consolidate reports a duplicate used only in a closed composition as skipped, not consolidated", async () => {
  const f = presetFixture();
  const keep = f.preset("/assets/textures/particles/circle_soft.png", "same bytes");
  const duplicate = await f.add("copy.png", "image/png", "same bytes");
  const live = f.child(f.project.sequence, new f.Obj("Particles"));
  f.properties(live, { texture: new f.Property("Texture", keep.key, 8, f.PZ.asset.type.IMAGE) });
  f.PZ.precomp = {
    entries: () => [{ id: "main", name: "Main", isMain: true, length: 30 }],
    referenceSources: () => [{ id: "main", name: "Main", editing: false, tracks: [{ properties: { name: "Closed layer", image: duplicate.key } }] }],
  };
  const before = f.editor.history.undoStack.length;
  const result = await f.api.consolidate();
  assert.equal(result.ok, true);
  assert.equal(result.consolidated, 0);
  assert.deepEqual(plain(result.groups), []);
  assert.deepEqual(plain(result.removed), []);
  assert.deepEqual(plain(result.skipped.map(entry => [entry.id, entry.reason])), [[duplicate.key, "closed-composition"]]);
  assert.equal(f.project.assets.list[duplicate.key], duplicate);
  assert.equal(f.editor.history.undoStack.length, before, "no history step for a refused duplicate");
});

test("Collect Files resolves duplicate folder names and the ZIP writer stores folder, UTF-8 and empty entries", async () => {
  const f = retainedFixture();
  try {
    const a = await f.add("same.png", "image/png", "first");
    const b = await f.add("same.png", "image/png", "second");
    const shots = f.api.createFolder("Shots");
    const second = f.api.createFolder("shots");
    f.api.moveItems([a.key], shots);
    f.api.moveItems([b.key], second);
    const result = await f.api.collectFiles({ name: "Folders" });
    assert.equal(result.ok, true);
    const bytes = Buffer.from(await result.blob.arrayBuffer());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = bytes.byteLength - 22;
    const count = view.getUint16(end + 10, true);
    let offset = view.getUint32(end + 16, true);
    const entries = new Map();
    for (let i = 0; i < count; i++) {
      const nameLength = view.getUint16(offset + 28, true);
      const local = view.getUint32(offset + 42, true);
      const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const size = view.getUint32(offset + 24, true);
      entries.set(name, bytes.subarray(start, start + size));
      offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    }
    assert.deepEqual(Array.from(entries.keys()).sort(), [
      "Collect Files Report.txt", "Shots/", "Shots/same.png", "shots (2)/", "shots (2)/same.png",
    ]);
    assert.equal(entries.get("Shots/same.png").toString("utf8"), "first");
    assert.equal(entries.get("shots (2)/same.png").toString("utf8"), "second");
  } finally { f.api.dispose(); }

  const zipFixture = fixture();
  const zip = zipFixture.sandbox.ZoidiumAssetRegistryParts.zip;
  const binary = new Uint8Array([0, 255, 1, 128]);
  assert.equal(zip.crc32(binary), zlib.crc32(binary));
  assert.equal(zip.crc32(binary.subarray(2), zip.crc32(binary.subarray(0, 2))), zlib.crc32(binary));
  const archive = await zip.create([
    { path: "dir/" },
    { path: "dir/é.bin", blob: new Blob([binary]) },
    { path: "empty.txt", blob: new Blob([]) },
  ]);
  assert.equal(archive.type, "application/zip");
  assert.ok(archive.size > 0);
  zipFixture.api.dispose();
});

test("Reload rebuilds font and shader consumers; folder labels clamp to the 16-color range", async () => {
  const f = fixture();
  const parts = f.sandbox.ZoidiumAssetRegistryParts;
  const font = f.asset("font", { filename: "font.ttf", file: { size: 4, type: "font/ttf" } });
  const text = f.child(f.project.sequence, new f.Obj("Text"));
  text.font = { asset: font };
  await parts.rebuildConsumers(f.PZ, f.project, font, "font");
  assert.equal(text.fontNeedsUpdate, true);
  assert.equal(text.geometryNeedsUpdate, true);
  assert.equal(text.shapesNeedUpdate, true);

  const shaderAsset = f.asset("shader", { filename: "effect.frag", file: { size: 4, type: "text/plain" } });
  const wrapper = { asset: shaderAsset, data: { shader: "new shader" } };
  const vertexWrapper = { asset: shaderAsset, data: { shader: "new vertex" } };
  const effect = f.child(f.project.sequence, new f.Obj("Shader"));
  effect.fragShader = wrapper;
  effect._vertShader = vertexWrapper;
  effect.pass = { material: { fragmentShader: "old", vertexShader: "old", needsUpdate: false } };
  effect.threeObj = { fragmentShader: "old", vertexShader: "old", needsUpdate: false };
  await parts.rebuildConsumers(f.PZ, f.project, shaderAsset, "shader");
  assert.equal(effect.pass.material.fragmentShader, "new shader");
  assert.equal(effect.pass.material.vertexShader, "new vertex");
  assert.equal(effect.pass.material.needsUpdate, true);
  assert.equal(effect.threeObj.fragmentShader, "new shader");
  assert.equal(effect.threeObj.vertexShader, "new vertex");

  const folder = retainedFixture();
  try {
    await folder.add("logo.png", "image/png");
    const outer = folder.api.createFolder("Outer");
    assert.ok(folder.api.moveItems(["logo.png"], outer));
    assert.ok(folder.api.moveItems(["logo.png"], null));
    assert.equal(folder.api.snapshot().items[0].folder, null);
    const labels = [];
    for (const value of [0, 16, 17, -2, 3.6, "bad"]) {
      folder.api.setLabel(["logo.png"], value);
      labels.push(folder.api.snapshot().items[0].label);
    }
    assert.deepEqual(labels, [0, 16, 0, 0, 4, 0]);
  } finally { folder.api.dispose(); }
});
