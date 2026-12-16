"use strict";

// Text+ value helpers: saved data that is incomplete, character orders for any
// count, text layout without font data, and the live object counter.

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");

const utils = require("../plugins/text-plus/text-plus-utils.js");
const uvReference = require("../plugins/text-plus/text-plus-uv-reference.js");

const DEFAULTS = [utils.defaultObjectData, utils.defaultCharacterShakeData, utils.defaultGradientTransformData,
  utils.defaultSelectedTransformData, utils.defaultSelectedShakeData, utils.defaultRandomScatterData];

afterEach(() => { utils.state.liveTextPlusCount = 0; });

test("saved object data is completed once and never shares the input", () => {
  for (const complete of DEFAULTS) {
    for (const data of [undefined, null, "text", 3, {}, { objects: {}, customProperties: null, properties: 5 }]) {
      const once = complete(data);
      assert.deepEqual(complete(once), once, "a second pass changes nothing");
      assert.deepEqual(JSON.parse(JSON.stringify(once)), once);
      assert.ok(Array.isArray(once.objects) && Array.isArray(once.customProperties));
    }
    const source = { properties: { name: "", position: [1, 2, 3] }, objects: [{ a: 1 }], unknown: { keep: true } };
    const copy = JSON.parse(JSON.stringify(source)), result = complete(source);
    assert.equal(result.properties.name, "", "an authored empty name stays empty");
    assert.deepEqual(result.unknown, { keep: true });
    result.properties.position[0] = 9;
    result.objects[0].a = 9;
    result.unknown.keep = false;
    assert.deepEqual(source, copy);
  }
});

test("each delay order gives every character its own rank", () => {
  for (const order of utils.DELAY_ORDERS) for (let count = 1; count <= 24; count++) {
    const ranks = Array.from({ length: count }, (_, i) => utils.getDelayRank(order, i, count, 12.5));
    assert.deepEqual(ranks.slice().sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i), `${order} ${count}`);
  }
});

test("delays are finite and not negative for any index, count and step", () => {
  for (const order of [...utils.DELAY_ORDERS, "unknown", undefined]) {
    for (const index of [-3, 99, NaN, null]) for (const count of [0, 1, 5, -2, NaN, Infinity]) {
      for (const step of [2, 0, -4, NaN, Infinity]) {
        const delay = utils.getCharacterDelay(order, index, count, step, NaN);
        assert.ok(Number.isFinite(delay) && delay >= 0, `${order} ${index} ${count} ${step}`);
      }
    }
  }
});

test("random orders do not change when the order cache is emptied", () => {
  const before = utils.getRandomOrder(40, 3).slice();
  for (let seed = 100; seed < 100 + utils.RANDOM_ORDER_CACHE_LIMIT * 2; seed++) utils.getRandomOrder(40, seed);
  assert.deepEqual(utils.getRandomOrder(40, 3), before);
});

test("random scatter accepts reversed, missing and unusable ranges", () => {
  const ranges = { positionMin: [10, 10, 10], positionMax: [-10, -10, -10], scaleMin: [3, 3, 3], scaleMax: [-9, 1, 1] };
  const swapped = { positionMin: ranges.positionMax, positionMax: ranges.positionMin,
    scaleMin: ranges.scaleMax, scaleMax: ranges.scaleMin };
  for (let index = 0; index < 50; index++) {
    const result = utils.getRandomScatterTransform(1, ranges, 5, index);
    assert.ok(result.position.every(value => Math.abs(value) <= 10));
    assert.ok(result.scale.every(value => value >= 0.001), "a character never collapses or mirrors");
    const other = utils.getRandomScatterTransform(1, swapped, 5, index);
    other.position.concat(other.scale).forEach((value, i) =>
      assert.ok(Math.abs(value - result.position.concat(result.scale)[i]) < 1e-9));
  }
  const identity = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
  for (const amount of [0, -1, NaN, Infinity, undefined]) {
    assert.deepEqual(utils.getRandomScatterTransform(amount, ranges, 5, 1), identity);
  }
  assert.deepEqual(utils.getRandomScatterTransform(1, { positionMin: "x", scaleMax: [NaN] }, 5, 1), identity);
});

test("shake has no motion without a usable period or amplitude", () => {
  for (const [amplitude, period, phase] of [[1, 0, 3], [1, -5, 3], [1, NaN, 3], [0, 5, 3], [NaN, 5, 3], [1, 5, NaN]]) {
    assert.equal(utils.getShakeAngle(amplitude, period, phase), 0);
  }
  assert.ok(Math.abs(utils.getShakeAngle(2, 8, 2) - 2) < 1e-12);
});

test("text layout is finite without font data and keeps the source index", () => {
  for (const font of [null, "font", {}, { resolution: 0 }, { resolution: NaN, glyphs: { a: { ha: "x" } } }]) {
    for (const size of [NaN, 0, 40]) {
      const layout = utils.getTextLayout("a\n\nb", font, size, NaN);
      assert.equal(layout.count, 2);
      assert.deepEqual(layout.units.map(unit => unit.sourceIndex), [0, 3]);
      assert.ok(layout.units.every(unit => [unit.x, unit.y, unit.advance].every(Number.isFinite)));
    }
  }
  for (const text of [null, undefined, "", "\n\n"]) assert.equal(utils.getTextLayout(text, {}, 10).count, 0);
  const font = { resolution: 100, glyphs: { "?": { ha: 50 }, a: { ha: 0 } } };
  const units = utils.getTextLayout("\u{1F600}a", font, 10).units;
  assert.deepEqual(units.map(unit => unit.advance), [5, 5, 0], "missing glyphs use '?', and a zero advance stays zero");
});

test("bounds without finite corners have a safe center and no UV frame", () => {
  for (const bounds of [null, {}, { min: [0, 0, 0] }]) {
    assert.deepEqual(utils.getCenterOffset(bounds, 2), [0, 0, 0]);
    assert.deepEqual(utils.getTextCenter(bounds, [1, 1, 1]), [0, 0, 0]);
  }
  assert.ok(utils.getCenterOffset({ min: [NaN, 0, 0], max: [2, Infinity, 0] }, NaN).every(Number.isFinite));
  const geometry = {};
  for (const [unit, bounds] of [[null, {}], [{ x: 0, y: 0 }, null], [{ x: 0, y: 0 }, { empty: true, min: [], max: [] }],
    [{ x: 0, y: 0 }, { min: {}, max: [] }]]) {
    assert.equal(uvReference.attachReference(geometry, unit, bounds), false);
  }
  assert.deepEqual(geometry, {});
});

test("the live object count changes once per object and never drops below zero", () => {
  const instance = {};
  utils.trackTextPlusInstance(instance);
  utils.trackTextPlusInstance(instance);
  assert.equal(utils.state.liveTextPlusCount, 1);
  utils.untrackTextPlusInstance(instance);
  utils.untrackTextPlusInstance(instance);
  assert.equal(utils.state.liveTextPlusCount, 0);
  for (const value of [null, undefined, {}]) utils.untrackTextPlusInstance(value);
  utils.trackTextPlusInstance(null);
  assert.equal(utils.state.liveTextPlusCount, 0);
  const frozen = Object.freeze({});
  utils.trackTextPlusInstance(frozen);
  utils.untrackTextPlusInstance(frozen);
  assert.equal(utils.state.liveTextPlusCount, 1, "an object that cannot be marked keeps the safe slow path");
});

test("the ancestor search ends on cycles, long chains and unreadable parents", () => {
  const first = { zoidiumTextPlusObject: true }, second = { zoidiumTextPlusObject: true, parentObject: first };
  first.parentObject = second;
  assert.deepEqual(utils.collectTextPlusObjects({ parentObject: first }), [second, first]);
  let chain = null;
  for (let i = 0; i < utils.MAX_ANCESTOR_DEPTH * 2; i++) chain = { zoidiumTextPlusObject: true, parentObject: chain };
  assert.equal(utils.collectTextPlusObjects({ parentObject: chain }).length, utils.MAX_ANCESTOR_DEPTH);
  const detached = { zoidiumTextPlusObject: true, get parentObject() { throw new Error("detached"); } };
  assert.deepEqual(utils.collectTextPlusObjects({ parentObject: detached }), [detached]);
  assert.deepEqual(utils.collectTextPlusObjects(null), []);
});
