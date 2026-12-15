"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../plugins/core/precise-time-left.js"), "utf8");

function load(original) {
  const controls = original === undefined ? {} : { getTimeString: original };
  const PZ = { ui: { controls } };
  vm.runInNewContext(source, { PZ });
  return controls;
}

test("finite estimates read as exact hours, minutes and seconds", () => {
  const controls = load(() => "native");
  assert.equal(controls.getTimeString(0), "0 seconds");
  assert.equal(controls.getTimeString(0.2), "1 second");
  assert.equal(controls.getTimeString(59), "59 seconds");
  assert.equal(controls.getTimeString(60), "1 minute");
  assert.equal(controls.getTimeString(61), "1 minute 1 second");
  assert.equal(controls.getTimeString(3600), "1 hour");
  assert.equal(controls.getTimeString(7322), "2 hours 2 minutes 2 seconds");
  assert.equal(controls.getTimeString(-5), "0 seconds");
});

test("an estimate that is not a finite number keeps the native placeholder", () => {
  const calls = [];
  const controls = load(function (seconds) { calls.push(seconds); return "calculating..."; });
  for (const value of [undefined, NaN, Infinity, -Infinity, "Infinity", "abc"]) {
    assert.equal(controls.getTimeString(value), "calculating...", String(value));
  }
  assert.equal(calls.length, 6);
});

test("without a native formatter an unknown estimate still reads as calculating", () => {
  const controls = load(undefined);
  assert.equal(controls.getTimeString(-Infinity), "calculating...");
  assert.equal(controls.getTimeString(90), "1 minute 30 seconds");
});

test("installing twice keeps the first wrapper", () => {
  const PZ = { ui: { controls: { getTimeString: () => "native" } } };
  vm.runInNewContext(source, { PZ });
  const first = PZ.ui.controls.getTimeString;
  vm.runInNewContext(source, { PZ });
  assert.equal(PZ.ui.controls.getTimeString, first);
});
