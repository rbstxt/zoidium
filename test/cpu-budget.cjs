"use strict";

const assert = require("node:assert/strict");

// A busy machine clocks down, shares caches and moves tests to slow cores, which
// raises CPU time too. A fixed workload timed next to each attempt measures
// that slowdown; the limit grows with it, up to a factor of three.
const REFERENCE_MS = 60;
const MAX_SLOWDOWN = 3;
const ATTEMPTS = 6;

function reference() {
  const points = [];
  for (let i = 0; i < 60000; i++) points.push({ x: Math.sin(i) * 100, y: Math.cos(i * 1.7) * 100 });
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  return points.length;
}

function cpuTime(run) {
  const start = process.cpuUsage();
  const result = run();
  const usage = process.cpuUsage(start);
  return { result, ms: (usage.user + usage.system) / 1000 };
}

// CPU time excludes time spent waiting for the scheduler. One attempt within
// the budget is enough: garbage collection, JIT work and other processes only
// add time, while a real regression exceeds the budget in every attempt.
function withinCpuBudget(run, limitMs, label) {
  const failures = [];
  let before = cpuTime(reference).ms;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { result, ms } = cpuTime(run);
    const after = cpuTime(reference).ms;
    const slowdown = Math.min(MAX_SLOWDOWN, Math.max(1, (before + after) / 2 / REFERENCE_MS));
    if (ms < limitMs * slowdown) return result;
    failures.push(`${ms.toFixed(1)} ms at slowdown ${slowdown.toFixed(2)}`);
    before = after;
  }
  assert.fail(`${label} exceeded ${limitMs} ms CPU in every attempt: ${failures.join(", ")}`);
}

module.exports = { withinCpuBudget };
