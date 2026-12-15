"use strict";
require("./migrate-test-apis.js").ensureMainRealmApis();
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const pack = file => fs.readFileSync(path.join(__dirname, "../plugins/magic-looks", file), "utf8");
function loadLooks(files) {
  const Looks = {};
  for (const file of files) new Function("Looks", pack(file))(Looks);
  return Looks;
}

test("Davidium color math and its neutral reference grade stay stable", () => {
  const loaded = loadLooks(["davidium-looks-color.js", "davidium-looks-tools.js"]);
  const c = loaded.color, dgrade = loaded.grade;
  for (const hue of [0, 30, 120, 210, 300, -60, 750]) {
    const rgb = c.hsvToRgb(hue, 0.7, 0.9);
    const back = c.rgbToHsv(rgb[0], rgb[1], rgb[2]);
    const expected = ((hue % 360) + 360) % 360;
    assert.ok(Math.min(Math.abs(back.h - expected), 360 - Math.abs(back.h - expected)) < 0.01, "hue " + hue);
    assert.ok(Math.abs(back.s - 0.7) < 0.01 && Math.abs(back.v - 0.9) < 0.01);
  }
  assert.deepEqual(c.hsvToRgb(0, 2, -1), [0, 0, 0]);
  assert.deepEqual(c.hsvToRgb(0, 0, 1), [1, 1, 1]);
  assert.deepEqual(c.wheelTint(120, 0), [1, 1, 1]);
  const dot = c.tintToDot(1, 0.7, 0.6);
  const tint = c.wheelTint(dot.angle, dot.radius);
  assert.ok(Math.abs(tint[0] - 1) < 0.01 && Math.abs(tint[1] - 0.7) < 0.01 && Math.abs(tint[2] - 0.6) < 0.01);
  assert.equal(c.fmtNum(1, 1, { percent: true }), "100.0%");
  assert.equal(c.fmtNum(0.5, 2, { signed: true }), "+0.50");
  assert.equal(c.fmtNum(Infinity, 2), "0.00");
  assert.equal(c.parseNum(" 50% ", { percent: true, fraction: true }), 0.5);
  assert.equal(c.parseNum("50", { percent: true, fraction: true }), 0.5);
  assert.equal(c.parseNum("1,5", { min: 0, max: 2 }), 1.5);
  assert.equal(c.parseNum("3", { min: 0, max: 2 }), 2);
  assert.equal(c.parseNum("not a number"), null);
  assert.equal(c.parseNum(12), null);

  const weights = dgrade.zoneWeights(0.5, 0.8, 0.2, 0.5);
  assert.ok(Math.abs(weights.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.deepEqual(dgrade.evalPolyline([{ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 0.5, y: 0.25 }], 0.25), 0.125);
  assert.deepEqual(dgrade.evalPolyline([], 0.3), 0.3);
});

test("Davidium tools agree with their generated property definitions and defaults", () => {
  const Looks = loadLooks(["davidium-looks-color.js", "davidium-looks-tools.js"]);
  const tools = Looks.tools;
  assert.equal(tools.TOOLS.length, 29);
  assert.equal(new Set(tools.TOOLS.map(t => t.id)).size, 29);
  assert.equal(new Set(tools.TOOLS.map(t => t.pfx)).size, 29);
  const groups = Object.fromEntries(tools.GROUPS.map(group => [group.id, 0]));
  for (const tool of tools.TOOLS) {
    group: {
      assert.ok(tool.group in groups, tool.id);
      groups[tool.group]++;
    }
    const allWheels = (tool.wheels || []).concat(...(tool.extraWheels || []).map(group => group.wheels || []));
    const state = tools.defaultToolState(tool);
    const map = tools.propMap()[tool.id];
    assert.ok(map, tool.id);
    assert.equal(map.enable, tool.pfx + "Enable");
    for (const [key, property] of Object.entries(map.params)) {
      assert.equal(property, tool.pfx + key[0].toUpperCase() + key.slice(1));
      assert.ok(typeof state.p[key] === "number", tool.id + "." + key);
    }
    for (const wheel of allWheels) {
      assert.deepEqual(state.w[wheel.key].rgb, wheel.rgb);
      const channels = map.wheels[wheel.key];
      assert.equal(channels.length, 3);
      assert.equal(channels[2], tool.pfx + wheel.key[0].toUpperCase() + wheel.key.slice(1) + "B");
    }
    if (tool.custom === "hsl") {
      assert.equal(state.x.hsl.length, 8);
      assert.equal(map.custom.hsl.sat.length, 8);
      assert.equal(map.custom.hsl.light.length, 8);
    } else if (tool.custom === "curves") {
      assert.equal(Object.keys(tools.defaultToolState(tool).x.curves.channels).length, 4);
      assert.ok(map.custom.curvesJson);
    } else if (tool.custom === "scurve") {
      assert.deepEqual(state.x.scurve.p0, { x: 0, y: 0 });
      assert.ok(map.custom.scurveJson);
    } else if (tool.custom === "fourway") {
      assert.deepEqual(Object.keys(map.custom.fourway).sort(), ["global", "highlights", "midtones", "shadows"]);
    } else if (tool.custom === "angledial") {
      assert.equal(state.x.angle, 45);
      assert.equal(map.custom.angle, tool.pfx + "Angle");
    } else if (tool.custom === "lut") {
      assert.equal(state.x.lut.name, "None");
      assert.ok(map.custom.lutName && map.custom.lutStrength && map.custom.lutGamma);
    }
  }
  assert.deepEqual(groups, { color: 16, light: 8, lens: 5 });

  const PZ = { property: { type: { NUMBER: 0, OPTION: 6, TEXT: 7, ASSET: 8 } }, asset: { type: { MISC: 5 } } };
  const definitions = tools.buildPropertyDefinitions(PZ);
  const state = tools.defaultState();
  assert.equal(state.v, 1);
  assert.equal(Object.keys(state.tools).length, 29);
  assert.ok(Object.values(state.on).every(value => value === 1));
  for (const tool of tools.TOOLS) {
    const map = tools.propMap()[tool.id];
    assert.ok(definitions[map.enable], tool.id + " enable definition");
    assert.equal(Number(definitions[map.enable].value), 1);
    const record = state.tools[tool.id];
    for (const [key, property] of Object.entries(map.params)) {
      const definition = definitions[property];
      const param = tool.params.find(entry => entry.key === key);
      assert.ok(definition, tool.id + "." + key);
      if (param.kind === "number") {
        assert.equal(definition.value, param.def);
        assert.equal(definition.min, param.min);
        assert.equal(definition.max, param.max);
      } else if (param.kind === "toggle") {
        assert.equal(Number(definition.value), param.def);
      } else if (param.kind === "choice") {
        assert.equal(Number(definition.value), Math.max(0, param.options.indexOf(param.def)));
        assert.equal(record.p[key], Math.max(0, param.options.indexOf(param.def)));
      }
    }
    for (const [key, channels] of Object.entries(map.wheels)) {
      const wheel = tool.wheels.concat(...(tool.extraWheels || []).map(group => group.wheels || [])).find(entry => entry.key === key);
      assert.ok(definitions[channels[0]] && definitions[channels[1]] && definitions[channels[2]]);
      assert.deepEqual(channels.map(property => definitions[property].value), wheel.rgb);
    }
  }
});

test("Davidium grade renders neutral defaults and fixed Color Contrast when enabled", () => {
  const Looks = loadLooks(["davidium-looks-color.js", "davidium-looks-tools.js"]);
  const state = Looks.tools.defaultState();
  const luts = Looks.grade.buildFrameLuts(state.tools);
  const pixel = [0.2, 0.4, 0.7];
  const sample = () => pixel;
  assert.deepEqual(Looks.grade.gradePixel(pixel, [0.5, 0.5], state.tools, { ...state.on, "color-contrast": 0 }, sample, [16, 16], luts), pixel);
  const fixed = Looks.grade.gradePixel(pixel, [0.5, 0.5], state.tools, state.on, sample, [16, 16], luts);
  assert.notDeepEqual(fixed, pixel);
  const image = Looks.grade.gradeImage([20, 40, 70, 128], 1, 1, state.tools, { ...state.on, "color-contrast": 0 });
  assert.deepEqual(image, [20, 40, 70, 128]);
  assert.equal(Looks.grade.gradeImage([20, 40, 70, 128], 1, 1, state.tools, state.on).length, 4);
  const identityScurve = Looks.grade.evalScurveLUT(Looks.tools.defaultToolState(Looks.tools.byId("s-curve")).x.scurve);
  assert.ok(identityScurve.every((value, index) => Math.abs(value - index / 255) < 1e-6));
  const identityChannels = Looks.tools.defaultToolState(Looks.tools.byId("curves")).x.curves.channels;
  const channelLuts = Looks.grade.buildChannelLUTs({ channels: identityChannels }, null);
  for (const channel of ["Red", "Green", "Blue"]) {
    assert.ok(channelLuts[channel].every((value, index) => Math.abs(value - index / 255) < 1e-6), channel);
  }
});

function createFakeEffect() {
  const PZ = { property: { type: { NUMBER: 0, OPTION: 6, TEXT: 7, ASSET: 8 } }, asset: { type: { MISC: 5 } } };
  const Looks = loadLooks(["looks-color.js", "looks-tools.js"]);
  const baseDefinitions = Looks.tools.buildPropertyDefinitions(PZ);
  class FakeProperty {
    constructor(definition) { this.definition = definition; this.value = definition.value; this.loaded = undefined; }
    load(data) { this.loaded = data; if (data && data.value !== undefined) this.value = data.value; }
    get() { return this.value; }
    set(value) { this.value = value; }
  }
  const properties = {};
  properties.addAll = function (definitions) {
    for (const [key, definition] of Object.entries(definitions)) {
      if (!this[key]) this[key] = new FakeProperty(definition);
    }
  };
  properties.remove = function (key) { delete this[key]; };
  for (const [key, definition] of Object.entries(baseDefinitions)) properties[key] = new FakeProperty(definition);
  const calls = { load: [], update: [], prepare: [], unload: [] };
  const legacy = {
    load(data) {
      calls.load.push(data);
      this.pass = { uniforms: {} };
      this._looksActiveTools = {};
      return Promise.resolve();
    },
    update(frame) {
      calls.update.push({ stage: this, frame });
      this._looksActiveTools = Object.fromEntries(this._looksToolIds.map(id => [id, true]));
    },
    async prepare(frame) { calls.prepare.push({ stage: this, frame }); },
    unload() { calls.unload.push(this); this.pass = null; },
  };
  class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; } }
  const effect = {
    type: "looks",
    parentLayer: { properties: { resolution: { get: () => [16, 16] } } },
    parentProject: {},
    propertyDefinitions: baseDefinitions,
    properties,
    _zoidiumGetAsset(kind, name) { return pack(path.basename(String(name).split("?")[0])); },
  };
  return { effect, PZ, THREE: { Vector2 }, Looks, legacy, baseDefinitions, calls };
}

test("looks instance runtime installs one pass, restores saved channels, and removes stale instances", async () => {
  const runtime = require("../plugins/magic-looks/looks-instance-runtime.js");
  const h = createFakeEffect();
  runtime.install(h.effect, h.PZ, h.THREE, h.Looks, h.legacy);
  assert.deepEqual(h.effect.looksInstances, { version: 1, nextId: 1, order: [] });
  assert.equal(h.calls.unload.length, 1, "unused legacy pass is released");
  for (const [key, definition] of Object.entries(h.baseDefinitions)) {
    if (key !== "enabled") assert.equal(definition.visible, false, key + " hidden on the instance effect");
  }
  assert.deepEqual(Object.keys(h.effect.toJSON()), ["type", "properties", "looksInstances"]);
  assert.equal(typeof h.effect.pass.render, "function");
  assert.equal(h.effect.pass.enabled, false);

  h.effect.looksSetInstances(
    { version: 1, nextId: 2, order: [{ id: "i1", tool: "contrast" }] },
    { ml_i1_conContrast: { value: 0.75 }, ml_i1_conPivot: { value: 0.4 } },
  );
  const instanceKeys = Object.keys(h.effect.properties).filter(key => key.startsWith("ml_")).sort();
  assert.deepEqual(instanceKeys, ["ml_i1_conContrast", "ml_i1_conEnable", "ml_i1_conExposure", "ml_i1_conPivot"]);
  assert.equal(h.effect.properties.ml_i1_conContrast.value, 0.75);
  assert.equal(h.effect.properties.ml_i1_conPivot.value, 0.4);
  assert.equal(h.effect.propertyDefinitions.ml_i1_conContrast.name, "1 Contrast");
  assert.equal(h.effect.properties.ml_i1_conEnable.get(0), 1);

  const pipeline = h.effect._looksPipeline;
  await h.effect.prepare(3);
  const stage = pipeline.stage("i1");
  assert.ok(stage);
  assert.deepEqual(stage._looksToolIds, ["contrast"]);
  assert.equal(stage.properties.conContrast.get(0), 0.75);
  assert.equal(stage.properties.conEnable.get(0), 1);
  assert.equal(stage.properties.enabled.get(0), 1);
  assert.equal(stage.properties.chainOrder.get(0), JSON.stringify(["contrast"]));
  assert.equal(stage.properties.ccPivot.get(0), h.baseDefinitions.ccPivot.value, "unused tool properties fall back to defaults");
  assert.deepEqual(h.calls.prepare.map(call => call.frame), [3]);

  const renderCalls = [];
  h.effect._looksPipeline.render = (...args) => { renderCalls.push(args); return "rendered"; };
  assert.equal(h.effect.pass.render("a", "b"), "rendered");
  assert.deepEqual(renderCalls, [["a", "b"]]);
  const updateCalls = [];
  h.effect._looksPipeline.update = frame => updateCalls.push(frame);
  h.effect.update(9);
  assert.deepEqual(updateCalls, [9]);
  const prepareCalls = [];
  h.effect._looksPipeline.prepare = async frame => { prepareCalls.push(frame); };
  await h.effect.prepare(11);
  assert.deepEqual(prepareCalls, [11]);

  const oldPipeline = h.effect._looksPipeline;
  assert.throws(() => h.effect.looksSetInstances({ version: 2, order: [] }, {}), /Unsupported Magic Looks instance chain/);
  assert.equal(h.effect._looksPipeline, oldPipeline, "invalid schema leaves the active instance effect intact");
  assert.equal(h.effect.properties.ml_i1_conContrast.value, 0.75);

  h.effect.looksSetInstances({ version: 1, nextId: 2, order: [] }, {});
  assert.deepEqual(Object.keys(h.effect.properties).filter(key => key.startsWith("ml_")), []);
  assert.deepEqual(Object.keys(h.effect.propertyDefinitions).filter(key => key.startsWith("ml_")), []);
  assert.notEqual(h.effect._looksPipeline, oldPipeline);
  assert.ok(h.calls.unload.length >= 2, "previous pipeline stages unload");
  assert.deepEqual(h.effect.looksInstances, { version: 1, nextId: 2, order: [] });
});

test("looks instance stages tolerate a detached effect", () => {
  const runtime = require("../plugins/magic-looks/looks-instance-runtime.js");
  const h = createFakeEffect();
  Object.defineProperty(h.effect, "parentProject", {
    configurable: true,
    get() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
  });
  Object.defineProperty(h.effect, "parentLayer", {
    configurable: true,
    get() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
  });
  runtime.install(h.effect, h.PZ, h.THREE, h.Looks, h.legacy);
  h.effect.looksSetInstances({ version: 1, nextId: 2, order: [{ id: "i1", tool: "contrast" }] }, {});
  let stage;
  assert.doesNotThrow(() => { stage = h.effect._looksPipeline.editorStage("i1"); });
  assert.equal(stage.parentProject, null);
  assert.equal(stage.parentLayer, null);
});
