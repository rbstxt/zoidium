"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const PlayerPlus = require("../plugins/player-plus/player-plus.js");
const { makeDocument, FakeElement } = require("./fake-dom.js");

function harness() {
  const document = makeDocument();
  const toolbar = new FakeElement("div");
  const play = new FakeElement("button");
  play.title = "play (space)";
  toolbar.appendChild(play);
  toolbar.querySelector = selector => selector === 'button[title="play (space)"]' ? play : null;
  document.getElementById = () => null;
  const playback = { speed: 0, frameRate: 30, onSpeedChanged: {
    watched: 0,
    unwatched: 0,
    watch() { this.watched += 1; },
    unwatch() { this.unwatched += 1; },
  } };
  class Viewport {
    constructor() { this.enabled = true; this._renderFn = () => this._render(); }
    _render() {}
    resize() {}
  }
  const viewport = new Viewport();
  document.querySelectorAll = selector => selector === "canvas" ?
    [{ parentElement: { pz_panel: viewport } }] : selector === ".toolbarpanel" ? [toolbar] : [];
  const window = {
    requestAnimationFrame() { return 1; },
    cancelAnimationFrame() {},
    localStorage: null,
  };
  const PZ = { ui: {
    viewport: Viewport,
    generateIcon(name) {
      if (failIcon) {
        failIcon = false;
        throw new Error("icon failed");
      }
      return new FakeElement("svg");
    },
    switchIcon() {},
  } };
  let failIcon = true;
  const context = { editor: { playback }, window, document, PZ };
  return { PlayerPlus, context, document, toolbar, playback, window, PZ, Viewport, viewport, originalRender: Viewport.prototype._render };
}

test("a failed Player+ activation restores the viewport and can be retried", async () => {
  const h = harness();
  await assert.rejects(h.PlayerPlus.activate(h.context), /icon failed/);
  assert.equal(h.playback.onSpeedChanged.watched, 1);
  assert.equal(h.playback.onSpeedChanged.unwatched, 1, "the speed watcher is removed");
  assert.equal(h.Viewport.prototype._render, h.originalRender, "viewport patches are restored");
  assert.equal(h.toolbar.dataset.zoidiumPlayerPlus, undefined);
  assert.equal(h.document.head.children.length, 0, "the injected style is removed");

  await h.PlayerPlus.activate(h.context);
  try {
    assert.ok(h.toolbar.querySelectorAll(".zoidium-player-plus-pause").length === 1);
    assert.ok(h.toolbar.children.some(node => node.classList.contains("zoidium-player-plus-quality")));
  } finally {
    h.PlayerPlus.deactivate();
  }
  assert.equal(h.Viewport.prototype._render, h.originalRender);
  assert.equal(h.document.head.children.length, 0);
});
