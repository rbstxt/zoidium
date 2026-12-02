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

for (const replaceLoad of [false, true]) {
  test("a cache size reset resumes paused video prefetch with " + (replaceLoad ? "a new load" : "the same load"), async t => {
    const h = harness({ prefetch: true });
    t.after(() => h.api.dispose());
    h.cool();
    const firstLoad = deferred();
    const load = replaceLoad ? deferred() : firstLoad;
    const sequence = h.project.sequence;
    sequence.length = 1;
    sequence.loading = firstLoad.promise;
    const item = { start: 0, length: 1, media: { url: "blob:video" } };
    const schedule = { padding: 0, items: [item], currentItem: item };
    sequence.videoSchedules.push(schedule);
    h.sampler.frameSamplerMediaInputs = (sequence, _stage, frame) => sequence.videoSchedules.flatMap(schedule =>
      schedule.items.filter(item => frame === item.start).map(item => ({ schedule, item })));
    const decoded = [];
    h.sampler.prepareLowerSchedules = async (sequence, _stage, frame) => {
      decoded.push(frame);
      return [{ item: sequence.videoSchedules[0].items[0], texture: {} }];
    };
    h.sampler.bindSampleTextures = () => () => {};

    h.viewport._render();
    const controller = h.viewport.__zoidiumOutputFrames;
    const { key, generation } = controller;
    h.api.setSizeMiB(64);
    sequence.loading = load.promise;
    h.viewport._render();
    assert.ok(key);
    assert.equal(controller.key, key);
    assert.ok(controller.generation > generation);
    await h.idle();
    assert.deepEqual(decoded, []);
    assert.equal(h.timers.size, 0);

    if (replaceLoad) {
      firstLoad.resolve();
      await h.idle();
      assert.deepEqual(decoded, []);
      assert.equal(h.timers.size, 0);
      h.viewport._render();
      await h.idle();
      assert.deepEqual(decoded, []);
    }
    load.resolve();
    await h.idle();
    assert.deepEqual(decoded, [0]);
    assert.deepEqual(h.counts.privateFrames, [0]);
    assert.equal(h.counts.live, replaceLoad ? 3 : 2);
    assert.equal(h.api.debug.entries, 1);
  });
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

test("touch invalidates a raw keyframe value write before Space", {
  skip: !hasNative && "the CM3 resource cache is not staged",
}, async t => {
  const { PZ: { property, keyframe, objectList, observable } } = host();
  const h = harness({ native: { property, keyframe, objectList, observable } });
  t.after(() => h.api.dispose());
  const channel = new property.dynamic.keyframes({ type: property.type.NUMBER, animated: true });
  channel.parent = h.project;
  const second = new keyframe(100, 10);
  channel.keyframes.push(new keyframe(0, 0), second);
  h.project.sequence.value = channel;
  const playback = h.viewport.editor.playback;
  playback.currentFrame = 5;
  h.viewport.renderPixel = frame => channel.get(frame);
  await h.warm(); h.cool();
  h.viewport._render();
  assert.equal(h.viewport.__zoidiumCachedFrame, true);
  assert.equal(h.viewport.renderer.pixel, 50);

  const validations = h.api.debug.validations;
  second.value = 50;
  h.api.touch();
  input(h, "keydown", { key: " ", target: h.document.body });
  playback.speed = 1;
  h.viewport._render();
  assert.equal(h.api.debug.validations - validations, 1);
  assert.equal(h.viewport.__zoidiumCachedFrame, false);
  assert.equal(h.viewport.renderer.pixel, 25);
});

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

test("overlapping native preparations do not request a redraw", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  const gates = [deferred(), deferred()], calls = [];
  let preparedFrame = 0;
  h.project.sequence.object.objects.push({
    async prepare(frame) {
      calls.push(frame);
      await gates[frame].promise;
      preparedFrame = frame;
    },
  });
  h.viewport.renderPixel = () => preparedFrame;
  h.viewport._render(); await flush();
  h.viewport._render(); await flush();
  h.viewport.editor.playback.currentFrame = 1;
  h.viewport._render(); await flush();
  assert.deepEqual(calls, [0, 1]);

  gates[1].resolve(); await flush();
  gates[0].resolve(); await flush();
  await h.idle();
  assert.equal(h.counts.live, 3);
  assert.equal(h.api.debug.stores, 0);
  assert.equal(h.timers.size, 0);
});

test("a failed requested copy cannot request a second draw for the same frame", async t => {
  const h = harness({ manualChecks: true });
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  h.viewport._render(); await flush();
  h.viewport._render(); await flush();
  h.viewport.renderer.context.copyError = 1282;
  await h.idle();
  h.check(); await flush(); await h.idle();
  assert.equal(h.counts.copies, 1);
  assert.equal(h.api.debug.stores, 0);
  assert.equal(h.counts.live, 3);

  for (const frame of [1, 0]) {
    h.viewport.editor.playback.currentFrame = frame;
    h.viewport._render(); await flush(); await h.idle();
    h.check(); await flush();
  }
  assert.equal(h.counts.live, 6, "only frame 1 gets another automatic draw");
  assert.deepEqual(Array.from(h.api.ranges(h.viewport), range => Array.from(range)), [[1, 2]]);
  assert.equal(h.timers.size, 0);
});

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
  h.viewport._render(); await flush();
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

for (const mode of ["Pause drawing", "playback", "clear", "Undo"]) {
  test(mode + " blocks an automatic draw from an earlier preparation", async t => {
    const h = harness();
    t.after(() => h.api.dispose());
    h.api.debug.prefetchDisabled = true;
    const gate = deferred(), started = [];
    h.project.sequence.object.objects.push(
      { prepare() { started.push("first"); return gate.promise; } },
      { prepare() { started.push("second"); } },
    );
    h.viewport._render(); await flush();
    h.viewport._render(); await flush();
    assert.deepEqual(started, ["first"]);

    if (mode === "Pause drawing") h.viewport.__zoidiumPlayerPlusPaused = true;
    if (mode === "playback") {
      h.viewport.editor.playback.speed = 1;
      h.viewport.editor.playback.onSpeedChanged.update();
    }
    if (mode === "clear") h.api.clear();
    if (mode === "Undo") {
      h.history.applyUndo = () => { h.project.sequence.value = 2; };
      h.history.undo();
    }
    gate.resolve(); await flush(); await h.idle();
    assert.deepEqual(started, ["first", "second"], "dev's existing preparation runs to completion");
    assert.equal(h.counts.live, 2);
    assert.equal(h.api.debug.stores, 0);
    assert.equal(h.timers.size, 0);
  });
}

test("activity cancels a copy and permits one redraw once input settles", async t => {
  const h = harness({ manualChecks: true });
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  h.viewport._render(); await flush();
  h.viewport._render(); await flush();
  h.viewport._render();
  assert.equal(h.api.debug.pendingFrames, 1);

  const epoch = h.editSignals.mutationEpoch;
  input(h, "pointerdown", { target: h.document.body, buttons: 1, pointerId: 1 });
  input(h, "pointerup", { target: h.document.body, buttons: 0, pointerId: 1 });
  h.cool(); h.check(); await flush();
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.editSignals.mutationEpoch, epoch);

  await h.idle(); h.check(); await flush();
  assert.equal(h.counts.copies, 2);
  assert.equal(h.api.debug.entries, 1);
  assert.equal(h.timers.size + h.checks.size, 0);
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
