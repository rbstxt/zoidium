"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { writeFileIfChangedAtomic } = require("../tools/atomic-write");

test("an encoding passed as a string is used when comparing the current file", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-atomic-"));
  try {
    const file = path.join(root, "latin1.txt");
    assert.equal(writeFileIfChangedAtomic(file, "café", "latin1"), true);
    assert.deepEqual([...fs.readFileSync(file)], [0x63, 0x61, 0x66, 0xe9]);
    assert.equal(writeFileIfChangedAtomic(file, "café", "latin1"), false);
    assert.equal(writeFileIfChangedAtomic(file, "café", { encoding: "latin1" }), false);
    assert.equal(writeFileIfChangedAtomic(file, "café"), true);
    assert.equal(fs.readFileSync(file, "utf8"), "café");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an unchanged file is not rewritten and leaves no temporary sibling", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-atomic-"));
  try {
    const file = path.join(root, "same.json");
    writeFileIfChangedAtomic(file, "{}\n");
    const before = fs.statSync(file).mtimeMs;
    assert.equal(writeFileIfChangedAtomic(file, Buffer.from("{}\n")), false);
    assert.equal(fs.statSync(file).mtimeMs, before);
    assert.deepEqual(fs.readdirSync(root), ["same.json"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
