"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

// Runs tools/build-web.js against fakes: dist/ holds the names given, and
// livePids lists the processes that are still running.
async function runBuild(names, livePids) {
  const removed = [];
  const processFake = {
    pid: 4242,
    kill(pid, signal) {
      assert.equal(signal, 0);
      if (livePids.includes(pid)) return true;
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    },
  };
  const fsFake = {
    promises: {
      readdir: async (root) => {
        assert.equal(root, path.join("/worktree", "dist"));
        return names;
      },
      mkdir: async () => {},
      rm: async (target) => { removed.push(path.basename(target)); },
    },
  };
  const requireFake = (name) => {
    if (name === "fs") return fsFake;
    if (name === "./bundle-startup") return { bundleStartup() {} };
    if (name === "./build-docs") return { buildDocs: async () => {} };
    if (name === "./runtime-resources") return {
      projectRoot: "/worktree",
      prepareRuntimeStage: async () => ({ resources: [] }),
      replaceDirectoryAtomically: async () => {},
    };
    return require(name);
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../tools/build-web.js"), "utf8"), {
    require: requireFake, process: processFake,
    console: { log() {}, error(message) { throw new Error(message); } },
  });
  for (let index = 0; index < 10; index += 1) await new Promise((resolve) => setImmediate(resolve));
  return { removed, processFake };
}

test("a web build removes stages that interrupted builds left in dist/", async () => {
  const { removed, processFake } = await runBuild([
    "web",
    ".web-stage-111-1700000000000-aaaaaaaaaaaa",
    ".web-stage-222-1700000000000-bbbbbbbbbbbb",
    ".web.backup-111-1700000000000-cccccccccccc",
    "pzicon-sheet.svg",
  ], [222]);
  const leftovers = removed.filter((name) => !name.startsWith(".web-stage-4242-"));
  // 111 is gone: its stage is removed. 222 still runs: its stage is kept.
  // Only stages are swept; other dist/ entries stay as they are.
  assert.deepEqual(leftovers, [".web-stage-111-1700000000000-aaaaaaaaaaaa"]);
  assert.notEqual(processFake.exitCode, 1);
});
