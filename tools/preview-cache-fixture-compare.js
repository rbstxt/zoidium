"use strict";

const { createFixtureDriver } = require("./preview-cache-fixture-driver");

// Runs in the actual staged CM3 editor. No copied renderer or pixel emulation.
async function compareFixture(fixture) {
  const driver = await createFixtureDriver(fixture);
  const { editor, cache, mismatches, blockReason, pause, allowIdlePrefetch,
    resources, load, equal, viewportDraw, draw, replay, assertRejected, checkPixelControls,
    checkDeferredImage, checkOpenComposition } = driver;
  function assertExpressions() {
    let count = 0;
    editor.project.forEachItemOfType(PZ.property.dynamic, property => {
      if (!property.expression) return;
      property.get(11);
      const error = globalThis.ZoidiumExpressions.engine.error(property);
      if (error) throw new Error("Expression failed: " + error);
      count++;
    });
    if (!count) throw new Error("Fixture has no evaluated expressions");
  }
  if (fixture.rejectExpression) {
    await load();
    if (fixture.name === "retargeted-push") PZ.expression.methods.x = [];
    await assertRejected();
    assertExpressions();
    if (cache.usage().entries !== 0) throw new Error("Rejected project retained frames");
    return { rejected: true, reason: blockReason, liveDraws: 3 };
  }
  if (fixture.deferredGraph) {
    await load();
    const project = editor.project, frame = 11;
    const layer = project.sequence.videoTracks[0].clips[0].object;
    await project.media[0].loading;
    const scene = layer.nestedTracks()[0].clips[0].object;
    await resources(scene);
    const material = scene.objects.find(object => object.material?.type === "pbrplus")?.material;
    const saved = JSON.parse(JSON.stringify(project)).media[0].data[0].clips[0].object;
    if (saved.objects.find(object => object.material?.type === "pbrplus")?.material.properties.useNodeGraph?.value !== 1 ||
        material?.properties.useNodeGraph.get() !== 1 || PZ.precomp.isEditing(project)) {
      throw new Error("The closed composition must preserve and load the wrapped option");
    }
    await material.prepare(0);
    const previousBake = material.pzBakeKey;
    const post = Worker.prototype.postMessage;
    let heldResponse;
    Worker.prototype.postMessage = function (job, ...args) {
      if (job.graph && job.time === frame / 30) {
        const receive = this.onmessage;
        this.onmessage = event => { heldResponse = () => receive.call(this, event); };
      }
      return post.call(this, job, ...args);
    };
    cache.debug.disabled = false;
    const restorePrefetch = allowIdlePrefetch();
    const { hits, stores, prefetched } = cache.debug;
    try {
      let incomplete;
      for (let attempt = 0; attempt < 100 && (!heldResponse || !incomplete); attempt++) {
        incomplete = viewportDraw(frame) || incomplete;
        if (!heldResponse || !incomplete) await pause(16);
      }
      if (!heldResponse || !incomplete || material.pzBakeKey !== previousBake) {
        throw new Error("The viewport did not draw with the preceding graph bake");
      }
      // Keep the response pending across full revision validation and idle prefetch.
      for (let attempt = 0; attempt < 4; attempt++) {
        await pause(400);
        incomplete = viewportDraw(frame) || incomplete;
      }
      if (!cache.usage().reason?.split("; ").includes(fixture.rejectReason)) {
        throw new Error("Unexpected graph rejection: " + cache.usage().reason);
      }
      Worker.prototype.postMessage = post;
      heldResponse();
      heldResponse = null;
      await material.prepare(frame);
      const complete = await draw(frame, false, false);
      if (material.pzBakeKey === previousBake || complete.every((byte, i) => byte === incomplete[i])) {
        throw new Error("The released graph bake did not change the live frame");
      }
      await assertRejected(fixture.rejectReason);
      if (cache.debug.stores !== stores || cache.debug.hits !== hits || cache.debug.prefetched !== prefetched ||
          cache.debug.entries || cache.debug.pendingFrames) throw new Error("A delayed graph frame was cached");
      return { rejected: true, reason: fixture.rejectReason, delayedWorker: true };
    } finally {
      heldResponse?.();
      Worker.prototype.postMessage = post;
      restorePrefetch();
    }
  }
  if (fixture.environment) {
    await load();
    // The loaded map can still produce different pixels across seeks. The
    // contract here is a visible live draw and a rejection on every attempt.
    const sample = await draw(11, false);
    if (!sample.some((byte, i) => byte !== sample[i % 4])) throw new Error("Environment fixture has no visible content");
    await assertRejected(fixture.rejectReason);
    if (cache.usage().entries !== 0) throw new Error("Rejected project retained frames");
    fixture.environment = false; // The control removes the environment image.
    const pixelControls = await checkPixelControls(new Map([[11, sample]]));
    return { rejected: true, reason: fixture.rejectReason, liveDraws: 3, pixelControls };
  }
  const frames = fixture.full ? [11] : fixture.combined ? [11, 12] : fixture.reseedCheck ? [0, 1, 11, 37, 48] :
    fixture.plugin === "expresstext-plus" ? [0, 1, 8, 11, 37] :
    fixture.prefetch ? [0, 1, 11, 37] : [0, 11, 37];
  const references = new Map();
  for (const frame of frames) { await load(); references.set(frame, await draw(frame, false)); }
  const checks = [], deferred = fixture.deferredImage && !fixture.full;
  if (deferred) {
    equal(references.get(0), await checkDeferredImage(), "loaded deferred image vs cold draw");
    checks.push("incomplete-image-rejected");
  } else await load();
  if (fixture.openComposition) {
    await checkOpenComposition(references);
    checks.push("open-composition-stays-live", "main-retention-restored");
  }
  let warmPasses = 0;
  do {
    // Resource completion can invalidate entries captured earlier in this pass.
    // Retain the whole window before asserting replay hits. Every capture is
    // read back only after the actual cache display path reports a hit.
    for (const frame of [...frames].reverse()) {
      const live = await draw(frame, !fixture.liveOnly, !deferred);
      equal(references.get(frame), live, "fresh vs seek " + frame);
      checks.push("fresh-seek-" + frame);
    }
    warmPasses++;
  } while (!fixture.liveOnly && cache.debug.entries < frames.length && warmPasses < 4);
  if (!fixture.liveOnly && cache.debug.entries < frames.length) throw new Error("Cache window did not settle");
  if (fixture.combined) cache.debug.prefetchDisabled = true;
  const order = fixture.full ? [11] : fixture.combined ? [11, 12, 11] :
    fixture.reseedCheck ? [48, 11, 37, 1, 48, 0] : [11, 37, 0, 37, 11, 0];
  for (const frame of order) {
    let bytes;
    if (fixture.liveOnly) bytes = await draw(frame, false);
    else bytes = await replay(frame);
    equal(references.get(frame), bytes, "cached vs fresh " + frame);
    checks.push("replay-" + frame);
  }
  // Fresh live draws after other seeks also have to match the cold references.
  for (const frame of frames) {
    equal(references.get(frame), await draw(frame, false), "history vs fresh " + frame);
    checks.push("history-" + frame);
  }
  if (fixture.maskCheck && !fixture.full) {
    const scene = editor.project.sequence.videoTracks[0].clips[0].object;
    scene.zoidiumMasks = [];
    cache.touch("oracle-mask-control");
    const unmasked = await draw(1, false);
    const subjectPixels = bytes => {
      let count = 0;
      for (let i = 0; i < bytes.length; i += 4) if (bytes[i] > bytes[i + 1] * 2 && bytes[i] > 90) count++;
      return count;
    };
    const masked = subjectPixels(references.get(1));
    if (!masked || masked >= subjectPixels(unmasked)) throw new Error("Shape+ mask did not cut the subject at the prefetch frame");
    checks.push("mask-cuts-subject-at-prefetch-frame");
    await load();
  }
  if (fixture.rejectReason) {
    await assertRejected(fixture.rejectReason);
    checks.push("live-only-rejection");
  }
  if (fixture.expressionEdit) {
    const property = editor.project.sequence.videoTracks[0].clips[0].object.objects[1].properties.position.objects[0];
    if (!cache.usage().entries) throw new Error("Edit requires retained frames");
    property.expression = new PZ.expression("Math.counter = (Math.counter || 0) + 1; Math.counter");
    // A UI expression edit arrives with an input event; without it the silent
    // write can leave the cache "hot" or trip its assert depending on timing.
    document.dispatchEvent(new Event("input", { bubbles: true }));
    await assertRejected();
    checks.push("stateful-edit-rejected");
  }
  if (fixture.plugin === "expressions-plus") {
    assertExpressions();
  }
  if (fixture.combined) {
    const requirements = JSON.parse(JSON.stringify(editor.project)).plugins || [];
    for (const id of ["camera-plus", "layer-input", "expressions-plus", "shader-plus", "native-fx"]) {
      if (!requirements.some(item => item.id === id)) throw new Error("Combined project is missing " + id);
    }
    const videos = editor.project.sequence.videoSchedules.filter(schedule => schedule.items.some(item => item.media));
    if (videos.length !== 2) throw new Error("Combined project needs two video schedules: " + videos.length);
    checks.push("combined-requirements-and-videos");
  }
  if (fixture.cameraCheck) {
    const tracks = editor.project.sequence.videoTracks;
    const scene = tracks[0].clips[0].object;
    const camera = fixture.cameraCheck === "scene" ? scene.objects[1] : tracks[1].clips[0].object.objects[0];
    if (scene.pass.camera !== camera.threeObj) throw new Error("Fixture did not select Camera+");
    checks.push("camera-selected");
  }
  if (fixture.sourceModeEdit && !fixture.full) {
    const effect = editor.project.sequence.videoTracks[1].clips[0].object.effects[0];
    const property = effect.customProperties[0];
    await pause(1600);
    const original = await draw(11, true);
    await replay(11);
    PZ.layerInput.setSourceMode(effect, "effects-masks", { sourceProperty: property });
    const edited = await draw(11, false);
    let changed = false;
    try { equal(original, edited, "source mode control"); } catch (_error) { changed = true; }
    if (!changed) throw new Error("Source mode did not change pixels");
    equal(edited, await draw(11, true), "source mode vs cached");
    equal(edited, await replay(11), "source mode replay");
    checks.push("source-mode-invalidation");
  }
  if (fixture.sourceEdit && !fixture.full) {
    const tracks = editor.project.sequence.videoTracks;
    const scene = tracks.find(track => track._zoidiumLayerInputId === "oracle-consumer").clips[0].object;
    const effect = fixture.sourceEdit === "material" ? scene.objects[1].material : scene.effects[0];
    const sourceProperty = fixture.sourceEdit === "shader" ? effect.customProperties[0] : undefined;
    if (fixture.sourceMode && PZ.layerInput.getSourceMode(effect, sourceProperty) !== fixture.sourceMode) throw new Error("Shader source mode was not restored");
    if (PZ.layerInput.getSourceToken(effect, sourceProperty) !== "track:id:oracle-source") throw new Error("Layer source was not resolved");
    const before = await draw(11, false);
    const toggle = fixture.sourceEdit === "material" ? effect.properties.opacity : effect.properties.enabled;
    toggle.set(0, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const withoutSource = await draw(11, false);
    let contributed = false;
    try { equal(before, withoutSource, "source contribution control"); } catch (_error) { contributed = true; }
    if (!contributed) throw new Error("Layer source did not change pixels");
    toggle.set(1, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const sourceBox = tracks.find(track => track._zoidiumLayerInputId === "oracle-source").clips[0].object.objects[1];
    async function checkEdit(label, edit) {
      const original = await draw(11, true);
      await replay(11);
      edit();
      document.dispatchEvent(new Event("input", { bubbles: true }));
      const edited = await draw(11, false);
      let changed = false;
      try { equal(original, edited, label + " control"); } catch (_error) { changed = true; }
      if (!changed) throw new Error(label + " did not change pixels");
      equal(edited, await draw(11, true), label + " vs cached");
      equal(edited, await replay(11), label + " replay");
      const data = fixture.data;
      try {
        fixture.data = JSON.parse(JSON.stringify(editor.project));
        await load();
        equal(edited, await draw(11, false), label + " vs fresh project");
      } finally { fixture.data = data; }
      checks.push(label + "-invalidation");
    }
    await checkEdit("source-property", () => sourceBox.material.properties.color.set([0.8, 0.1, 0.9], 11));
    const currentSource = editor.project.sequence.videoTracks.find(track => track._zoidiumLayerInputId === "oracle-source");
    const position = currentSource.clips[0].object.objects[1].properties.position.objects[0];
    await checkEdit("source-keyframe", () => {
      const keys = JSON.stringify(position.keyframes);
      position.set(40, 11);
      if (JSON.stringify(position.keyframes) === keys) throw new Error("Source keyframes did not change");
    });
    await load();
  }
  if (fixture.imageEdit && !fixture.full) {
    const scene = editor.project.sequence.videoTracks[1].clips[0].object;
    const consumer = fixture.imageEdit === "material" ? scene.objects[1].material : scene.effects[0];
    if (consumer.properties.source.get() !== "image") throw new Error("Image source was not restored");
    const before = await draw(11, false);
    const toggle = fixture.imageEdit === "material" ? consumer.properties.opacity : consumer.properties.enabled;
    toggle.set(0, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const disabled = await draw(11, false);
    let changed = false;
    try { equal(before, disabled, "image contribution"); } catch (_error) { changed = true; }
    if (!changed) throw new Error("Image source did not change pixels");
    toggle.set(1, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const retained = await draw(11, true);
    await replay(11);
    consumer.properties.sourceImage.set("oracle-image-b");
    await consumer._zoidiumSourceImage?.loading;
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const edited = await draw(11, false);
    changed = false;
    try { equal(retained, edited, "image swap"); } catch (_error) { changed = true; }
    if (!changed) throw new Error("Image swap did not change pixels");
    equal(edited, await draw(11, true), "image swap vs cached");
    equal(edited, await replay(11), "image swap replay");
    const data = fixture.data;
    try {
      fixture.data = JSON.parse(JSON.stringify(editor.project));
      await load();
      equal(edited, await draw(11, false), "image swap vs fresh project");
    } finally { fixture.data = data; }
    checks.push("image-swap-invalidation");
    await load();
  }
  if (fixture.nestedEdit && !fixture.full) {
    const scene = editor.project.sequence.videoTracks[1].clips[0].object;
    const effect = scene.effects[0];
    if (PZ.layerInput.getSourceToken(effect) !== "track:id:oracle-source") throw new Error("Nested source was not resolved");
    const before = await draw(11, false);
    effect.properties.enabled.set(0, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const disabled = await draw(11, false);
    let changed = false;
    try { equal(before, disabled, "nested contribution"); } catch (_error) { changed = true; }
    if (!changed) throw new Error("Nested source did not change pixels");
    effect.properties.enabled.set(1, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    for (const kind of ["property", "keyframe"]) {
      const retained = await draw(11, true);
      await replay(11);
      const opened = PZ.precomp.openComp(editor, "oracle-nested");
      if (!opened.ok) throw new Error("Could not open nested composition: " + opened.message);
      await resources(editor.project.sequence);
      const box = editor.project.sequence.videoTracks[0].clips[0].object.objects[1];
      if (kind === "property") box.material.properties.color.set([0.8, 0.1, 0.9], 11);
      else {
        const position = box.properties.position.objects[0], keys = JSON.stringify(position.keyframes);
        position.set(40, 11);
        if (JSON.stringify(position.keyframes) === keys) throw new Error("Nested keyframes did not change");
      }
      const closed = PZ.precomp.openComp(editor, "main");
      if (!closed.ok) throw new Error("Could not return to main: " + closed.message);
      document.dispatchEvent(new Event("input", { bubbles: true }));
      const edited = await draw(11, false);
      changed = false;
      try { equal(retained, edited, "nested edit"); } catch (_error) { changed = true; }
      if (!changed) throw new Error("Nested " + kind + " edit did not change pixels");
      equal(edited, await draw(11, true), "nested " + kind + " vs cached");
      equal(edited, await replay(11), "nested " + kind + " replay");
      const data = fixture.data;
      try {
        fixture.data = JSON.parse(JSON.stringify(editor.project));
        await load();
        equal(edited, await draw(11, false), "nested " + kind + " vs fresh project");
      } finally { fixture.data = data; }
      checks.push("nested-" + kind + "-invalidation");
    }
    await load();
  }
  let prefetch = "not selected", prefetchFrame = null, privateVideos = 0;
  if (fixture.prefetch && !fixture.full) {
    cache.clear();
    await draw(0, true, !deferred);
    const before = cache.debug.prefetched;
    const viewport = editor.mainViewport;
    const restorePrefetch = allowIdlePrefetch();
    try {
      viewport._render();
      for (let attempt = 0; attempt < 400 && cache.debug.prefetched === before; attempt++) {
        if (viewport.__zoidiumOutputFrames.unsupported) break;
        await pause(8);
      }
      if (fixture.syntheticVideo && cache.debug.prefetched > before) {
        // Pausing the viewport again can release the idle worker's snapshot.
        const schedules = viewport.__zoidiumOutputFrames.snapshot?.project.sequence.videoSchedules || [];
        const videos = schedules.filter(schedule => schedule.items.some(item => item.media));
        privateVideos = videos.length;
        if (!privateVideos) throw new Error("Private snapshot did not include the video schedule");
        if (videos.some(schedule => schedule.currentItem || schedule.el?.getAttribute("src") ||
            schedule.__zoidiumVideoExportState)) throw new Error("Private video decoder started outside its window");
      }
    } finally { restorePrefetch(); }
    // Let any in-flight capture finish before a seek invalidates its graph.
    while (viewport.__zoidiumOutputFrames.prefetching) await pause(8);
    if (cache.debug.prefetched > before) {
      const range = cache.ranges(viewport).find(([, end]) => end > 1);
      if (!range) throw new Error("Idle prefetch retained no frame beyond its seed");
      const frame = Math.max(range[0], 1);
      const cached = await replay(frame);
      if (!references.has(frame)) { await load(); references.set(frame, await draw(frame, false)); }
      equal(references.get(frame), cached, "private prefetch vs fresh " + frame);
      checks.push("prefetch-" + frame); prefetch = "matched"; prefetchFrame = frame;
    } else prefetch = viewport.__zoidiumOutputFrames.unsupported ? "serialization gate" : "not produced";
    if (fixture.requirePrefetch && prefetch !== "matched") throw new Error("Required prefetch comparison: " + prefetch);
  }
  const entries = cache.debug.entries;
  const pixelControls = fixture.full ? 0 : await checkPixelControls(references);
  const referenceDigests = [];
  for (const [frame, bytes] of references) referenceDigests.push([frame,
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("")]);
  if (fixture.animatedOutput && !fixture.full && new Set(referenceDigests.map(([, digest]) => digest)).size < 2) {
    throw new Error("Fixture output does not change across frames");
  }
  if (cache.debug.keyMismatches !== mismatches) {
    throw new Error("Project key changed without invalidation: " + JSON.stringify(cache.debug.lastMismatch));
  }
  if (fixture.liveOnly && cache.debug.entries !== 0) throw new Error("Live-only fixture unexpectedly retained frames");
  const colorsOf = bytes => {
    const values = new Set();
    for (let i = 0; i < bytes.length; i += 4) values.add(bytes.slice(i, i + 4).join(","));
    return values.size;
  };
  // Transition endpoints may be fully transparent or a solid fill. Require
  // visible detail somewhere in the fixture, while comparing every sampled frame.
  const sample = [...references.values()].sort((a, b) => colorsOf(b) - colorsOf(a))[0];
  const corrupted = sample.slice(); corrupted[0] ^= 1;
  let detected = false;
  try { equal(sample, corrupted, "oracle control"); } catch (_error) { detected = true; }
  if (!detected) throw new Error("Byte mismatch control failed");
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", sample)), b => b.toString(16).padStart(2, "0")).join("");
  const colors = colorsOf(sample);
  if (colors < 2) throw new Error("Fixture has no visible content");
  return { checks: checks.length, warmPasses, prefetch, prefetchFrame, privateVideos, pixelControls, rejection: fixture.rejectReason,
    pluginError: driver.pluginError && { id: driver.pluginError.id, phase: driver.pluginError.phase, activationStarted: driver.pluginError.activationStarted },
    referenceDigests, bytes: sample.length, colors, digest,
    entries, liveOnly: !!fixture.liveOnly };
}

module.exports = { compareFixture };
