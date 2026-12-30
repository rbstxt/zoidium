"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const PlayerPlus = require("../plugins/player-plus/player-plus.js");
const { makeDocument, FakeElement } = require("./fake-dom.js");

test("Player+ cycles own one native RAF and Render once never resumes drawing", async () => {
  const pending = new Map(); let next = 0, renders = 0;
  const gridDraws = [];
  const window = {
    requestAnimationFrame(fn) { pending.set(++next, fn); return next; },
    cancelAnimationFrame(id) { pending.delete(id); },
  };
  const seenTs = [];
  class Viewport {
    constructor() { this.enabled = true; this._renderFn = ts => { seenTs.push(ts); this.animFrameReq = window.requestAnimationFrame(this._renderFn); this._render(); }; }
    _render() { renders++; gridDraws.push(Boolean(this.__zoidiumLivePreviewGrid)); }
    resize() {}
  }
  const viewport = new Viewport(), document = makeDocument(), toolbar = new FakeElement("div");
  toolbar.querySelector = () => true;
  document.getElementById = () => null;
  document.querySelectorAll = selector => selector === "canvas" ? [{ parentElement: { pz_panel: viewport } }] : [toolbar];
  const context = { editor: { mainViewport: viewport }, window, document,
    PZ: { ui: { viewport: Viewport, generateIcon: () => new FakeElement("svg"), switchIcon() {} } } };
  let now = 0;
  const tick = () => { now += 16; const work = [...pending]; pending.clear(); for (const [, fn] of work) fn(now); };
  const button = cls => toolbar.children.find(child => child.classList.contains(cls));
  viewport._renderFn(0);
  for (let i = 0; i < 10; i++) {
    await PlayerPlus.activate(context); tick();
    assert.equal(seenTs.at(-1), now, "guarded rAF forwards the frame timestamp");
    assert.equal(pending.size, 1);
    PlayerPlus.deactivate();
    assert.equal(pending.size, 1, "disabling running drawing adds no RAF");
    tick();
  }
  await PlayerPlus.activate(context); tick();
  button("zoidium-player-plus-pause").dispatch("click");
  assert.equal(pending.size, 0);
  const grid = button("zoidium-player-plus-transparency-grid");
  grid.dispatch("click");
  assert.equal(grid.getAttribute("aria-pressed"), "true");
  assert.equal(gridDraws.at(-1), true, "the toggle refreshes the paused viewer");
  const before = renders;
  button("zoidium-player-plus-render-once").dispatch("click");
  assert.equal(renders, before + 1);
  assert.equal(gridDraws.at(-1), false, "Render once produces the default composite");
  // Render once does not enter the native RAF callback.
  tick();
  assert.equal(pending.size, 0);
  button("zoidium-player-plus-pause").dispatch("click");
  assert.equal(pending.size, 1);
  tick();
  assert.equal(gridDraws.at(-1), true, "the next live draw uses the saved preference");
  viewport.__zoidiumImmediateOutput = true;
  viewport._render();
  assert.equal(gridDraws.at(-1), false, "the eyedropper sees a clean frame");
  delete viewport.__zoidiumImmediateOutput;
  button("zoidium-player-plus-pause").dispatch("click");
  viewport.enabled = false;
  PlayerPlus.deactivate();
  assert.equal(pending.size, 0, "disabling a native-disabled viewport leaves it stopped");
});
