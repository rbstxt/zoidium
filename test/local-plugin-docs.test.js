"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { createHost, file } = require("./local-plugin-harness");

function examples(source) {
  const markdown = fs.readFileSync(path.join(__dirname, "../docs", source), "utf8");
  return Object.fromEntries(Array.from(markdown.matchAll(/^( *)```\w+ title="([^"]+)"\n([\s\S]*?)^ *```$/gm),
    ([, indent, name, code]) => [name, code.split("\n").map((line) => line.slice(indent.length)).join("\n")]));
}

test("the documented build script packs the documented files into a bundle that loads", async () => {
  const files = examples("local-plugins.md");
  assert.deepEqual(Object.keys(files), ["frame-counter.js", "manifest.json", "effect.js", "effect.glsl", "build.js"]);
  assert.deepEqual(examples("ja/local-plugins.md"), files, "both languages show the same code");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-local-plugin-docs-"));
  try {
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), content);
    const built = spawnSync(process.execPath, ["build.js"], { cwd: folder, encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const host = await createHost({ storage: new Map([["zoidium.developer-mode", "true"]]) }).mount();
    await host.manager.localPlugins.importFile(file("bundle.json", fs.readFileSync(path.join(folder, "bundle.json"), "utf8")));
    assert.equal(host.phase("red-tint"), "enabled");
    assert.ok(host.effects.some((entry) => entry.type === "red-tint-filter"));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("the documented script starts and cleans up", async () => {
  const frames = [];
  const host = createHost({ storage: new Map([["zoidium.developer-mode", "true"]]), globals: {
    CM: { project: null, playback: { currentFrame: 7 } },
    requestAnimationFrame: (callback) => frames.push(callback), cancelAnimationFrame: (id) => frames.splice(id - 1, 1),
  } });
  await host.mount();
  await host.manager.localPlugins.importFile(file("frame-counter.js", examples("local-plugins.md")["frame-counter.js"]));
  const label = host.sandbox.document.body.children[0];
  frames.shift()();
  assert.equal(label.textContent, "Frame 7");
  await host.manager.localPlugins.setEnabled(host.entry("local-script-frame-counter"), false);
  assert.equal(label.removed, true);
  assert.equal(frames.length, 0);
});

test("the documented warning names the same risks as the product", () => {
  const page = fs.readFileSync(path.join(__dirname, "../docs/developer-mode.md"), "utf8");
  for (const phrase of ["full access inside Zoidium and CM3", "transmit personally identifiable information externally",
    "at your own risk", "Only load code that you wrote or trust"]) assert.ok(page.includes(phrase), phrase);
});
