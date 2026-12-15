"use strict";

// Drives the staged CM3 editor for the preview cache oracle fixtures.
async function createFixtureDriver(fixture) {
  const editor = globalThis.CM, cache = globalThis.ZoidiumFrameCache;
  const temporal = globalThis.PZ.zoidium.temporal;
  cache.debug.assertKeys = true;
  const mismatches = cache.debug.keyMismatches;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let videoBlob = null, pluginError = null;
  const imageBlobs = {};
  if (fixture.imageEdit || fixture.syntheticImage) {
    const canvas = document.createElement("canvas");
    canvas.width = 64; canvas.height = 64;
    const context = canvas.getContext("2d");
    for (const [id, inverse] of [["oracle-image-a", false], ["oracle-image-b", true]]) {
      for (let y = 0; y < 64; y += 8) for (let x = 0; x < 64; x += 8) {
        context.fillStyle = ((x + y) / 8 % 2 === 0) !== inverse ? "#ffffff" : "#101020";
        context.fillRect(x, y, 8, 8);
      }
      if (fixture.opaqueImage && inverse) {
        context.fillStyle = "#ffffff"; context.fillRect(0, 0, 64, 64);
      }
      if (fixture.data.assets[id]) imageBlobs[id] = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    }
  }
  if (fixture.bundleFailure) {
    const manager = globalThis.ZoidiumPluginManagerInternals;
    const state = manager.pluginStates.get(fixture.bundleFailure);
    if (!state || state.activationStarted !== false) throw new Error("Failure fixture must start before activation");
    await manager.enablePlugin(state, false);
    pluginError = PZ.zoidium.getDebugPlugins().find(plugin => plugin.id === fixture.bundleFailure);
    if (!pluginError?.lastError || pluginError.activationStarted || pluginError.phase !== "error") {
      throw new Error("Fixture did not produce a bundle failure before activation");
    }
  }
  if (fixture.syntheticVideo) {
    // Generated locally from a canvas. No user media or external fixture files.
    const canvas = document.createElement("canvas");
    canvas.width = 16; canvas.height = 16;
    const context = canvas.getContext("2d");
    context.fillStyle = "#e04020"; context.fillRect(0, 0, 16, 16);
    const stream = canvas.captureStream(10), chunks = [];
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
    recorder.ondataavailable = event => chunks.push(event.data);
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start(); await pause(150); recorder.stop(); await stopped;
    for (const track of stream.getTracks()) track.stop();
    videoBlob = new Blob(chunks, { type: "video/webm" });
    if (!videoBlob.size) throw new Error("Synthetic video recording is empty");
  }
  let materialSubject;
  async function resources(object, seen = new Set()) {
    if (!object || typeof object !== "object" || seen.has(object)) return;
    seen.add(object);
    await object.loading; await object.loadShaders;
    if (object.font) { await object.font.loading; await object.font.loading3d; }
    if (object.image) await object.image.loading;
    if (object.texture) await object.texture.loading;
    for (const child of object.children || []) {
      for (const item of Array.isArray(child) ? child : [child]) await resources(item, seen);
    }
  }
  async function load({ data: source = fixture.data, waitForResources = true, requiredPlugin = fixture.requiredPlugin } = {}) {
    const project = new globalThis.PZ.project();
    const data = JSON.parse(JSON.stringify(source));
    if (videoBlob) for (const id of ["oracle-video", "oracle-video-2"]) if (data.assets[id]) data.assets[id].file = videoBlob;
    for (const [id, blob] of Object.entries(imageBlobs)) if (data.assets[id]) data.assets[id].file = blob;
    if (fixture.fontBytes) data.assets["oracle-font"].file = new Blob([
      Uint8Array.from(atob(fixture.fontBytes), character => character.charCodeAt(0)),
    ], { type: "font/ttf" });
    project.load(data);
    editor.project = project;
    await project._zoidiumPluginActivationPending;
    if (waitForResources) await resources(editor.project.sequence);
    if (fixture.materialType) {
      materialSubject = project.sequence.videoTracks[0].clips[0].object.objects.find(object =>
        object.material?.type === fixture.materialType);
      if (!materialSubject?.material?.threeObj) throw new Error("Material fixture did not load its material");
      if (fixture.textMaterial && !materialSubject.font) throw new Error("Text fixture did not load its font");
      if (fixture.environment) await materialSubject.material.pzEnvironment?.loading;
    }
    if (fixture.imageEdit) {
      const scene = project.sequence.videoTracks[1].clips[0].object;
      const consumer = fixture.imageEdit === "material" ? scene.objects[1].material : scene.effects[0];
      await consumer._zoidiumSourceImage?.loading;
    }
    await document.fonts.ready;
    cache.debug.prefetchDisabled = !fixture.combined;
    cache.clear();
    const viewport = editor.mainViewport;
    if (!viewport.__zoidiumPlayerPlusPaused) throw new Error("Pause drawing must stay enabled");
    const requirements = JSON.parse(JSON.stringify(editor.project)).plugins || [];
    if (requiredPlugin && !requirements.some(item => item.id === requiredPlugin)) {
      throw new Error("Fixture does not require its plugin: " + JSON.stringify(requirements));
    }
    if (fixture.crossingBezier) {
      const property = project.sequence.videoTracks[0].clips[0].object.objects[1].properties.position.objects[0];
      if (PZ.tween.correctCurve(...property.keyframes) !== 1) throw new Error("Easing+ crossing handles were not preserved");
    }
    if (fixture.reseedCheck) {
      const { time, lifetime } = project.sequence.videoTracks[0].clips[0].object.objects[1].properties;
      if (time.get(11) >= lifetime.get() || time.get(37) <= lifetime.get() * 2 || time.get(48) <= time.get(37)) {
        throw new Error("The particle sample frames do not cross two lifetimes");
      }
    }
    if (pluginError && requirements.some(item => item.id === pluginError.id)) throw new Error("Failed plugin is required");
    if (fixture.syntheticVideo && !fixture.combined && !project.sequence.videoSchedules.some(schedule =>
      schedule.items.some(item => item.media && item.start === 300))) throw new Error("Video schedule is missing");
  }
  function pixels(pendingImage = false) {
    const renderer = editor.mainViewport.renderer, gl = renderer.context;
    if (pendingImage) {
      const error = gl.getError();
      if (error !== gl.NO_ERROR && error !== gl.INVALID_VALUE) throw new Error("Incomplete image draw failed: " + error);
    }
    renderer.setRenderTarget(null);
    const bytes = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw new Error("WebGL readback failed: " + error);
    return bytes;
  }
  function equal(a, b, label) {
    if (a.length !== b.length) throw new Error(label + ": size differs");
    let count = 0, first = -1, max = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) {
      count++; if (first < 0) first = i; max = Math.max(max, Math.abs(a[i] - b[i]));
    }
    if (count) throw new Error(label + ": " + count + " unequal bytes, first " + first + ", max " + max);
  }
  function viewportDraw(frame, pendingImage = false) {
    const viewport = editor.mainViewport;
    editor.playback.currentFrame = frame;
    viewport.__zoidiumPlayerPlusRenderOnce = true;
    viewport.lastFrame = NaN;
    try { viewport._render(); }
    finally { viewport.__zoidiumPlayerPlusRenderOnce = false; }
    return viewport.lastFrame === frame ? pixels(pendingImage) : null;
  }
  function allowIdlePrefetch() {
    const viewport = editor.mainViewport;
    const paused = viewport.__zoidiumPlayerPlusPaused;
    const disabled = cache.debug.prefetchDisabled;
    // Allow the idle worker without restarting Player+'s animation loop.
    viewport.__zoidiumPlayerPlusPaused = false;
    cache.debug.prefetchDisabled = false;
    return () => {
      cache.debug.prefetchDisabled = disabled;
      viewport.__zoidiumPlayerPlusPaused = paused;
    };
  }
  function validationDeferred(viewport) {
    // Player+'s paused status takes precedence in the public usage message.
    return viewport.__zoidiumOutputFrames?.reason === globalThis.ZoidiumOutputFrameValidation.DEFERRED_REASON;
  }
  async function draw(frame, capture, prepare = true) {
    const viewport = editor.mainViewport;
    editor.playback.currentFrame = frame;
    cache.debug.disabled = !capture;
    if (prepare) await editor.project.sequence.prepare(frame, { sequence: editor.project.sequence });
    if (fixture.nodeGraph && !materialSubject.material.pzGraphTextures?.color) throw new Error("Node graph did not bake its color map");
    if (fixture.environment && !materialSubject.material.pzEnvironment?.texture) throw new Error("Environment image did not load");

    for (let attempt = 0; attempt < 250; attempt++) {
      const hits = cache.debug.hits;
      // Read synchronously while the default framebuffer is still preserved.
      const bytes = viewportDraw(frame);
      if (capture && cache.debug.hits > hits) return bytes || pixels();
      const runtime = temporal.frameSamplerRuntimes?.get(viewport.compositor);
      if (!capture && bytes && !runtime?.previewPending) return bytes;
      const controller = viewport.__zoidiumOutputFrames;
      if (capture && validationDeferred(viewport)) await pause(1550);
      else {
        // Wait for preparation without driving another viewport draw each tick.
        for (let wait = 0; wait < 1000; wait++) {
          const pending = temporal.frameSamplerRuntimes?.get(viewport.compositor)?.previewPending ||
            controller?.settling || controller?.readying;
          if (!pending) break;
          await pause(8);
        }
        await pause(8);
      }

    }
    throw new Error("Frame " + frame + " did not complete: " + cache.usage().reason);
  }
  async function replay(frame) {
    const viewport = editor.mainViewport, stores = cache.debug.stores;
    editor.playback.currentFrame = frame;
    for (let attempt = 0; attempt < 3; attempt++) {
      const hits = cache.debug.hits;
      viewport.__zoidiumPlayerPlusRenderOnce = true;
      viewport._render();
      // A live recapture would no longer test the original retained pixels.
      if (cache.debug.stores !== stores) throw new Error("Replay unexpectedly recaptured frame " + frame);
      if (cache.debug.hits === hits + 1) return pixels();
      if (!validationDeferred(viewport)) break;
      await pause(1550);
    }
    throw new Error("Expected cache hit at " + frame + ": " + cache.usage().reason + " " + JSON.stringify({
      entries: cache.usage().entries, validation: viewport.__zoidiumOutputFrames?.reason,
      skipped: cache.debug.videoSkipped, error: cache.debug.videoError, resets: cache.debug.resets,
    }));
  }
  const blockReason = "An expression may keep values between frames, so this project is not cached";
  async function assertRejected(reason = blockReason, references = null) {
    cache.debug.disabled = false;
    const hits = cache.debug.hits, stores = cache.debug.stores;
    for (const frame of [11, 37, 11]) {
      editor.playback.currentFrame = frame;
      await editor.project.sequence.prepare(frame, { sequence: editor.project.sequence });
      let bytes = viewportDraw(frame);
      if (validationDeferred(editor.mainViewport)) {
        await pause(1550);
        bytes = viewportDraw(frame);
      }
      if (!bytes) throw new Error("Rejected frame did not draw live");
      if (references) equal(references.get(frame), bytes, "live rejection at " + frame);
      if (!cache.usage().reason?.split("; ").includes(reason)) throw new Error("Unexpected rejection: " + cache.usage().reason);
    }
    if (cache.debug.hits !== hits || cache.debug.stores !== stores) {
      throw new Error("Rejected frames did not remain live");
    }
  }
  async function checkPixelControls(references) {
    const controls = fixture.pixelControls || [];
    for (const { label, path, value, frame, requiredPlugin } of controls) {
      const data = JSON.parse(JSON.stringify(fixture.data));
      const parent = path.slice(0, -1).reduce((item, key) => item[key], data);
      parent[path.at(-1)] = value;
      await load({ data, requiredPlugin });
      const sample = await draw(frame, false);
      if (sample.every((byte, i) => byte === references.get(frame)[i])) throw new Error(label + " did not change pixels at " + frame);
    }
    return controls.length;
  }
  async function checkDeferredImage() {
    const { id, url } = fixture.deferredImage;
    const originalFetch = globalThis.fetch;
    let release, requested = 0;
    const pending = new Promise(resolve => { release = resolve; });
    let restorePrefetch;
    globalThis.fetch = async function (input, ...args) {
      if (input !== url) return originalFetch.call(this, input, ...args);
      requested++;
      await pending;
      return originalFetch.call(this, input, ...args);
    };
    try {
      await load({ waitForResources: false });
      const asset = editor.project.assets.list[id];
      const hits = cache.debug.hits, stores = cache.debug.stores, prefetched = cache.debug.prefetched;
      cache.debug.disabled = false;
      restorePrefetch = allowIdlePrefetch();
      let incomplete, image;
      for (let attempt = 0; attempt < 50; attempt++) {
        incomplete = viewportDraw(0, true) || incomplete;
        image = asset?.data.get(PZ.asset.image);
        if (requested && incomplete && image?.image?.tagName === "IMG" && !image.image.naturalWidth) break;
        await pause(8);
      }
      if (!requested || !incomplete || !image?.loading || image.image.naturalWidth) {
        throw new Error("The normal viewport draw did not exercise a pending image");
      }
      // Give an incorrect capture and its idle prefetch time to complete.
      for (let attempt = 0; attempt < 3; attempt++) {
        await pause(380);
        viewportDraw(0, true);
      }
      if (cache.debug.stores !== stores || cache.debug.hits !== hits || cache.debug.prefetched !== prefetched ||
          cache.debug.entries || cache.debug.pendingFrames) throw new Error("Incomplete image was cached");
      release();
      await image.loading;
      if (!image.image.naturalWidth || image.zoidiumDecodeError) throw new Error("Deferred image failed to load");
      restorePrefetch();
      const complete = await draw(0, false);
      if (complete.every((byte, i) => byte === incomplete[i])) throw new Error("Completing the deferred image did not change pixels");
      return complete;
    } finally {
      release();
      globalThis.fetch = originalFetch;
      restorePrefetch?.();
    }
  }
  async function checkOpenComposition(main) {
    const choice = fixture.openComposition;
    const switchTo = id => {
      const result = PZ.precomp.openComp(editor, id);
      if (!result.ok) throw new Error("Could not switch timeline: " + result.message);
    };
    const data = JSON.parse(JSON.stringify(fixture.data));
    const comp = data.media.find(media => media.comp.id === choice);
    data.sequence.videoTracks = comp.data;
    await load({ data });
    const open = new Map();
    for (const frame of [0, 1, 11, 37]) open.set(frame, await draw(frame, false));

    await load();
    equal(main.get(0), await draw(0, true), "retained Main before opening composition");
    const viewport = editor.mainViewport;
    const restorePrefetch = allowIdlePrefetch();
    try {
      // The retained Main draw schedules the idle worker before the switch.
      viewportDraw(0);
      const hits = cache.debug.hits, stores = cache.debug.stores, prefetched = cache.debug.prefetched;
      switchTo(choice);
      if (!PZ.precomp.isEditing(editor.project)) throw new Error("The composition did not stay open");
      equal(open.get(0), await draw(0, false), "cold open composition");
      if (open.get(0).every((byte, i) => byte === main.get(0)[i])) throw new Error("Main and the open composition draw the same pixels");
      await assertRejected("A Precomp+ composition is open, so this timeline is not cached", open);
      equal(open.get(0), viewportDraw(0), "open composition prefetch seed");
      await pause(1650);
      equal(open.get(1), viewportDraw(1), "open composition after idle prefetch");
      if (cache.debug.stores !== stores || cache.debug.prefetched !== prefetched || cache.debug.hits !== hits ||
          cache.debug.entries || viewport.__zoidiumOutputFrames.snapshot) throw new Error("Open composition produced cached frames");
    } finally { restorePrefetch(); }
    switchTo("main");
    if (PZ.precomp.isEditing(editor.project)) throw new Error("Main did not reopen");
    equal(main.get(0), await draw(0, true), "retained Main after closing composition");
  }
  return {
    editor, cache, temporal, mismatches, blockReason, pause, allowIdlePrefetch, validationDeferred,
    get pluginError() { return pluginError; },
    resources, load, pixels, equal, viewportDraw, draw, replay,
    assertRejected, checkPixelControls, checkDeferredImage, checkOpenComposition,
  };
}

module.exports = { createFixtureDriver };
