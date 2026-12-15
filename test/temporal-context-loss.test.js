"use strict";
// A restored WebGL context has empty textures. Every sample that the temporal
// runtime kept from before the loss must be captured again.
const test = require("node:test"), assert = require("node:assert/strict");
const { host } = require("./helpers/temporal-sampler-host.cjs");

const runtime = h => h.state.frameSamplerRuntimes.get(h.root);
const restore = h => h.root.renderer.domElement.dispatchEvent(new Event("webglcontextrestored"));
async function idle(h) {
  for (let turn = 0; runtime(h).previewPending; turn += 1) {
    if (turn >= 10000) throw new Error("The preview preparation did not finish");
    await new Promise(resolve => setImmediate(resolve));
  }
}

test("a restored graphics context captures every kept sample again", async () => {
  const h = host(false);
  h.viewport._render(); await idle(h);
  const kept = [...runtime(h).targets], decoded = h.decoded.length;
  assert.ok(kept.length > 0 && decoded > 0);
  h.viewport._render(); await idle(h);
  assert.equal(h.decoded.length, decoded, "a redraw uses the kept samples");

  restore(h);
  assert.ok(kept.every(target => target.disposed));
  assert.equal(runtime(h).targets.size, 0);
  assert.equal(runtime(h).targetBytes, 0);
  h.viewport._render(); await idle(h);
  assert.equal(h.decoded.length, decoded * 2);
  assert.equal(h.root.frames.at(-1), 30);
});

test("a preparation from before the loss does not mark its samples as ready", async () => {
  const h = host(false);
  h.viewport._render();
  assert.equal(runtime(h).previewPending, true);
  const drawn = h.root.frames.length;
  restore(h); await idle(h);
  assert.equal(h.root.frames.length, drawn);
  assert.equal(runtime(h).previewKey, null);
  h.viewport._render(); await idle(h);
  assert.equal(h.root.frames.length, drawn + 1);
  assert.equal(h.root.frames.at(-1), 30);
});

test("an unloaded compositor stops watching its canvas", async () => {
  const h = host(false), { listeners } = h.root.renderer.domElement;
  h.viewport._render(); await idle(h);
  assert.deepEqual([...listeners], ["webglcontextrestored"]);
  h.root.unload();
  assert.equal(listeners.size, 0);
});
