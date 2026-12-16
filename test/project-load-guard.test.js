"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "plugins/core/project-load-guard.js"), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));

// The parts of CM3 that read a saved project, with the same missing checks.
function realm(fetch) {
  const notes = [], warnings = [], listeners = {};
  class Base {
    constructor() { this.properties = { name: { set: value => { this.label = value; } } }; this.children = [this.properties]; }
    get parentProject() { return this.project; }
    unload() { this.unloaded = true; }
  }
  class Property {
    constructor(definition) { this.definition = definition; this.defaultTween = 1; }
    load(data) { this.loaded = data; }
  }
  Property.type = { NUMBER: 0, VECTOR2: 1, OPTION: 6, TEXT: 7 };
  Property.static = class extends Property { load(data) { super.load(data); } };
  Property.dynamic = class extends Property {};
  Property.dynamic.keyframes = class extends Property.dynamic { load(data) { super.load(data); for (const key of data?.keyframes || []) void key.value; } };
  Property.dynamic.group = class extends Property.dynamic { load(data) { super.load(data); } };
  const PZ = { property: Property, tween: { easingList: [{}, {}] }, project: class {
    load(data) {
      this.items = [];
      for (const entry of data.items || []) {
        const object = PZ[entry.family || "object3d"].create(entry.type);
        object.project = this;
        this.items.push(object);
        object.loading = object.load(entry);
      }
    }
    toJSON() { return { assets: {}, media: [], sequence: {}, items: this.items }; }
  } };
  for (const family of ["effect", "material", "object3d"]) {
    const type = PZ[family] = class extends Base {
      async load(data) {
        if (!type.fnList[this.type]) type.fnList[this.type] = new Promise(() => {});
        (await type.fnList[this.type]).call(this);
        await this.load(data);
      }
    };
    type.fnList = {};
    type.create = id => { const object = typeof id === "number" ? new { 0: PZ.solid }[id]() : new type(); object.type = id; return object; };
  }
  PZ.solid = class extends PZ.object3d {
    load(data) { this.size = data.size.length; }
    toJSON() { return { type: this.type, size: this.size }; }
  };
  PZ.ui = { history: class { undo() { return this.command(); } redo() { return this.command(); } } };
  const context = { PZ, fetch, notes, THREE: { Object3D: class {} }, console: { warn: (...args) => warnings.push(args) }, setTimeout: run => run(),
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    addEventListener: (type, listener) => { listeners[type] = listener; },
    dispatchEvent: event => notes.push(event.detail) };
  context.window = context;
  vm.runInNewContext(source, context);
  const opened = project => listeners["zoidium:project-changed"]({ detail: { reason: "open", editor: { project } } });
  return { PZ, notes, warnings, opened, context };
}
const offline = async () => { throw new TypeError("Failed to fetch"); };

test("an object that cannot load keeps its data and leaves the others alone", () => {
  const { PZ, notes, opened } = realm(offline), project = new PZ.project();
  const future = { type: 42, size: [1], later: { deep: true } }, broken = { type: 0, size: null };
  project.load({ items: [{ type: 0, size: [1, 2] }, future, broken] });
  assert.equal(project.items[0].size, 2);
  assert.deepEqual(plain(project).items, [{ type: 0, size: 2 }, future, broken]);
  assert.doesNotThrow(() => { project.items[1].update(0); project.items[2].unload(); });
  opened(project);
  assert.match(notes[0].message, /3D object "42", 3D object "0"\. Saving keeps their data\./);
  opened(project);
  assert.equal(notes.length, 1, "the user is told once");
});

test("a light or a shape of an unknown kind becomes inactive", () => {
  const { PZ } = realm(offline);
  PZ.object3d.light = class extends PZ.object3d {
    load(data) { this.objectType = data.objectType; if (data.objectType === 1) { this.threeObj = {}; this.properties.color = {}; } }
    toJSON() { return { type: 3, objectType: this.objectType }; }
  };
  PZ.object3d.shape = class extends PZ.object3d {
    load(data) { this.objectType = data.objectType; this.properties.geometryProperties = data.objectType === 1 ? { box_size: {} } : {}; }
    toJSON() { return { type: 4, objectType: this.objectType }; }
  };
  const create = PZ.object3d.create;
  PZ.object3d.create = type => type === 3 || type === 4 ? Object.assign(new PZ.object3d[type === 3 ? "light" : "shape"](), { type }) : create(type);
  const project = new PZ.project(), items = [3, 4].flatMap(type => [1, 50].map(objectType => ({ type, objectType, later: 1 })));
  project.load({ items });
  assert.deepEqual(project.items.map(item => !!item._zoidiumUnavailable), [false, true, false, true]);
  assert.deepEqual(plain(project).items, [{ type: 3, objectType: 1 }, items[1], { type: 4, objectType: 1 }, items[3]]);
});

test("a light that has a sky color in place of a color stays available", () => {
  const { PZ } = realm(offline), create = PZ.object3d.create;
  PZ.object3d.light = class extends PZ.object3d {
    load() { this.threeObj = {}; this.properties.skyColor = {}; this.properties.groundColor = {}; }
    toJSON() { return { type: "zoidium:trapcode-suite/hemisphere-light" }; }
  };
  PZ.object3d.create = type => type === "zoidium:trapcode-suite/hemisphere-light" ? Object.assign(new PZ.object3d.light(), { type }) : create(type);
  const project = new PZ.project();
  project.load({ items: [{ type: "zoidium:trapcode-suite/hemisphere-light", objectType: 5 }] });
  assert.equal(!!project.items[0]._zoidiumUnavailable, false);
});

test("a shape or a shape style of an unknown type can be drawn", () => {
  const { PZ } = realm(offline), project = new PZ.project();
  for (const family of ["shape", "draw"]) {
    const Base = PZ[family] = class { load() {} toJSON() { return { type: this.type }; } };
    Base.create = type => Object.assign(type === 0 ? new class extends Base {}() : new Base(), { type });
    const items = [{ family, type: 0 }, { family, type: "zoidium:future/shape", later: 1 }];
    project.load({ items });
    assert.deepEqual(plain(project).items, [{ type: 0 }, items[1]]);
    assert.doesNotThrow(() => project.items[1].draw(0, {}));
  }
});

test("create() outside of a load still refuses an unknown type, and undo keeps it", () => {
  const { PZ } = realm(offline);
  assert.throws(() => PZ.object3d.create(42));
  const history = new PZ.ui.history();
  history.command = () => { const object = PZ.object3d.create(42); object.load({ type: 42, later: 1 }); return object; };
  assert.deepEqual(plain(history.undo()), { type: 42, later: 1 });
  assert.throws(() => PZ.object3d.create(42));
});

test("an effect whose file cannot be read settles, keeps its data and can load later", async () => {
  let online = false, requests = 0;
  const { PZ } = realm(async url => {
    requests++;
    if (!online) return { ok: false, status: 404 };
    return { ok: true, text: async () => "this.load = function (data) { this.value = data.value; };" };
  });
  const create = () => { const effect = PZ.effect.create("future-glow"); return effect; };
  const effect = create();
  await effect.load({ type: "future-glow", value: 3 });
  assert.deepEqual(plain(effect), { type: "future-glow", value: 3 });
  assert.equal(effect.pass, null);
  await Promise.resolve();
  online = true;
  const second = create();
  await second.load({ type: "future-glow", value: 4 });
  assert.equal(second.value, 4);
  assert.equal(requests, 2);
});

test("a type file is requested again after a network error, but not while offline", async () => {
  for (const [onLine, retries] of [[true, 1], [false, 0]]) {
    const { PZ, context } = realm(offline);
    let count = 0;
    context.navigator = { onLine };
    context.ZoidiumAssetRegistryParts = { fetch: { retry: task => { count++; return task(); } } };
    const effect = PZ.effect.create("swirl");
    await effect.load({ type: "swirl" });
    assert.equal(count, retries);
    assert.equal(effect._zoidiumUnavailable, true);
  }
});

test("a file that is not a script counts as missing", async () => {
  const { PZ } = realm(async () => ({ ok: true, text: async () => "<!doctype html>" }));
  const material = PZ.material.create("future");
  await material.load({ type: "future", properties: { a: 1 } });
  assert.deepEqual(plain(material), { type: "future", properties: { a: 1 } });
});

test("settings of the wrong type take the default, valid ones pass unchanged", () => {
  const { PZ } = realm(offline), T = PZ.property.type;
  const read = (Type, definition, data) => { const property = new Type(definition); property.load(data); return property.loaded; };
  const number = { type: T.NUMBER, value: 5 }, pair = { type: T.VECTOR2, value: [1, 2] };
  for (const data of [0, -3, "7", true, undefined, null, { value: 4 }]) assert.equal(read(PZ.property.static, number, data), data);
  for (const data of ["x", {}, []]) assert.equal(read(PZ.property.static, number, data), undefined);
  assert.equal(read(PZ.property.static, { type: T.OPTION, value: 0 }, "BLEND"), "BLEND");
  assert.equal(read(PZ.property.static, { type: T.NUMBER, value: null }, null), null);
  const text = { type: T.TEXT, value: "Text" };
  for (const data of ["", "x", 7, { value: "x" }]) assert.equal(read(PZ.property.static, text, data), data);
  for (const data of [null, {}, []]) assert.equal(read(PZ.property.static, text, data), undefined);
  assert.equal(read(PZ.property.static, { type: T.TEXT, value: null }, null), null);
  assert.deepEqual(plain(read(PZ.property.static, pair, [9, {}])), [9, 2]);
  assert.equal(read(PZ.property.static, pair, null), undefined);
  assert.equal(read(PZ.property.static, pair, "x"), undefined);
});

test("keyframes that CM3 reads stay exactly as they are", () => {
  const { PZ } = realm(offline), property = new PZ.property.dynamic.keyframes({ type: 0, value: 1 });
  // Custom settings of real projects have one keyframe without a frame, and
  // NaN is null in a file. The order decides what CM3 draws.
  for (const keyframes of [[{ value: 3 }], [{ value: 3, frame: null }], [{ frame: 0, value: null, tween: 1 }],
    [{ frame: 4, value: 2 }, { frame: 4, value: 3, tween: 0 }], [{ frame: 9, value: 1, tween: 1 }, { frame: 2, value: 5, tween: 1 }],
    [{ frame: 0, value: 1, controlPoints: [[null, 0], [1, 0]] }]]) {
    const data = { animated: true, keyframes };
    property.load(data);
    assert.equal(property.loaded, data);
  }
});

test("damaged keyframes do not stop a property, and the others stay", () => {
  const { PZ } = realm(offline), Keys = PZ.property.dynamic.keyframes;
  const read = data => { const property = new Keys({ type: 0, value: 1 }); property.load(data); return property.loaded; };
  const result = plain(read({ animated: true, keyframes: [null, { frame: 1, value: 4, tween: 1, controlPoints: [null] },
    { frame: 5, value: {}, tween: 1 }, "x", { frame: 6, value: 2, tween: 77 }] }));
  assert.deepEqual(result, { animated: true, keyframes: [{ frame: 1, value: 4, tween: 1 }, { frame: 5, value: 1, tween: 1 }, { frame: 6, value: 2, tween: 0 }] });
  assert.deepEqual(plain(read({ keyframes: 7 })), { keyframes: [] });
  assert.equal(read("x"), undefined);
  assert.equal(read(7), 7);
});

test("project fields from a newer version survive a save", () => {
  const { PZ } = realm(offline), project = new PZ.project();
  project.load({ items: [], assets: {}, zoidiumAssets: { old: 1 }, future: { a: [1] } });
  assert.deepEqual(plain(project), { future: { a: [1] }, assets: {}, media: [], sequence: {}, items: [] });
});

test("settings from a newer version of a plugin survive every save", async () => {
  let opened;
  const { PZ } = realm(async () => ({ ok: true, text: async () => `this.load = function (data) { this.value = data.properties.value; };
    this.toJSON = function () { return { type: this.type, properties: { value: this.value } }; };` }));
  PZ.zoidium.getDebugPlugins = () => [{ id: "glow", name: "Glow", version: "4" }];
  const items = [{ family: "effect", type: "glow", later: 1, properties: { value: 1, soft: 2 } }], kept = { type: "glow", later: 1, family: "effect", properties: { value: 5, soft: 2 } };
  const open = async data => {
    const project = opened = new PZ.project();
    project.load(data);
    await Promise.all(project.items.map(item => item.loading));
    project.items[0].value = 5;
    return plain(project);
  };
  const first = await open({ items, plugins: [{ id: "glow", version: "5" }] });
  assert.deepEqual(first.items, [kept]);
  assert.match(PZ.zoidium.projectLoadGuard.messageOf(opened), /newer version of Glow\./);
  // The plugin list then names the installed version.
  const second = await open({ ...first, items: [{ ...first.items[0] }], plugins: [{ id: "glow", version: "4" }] });
  assert.deepEqual(second.items, [kept]);
  // An older project can have settings that the plugin converted.
  const older = await open({ items, plugins: [{ id: "glow", version: "3" }] });
  assert.deepEqual(older.items, [{ type: "glow", properties: { value: 5 } }]);
  assert.equal("zoidiumNewerPlugins" in older, false);
  assert.equal(PZ.zoidium.projectLoadGuard.messageOf(opened), "");
  // After an update the mark goes away.
  PZ.zoidium.getDebugPlugins = () => [{ id: "glow", version: "5" }];
  assert.equal("zoidiumNewerPlugins" in await open(second), false);
});

test("parts that load after the project opened are guarded, and each problem is told once", async () => {
  const { PZ, notes, opened, context } = realm(offline), timers = [];
  context.setTimeout = run => { timers.push(run); };
  const flush = () => { for (const run of timers.splice(0)) run(); };
  const guard = PZ.zoidium.projectLoadGuard, project = new PZ.project();
  const loadPart = (source, item, setting) => guard.loadPart(project, source, () => {
    const object = PZ.object3d.create(item.type);
    object.project = project;
    object.loading = object.load(item);
    if (setting) new PZ.property.static({ value: 1, type: 0 }).load("wrong");
    return object;
  });
  project.load({ items: [] });
  const object = loadPart("intro", { type: 42, later: 1 });
  assert.deepEqual(plain(object), { type: 42, later: 1 });
  guard.unavailable(project, "Composition \"gone\"");
  opened(project); flush();
  assert.equal(notes.length, 1);
  assert.match(notes[0].message, /3D object "42", Composition "gone"\. Saving keeps/);
  // The same part loads again for another clip. Nothing is new.
  loadPart("intro", { type: 42 });
  guard.unavailable(project, "Composition \"gone\"");
  flush();
  assert.equal(notes.length, 1);
  loadPart("outro", { type: 43 }, true); loadPart("outro", { type: 43 }, true);
  flush();
  assert.equal(notes.length, 2);
  assert.match(notes[1].message, /^Not available here: 3D object "43"\. Saving keeps their data\. 1 damaged entry was/);
  // A named type fails later, when its file does not arrive.
  const named = loadPart("outro", { type: "missing" });
  flush(); await named.loading; flush();
  assert.match(notes[2].message, /3D object "missing"/);
  assert.throws(() => PZ.object3d.create(42), TypeError, "the guard ends with the load");
});
