"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { withinCpuBudget } = require("./cpu-budget.cjs");

function burn(ms) {
  const start = process.cpuUsage();
  let usage;
  do usage = process.cpuUsage(start); while ((usage.user + usage.system) / 1000 < ms);
  return "done";
}

test("the CPU budget returns the result of an attempt within the limit", () => {
  let calls = 0;
  assert.equal(withinCpuBudget(() => { calls++; return burn(1); }, 100, "quick work"), "done");
  assert.equal(calls, 1);
});

test("the CPU budget fails when every attempt is over the largest allowance", () => {
  assert.throws(() => withinCpuBudget(() => burn(40), 10, "slow work"), /slow work exceeded 10 ms CPU in every attempt/);
});
