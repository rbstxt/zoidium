"use strict";

// Behaviour tests for ExpressText+ formula, seeded random math and the
// connected letter run helpers. The run sampler uses the real r91 THREE
// matrices; every other check is pure Node math.

const assert = require("node:assert/strict");
const test = require("node:test");
const { nativeHost } = require("./expressions-plus-harness.js");
const mod = require("../plugins/expresstext-plus/expresstext.js");
const run = require("../plugins/expresstext-plus/expresstext-run.js");
const random = require("../plugins/expresstext-plus/expresstext-random.js");
const { state } = require("../plugins/expresstext-plus/expresstext-constants.js");
const T = mod._test;

const FONT_DATA = {
  resolution: 1000,
  boundingBox: { yMin: 0, yMax: 1000 },
  underlineThickness: 0,
  glyphs: {
    A: { ha: 600 },
    B: { ha: 500 },
    C: { ha: 400 },
    D: { ha: 300 },
    " ": { ha: 200 },
  },
};

function closeEnough(actual, expected, epsilon = 1e-9) {
  assert.equal(actual.length, expected.length);
  for (const [index, value] of actual.entries()) {
    assert.ok(
      Math.abs(value - expected[index]) < epsilon,
      `index ${index}: ${value} ~= ${expected[index]}`
    );
  }
}

function makeText(text, options = {}) {
  const position = options.position || [0, 0, 0];
  const rotation = options.rotation || [0, 0, 0];
  const scale = options.scale || [1, 1, 1];
  const properties = {
    text: { get: () => text },
    size: { get: () => [20, 3] },
    spacing: { get: () => 0 },
    position: { get: (frame) => (typeof position === "function" ? position(frame) : position) },
    rotation: { get: (frame) => (typeof rotation === "function" ? rotation(frame) : rotation) },
    scale: { get: (frame) => (typeof scale === "function" ? scale(frame) : scale) },
    eulerOrder: { get: () => options.eulerOrder || "XYZ" },
  };
  return {
    font: { font3d: { data: options.fontData || FONT_DATA } },
    properties,
    parentObject: null,
    zoidiumTextPlusObject: false,
  };
}

function row(key, value) {
  return { definition: { effectorKey: key }, get: () => value };
}

test("formula tokenizer and parser reject malformed expressions fail-closed", () => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const bad = [
      "",
      "   ",
      "1+",
      "(1+2",
      "1 2",
      "bogus",
      "sin(1,2)",
      "pow(2)",
      "min()",
      "2..3",
      "1=2",
      "Math.max(1,2)",
      "1e999",
      "a=5",
      "sin(",
      "1 ? 2",
    ];
    for (const source of bad) {
      const compiled = T.compileFormula(source);
      assert.equal(typeof compiled.error, "string", `error for ${JSON.stringify(source)}`);
      assert.equal(compiled.fn, undefined, `no evaluator for ${JSON.stringify(source)}`);
    }
    assert.ok(warnings.length > 0);

    assert.throws(() => T.tokenizeFormula("1$"), /bad character/);
    assert.throws(() => T.parseFormula("1+"), /unexpected end/);
    assert.throws(() => T.parseFormula("(1"), /expected \)/);
    assert.throws(() => T.parseFormula("1 2"), /trailing tokens/);
    assert.throws(() => T.parseFormula("1,2"), /trailing tokens/);

    const valid = T.compileFormula("1+2");
    assert.equal(valid.fn({}), 3);
    assert.equal(T.compileFormula("1+2"), valid, "compiled formulas are cached");
  } finally {
    console.warn = originalWarn;
  }
});

test("formula language evaluates functions, operators and variables deterministically", () => {
  const ev = (source, scope) => {
    const compiled = T.compileFormula(source);
    assert.equal(compiled.error, undefined, `${source}: ${compiled.error}`);
    return compiled.fn(scope || {});
  };
  closeEnough([ev("2+3*4"), ev("10%3"), ev("2^3^2"), ev("-2^2"), ev("2^-3")], [
    14,
    1,
    512,
    -4,
    0.125,
  ]);
  assert.equal(ev("(2+3)*4"), 20);
  assert.equal(ev("7>5 ? 1 : 0"), 1);
  assert.equal(ev("1<2 && 3>=3"), 1);
  assert.equal(ev("0 || 2"), 1);
  assert.equal(ev("!0"), 1);
  assert.equal(ev("!5"), 0);

  closeEnough(
    [
      ev("sin(30)"),
      ev("cos(60)"),
      ev("tan(45)"),
      ev("asin(1)"),
      ev("acos(0)"),
      ev("atan(1)"),
      ev("atan2(1,1)"),
    ],
    [0.5, 0.5, 1, 90, 90, 45, 45],
    1e-9
  );
  closeEnough(
    [
      ev("abs(-3)"),
      ev("sqrt(-4)"),
      ev("sqrt(9)"),
      ev("cbrt(27)"),
      ev("exp(0)"),
      ev("ln(e)"),
      ev("log(1000)"),
      ev("min(3,1,2)"),
      ev("max(3,1,2)"),
      ev("floor(-1.2)"),
      ev("ceil(-1.2)"),
      ev("round(1.5)"),
      ev("trunc(-1.9)"),
      ev("sign(-3)"),
      ev("sign(0)"),
      ev("pow(2,10)"),
      ev("mod(-1,3)"),
    ],
    [3, 0, 3, 3, 1, 1, 3, 1, 3, -2, -1, 2, -1, -1, 0, 1024, 2]
  );
  assert.ok(Number.isNaN(ev("ln(0)")));
  assert.ok(Number.isNaN(ev("log(-1)")));
  assert.equal(ev("pi"), Math.PI);
  assert.equal(ev("e"), Math.E);
  assert.equal(ev("pi", { pi: 0 }), Math.PI, "constants win over scope keys");
  assert.equal(ev("px+py+pz+id+falloff", { px: 1, py: 2, pz: 3, id: 4, falloff: 5 }), 15);

  const scope = Object.freeze({ px: 2, u: 0.25, id: 3, count: 5 });
  assert.equal(ev("px + u * count + id", scope), 6.25, "scope is read-only");
});

test("seeded random, lattice noise, strata and stagger are deterministic in range", () => {
  for (const [seed, salt] of [
    [1, 2],
    [7, 99],
    [-3, 4],
    [0, 0],
  ]) {
    const first = random.hashSeed(seed, salt);
    assert.equal(first, random.hashSeed(seed, salt));
    assert.ok(first >= 0 && first < 1);
  }
  assert.notEqual(random.hashSeed(1, 2), random.hashSeed(2, 2));
  for (let i = 0; i < 20; i += 1) {
    const value = random.seededRandom(3, i, i % 3);
    assert.equal(value, random.seededRandom(3, i, i % 3));
    assert.ok(value >= 0 && value < 1);
  }
  assert.notEqual(random.seededRandom(3, 0, 0), random.seededRandom(3, 1, 0));

  for (const point of [
    [0, 0, 0],
    [1, 2, 3],
    [-2.5, 4.25, -0.75],
    [10, -3, 7],
  ]) {
    const lattice = random.hashLattice(point[0], point[1], point[2], 11);
    assert.equal(lattice, random.hashLattice(point[0], point[1], point[2], 11));
    assert.ok(lattice >= 0 && lattice < 1);
    const noise = random.valueNoise3(point[0], point[1], point[2], 11);
    assert.equal(noise, random.valueNoise3(point[0], point[1], point[2], 11));
    assert.ok(noise >= 0 && noise <= 1);
  }
  for (const x of [-2, 0, 1, 3]) {
    assert.equal(
      random.valueNoise3(x, 2, -1, 17),
      random.hashLattice(x, 2, -1, 17),
      "integer lattice points hit their hash"
    );
  }
  assert.ok(
    Math.abs(random.valueNoise3(1 - 1e-9, 0, 0, 5) - random.hashLattice(1, 0, 0, 5)) < 1e-6,
    "value noise is continuous across the integer boundary"
  );
  assert.equal(random.smoothNoiseUnit(0), 0);
  assert.equal(random.smoothNoiseUnit(1), 1);
  assert.equal(random.smoothNoiseUnit(0.5), 0.5);

  for (const turbulence of [false, true]) {
    for (const octaves of [1, 2, 4]) {
      const value = random.fractalNoise3(-1.25, 3.5, 0.75, 9, octaves, turbulence);
      assert.equal(
        value,
        random.fractalNoise3(-1.25, 3.5, 0.75, 9, octaves, turbulence)
      );
      assert.ok(value >= 0 && value <= 1);
    }
  }
  assert.equal(random.fractalNoise3(1, 2, 3, 1, 0, false), 0.5);
  assert.notEqual(
    random.fractalNoise3(1.5, 2.5, 3.5, 1, 3, false),
    random.fractalNoise3(1.5, 2.5, 3.5, 1, 3, true)
  );

  const order = random.shuffledStrata(8, 5);
  assert.deepEqual(random.shuffledStrata(8, 5), order, "same salt same shuffle");
  assert.deepEqual([...order].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.notDeepEqual(random.shuffledStrata(8, 6), order);
  assert.deepEqual(random.shuffledStrata(0, 1), []);
  assert.deepEqual(random.shuffledStrata(1, 1), [0]);

  for (const position of [-1, 0, 2.5]) {
    assert.equal(random.delayRank(0, position, 1, 1), 0, "single letter has rank 0");
    assert.equal(random.delayRank(2, position, 0, 1), 0, "empty list has rank 0");
  }
  const ranks = [0, 1, 2, 3, 4].map((position) =>
    random.delayRank(3, position, 5, 12)
  );
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((position) => random.delayRank(3, position, 5, 12)),
    ranks
  );
  assert.deepEqual([...ranks].sort((a, b) => a - b), [0, 1, 2, 3, 4]);

  for (let frame = 0; frame <= 60; frame += 7.5) {
    const value = random.shakeValue(frame, 2, 0.25, 0.5, 30);
    assert.equal(value, random.shakeValue(frame, 2, 0.25, 0.5, 30));
    assert.ok(value >= -1 - 1e-12 && value <= 1 + 1e-12);
  }
  assert.ok(Math.abs(random.shakeValue(0, 0, 0.25, 0) - 1) < 1e-12);
});

test("run transforms compose wrappers and stop at the ExpressText+ container", () => {
  const group = {
    properties: {
      position: { get: () => [10, 0, 0] },
      rotation: { get: () => [0, 0, Math.PI / 2] },
      scale: { get: () => [2, 2, 2] },
      eulerOrder: { get: () => "ZYX" },
    },
    parentObject: null,
  };
  const text = makeText("A", { position: [1, 0, 0] });
  text.parentObject = group;
  const container = {
    properties: {
      position: { get: () => [100, 0, 0] },
      rotation: { get: () => [0, 0, 0] },
      scale: { get: () => [1, 1, 1] },
    },
    zoidiumExpressTextObject: true,
    parentObject: null,
  };
  group.parentObject = container;

  const own = T.ownTransformOf(text, 0);
  assert.deepEqual(own.position, [1, 0, 0]);
  assert.deepEqual(own.rotation, [0, 0, 0]);
  assert.deepEqual(own.scale, [1, 1, 1]);
  assert.equal(own.eulerOrder, "XYZ");

  const parent = T.ownTransformOf(group, 0);
  assert.equal(parent.eulerOrder, "ZYX");
  const childSnapshot = JSON.stringify(own);
  const parentSnapshot = JSON.stringify(parent);
  const combined = T.throughParent(parent, own);
  closeEnough(combined.position, [10, 2, 0], 1e-6);
  closeEnough(combined.rotation, [0, 0, Math.PI / 2]);
  closeEnough(combined.scale, [2, 2, 2]);
  assert.equal(combined.eulerOrder, "XYZ");
  assert.equal(JSON.stringify(own), childSnapshot, "child not mutated");
  assert.equal(JSON.stringify(parent), parentSnapshot, "parent not mutated");

  const world = T.textWorldOf(text, 0);
  closeEnough(world.position, [10, 2, 0], 1e-6);
  closeEnough(world.scale, [2, 2, 2]);
  closeEnough(world.rotation, [0, 0, Math.PI / 2]);

  const defaults = T.ownTransformOf({ properties: {} }, 0);
  assert.deepEqual(defaults.position, [0, 0, 0]);
  assert.deepEqual(defaults.rotation, [0, 0, 0]);
  assert.deepEqual(defaults.scale, [1, 1, 1]);
  assert.equal(defaults.eulerOrder, "XYZ");

  const invalid = T.ownTransformOf(
    {
      properties: {
        position: { get: () => [NaN, 2, Infinity] },
        rotation: { get: () => ["bad", 0, 0] },
        scale: { get: () => undefined },
        eulerOrder: { get: () => "NOPE" },
      },
    },
    0
  );
  assert.deepEqual(invalid.position, [0, 2, 0]);
  assert.deepEqual(invalid.rotation, [0, 0, 0]);
  assert.deepEqual(invalid.scale, [1, 1, 1]);
  assert.equal(invalid.eulerOrder, "XYZ");
});

test("container text discovery follows outliner order and skips nested containers", () => {
  const t1 = makeText("AB");
  const t2 = makeText("C");
  const legacyText = makeText("D");
  const legacy = {
    zoidiumExpressEffector: "shake",
    objects: [legacyText],
  };
  const nestedText = makeText("A");
  const nested = {
    zoidiumExpressTextObject: true,
    objects: [nestedText],
  };
  const group = { objects: [t2, legacy, nested] };
  const container = {
    objects: { 0: t1, 1: group, length: 2 },
  };
  const listSnapshot = JSON.stringify(container.objects);
  assert.deepEqual(T.containerTexts(container), [t1, t2]);
  assert.deepEqual(
    T.containerTexts(container, true),
    [t1, t2, legacyText],
    "legacy effector texts can join a shared field run"
  );
  assert.equal(JSON.stringify(container.objects), listSnapshot, "list not mutated");
  assert.deepEqual(T.containerTexts(null), []);
  assert.deepEqual(T.containerTexts({ objects: [] }), []);
});

test("connected letter runs keep missing slots and slice per-text bases", () => {
  const text1 = makeText("AB", { position: [5, 0, 0] });
  const text2 = makeText("C", { position: [-5, 2, 0] });
  const entries1 = [
    { base: [1, 0, 0], index: 0 },
    { base: [4, 0, 0], index: 1 },
  ];
  const entries2 = [{ base: [9, 0, 0], index: 0 }];
  const entriesByText = new Map([
    [text1, entries1],
    [text2, entries2],
  ]);
  const entrySnapshot = JSON.stringify([entries1, entries2]);
  const layout = run.collectLetterRun([text1, text2], 0, (text) => entriesByText.get(text));
  assert.equal(layout.connected.total, 3);
  assert.deepEqual(layout.connected.order, [0, 1, 2]);
  assert.deepEqual(layout.connected.starts, [0, 2]);
  assert.deepEqual(layout.connected.counts, [2, 1]);
  assert.equal(layout.connected.fieldAcrossTexts, true);
  closeEnough(layout.connected.bases[0], [6, 0, 0]);
  closeEnough(layout.connected.bases[1], [9, 0, 0]);
  closeEnough(layout.connected.bases[2], [4, 2, 0]);
  assert.deepEqual(layout.connected.extent, { lo: 4, hi: 9 });
  assert.equal(JSON.stringify([entries1, entries2]), entrySnapshot, "entries not mutated");

  const perText = run.runForText(layout, text1, true, 0);
  assert.equal(perText.total, 2);
  assert.deepEqual(perText.order, [0, 1]);
  assert.deepEqual(perText.starts, [0]);
  assert.deepEqual(perText.counts, [2]);
  assert.equal(perText.fieldAcrossTexts, false);
  assert.equal(perText.selfStart, 0);
  assert.equal(perText.selfCount, 2);
  closeEnough(perText.bases[0], [6, 0, 0]);
  closeEnough(perText.bases[1], [9, 0, 0]);
  assert.deepEqual(perText.extent, { lo: 6, hi: 9 });

  const connected = run.runForText(layout, text2, false, 0);
  assert.equal(connected.total, 3);
  assert.equal(connected.fieldAcrossTexts, true);
  assert.equal(connected.selfStart, 2);
  assert.equal(connected.selfCount, 1);

  const missing = run.collectLetterRun([makeText("AB")], 0, () => []);
  assert.equal(missing.connected.total, 2);
  assert.deepEqual(missing.connected.bases, [null, null]);
  assert.equal(missing.connected.extent, null);

  const empty = run.collectLetterRun([makeText("")], 0, () => []);
  assert.equal(empty.connected.total, 0);
  assert.equal(empty.connected.extent, null);
  assert.equal(run.hasMultipleContributingTexts([text1, text2], 0), true);
  assert.equal(run.hasMultipleContributingTexts([text1, makeText("")], 0), false);
});

test("shared fields pull texts from legacy effectors only when required", () => {
  const container = {
    expressProperties: {
      lettersMode: { get: () => 0 },
    },
    customProperties: [
      {
        definition: { name: "Shake" },
        objects: [row("shakeEnable", 1), row("shakeField", 2)],
      },
    ],
    objects: [],
  };
  const direct = makeText("AB");
  const wrapped = makeText("C");
  const legacy = { zoidiumExpressEffector: "shake", objects: [wrapped] };
  container.objects = [direct, legacy];
  assert.deepEqual(run.textsForRun(container, 0), [direct], "per-text mode skips legacy wrappers");
  container.expressProperties.lettersMode = { get: () => 1 };
  assert.deepEqual(
    run.textsForRun(container, 0),
    [direct, wrapped],
    "across-texts shared field reaches the wrapper text"
  );
  container.customProperties = [];
  assert.deepEqual(
    run.textsForRun(container, 0),
    [direct],
    "without a shared field the legacy wrapper stays out"
  );
});

test("field sampler composes matrices and reuses historical sample frames", t => {
  const { THREE } = nativeHost();
  const previous = state.THREE;
  state.THREE = THREE;
  t.after(() => {
    state.THREE = previous;
  });

  const text = makeText("A", {
    position: (frame) => [frame, 0, 0],
  });
  const group = {
    properties: {
      position: { get: () => [0, 0, 0] },
      rotation: { get: () => [0, 0, Math.PI / 2] },
      scale: { get: () => [1, 1, 1] },
    },
    parentObject: null,
  };
  text.parentObject = group;
  const base = [1, 0, 0];
  const baseSnapshot = JSON.stringify(base);
  const sampler = run.createFieldSampler(text, 2);
  closeEnough(sampler.pointAt(base), [0, 3, 0], 1e-6);
  closeEnough(sampler.pointAt(base, 0), [0, 1, 0], 1e-6);
  closeEnough(sampler.pointAt(base, 5), [0, 6, 0], 1e-6);
  closeEnough(sampler.pointAt(base, 2), [0, 3, 0], 1e-6);
  assert.equal(JSON.stringify(base), baseSnapshot, "sample base not mutated");
});

test("withExpressUpdate scopes frame records and restores after nested throws", () => {
  const container = {};
  assert.equal(run.expressUpdateOf(container, 0), undefined);
  const seen = run.withExpressUpdate(container, 7, () => run.expressUpdateOf(container, 7));
  assert.ok(seen);
  assert.equal(seen.frame, 7);
  assert.equal(run.expressUpdateOf(container, 8), undefined, "frame must match");
  assert.equal(run.expressUpdateOf(container, 7), undefined, "record dies after return");

  assert.throws(() => {
    run.withExpressUpdate(container, 3, () => {
      assert.ok(run.expressUpdateOf(container, 3));
      run.withExpressUpdate(container, 4, () => {
        assert.equal(run.expressUpdateOf(container, 3), undefined);
        assert.ok(run.expressUpdateOf(container, 4));
      });
      assert.ok(run.expressUpdateOf(container, 3), "outer frame restored");
      throw new Error("boom");
    });
  }, /boom/);
  assert.equal(run.expressUpdateOf(container, 3), undefined, "failed update cleaned up");
});
