"use strict";

// Shared part of the retention tests: each probe runs in a Node process of its
// own that can force garbage collection.

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

// Makes `count` objects and returns how many of them left memory.
async function collected(make, count = 10) {
  const projects = [];
  for (let index = 0; index < count; index += 1) projects.push(new WeakRef(await make()));
  for (let index = 0; index < 8; index += 1) {
    await new Promise(resolve => setImmediate(resolve));
    global.gc();
  }
  return projects.filter(reference => !reference.deref()).length;
}

function runProbes(file, probes, skip = () => false) {
  const requested = process.argv.indexOf("--retention-probe");
  if (requested !== -1) {
    probes[process.argv[requested + 1]]().catch(error => { console.error(error); process.exitCode = 1; });
    return;
  }
  for (const name of Object.keys(probes)) {
    test(name + " does not keep a replaced project in memory", { skip: skip(name) }, () => {
      const result = spawnSync(process.execPath, ["--expose-gc", path.resolve(file), "--retention-probe", name], { encoding: "utf8", timeout: 60000 });
      assert.equal(result.status, 0, result.stderr || result.stdout);
    });
  }
}

module.exports = { collected, runProbes };
