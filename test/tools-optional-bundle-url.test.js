"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { buildPluginContents } = require("../tools/build-plugin-bundles");

test("optional bundle URLs encode the manifest version like the main bundle URL", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-optional-url-"));
  try {
    fs.mkdirSync(path.join(root, "plugins/fixture"), { recursive: true });
    fs.writeFileSync(path.join(root, "plugins/fixture/large.js"), "optional payload");
    const manifestPath = path.join(root, "plugins/fixture/manifest.json");
    const manifest = {
      id: "fixture",
      version: "2 beta#1",
      resources: [{ id: "large", type: "text", source: "./plugins/fixture/large.js", optionalBundle: "engine" }],
    };
    const built = buildPluginContents(manifest, manifestPath, root);
    const bundle = JSON.parse(built.bundleContent);
    const source = bundle.assets.optional.engine.source;
    assert.equal(source, "./plugins/fixture/engine.bundle.json?v=2%20beta%231");
    assert.equal(new URL(source, "https://example.test/").searchParams.get("v"), "2 beta#1");
    assert.ok(built.bundleUrl.endsWith("?v=2%20beta%231"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("numeric versions keep the optional bundle URL unchanged", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-optional-url-"));
  try {
    fs.mkdirSync(path.join(root, "plugins/fixture"), { recursive: true });
    fs.writeFileSync(path.join(root, "plugins/fixture/large.js"), "optional payload");
    const manifest = {
      id: "fixture",
      version: "12",
      resources: [{ id: "large", type: "text", source: "./plugins/fixture/large.js", optionalBundle: "engine" }],
    };
    const built = buildPluginContents(manifest, path.join(root, "plugins/fixture/manifest.json"), root);
    assert.equal(JSON.parse(built.bundleContent).assets.optional.engine.source, "./plugins/fixture/engine.bundle.json?v=12");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
