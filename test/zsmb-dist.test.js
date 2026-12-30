"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { build, outputFile } = require("../zsmb/build.js");

test("committed zsmb.js is fresh", () => {
  assert.equal(fs.readFileSync(outputFile, "utf8"), build());
});

test("zsmb.js build is deterministic", () => {
  assert.equal(build(), build());
});

test("zsmb.js exports the createZSMB factory", () => {
  delete require.cache[require.resolve("../zsmb/zsmb.js")];
  const createZSMB = require("../zsmb/zsmb.js");
  assert.equal(typeof createZSMB, "function");
});
