"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { host, deferred } = require("./helpers/editor-identity-host.cjs");
const { harness, flush } = require("./helpers/output-frame-harness.js");

const cache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(__dirname, "../.zoidium-resources");
const hasNative = ["three.r91.min.js", "core-1.0.102.js", "ui-1.0.72.js"]
  .every(file => fs.existsSync(path.join(cache, file)));

function input(h, type, event) {
  h.events.get(type)({ type, ...event });
}

for (const [field, change, withKey = true] of [
  ["value", (_first, second) => { second.value = 200; }],
  ["time", (_first, second) => { second.frame = 20; }],
  ["tween", (_first, second) => { second.tween = 0; }],
  ["control points", first => { first.controlPoints[1][1] = 50; }, false],
]) {
  test("a native notification about keyframe " + field + " invalidates the pixels before Space", {
    skip: !hasNative && "the CM3 resource cache is not staged",
  }, async t => {
    const { PZ: { property, keyframe, objectList, observable } } = host();
    const h = harness({ native: { property, keyframe, objectList, observable } });
    t.after(() => h.api.dispose());
    const channel = new property.dynamic.keyframes({ type: property.type.NUMBER, animated: true });
    channel.parent = h.project;
    const first = new keyframe(0, 0);
    const second = new keyframe(100, 10, 257);
    channel.keyframes.push(first, second);
    h.project.sequence.value = channel;
    const playback = h.viewport.editor.playback;
    playback.currentFrame = 5;
    h.viewport.renderPixel = frame => channel.get(frame);
    await h.warm(); h.cool();
    assert.equal(h.api.debug.entries, 1);
    h.viewport._render();
    assert.equal(h.viewport.__zoidiumCachedFrame, true);
    const original = h.viewport.renderer.pixel;

    change(first, second);
    channel.onKeyframeChanged.update(...(withKey ? [second] : []));
    input(h, "keydown", { key: " ", target: h.document.body });
    playback.speed = 1;
    const validations = h.api.debug.validations;
    h.viewport._render();
    const afterSpace = h.viewport.renderer.pixel;
    const wasCached = h.viewport.__zoidiumCachedFrame;
    const revalidated = h.api.debug.validations - validations;
    h.api.debug.disabled = true;
    h.viewport._render();
    assert.notEqual(h.viewport.renderer.pixel, original, "the edit changes the rendered pixel");
    assert.deepEqual({ pixel: afterSpace, wasCached, revalidated },
      { pixel: h.viewport.renderer.pixel, wasCached: false, revalidated: 1 });
  });
}

test("obsolete asynchronous preparation cannot be stored under the new frame", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  const gates = [deferred(), deferred()];
  const followUp = [];
  let preparedFrame;
  h.project.sequence.object.objects.push({
    async prepare(frame) {
      await gates[frame].promise;
      preparedFrame = frame;
    },
  }, { prepare(frame) { followUp.push(frame); } });
  h.viewport.renderPixel = () => preparedFrame;
  h.viewport._render(); await flush();
  await h.idle();
  h.viewport.editor.playback.currentFrame = 1;
  h.viewport._render(); await h.idle();

  // Leave the idle draw queued until both promises have settled.
  gates[1].resolve(); await flush();
  gates[0].resolve(); await flush();
  await h.idle();
  assert.equal(h.api.debug.entries, 1);
  h.viewport._render();
  assert.equal(h.viewport.__zoidiumCachedFrame, true);
  assert.equal(h.viewport.renderer.pixel, 1);
  assert.deepEqual(followUp, [1]);
});

for (const failsAgain of [false, true]) {
  test("a first automatic copy failure retries once" + (failsAgain ? " even if both copies fail" : ""), async t => {
    const h = harness({ manualChecks: true });
    t.after(() => h.api.dispose());
    h.api.debug.prefetchDisabled = true;
    h.viewport.renderer.context.copyError = 1282;
    h.viewport._render(); await flush();
    await h.idle();
    assert.equal(h.counts.live, 2);
    assert.equal(h.api.debug.pendingFrames, 1);
    h.check(); await flush();
    assert.equal(h.api.debug.entries, 0);
    if (failsAgain) h.viewport.renderer.context.copyError = 1282;
    await h.idle();
    assert.equal(h.api.debug.pendingFrames, 1);
    h.check(); await flush();
    await h.idle();
    assert.equal(h.counts.copies, 2);
    assert.equal(h.api.debug.entries, failsAgain ? 0 : 1);
    assert.equal(h.timers.size, 0);
  });
}

for (const failure of ["copy", "storage"]) {
  test("a slow private frame with a repeatable " + failure + " failure yields to later frames", async t => {
    const h = harness({ prefetch: true });
    t.after(() => h.api.dispose());
    h.project.sequence.length = 4;
    const render = h.Compositor.prototype.renderSequence;
    h.Compositor.prototype.renderSequence = function (frame) {
      render.call(this, frame);
      if (frame !== 1) return;
      h.clock.now += 284;
      if (failure === "copy") this.renderer.context.copyError = 1282;
    };
    if (failure === "storage") {
      const proto = require("../plugins/core/output-frame-store.js").FrameStore.prototype;
      const put = proto.put;
      t.mock.method(proto, "put", function (key, entry) {
        if (entry.frame !== 1) return put.call(this, key, entry);
        entry.dispose();
        return false;
      });
    }
    await h.warm(); h.cool();
    await h.idle();
    assert.deepEqual(h.counts.privateFrames, [1, 1, 2, 3]);
    assert.equal(h.api.debug.prefetched, 2);
    assert.equal(h.timers.size, 0);
  });
}

test("input and visibility cancellations do not spend private copy retries", async t => {
  const h = harness({ prefetch: true, manualChecks: true });
  t.after(() => h.api.dispose());
  h.project.sequence.length = 3;
  await h.warm(); h.check(); await flush(); h.cool();
  for (const cancel of [
    () => input(h, "keydown", { key: " ", target: h.document.body }),
    () => {
      h.document.hidden = true; h.docEvents.get("visibilitychange")();
      h.document.hidden = false; h.docEvents.get("visibilitychange")();
    },
  ]) {
    await h.idle();
    assert.equal(h.api.debug.pendingFrames, 1);
    cancel();
    h.cool(); h.check(); await flush();
    assert.equal(h.api.debug.pendingFrames, 0);
  }
  for (let i = 0; i < 2; i++) {
    h.viewport.renderer.context.copyError = 1282;
    await h.idle();
    h.check(); await flush();
  }
  await h.idle(); h.check(); await flush();
  assert.deepEqual(h.counts.privateFrames, [1, 1, 1, 1, 2]);
  assert.equal(h.api.debug.prefetched, 1);
});

test("a changed key cancels pending prefetch and gives the new key its own retries", async t => {
  const h = harness({ prefetch: true, manualChecks: true });
  t.after(() => h.api.dispose());
  h.project.sequence.length = 3;
  await h.warm(); h.check(); await flush(); h.cool();
  h.viewport.renderer.context.copyError = 1282;
  await h.idle(); h.check(); await flush();
  await h.idle();
  assert.deepEqual(h.counts.privateFrames, [1, 1]);
  assert.equal(h.api.debug.pendingFrames, 1);

  h.project.sequence.value = "new key";
  h.api.touch("property");
  h.viewport._render();
  assert.equal(h.api.debug.pendingFrames, 0);
  h.cool(); h.check(); await flush();
  await h.idle(); h.check(); await flush();
  assert.equal(h.api.debug.entries, 1, "the new key retains only the current frame");

  for (let i = 0; i < 2; i++) {
    h.viewport.renderer.context.copyError = 1282;
    await h.idle(); h.check(); await flush();
  }
  await h.idle(); h.check(); await flush();
  assert.deepEqual(h.counts.privateFrames, [1, 1, 1, 1, 2]);
});

for (const action of ["viewport Space", "Play click", "ruler scrub", "Play click from an editable control"]) {
  test(action + " respects the focus change when validating retained frames", async t => {
    const h = harness();
    t.after(() => h.api.dispose());
    const playback = h.viewport.editor.playback;
    const toJSON = h.project.sequence.toJSON;
    h.project.sequence.toJSON = function () { h.clock.now += 170; return toJSON.call(this); };
    await h.warm(); h.cool();
    const panel = { pz_panel: h.viewport };
    const timeline = { pz_panel: new h.PZ.ui.timeline() };
    const ruler = { parentElement: timeline };
    const button = { cmd: { observable: playback.onSpeedChanged, key: " " } };
    h.editSignals.markPlaybackControl(ruler);
    const hits = h.api.debug.hits, validations = h.api.debug.validations;
    if (action === "viewport Space") {
      input(h, "keydown", { key: " ", target: panel });
      playback.speed = 1;
      input(h, "keyup", { key: " ", target: panel });
    } else {
      const scrub = action === "ruler scrub";
      const editable = action.endsWith("editable control");
      const control = scrub ? ruler : button;
      const from = editable ? { isContentEditable: true, parentElement: timeline } : scrub ? panel : timeline;
      input(h, "pointerdown", { target: control });
      input(h, "blur", { target: from, relatedTarget: scrub ? timeline : button });
      if (editable) h.project.sequence.value = 2; // Commit from the blur handler.
      if (scrub) input(h, "pointermove", { target: ruler, buttons: 1 });
      input(h, "pointerup", { target: control });
      if (!scrub) {
        input(h, "click", { target: button });
        playback.speed = 1;
      }
    }
    h.viewport._render();
    assert.equal(h.api.debug.hits - hits, action.endsWith("editable control") ? 0 : 1);
    assert.equal(h.api.debug.validations - validations, 0);
  });
}
