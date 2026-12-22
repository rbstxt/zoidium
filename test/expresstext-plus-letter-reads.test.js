"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { state } = require("../plugins/expresstext-plus/expresstext-constants.js");
const { readProp, readVector, withLetterReads } = require("../plugins/expresstext-plus/expresstext-eval.js");
const { plainListsAt } = require("../plugins/expresstext-plus/expresstext-delay.js");

// CM3's rows: a group returns its own working array, overwritten by each read.
class Static { constructor(value) { this.value = value; this.reads = 0; } get() { this.reads += 1; return this.value; } }
class Keyframes {
  constructor(at) { this.at = at; this.expression = null; this.reads = 0; }
  get(frame) { this.reads += 1; return this.expression ? this.expression.evaluate(frame) : this.at(frame); }
}
class Group {
  constructor(...objects) { this.objects = objects; this.expression = null; this.value = objects.map(() => 0); this.reads = 0; }
  get(frame) { this.reads += 1; this.objects.forEach((row, index) => { this.value[index] = row.get(frame); }); return this.value; }
}

function setup(t) {
  const previous = state.PZ;
  state.PZ = { property: { static: Static, dynamic: { keyframes: Keyframes, group: Group } } };
  t.after(() => { state.PZ = previous; });
  const rows = {
    strength: new Keyframes(frame => 10 + frame),
    position: new Group(new Keyframes(frame => frame), new Keyframes(frame => -frame), new Keyframes(() => 3)),
    order: new Static(2),
  };
  return { rows, props: { get: key => rows[key] } };
}

test("one text update reads each row once at its frame, whatever the letter count", t => {
  const { rows, props } = setup(t);
  withLetterReads(5, () => {
    for (let letter = 0; letter < 12; letter += 1) {
      assert.equal(readProp(props, "strength", 5, 0), 15);
      assert.deepEqual(readVector(props, "position", 5, [0, 0, 0]), [5, -5, 3]);
      assert.equal(readProp(props, "order", 5, 0), 2);
    }
  });
  assert.deepEqual([rows.strength.reads, rows.position.reads, rows.order.reads], [1, 1, 1]);
});

test("a read at another frame neither uses nor changes the kept value", t => {
  const { props } = setup(t);
  withLetterReads(5, () => {
    assert.deepEqual(readVector(props, "position", 5, [0, 0, 0]), [5, -5, 3]);
    assert.deepEqual(readVector(props, "position", 9, [0, 0, 0]), [9, -9, 3]);
    assert.deepEqual(readVector(props, "position", 5, [0, 0, 0]), [5, -5, 3]);
  });
});

test("the next update sees an edit made at the same frame", t => {
  const { rows, props } = setup(t);
  assert.equal(withLetterReads(5, () => readProp(props, "strength", 5, 0)), 15);
  rows.strength.at = () => 70;
  assert.equal(withLetterReads(5, () => readProp(props, "strength", 5, 0)), 70);
  rows.strength.at = () => 71;
  assert.equal(readProp(props, "strength", 5, 0), 71);
});

test("expressions, vector components with an expression and replaced getters run for every letter", t => {
  const { rows, props } = setup(t);
  let calls = 0;
  const counter = { evaluate: () => ++calls };
  rows.strength.expression = counter;
  rows.position.objects[0].expression = counter;
  rows.order.get = () => ++calls;
  withLetterReads(5, () => {
    assert.deepEqual([readProp(props, "strength", 5, 0), readProp(props, "strength", 5, 0)], [1, 2]);
    assert.deepEqual([readVector(props, "position", 5, [0, 0, 0])[0], readVector(props, "position", 5, [0, 0, 0])[0]], [3, 4]);
    assert.deepEqual([readProp(props, "order", 5, 0), readProp(props, "order", 5, 0)], [5, 6]);
  });
});

test("missing rows keep each caller's own default, and an error ends the update", t => {
  const { rows, props } = setup(t);
  rows.unset = new Keyframes(() => null);
  withLetterReads(5, () => {
    for (const key of ["absent", "unset"]) {
      assert.equal(readProp(props, key, 5, 1), 1);
      assert.equal(readProp(props, key, 5, 2), 2);
    }
  });
  assert.throws(() => withLetterReads(5, () => { readProp(props, "strength", 5, 0); throw new Error("stop"); }), /stop/);
  rows.strength.at = () => 1;
  assert.equal(readProp(props, "strength", 5, 0), 1);
});


test("selection lists are collected once per synchronous frame, never across frames", () => {
  let reads = 0;
  const row = { get() { reads += 1; return "1"; } };
  const layers = [{ kind: "plain", props: { plainLetters: row } }];
  withLetterReads(5, () => {
    const first = plainListsAt(layers, 5);
    assert.equal(plainListsAt(layers, 5), first);
    assert.equal(reads, 1);
    assert.notEqual(plainListsAt(layers, 4), first);
    assert.equal(reads, 2);
    assert.equal(plainListsAt(layers, 5), first);
    assert.equal(reads, 2);
  });
  assert.notEqual(plainListsAt(layers, 5), plainListsAt(layers, 5));
});
