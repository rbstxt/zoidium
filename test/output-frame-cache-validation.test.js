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

for (const [field, change, notify = (_first, second, channel) => channel.onKeyframeChanged.update(second)] of [
  ["value", (_first, second) => { second.value = 200; }],
  ["time", (_first, second) => { second.frame = 20; }],
  ["tween", (_first, second) => { second.tween = 0; }],
  ["control points", first => { first.controlPoints[1][1] = 50; },
    (_first, _second, channel) => channel.onKeyframeChanged.update()],
  ["move", (_first, second) => { second.frame = 20; },
    (_first, second, channel) => channel.onKeyframeMoved.update({ oldFrame: 10, newFrame: 20 }, second)],
  ["creation", (_first, _second, channel) => { Array.prototype.splice.call(channel.keyframes, 1, 0,
    Object.assign(new channel.keyframes.type(90, 5), { parent: channel.keyframes })); },
    (_first, _second, channel) => channel.onKeyframeCreated.update(channel.keyframes[1], 1)],
  ["deletion", (_first, _second, channel) => { Array.prototype.pop.call(channel.keyframes); },
    (_first, second, channel) => channel.onKeyframeDeleted.update(second)],
  ["list changes", (_first, second) => { second.value = 200; },
    (_first, _second, channel) => channel.keyframes.onListChanged.update()],
  ["list insertion", (_first, _second, channel) => { Array.prototype.splice.call(channel.keyframes, 1, 0,
    new channel.keyframes.type(90, 5)); },
    (_first, _second, channel) => channel.keyframes.onObjectAdded.update(channel.keyframes[1], 1)],
  ["list removal", (_first, _second, channel) => { Array.prototype.pop.call(channel.keyframes); },
    (_first, second, channel) => channel.keyframes.onObjectRemoved.update(second, 1)],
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

    change(first, second, channel);
    notify(first, second, channel);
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

test("a native move can identify its channel from the second argument before serialization", {
  skip: !hasNative && "the CM3 resource cache is not staged",
}, async t => {
  const { PZ: { property, keyframe, objectList, observable } } = host();
  const h = harness({ native: { property, keyframe, objectList, observable } });
  t.after(() => h.api.dispose());
  await h.warm();
  const channel = new property.dynamic.keyframes({ type: property.type.NUMBER, animated: true });
  const key = new keyframe(90, 5);
  channel.keyframes.push(key);
  channel.parent = h.project;

  const epoch = h.editSignals.mutationEpoch;
  key.frame = 7;
  channel.onKeyframeMoved.update({ oldFrame: 5, newFrame: 7 }, key);
  assert.ok(h.editSignals.mutationEpoch > epoch);
});

test("a native static property notification invalidates the cached pixel", {
  skip: !hasNative && "the CM3 resource cache is not staged",
}, async t => {
  const { PZ: { property, observable } } = host();
  const value = new property.static({ name: "Value", type: property.type.NUMBER });
  value.set(50);
  const h = harness({ native: { property, observable } });
  t.after(() => h.api.dispose());
  value.parent = h.project;
  h.project.sequence.value = value;
  h.viewport.renderPixel = () => value.get();
  await h.warm(); h.cool();

  value.value = 75;
  value.onChanged.update(50);
  h.viewport.editor.playback.speed = 1;
  h.viewport._render();
  assert.equal(h.viewport.__zoidiumCachedFrame, false);
  assert.equal(h.viewport.renderer.pixel, 75);
});

test("the viewport draws live after the editor switches to a different sequence", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  const editor = h.viewport.editor;
  editor.sequence = h.project.sequence;
  editor.sequence.value = 50;
  h.viewport.renderPixel = () => editor.sequence.value;
  await h.warm(); h.cool();

  // Native onSequenceChanged installs the new sequence on the compositor.
  editor.sequence = { value: 75, videoTracks: [] };
  h.viewport.compositor._sequence = editor.sequence;
  editor.playback.speed = 1;
  h.viewport._render(); await flush();
  assert.equal(h.viewport.__zoidiumCachedFrame, false);
  assert.equal(h.viewport.renderer.pixel, 75);
  assert.equal(h.api.debug.entries, 0);
});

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
  h.viewport._render();
  assert.equal(h.viewport.lastFrame, 1, "a paused seek draws while the old writer is pending");
  await h.idle();
  assert.equal(h.api.debug.stores, 0);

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

for (const action of ["viewport Space", "Play Enter", "Play click", "ruler scrub", "Play click from an editable control"]) {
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
    const button = { tagName: "BUTTON", cmd: { observable: playback.onSpeedChanged, key: " " } };
    h.editSignals.markPlaybackControl(ruler);
    const hits = h.api.debug.hits, validations = h.api.debug.validations;
    if (action === "viewport Space") {
      input(h, "keydown", { key: " ", target: panel });
      playback.speed = 1;
      input(h, "keyup", { key: " ", target: panel });
    } else if (action === "Play Enter") {
      input(h, "keydown", { key: "Enter", target: button });
      input(h, "click", { target: button });
      playback.speed = 1;
      playback.onSpeedChanged.update();
      input(h, "keyup", { key: "Enter", target: button });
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

for (const outcome of ["resolve", "reject", "abort"]) {
  test("native playback draws live after obsolete preparation can " + outcome, async t => {
    const h = harness();
    t.after(() => h.api.dispose());
    h.api.debug.prefetchDisabled = true;
    const gate = deferred(), started = [];
    const { playback } = h.viewport.editor;
    let aborted = false;
    let preparedFrame;
    h.project.sequence.object.objects.push({ prepare(frame, { signal }) {
      started.push(frame);
      if (frame !== 0) { preparedFrame = frame; return; }
      if (outcome === "abort") {
        signal?.addEventListener("abort", () => {
          aborted = true;
          gate.reject(signal.reason);
        }, { once: true });
      }
      return gate.promise.then(() => { preparedFrame = frame; });
    } });
    h.viewport.renderPixel = frame => playback.speed === 0 ? preparedFrame : frame;
    h.viewport._render(); await flush(); await h.idle();
    assert.deepEqual(started, [0]);

    playback.currentFrame = 1;
    playback.speed = 1;
    playback.onSpeedChanged.update();
    h.viewport._render(); await flush();
    assert.equal(h.viewport.renderer.pixel, 1);
    if (outcome === "resolve") gate.resolve();
    if (outcome === "reject") gate.reject(new Error("preparation failed"));
    await flush();
    if (outcome === "abort") assert.equal(aborted, true);
    assert.equal(h.api.debug.entries, 0, "a draw made before readiness must not be stored");

    for (let frame = 2; frame < 5; frame++) {
      playback.currentFrame = frame;
      h.viewport._render(); await flush();
      assert.equal(h.viewport.renderer.pixel, frame);
    }
    assert.deepEqual(started, [0]);
    assert.equal(h.api.debug.stores, 0);

    playback.speed = 0;
    playback.onSpeedChanged.update();
    await h.idle();
    assert.deepEqual(started, [0, 4]);
    assert.equal(h.api.debug.entries, 1);
    h.viewport._render();
    assert.equal(h.viewport.__zoidiumCachedFrame, true);
    assert.equal(h.viewport.renderer.pixel, 4);
  });
}

test("Pause drawing prevents the remaining objects from preparing", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  const gate = deferred(), started = [];
  h.project.sequence.object.objects.push(
    { prepare() { started.push("first"); return gate.promise; } },
    { prepare() { started.push("second"); } },
  );
  h.viewport._render(); await flush(); await h.idle();
  h.viewport.__zoidiumPlayerPlusPaused = true;
  gate.resolve(); await flush(); await h.idle();
  assert.deepEqual(started, ["first"]);
  assert.equal(h.api.debug.stores, 0);
});

test("a seek cancels a preparation still waiting for clip resources", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  const gate = deferred();
  const started = [];
  const { sequence } = h.project;
  sequence.videoTracks[0].getCurrentClip = frame => frame === 0 ? sequence.clip : null;
  h.project.sequence.object.loadShaders = gate.promise;
  h.project.sequence.object.objects.push({ prepare(frame) { started.push(frame); } });
  h.viewport._render(); await flush(); await h.idle();

  const playback = h.viewport.editor.playback;
  playback.currentFrame = 1;
  playback.speed = 1;
  playback.onSpeedChanged.update();
  h.viewport._render(); await flush();
  assert.deepEqual(h.api.ranges(h.viewport).map(([start]) => start), [1]);
  gate.resolve(); await flush();
  assert.deepEqual(started, []);
});

test("a failed automatic copy from a queued temporal draw retries", async t => {
  const h = harness({ manualChecks: true });
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  h.viewport.draws = false;
  h.viewport._render(); await flush(); await h.idle();
  assert.equal(h.counts.live, 2);
  const request = h.api.previewCaptureRequest?.(h.viewport, 0);

  h.viewport.lastFrame = 0;
  h.viewport.renderer.pixel = 128;
  h.viewport.renderer.context.copyError = 1282;
  h.api.capturePreview(h.viewport, 0, request);
  h.check(); await flush();
  assert.equal(h.api.debug.entries, 0);

  h.viewport.draws = true;
  h.viewport.renderPixel = () => 128;
  await h.idle(); h.check(); await flush();
  assert.equal(h.counts.copies, 2);
  h.viewport._render();
  assert.equal(h.viewport.__zoidiumCachedFrame, true);
  assert.equal(h.viewport.renderer.pixel, 128);
});

test("a queued temporal draw from a cleared generation cannot complete the new request", async t => {
  const h = harness({ manualChecks: true });
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  h.viewport.draws = false;
  h.viewport._render(); await flush(); await h.idle();
  const old = h.api.previewCaptureRequest?.(h.viewport, 0);
  h.api.clear();
  h.viewport._render(); await flush();
  await h.idle();
  const current = h.api.previewCaptureRequest?.(h.viewport, 0);

  h.api.capturePreview(h.viewport, 0, old);
  h.check(); await flush();
  assert.equal(h.counts.copies ?? 0, 0);
  h.api.capturePreview(h.viewport, 0, current);
  h.check(); await flush();
  assert.equal(h.api.debug.entries, 1);
});

test("activity can cancel automatic copies without using their failure allowance", async t => {
  const h = harness({ manualChecks: true });
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  h.viewport._render(); await flush();
  const epoch = h.editSignals.mutationEpoch;
  for (let i = 0; i < 2; i++) {
    await h.idle();
    assert.equal(h.api.debug.pendingFrames, 1);
    input(h, "pointerdown", { target: h.document.body, buttons: 1, pointerId: 1 });
    input(h, "pointerup", { target: h.document.body, buttons: 0, pointerId: 1 });
    h.cool(); h.check(); await flush();
    assert.equal(h.api.debug.entries, 0);
  }
  assert.equal(h.editSignals.mutationEpoch, epoch);

  for (let i = 0; i < 2; i++) {
    h.viewport.renderer.context.copyError = 1282;
    await h.idle();
    assert.equal(h.api.debug.pendingFrames, 1);
    h.check(); await flush();
  }
  await h.idle();
  assert.equal(h.counts.copies, 4);
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.timers.size, 0);
});

for (const interruption of ["lostpointercapture", "pointermove"]) {
  test(interruption + " ends a gesture and lets preview verification finish", async t => {
    const h = harness({ manualChecks: true });
    t.after(() => h.api.dispose());
    h.api.debug.prefetchDisabled = true;
    await h.warm();
    assert.equal(h.api.debug.pendingFrames, 1);
    const panel = { pz_panel: h.viewport };
    const timeline = { pz_panel: new h.PZ.ui.timeline() };
    const ruler = { parentElement: timeline };
    h.editSignals.markPlaybackControl(ruler);
    input(h, "pointerdown", { target: ruler, buttons: 1, pointerId: 1 });
    input(h, "blur", { target: panel, relatedTarget: timeline });
    h.cool(); h.check(); await flush();
    assert.equal(h.api.debug.pendingFrames, 1, "verification waits while a gesture is active");
    h.events.get(interruption)?.({ type: interruption, pointerId: 1,
      target: interruption === "pointermove" ? panel : ruler, buttons: interruption === "pointermove" ? 0 : 1 });
    h.cool(); h.check(); await flush();
    await h.idle(); h.check(); await flush();
    assert.equal(h.editSignals.gestureActive(), false);
    assert.equal(h.api.debug.pendingFrames, 0);
    assert.equal(h.api.debug.entries, 1);
    assert.equal(h.checks.size, 0);
  });
}
