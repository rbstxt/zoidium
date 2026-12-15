"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { pack } = require("../tools/pack-community-plugin");

const repositoryRoot = path.join(__dirname, "..");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-pack-guard-"));
  const strays = [];
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    // A guard that fails must not leave packages in the checkout.
    for (const stray of strays) fs.rmSync(stray, { recursive: true, force: true });
  });
  const source = path.join(root, "source");
  fs.cpSync(path.join(repositoryRoot, "examples/community-filter"), source, { recursive: true });
  return { root, source, strays };
}

test("a symbolic link cannot point the packer output into the shipped plugins directory", (t) => {
  const { root, source, strays } = fixture(t);
  const link = path.join(root, "linked-plugins");
  fs.symlinkSync(path.join(repositoryRoot, "plugins"), link, "dir");
  strays.push(path.join(repositoryRoot, "plugins", "guard-probe"));
  assert.throws(() => pack(source, path.join(link, "guard-probe")), /shipped/);
  assert.equal(fs.existsSync(path.join(repositoryRoot, "plugins", "guard-probe")), false);
});

test("a symbolic link to the checkout cannot target its plugins directory or root", (t) => {
  const { root, source, strays } = fixture(t);
  const link = path.join(root, "linked-checkout");
  fs.symlinkSync(repositoryRoot, link, "dir");
  strays.push(path.join(repositoryRoot, "plugins", "guard-probe-2"));
  assert.throws(() => pack(source, path.join(link, "plugins", "guard-probe-2")), /shipped/);
  assert.throws(() => pack(source, link), /shipped/);
});

test("an ordinary output folder outside the checkout still packs", (t) => {
  const { root, source } = fixture(t);
  const result = pack(source, path.join(root, "out", "nested"));
  assert.ok(fs.statSync(result.output).isFile());
});
