"use strict";
// Objects that count time from the start of their clip keep the count after a
// cut: frame f of a clip that lost CUT frames is frame f + CUT of the whole clip.
require("./migrate-test-apis.js").ensureMainRealmApis();
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const CUT = 40, FRAME = 7;
const read = file => fs.readFileSync(path.join(__dirname, "../plugins", file), "utf8");
const cut = object => {
  assert.equal(object.zoidiumClipClock, true, "Core stores the cut frames on this object");
  Object.defineProperty(object.properties, "zoidiumClockOffset", { value: CUT, configurable: true, writable: true });
};

// Runs an effect file with its default values. `calls` gets the arguments of
// each function of the effect's math module.
function effectHost(file, mathFile) {
  const real = mathFile ? require("../plugins/" + mathFile) : {}, calls = [];
  const math = new Proxy(real, { get: (target, name) => typeof target[name] !== "function" ? target[name] :
    (...args) => { calls.push([name, JSON.stringify(args.filter(a => typeof a !== "function"))]); return target[name](...args); } });
  const vector = class { constructor(...v) { this.set(...v); } set(...v) { this.v = v; } copy() {} };
  const properties = { load() {}, addAll(definitions) {
    for (const [key, d] of Object.entries(definitions)) {
      const value = d.objects ? d.objects.map(o => o.value) : d.value;
      properties[key] = { get: () => value };
    }
  } };
  const effect = { properties, _zoidiumGetAsset() {}, parentLayer: { properties: { resolution: { get: () => [64, 36] } } },
    _fxgenLayer: { ensure() {} } };
  const define = function (spec) {
    properties.addAll(spec.properties);
    this.update = spec.update;
    spec.onLoad?.(this);
    this._fxgenLayer = { ensure() {} };
    this.pass = { uniforms: spec.uniforms };
  };
  const context = vm.createContext({ THREE: { Vector2: vector, Vector3: vector, Vector4: vector }, effect,
    PZ: { property: { type: {} } },
    ZoidiumPluginApis: { defineFilter: define, modules: { createRequire: () => () => math } } });
  vm.runInContext(`(function () { ${read(file)}\n}).call(effect);`, context);
  return { effect, calls };
}

for (const [file, name] of [["numbers", "numbersText"], ["timecode", "timecodeText"], ["radiowaves", "radioWaves"]]) {
  test(`${file} keeps its time after a cut`, () => {
    const { effect, calls } = effectHost(`native-fx/effects/${file}.js`, "native-fx/effects/fxgen-math.js");
    const at = frame => { calls.length = 0; effect.update(frame); return calls.filter(call => call[0] === name); };
    const whole = at(FRAME + CUT), start = at(FRAME);
    assert.equal(whole.length, 1);
    assert.notDeepEqual(start, whole);
    cut(effect);
    // The host sets the new clip start, which the Composition time of Timecode uses.
    if (effect.properties.timeSource) effect.properties.timeSource.frameOffset = CUT;
    assert.deepEqual(at(FRAME), whole);
  });
}

test("CC Pixel Polly does not start again after a cut", () => {
  const { effect } = effectHost("native-fx/effects/ccpixelpolly.js", "native-fx/effects/fxtrans-math.js");
  effect.pass = {};
  cut(effect);
  effect.update(FRAME);
  assert.equal(effect.cachedFrame, FRAME + CUT);
});

// Top-level functions of an effect file, without the rest of the file.
function functions(file, ...names) {
  const source = read(file);
  const bodies = names.map(name => {
    const start = source.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, name);
    return source.slice(start, source.indexOf("\n}\n", start) + 3);
  });
  return new Function(`const DATAMOSH_MAX_STEPS = 12;\n${bodies.join("\n")}\nreturn { ${names.join(", ")} };`)();
}
const legacy = values => ({ properties: Object.fromEntries(Object.entries({ time: 0, timeMode: 1, ...values })
  .map(([key, value]) => [key, { get: () => value }])) });

for (const file of ["vhs-helpers", "jpegdamage", "datamosh"]) {
  test(`${file} keeps its clip time after a cut, and a custom time stays as it is`, () => {
    const names = file === "vhs-helpers" ? ["effectRate", "effectTime"] : ["effectTime"];
    const { effectTime } = functions(`openzoid-legacy/effects/${file}.js`, ...names);
    const effect = legacy({ time: 2 }), whole = effectTime(effect, FRAME + CUT);
    effect.properties.zoidiumClockOffset = CUT;
    assert.equal(effectTime(effect, FRAME), whole);
    const custom = legacy({ time: 2, timeMode: 0 });
    custom.properties.zoidiumClockOffset = CUT;
    assert.equal(effectTime(custom, FRAME), 2);
    assert.match(read(`openzoid-legacy/effects/${file.replace("-helpers", "")}.js`), /\.zoidiumClipClock = true;/);
  });
}

test("Datamosh keeps its keyframe interval after a cut", () => {
  const { datamoshRequest } = functions("openzoid-legacy/effects/datamosh.js",
    "readNumber", "clampInteger", "frameIndexOf", "keyframeIntervalOf", "datamoshRequest");
  const values = { enabled: 1, amount: 1, samples: 6, algorithm: 0, interval: 30 };
  const effect = legacy(values), whole = datamoshRequest(effect, FRAME + CUT);
  assert.notDeepEqual(datamoshRequest(effect, FRAME), whole);
  effect.properties.zoidiumClockOffset = CUT;
  assert.deepEqual(datamoshRequest(effect, FRAME), whole);
});

test("Shape+ wiggle keeps its time after a cut", () => {
  const { PZ } = require("./shape-plus-host");
  const { Content } = require("../plugins/shape-plus/model").createModel(PZ, null);
  for (const kind of ["wigglePaths", "wiggleTransform"]) {
    const content = new Content(kind);
    content.load({ id: kind, properties: {} });
    const whole = content.evaluate(FRAME + CUT, 30).properties.time;
    cut(content);
    assert.equal(content.evaluate(FRAME, 30).properties.time, whole);
  }
  assert.equal(new Content("fill").zoidiumClipClock, false);
});

test("Camera+ vibrate keeps its motion after a cut", () => {
  const harness = require("./camera-plus-harness.js");
  const { context, registry } = harness.createContext();
  harness.loadRuntime().activate(context);
  const camera = registry.instantiate("zoidium:camera-plus/camera"), seen = [];
  const { vibrate } = camera.properties;
  vibrate.enabled.set(1); vibrate.enablePosition.set(1); vibrate.positionAmplitude.set([5, 3, 2]);
  const pose = frame => { camera.update(frame); const p = camera.threeObj.position; return [p.x, p.y, p.z]; };
  seen.push(pose(FRAME + CUT), pose(FRAME));
  assert.notDeepEqual(seen[0], seen[1]);
  cut(camera);
  assert.deepEqual(pose(FRAME), seen[0]);
});

test("Optical Flares keeps its shimmer and flicker time after a cut", () => {
  const { PZ } = require("./optical-flares-fixture.js").buildEnv();
  const flare = new PZ.object3d.optflares();
  flare.type = 13; flare.load({ objectType: 1 });
  const at = frame => { flare.update(frame); return flare.material.uniforms.uTime.value; };
  const whole = at(FRAME + CUT);
  assert.notEqual(at(FRAME), whole);
  cut(flare);
  assert.equal(at(FRAME), whole);
});

test("a Node Material keeps its animation after a cut", async () => {
  const { harness } = require("./material-node-harness.js");
  const h = harness(); require("../plugins/material-plus/node-material").activate(h.context);
  try {
    const m = h.material("nodes"); (await h.PZ.material.fnList.nodes).call(m); m.load();
    m.properties.bakeResolution.set(0);
    const graph = h.context.window.ZoidiumMaterialPlus.nodes.defaultGraph(); graph.nodes[0].params.speedX = 1;
    m.properties.graph.set(JSON.stringify(graph));
    const at = async frame => { await m.prepare(frame); return Buffer.from(m.pzGraphTextures.color.image.data); };
    const whole = await at(FRAME + CUT);
    assert.notDeepEqual(await at(FRAME), whole);
    cut(m);
    assert.deepEqual(await at(FRAME), whole);
    m.unload();
  } finally { for (const fn of h.dispose.reverse()) fn(); }
});
