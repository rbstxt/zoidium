"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");

const repositoryRoot = path.join(__dirname, "..");

test("requiring the scaffolder does not run it", () => {
  const run = spawnSync(process.execPath, ["-e", "require('./tools/new-plugin.js'); console.log('loaded')"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), "loaded");
  assert.equal(run.stderr, "");
});

test("scaffolder arguments parse into flags and values", () => {
  const { parseArgs } = require("../tools/new-plugin");
  assert.deepEqual(parseArgs(["--kind=native-fx", "--id=my-filter", "--name=My Filter", "--dry"]), {
    kind: "native-fx",
    id: "my-filter",
    name: "My Filter",
    dry: true,
  });
  assert.throws(() => parseArgs(["kind=native-fx"]), /Bad argument/);
});

test("the scaffolder knows every registered plugin id", () => {
  const { registeredPluginIds } = require("../tools/new-plugin");
  const registry = require("../plugins/registry.json");
  assert.deepEqual(registeredPluginIds(), registry.plugins.map((plugin) => plugin.id));
});

test("the scaffolder rejects an id that is not a plugin id before writing anything", () => {
  const { main } = require("../tools/new-plugin");
  assert.throws(() => main(["--kind=extension", "--id=Bad_Id"]), /--id must match/);
  assert.throws(() => main(["--kind=extension", "--id=core"]), /reserved/);
  assert.throws(() => main(["--kind=widget", "--id=fine"]), /--kind must be one of/);
});
