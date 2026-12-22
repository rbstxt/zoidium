// Preview-only memoization of finished editor frames. A miss renders live,
// exactly as without the cache; a complete live render is then copied to a
// GPU texture and shown again for the same project state and frame. Exports
// keep their own fresh compositor path.
(function installOutputFrameCache(global) {
  "use strict";

  if (typeof module === "object" && module.exports) {
    module.exports = { activate(context) {
      context.lifecycle.onDispose(() => context.window.ZoidiumFrameCache?.dispose());
    } };
    return;
  }

  const model = global.ZoidiumOutputFrameStore;
  const videoFrames = global.ZoidiumOutputFrameVideo;
  const editSignals = global.ZoidiumEditSignals;
  if (!model) throw new Error("[Zoidium] output-frame-store.js must load before output-frame-cache.js.");
  if (!editSignals) throw new Error("[Zoidium] edit-signals.js must load before output-frame-cache.js.");
  const approvalsStale = global.ZoidiumOutputFrameApprovals?.stale === true;
  // The browser oracle records exact versions. Verification pins the render
  // sources and oracle, so a version or source edit cannot silently expire it.
  const approvedPlugins = new Map(Object.entries(global.ZoidiumOutputFrameApprovals?.plugins || {})
    .map(([id, record]) => [id, record.version]));
  const { LIVE, DEFERRED_REASON, changedRanges, createValidation, observeProjectMutations } = global.ZoidiumOutputFrameValidation;
  // Idle prefetch renders a private copy of the project after this much
  // quiet time, one frame per task. A slow draw leaves a longer gap before
  // the next frame so that input can run.
  const IDLE_MS = 800;
  const PREFETCH_SYNC_MS = 50;
  // A run of uncached frames up to this long is a hole in the green bar.
  const HOLE_FRAMES = 60;
  const FRAME_CAPTURE_ATTEMPTS = 2;
  let idleTimer = null;
  let visibilityEpoch = 0;
  const controllers = new Set();
  const identities = new WeakMap();
  let nextIdentity = 0;
  let controllerId = 0;
  let disposed = false;
  let settings = {};
  try { settings = JSON.parse(global.localStorage.getItem("zoidium.editor-settings") || "{}"); }
  catch (_error) { /* Storage may be unavailable. */ }
  const store = new model.FrameStore(model.sizeMiB(settings.previewCacheMiB ?? 512) * 1024 * 1024);
  const lostContexts = new Set();
  let memoryNoticeShown = false;
  const debug = {
    disabled: false, assertKeys: false, prefetchDisabled: false, prefetched: 0, prefetchAborted: 0, disposeErrors: 0,
    hits: 0, misses: 0, liveDraws: 0, stores: 0, validations: 0, keyMismatches: 0,
    rejects: {}, validationCauses: {}, signals: {}, resets: {}, videoSkipped: {}, shownFrame: null, shownChanges: 0,
    get bytes() { return store.bytes; },
    get limit() { return store.limit; },
    get effectiveLimit() { return store.effectiveLimit; },
    get contextLosses() { return store.contextLosses; },
    get entries() { return store.entries.size; },
    get pendingFrames() { return captures.pending.size; },
    get pendingBytes() { return captures.bytes; },
    get captureChecks() { return captures.checks; },
    get captureDiscards() { return captures.discarded; },
  };

  function skipPrefetch(controller, frame, reason) {
    controller.prefetchSkipped.add(frame);
    debug.videoSkipped[frame] = reason;
  }

  function memoryNotice(message) {
    if (memoryNoticeShown) return;
    memoryNoticeShown = true;
    global.ZoidiumUI?.notify({ title: "Preview cache", message });
  }

  function contextLost(gl) {
    if (lostContexts.has(gl)) return;
    lostContexts.add(gl);
    captures.forgetContext(gl);
    store.loseContext();
    for (const controller of controllers) reset(controller, "context-lost");
    memoryNotice("The WebGL context was lost; the preview cache has been reduced for this session.");
  }

  function contextAvailable(gl) {
    if (gl.isContextLost?.()) contextLost(gl);
    return !lostContexts.has(gl) && !store.contextLost;
  }

  function allocationFailed(gl, error) {
    if (!contextAvailable(gl)) return;
    if (error === gl.OUT_OF_MEMORY) {
      const usage = store.memoryPressure();
      memoryNotice("The GPU ran out of memory at " + Math.round(usage / 1048576).toLocaleString("en-US") +
        " MiB; the preview cache will stop there for this session.");
    }
  }

  const captures = new global.ZoidiumOutputFrameCapture.CaptureQueue({ store,
    available: contextAvailable, failed: allocationFailed, host: global, THREE,
    quiet: () => !editSignals.gestureActive() && editSignals.quietMs() >= 100 &&
      !Array.from(controllers).some(controller => controller.viewport.editor.history?.operation),
  });

  function identity(value) {
    if (!value || (typeof value !== "object" && typeof value !== "function")) return value;
    if (!identities.has(value)) identities.set(value, ++nextIdentity);
    return identities.get(value);
  }

  const mutations = observeProjectMutations(editSignals);
  const { keyFor, fullKey, cheapKey } = createValidation({ model, editSignals, identity, approvedPlugins, debug,
    observe: mutations.observe });

  function signal(source) {
    editSignals.signal(source);
  }

  // The shared signal sources live in edit-signals.js. Each signal stops the
  // background video work; graph changes also drop retained frames.
  function onEditSignal(reason) {
    debug.signals[reason] = (debug.signals[reason] || 0) + 1;
    for (const controller of controllers) {
      controller.videoJob?.cancel();
      controller.videoSlow = 0;
      if (!controller.prefetching) endVideoQueue(controller);
    }
    if (editSignals.graphReason(reason) || reason === "project.onShaderError") {
      for (const controller of controllers) reset(controller, reason);
    }
    if (controllers.size) scheduleIdle();
  }
  const editSubscription = editSignals.subscribe(onEditSignal);

  // The validated key, dropping the stored frames when the project changed.
  function currentKey(controller) {
    const key = keyFor(controller);
    if (key === LIVE) return LIVE;
    if (controller.key !== key) {
      const edited = key !== null && controller.key !== null;
      reset(controller, key === null ? "unkeyed" : edited ? "changed" : "first", edited && store.entries.size ?
        changedRanges(controller.viewport.editor.project.sequence, controller.key, key) : null);
      controller.key = key;
    }
    return key;
  }

  // Drops the retained frames, or only those inside `ranges`.
  function reset(controller, reason, ranges = null) {
    debug.resets[reason] = (debug.resets[reason] || 0) + 1;
    if (debug.resetLog) debug.resetLog.push([Math.round(performance.now()), reason, store.entries.size, debug.prefetched]);
    captures.invalidate(controller);
    controller.pendingFrames?.clear();
    controller.videoJob?.cancel();
    if (contextAvailable(controller.viewport.renderer.context)) controller.videoLive?.dispose();
    controller.videoLive = null;
    controller.generation += 1;
    controller.key = null;
    controller.resourceWait = null;
    controller.ready = null;
    controller.redraw = null;
    controller.requestedFrames.clear();
    controller.reason = "Waiting for a complete preview frame";
    controller.prefetchCost = 0;
    controller.videoSlow = 0;
    controller.prefetchSkipped = new Set();
    controller.prefetchFailures.clear();
    for (const [key, { owner, frame }] of store.entries) {
      if (owner === controller.id && (!ranges || ranges.some(([start, end]) => frame >= start && frame < end))) store.delete(key);
    }
    // A running prefetch still owns its private graph; it disposes it after.
    if (!controller.prefetching) disposeSnapshot(controller);
  }

  function watchProject(controller) {
    controller.unwatchMutations?.();
    controller.unwatchMutations = mutations.watch(controller.viewport.editor.project);
    controller.projectSignal?.unwatch(signal);
    controller.projectSignal = controller.viewport.editor.project?.ui?.onChanged || null;
    controller.projectSignal?.watch(signal);
    controller.resolution?.unwatch(controller.resized);
    controller.resolution = controller.viewport.editor.project?.sequence?.properties.resolution.onChanged;
    controller.resolution?.watch(controller.resized);
  }

  function controllerFor(viewport) {
    let controller = viewport.__zoidiumOutputFrames;
    if (controller) return controller;
    controller = { id: ++controllerId, viewport, generation: 0, key: null, full: null, cheap: null,
      validated: -1, resourceWait: null, snapshot: null, prefetchFailures: new Map(),
      prefetching: false, prefetchCost: 0, prefetchSkipped: new Set(), unsupported: null,
      disposed: false, projectSignal: null, keyCost: 0, pendingFrames: new Map(),
      livePreparations: 0, requestedFrames: new Set() };
    viewport.__zoidiumOutputFrames = controller;
    controllers.add(controller);
    controller.canvas = viewport.renderer.domElement || viewport.renderer.context.canvas;
    controller.contextLost = () => contextLost(viewport.renderer.context);
    controller.contextRestored = () => {
      lostContexts.delete(viewport.renderer.context);
      if (!lostContexts.size) store.restoreContext();
      signal("context-restored");
      reset(controller, "context-restored");
    };
    controller.canvas?.addEventListener("webglcontextlost", controller.contextLost);
    controller.canvas?.addEventListener("webglcontextrestored", controller.contextRestored);
    controller.projectChanged = () => { signal("project"); reset(controller, "project"); watchProject(controller); };
    viewport.compositor.__zoidiumOutputFrameOwner = viewport;
    viewport.editor.onProjectChanged.watch(controller.projectChanged);
    controller.resized = () => { signal("resolution"); reset(controller, "resolution"); };
    watchProject(controller);
    // Playback needs the decoders and GPU time; drop the prefetch copy.
    // Starting playback is not an edit, so it does not reopen the window in
    // which every draw serializes the project. A running prefetch frame sees
    // the speed change and stops on its own.
    controller.speedChanged = () => {
      if (viewport.editor.playback.speed !== 0) controller.redraw = null;
      controller.videoJob?.cancel();
      if (contextAvailable(viewport.renderer.context)) controller.videoLive?.dispose();
      controller.videoLive = null;
      if (!controller.prefetching) disposeSnapshot(controller);
      if (viewport.editor.playback.speed === 0) scheduleIdle();
    };
    viewport.editor.playback.onSpeedChanged?.watch(controller.speedChanged);
    return controller;
  }

  async function awaitResources(object, seen = new Set()) {
    if (!object || typeof object !== "object" || seen.has(object)) return;
    seen.add(object);
    await object.loading;
    await object.loadShaders;
    if (object.image) await object.image.loading;
    if (object.font) { await object.font.loading; await object.font.loading3d; }
    if (object.texture) await object.texture.loading;
    for (const child of object.children || []) {
      if (Array.isArray(child)) { for (const item of child) await awaitResources(item, seen); }
      else await awaitResources(child, seen);
    }
  }

  function activeClips(sequence, frame) {
    return (sequence.videoTracks || []).filter(track => track.enabled !== false)
      .map(track => track.getCurrentClip?.(frame)).filter(clip => clip?.object);
  }

  // Objects that load data per frame expose zoidiumFrameReady(); disabled ones
  // (zoidiumSkipsWork) skip their subtree. CM3 objects await static resources.
  function objectsReady(objects, frame) {
    for (const object of objects || []) {
      if (!object || typeof object !== "object") continue;
      if (typeof object.zoidiumSkipsWork === "function" && object.zoidiumSkipsWork(frame)) continue;
      if (typeof object.zoidiumFrameReady === "function" && object.zoidiumFrameReady(frame) !== true) return false;
      if (!objectsReady(object.objects, frame)) return false;
    }
    return true;
  }

  // Visible video items at this frame. Padding preloads outside their item
  // range are not drawn.
  function visibleVideos(sequence, frame) {
    return (sequence.videoSchedules || []).map(schedule => schedule.currentItem)
      .filter(item => item && item.media && frame >= item.start && frame < item.start + item.length);
  }

  function previewRuntime(viewport) {
    return global.PZ?.zoidium?.temporal?.frameSamplerRuntimes?.get(viewport.compositor);
  }

  // The editor's own <video> elements are not frame-exact: playing elements
  // drift and paused ones are re-seeked on every playback tick. A time-effect
  // preview instead draws every visible item from isolated decoders that
  // finished decoding exactly this frame (temporal-render prepareLowerSchedules).
  function previewCoversVideo(viewport, frame, items, fromPreview) {
    const runtime = previewRuntime(viewport);
    if (!runtime || (runtime.previewPending && !fromPreview) || !runtime.previewKey?.startsWith("[" + frame + ",")) return false;
    const decoded = new Set((runtime.previewMedia || []).map(sample => sample.item));
    return items.every(item => decoded.has(item));
  }

  function settle(controller, key) {
    const { viewport, generation, resourceWait } = controller;
    const { project } = viewport.editor;
    const { sequence } = project;
    if (resourceWait?.project === project && resourceWait.sequence === sequence &&
        resourceWait.key === key && resourceWait.generation === generation) return resourceWait.ready;
    const wait = { project, sequence, key, generation, ready: false };
    controller.resourceWait = wait;
    (async () => {
      await awaitResources(sequence);
      await global.document.fonts?.ready;
    })().then(() => {
      if (controller.resourceWait !== wait || viewport.editor.project !== project || project.sequence !== sequence) return;
      wait.ready = true;
      scheduleIdle();
    }, () => {
      if (controller.resourceWait === wait) controller.resourceWait = null;
    });
    return false;
  }

  // While paused, await each visible object's own prepare() for this frame
  // before trusting the live image. The live editor never awaits them.
  function ready(controller, key, frame) {
    const token = key + "\n" + frame;
    if (controller.ready === token) return true;
    if (controller.readying === token) return false;
    controller.readying = token;
    const viewport = controller.viewport;
    const sequence = viewport.editor.project.sequence;
    const temporal = global.PZ?.zoidium?.temporal;
    const runtime = previewRuntime(viewport);
    // Skip the redraw if another preparation can still write to the graph.
    // A failed temporal seek can also leave an older preview eligible to draw.
    const redraw = controller.redraw = !controller.livePreparations && !runtime?.previewPending &&
      runtime?.previewNeutral !== false && !controller.requestedFrames.has(frame) ?
      { frame, epoch: editSignals.mutationEpoch, cheap: controller.cheap, prepared: false } : null;
    controller.livePreparations += 1;
    (async () => {
      for (const clip of activeClips(sequence, frame)) {
        const local = frame - clip.start;
        const mapped = temporal?.mapLayerFrame?.(clip.object, local);
        const contentFrame = mapped?.sourceFrame ?? local;
        await awaitResources(clip.object);
        for (const object of clip.object.objects || []) await object.prepare?.(contentFrame, { sequence });
      }
    })().then(() => {
      if (controller.key === key && viewport.editor.playback.currentFrame === frame) {
        controller.ready = token;
        if (redraw) redraw.prepared = true;
      }
    }, () => {}).finally(() => {
      controller.livePreparations -= 1;
      if (controller.readying === token) controller.readying = null;
      if (controller.redraw === redraw && redraw?.prepared) scheduleIdle();
    });
    return false;
  }

  function reject(controller, reason, message) {
    debug.rejects[reason] = (debug.rejects[reason] || 0) + 1;
    controller.reason = message;
    return false;
  }

  function complete(controller, key, frame, fromPreview = false) {
    const viewport = controller.viewport;
    const sequence = viewport.editor.project.sequence;
    const playing = viewport.editor.playback.speed !== 0;
    if (!settle(controller, key)) return reject(controller, "resources", "Waiting for scene resources");
    if (global.document.fonts?.status === "loading" || !model.assetsComplete(viewport.editor.project)) {
      return reject(controller, "assets", "Assets or fonts are loading or have errors");
    }
    if (!fromPreview && global.PZ?.zoidium?.temporal?.frameSamplerRuntimes?.get(viewport.compositor)?.previewPending) {
      return reject(controller, "preview", "Waiting for a complete temporal preview");
    }
    if (!activeClips(sequence, frame).every(clip => objectsReady(clip.object.objects, frame - clip.start))) {
      return reject(controller, "objects", "Waiting for procedural objects");
    }
    const videos = visibleVideos(sequence, frame);
    if (videos.length && !previewCoversVideo(viewport, frame, videos, fromPreview) &&
        !videoFrames?.liveVideoExact?.(sequence, frame)) {
      return reject(controller, "video", controller.videoJob ?
        "Preparing video frames for the preview cache." : "Video frames are not cached in this preview.");
    }
    if (!playing && !ready(controller, key, frame)) return reject(controller, "ready", "Waiting for frame preparation");
    return true;
  }

  function createPass(controller) {
    if (controller.pass) return controller.pass;
    const material = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: "varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.0,1.0); }",
      fragmentShader: "uniform sampler2D tDiffuse; varying vec2 v; void main(){ gl_FragColor=texture2D(tDiffuse,v); }",
      blending: THREE.NoBlending, depthTest: false, depthWrite: false,
    });
    controller.pass = new THREE.ShaderPass(material);
    return controller.pass;
  }

  function shown(frame) {
    if (debug.shownFrame !== frame) debug.shownChanges += 1;
    debug.shownFrame = frame;
  }

  function display(controller, entry) {
    const renderer = controller.viewport.renderer;
    const gl = renderer.context;
    if (!contextAvailable(gl)) return;
    const pass = createPass(controller);
    pass.uniforms.tDiffuse.value = entry.target.texture;
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    pass.render(renderer, null, null, true);
    controller.viewport.lastFrame = entry.frame;
    global.ZoidiumRenderTimeActive?.cached(controller.viewport, entry.frame);
    shown(entry.frame);
  }

  function currentCapture(entry) {
    if (!entry) return false;
    if (entry.isCurrent()) return true;
    if (contextAvailable(entry.renderer.context)) entry.dispose();
    return false;
  }

  function entryKey(controller, frame) { return controller.id + ":" + frame; }

  function plainTimeProject(viewport) {
    return global.PZ?.zoidium?.temporal?.usesSingleEvaluation?.(viewport.editor.project.sequence, true);
  }

  function render(viewport, fallback) {
    viewport.__zoidiumCachedFrame = false;
    if (approvalsStale || viewport.__zoidiumLivePreviewGrid) return fallback();
    // A clock change needs one live evaluation, with no private project,
    // serialization or speculative renders. Samplers keep their cache path.
    if (plainTimeProject(viewport)) return fallback();
    if (disposed || viewport.__zoidiumImmediateOutput || viewport.__zoidiumPlayerPlusExactEffects === true ||
      viewport.renderMode || !store.effectiveLimit ||
      !viewport.options?.widget2dObjects) return fallback();
    const frame = viewport.editor.playback.currentFrame;
    if (!model.cacheableFrame(frame, viewport.editor.project.sequence.length)) return fallback();
    const controller = controllerFor(viewport);
    store.focus = frame;
    if (controller.redraw && controller.redraw.frame !== frame) controller.redraw = null;
    if (!contextAvailable(viewport.renderer.context)) return fallback();
    const key = currentKey(controller);
    if (key === LIVE) {
      if (viewport.editor.playback.speed === 0) scheduleIdle();
      return fallback();
    }
    if (!key) {
      controller.reason = controller.keyReason;
      return fallback();
    }
    const hit = !debug.disabled && store.get(entryKey(controller, frame));
    if (hit) {
      controller.reason = null;
      display(controller, hit);
      viewport.__zoidiumCachedFrame = true;
      controller.videoLive?.dispose();
      controller.videoLive = null;
      debug.hits += 1;
      if (viewport.editor.playback.speed === 0) scheduleIdle();
      return;
    }
    debug.misses += 1;
    // Both the native draw and the temporal prepared preview record the frame
    // they drew. A pending temporal preview draws nothing.
    const previous = viewport.lastFrame;
    controller.reason = "Waiting for a complete preview frame";
    viewport.lastFrame = NaN;
    const result = fallback();
    const drew = viewport.lastFrame === frame;
    if (Number.isNaN(viewport.lastFrame)) viewport.lastFrame = previous;
    if (drew) shown(frame);
    const captureReady = drew && controller.validated === editSignals.mutationEpoch && controller.cheap === cheapKey(viewport) &&
      (global.ZoidiumVideoSeekPolicy?.canCapture(viewport.editor.project.sequence, frame) ?? true);
    if (captureReady && !debug.disabled && complete(controller, key, frame)) storeFrame(controller, frame);
    if (captureReady && !debug.disabled && viewport.editor.playback.speed === 0) {
      if (videoFrames?.eligible(viewport.editor.project.sequence, PZ.zoidium.temporal) &&
          videoFrames.inputs(viewport.editor.project.sequence, frame, global.__zoidiumTemporalParts.sampler).length) {
        controller.videoLive?.dispose();
        controller.videoLive = null;
        captures.capture(controller, frame).then(entry => {
          if (currentCapture(entry)) {
            if (contextAvailable(viewport.renderer.context)) controller.videoLive?.dispose();
            controller.videoLive = entry;
          }
        });
      }
      scheduleIdle();
    }
    return result;
  }

  // temporal-render calls this right after an asynchronous time-effect preview
  // drew a finished frame, which during playback may trail the playhead.
  function capturePreview(viewport, frame) {
    const controller = viewport.__zoidiumOutputFrames;
    if (controller) shown(frame);
    if (disposed || debug.disabled || !store.effectiveLimit || !controller || viewport.renderMode ||
      viewport.__zoidiumLivePreviewGrid || viewport.__zoidiumPlayerPlusExactEffects === true ||
      !model.cacheableFrame(frame, viewport.editor?.project?.sequence?.length)) return;
    const key = keyFor(controller);
    if (!key || key === LIVE || key !== controller.key || store.entries.has(entryKey(controller, frame))) return;
    if (complete(controller, key, frame, true)) storeFrame(controller, frame);
  }

  function storeFrame(controller, frame) {
    if (controller.pendingFrames.has(frame)) return;
    const pending = captures.capture(controller, frame);
    controller.pendingFrames.set(frame, pending);
    pending.then(entry => {
      if (controller.pendingFrames.get(frame) === pending) controller.pendingFrames.delete(frame);
      // The sequence can shrink while the copy and its GPU check run.
      const length = controller.viewport.editor?.project?.sequence?.length;
      if (!model.cacheableFrame(frame, length)) { if (entry && contextAvailable(entry.renderer.context)) entry.dispose(); return; }
      if (currentCapture(entry) && store.put(entryKey(controller, frame), entry)) {
        controller.reason = null;
        debug.stores += 1;
        if (controller.redraw?.frame === frame) controller.redraw = null;
      }
      if (!controller.disposed && controller.viewport.editor.playback.speed === 0 &&
          (controller.redraw || !debug.prefetchDisabled)) {
        scheduleIdle();
      }
    });
  }

  // ---- Idle prefetch -------------------------------------------------------
  // A private object graph keeps async prepare(), time-effect taps and video
  // seeks away from the visible project, its property panel and its decoders.
  function snapshotFor(controller, key) {
    if (controller.snapshot?.key === key) return controller.snapshot;
    disposeSnapshot(controller);
    const viewport = controller.viewport;
    const source = viewport.editor.project;
    const data = JSON.parse(JSON.stringify(source));
    const project = new PZ.project();
    // Asset wrappers and reference counts are private. Files and decoded
    // font/image data are shared; private unload never revokes live Blob URLs.
    project.assets.removeIfUnused = function removePrivateAsset(asset) {
      if (asset.references <= 0 && asset.mediaReferences <= 0) delete this.list[asset.key];
    };
    for (const [id, asset] of Object.entries(source.assets.list)) {
      project.assets.list[id] = Object.assign(new PZ.asset(), asset, { references: 0, mediaReferences: 0 });
    }
    // Loading an editor project broadcasts project-load events and can enable
    // plugins. Construct the private graph directly with the native factories.
    project._zoidiumProjectPlugins = source._zoidiumProjectPlugins;
    for (const dataMedia of data.media || []) {
      const media = new PZ.media();
      project.media.push(media);
      media.loading = media.load(dataMedia);
    }
    project.sequence.load(data.sequence);
    model.restoreLinkKeys(source.sequence, project.sequence);
    source.sequence.videoTracks.forEach((track, index) => {
      project.sequence.videoTracks[index].enabled = track.enabled;
    });
    const gl = viewport.renderer.context;
    const compositor = new PZ.compositor(viewport.renderer, gl.drawingBufferWidth, gl.drawingBufferHeight);
    compositor.sequence = project.sequence;
    compositor.__zoidiumRenderSettings = viewport.compositor.__zoidiumRenderSettings;
    PZ.zoidium.temporal.registerExportCompositor(compositor);
    controller.snapshot = { project, compositor, key, ready: false };
    return controller.snapshot;
  }

  // CM3 objects assume they finished loading before unload(): Displacement
  // Map disposes its texture uniform, which is still null while the map
  // image loads. A private graph can be dropped at any time, so one failing
  // object must not stop the rest of it from being released.
  function releaseResource(unload) {
    try { unload(); } catch (_error) { debug.disposeErrors += 1; }
  }

  function disposeSnapshot(controller) {
    const snapshot = controller.snapshot;
    if (!snapshot) return;
    controller.snapshot = null;
    releaseResource(() => snapshot.compositor.unload());
    // CM3 does not dispose its floating accumulation buffers in unload().
    snapshot.compositor.canvasTexture?.dispose?.();
    snapshot.compositor.copyPass?.material?.dispose?.();
    snapshot.compositor.mixPass?.material?.dispose?.();
    for (const target of snapshot.compositor.accumBuffers || []) target?.dispose?.();
    const sequence = snapshot.project.sequence;
    for (const track of [...sequence.videoTracks, ...sequence.audioTracks]) {
      for (const clip of track.clips) releaseResource(() => clip.unload());
    }
    for (const media of snapshot.project.media) releaseResource(() => media.unload?.());
    for (const schedule of [...sequence.videoSchedules, ...sequence.audioSchedules]) {
      releaseResource(() => {
        schedule.el?.pause();
        schedule.el?.removeAttribute("src");
        schedule.el?.load();
        schedule.unload();
      });
    }
    if (controller.viewport.__zoidiumReleaseRenderState) controller.viewport.__zoidiumReleaseRenderState();
    else controller.viewport.renderer.renderLists?.dispose?.();
  }

  function endVideoQueue(controller) {
    disposeSnapshot(controller);
    if (contextAvailable(controller.viewport.renderer.context)) controller.videoLive?.dispose();
    controller.videoLive = null;
  }

  // Fills the holes in the cached section around the playhead, nearest first,
  // then extends the section while there is memory for it.
  function nextPrefetchFrame(controller, current, video) {
    const { sequence } = controller.viewport.editor.project;
    const gl = controller.viewport.renderer.context;
    const cached = frame => store.entries.has(entryKey(controller, frame));
    const wanted = frame => !controller.prefetchSkipped.has(frame) && !cached(frame) &&
      (!videoPrefetchBlocked(sequence, frame) ||
        (video && videoFrames.inputs(sequence, frame, global.__zoidiumTemporalParts.sampler).length));
    const edge = step => {
      let last = current;
      for (let frame = current + step; model.cacheableFrame(frame, sequence.length) && Math.abs(frame - last) <= HOLE_FRAMES; frame += step) {
        if (cached(frame)) last = frame;
      }
      return last;
    };
    const first = edge(-1), last = edge(1);
    // One frame of margin for the copy that waits for its GPU check.
    const room = store.room(gl.drawingBufferWidth * gl.drawingBufferHeight * 4, 2);
    const farthest = store.farthest()[1].frame;
    for (let offset = 1; offset < Math.max(current - first, last - current); offset += 1) {
      if (!room && offset >= Math.abs(farthest - current)) return undefined;
      if (current + offset < last && wanted(current + offset)) return current + offset;
      if (current - offset > first && wanted(current - offset)) return current - offset;
    }
    // Only frames of another section may make way for a longer one.
    if (!room && farthest >= first && farthest <= last) return undefined;
    for (let frame = last + 1; frame < sequence.length; frame += 1) if (wanted(frame)) return frame;
    for (let frame = first - 1; frame >= 0; frame -= 1) if (wanted(frame)) return frame;
    return undefined;
  }

  async function prefetchFrame(controller, key, frame, current) {
    const viewport = controller.viewport;
    const epoch = editSignals.epoch, generation = controller.generation, visibility = visibilityEpoch;
    const valid = () => !hidden() && visibility === visibilityEpoch && !disposed && !controller.disposed && !debug.disabled && controller.key === key &&
      controller.generation === generation && editSignals.epoch === epoch && !viewport.__zoidiumPlayerPlusPaused &&
      model.framesCacheable(viewport.editor.project.sequence.length, current, frame) &&
      contextAvailable(viewport.renderer.context) && !!store.effectiveLimit && controller.cheap === cheapKey(viewport) &&
      !plainTimeProject(viewport) && viewport.editor.playback.speed === 0 &&
      viewport.editor.playback.currentFrame === current && !viewport.renderMode && !viewport.__zoidiumLivePreviewGrid &&
      viewport.__zoidiumPlayerPlusExactEffects !== true;
    if (videoPrefetchBlocked(viewport.editor.project.sequence, frame)) return false;
    const snapshot = snapshotFor(controller, key);
    const sequence = snapshot.project.sequence;
    if (!snapshot.ready) {
      await awaitResources(sequence);
      await global.document.fonts?.ready;
      if (!valid()) return false;
      // The private graph must reproduce the project exactly.
      if (model.canonicalJSON(snapshot.project) !== model.canonicalJSON(viewport.editor.project)) {
        controller.unsupported = key;
        return false;
      }
      snapshot.ready = true;
    }
    if (videoPrefetchBlocked(sequence, frame)) { skipPrefetch(controller, frame, "Video prefetch is blocked."); return false; }
    sequence.update(frame);
    for (const schedule of sequence.videoSchedules) {
      await schedule.prepare(frame, { sequence, previewFrameCacheStrict: true, compositor: snapshot.compositor,
        frameSamplerRoot: snapshot.compositor, feedback: { isCurrent: valid, playing: () => false } });
      if (!valid()) return false;
    }
    const runtime = global.__zoidiumTemporalParts.sampler.getFrameSamplerRuntime(PZ.zoidium.temporal, snapshot.compositor);
    if (!valid()) return false;
    if (global.document.fonts?.status === "loading" || !model.assetsComplete(snapshot.project) ||
      ![...sequence.videoSchedules, ...runtime.schedules.values()].every(model.decoderComplete) ||
      !activeClips(sequence, frame).every(clip => objectsReady(clip.object.objects, frame - clip.start))) {
      skipPrefetch(controller, frame, "Frame dependencies are incomplete.");
      return false;
    }
    // The private compositor draws into the shared canvas. Copy the result,
    // then restore the retained on-screen frame before the browser can paint.
    const live = store.get(entryKey(controller, current));
    if (!live) return false;
    const start = performance.now();
    snapshot.compositor.renderSequence(frame);
    controller.prefetchCost = performance.now() - start;
    const pending = captures.capture(controller, frame);
    // Pressure can evict the retained on-screen entry during capture.
    if (store.entries.get(entryKey(controller, current)) === live) display(controller, live);
    else if (contextAvailable(viewport.renderer.context)) viewport._render();
    const entry = await pending;
    if (!valid()) {
      if (entry && contextAvailable(viewport.renderer.context)) entry.dispose();
      return false;
    }
    if (currentCapture(entry) && store.put(entryKey(controller, frame), entry)) {
      controller.prefetchFailures.delete(frame);
      debug.prefetched += 1;
      return true;
    }
    const attempts = (controller.prefetchFailures.get(frame) || 0) + 1;
    controller.prefetchFailures.set(frame, attempts);
    if (attempts >= FRAME_CAPTURE_ATTEMPTS) skipPrefetch(controller, frame, "Frame capture or storage failed.");
    return false;
  }

  async function fillVideoFrame(controller, key, frame, current = frame) {
    const viewport = controller.viewport, temporal = PZ.zoidium.temporal;
    const sampler = global.__zoidiumTemporalParts.sampler;
    const epoch = editSignals.epoch, generation = controller.generation, cheap = cheapKey(viewport), visibility = visibilityEpoch;
    const valid = () => !hidden() && visibility === visibilityEpoch && !disposed && !controller.disposed && !debug.disabled && !debug.prefetchDisabled &&
      controller.key === key && controller.generation === generation && editSignals.epoch === epoch && !viewport.__zoidiumPlayerPlusPaused &&
      model.framesCacheable(viewport.editor.project.sequence.length, current, frame) &&
      viewport.editor.playback.speed === 0 && viewport.editor.playback.currentFrame === current &&
      !viewport.renderMode && !viewport.__zoidiumLivePreviewGrid && contextAvailable(viewport.renderer.context) && !!store.effectiveLimit &&
      viewport.__zoidiumPlayerPlusExactEffects !== true &&
      cheapKey(viewport) === cheap;
    const policy = controller.videoJob = videoFrames.job(valid);
    const start = performance.now();
    let retained = controller.videoLive;
    let stored = false;
    let skipReason = "Frame capture or storage failed.";
    controller.reason = "Preparing video frames for the preview cache.";
    try {
      const snapshot = snapshotFor(controller, key);
      snapshot.videoCurrent = current;
      const prepared = await videoFrames.prepare(snapshot, frame, policy, temporal, sampler, awaitResources);
      await global.document.fonts?.ready;
      policy.check();
      if (fullKey(controller) !== key || model.canonicalJSON(snapshot.project) !==
          model.canonicalJSON(viewport.editor.project)) { skipReason = "Project changed during preparation."; return; }
      if (!model.assetsComplete(snapshot.project)) { skipReason = "Assets are incomplete."; return; }
      if (![...prepared.runtime.schedules.values()].every(model.decoderComplete)) {
        skipReason = "Video decoder is incomplete."; return;
      }
      if (!activeClips(snapshot.project.sequence, frame).every(clip => objectsReady(clip.object.objects, frame - clip.start))) {
        skipReason = "Clip objects are incomplete."; return;
      }
      // Preserve the actual live image, even when it is an inexact video draw.
      // This backup never enters the frame store. It is verified first, and
      // the job's validity check confirms the current frame has not moved.
      // Drawing the private frame and restoring it then share one task.
      const live = await captures.capture(controller, current);
      if (!currentCapture(live) || live.frame !== current) { skipReason = "Live frame capture failed."; return; }
      try { policy.check(); } catch (error) { if (contextAvailable(viewport.renderer.context)) live.dispose(); throw error; }
      const restoreTextures = sampler.bindSampleTextures(prepared.samples);
      let pending;
      try {
        policy.check();
        snapshot.compositor.renderSequence(frame);
        policy.check();
        pending = captures.capture(controller, frame);
      } finally {
        restoreTextures();
        if (contextAvailable(viewport.renderer.context)) display(controller, live);
        if (contextAvailable(viewport.renderer.context)) live.dispose();
      }
      const entry = await pending;
      if (currentCapture(entry) && !valid()) { if (contextAvailable(viewport.renderer.context)) entry.dispose(); }
      else if (currentCapture(entry) && store.put(entryKey(controller, frame), entry)) {
        stored = true;
        debug.stores += 1;
        debug.videoFilled = (debug.videoFilled || 0) + 1;
        if (frame !== current) debug.prefetched += 1;
        controller.reason = null;
      }
    } catch (error) {
      if (!policy.signal.aborted) {
        debug.videoError = String(error.message);
        skipReason = debug.videoError;
        skipPrefetch(controller, frame, skipReason);
      }
    } finally {
      debug.videoFillMs = performance.now() - start;
      if (controller.videoLive === retained && retained) {
        if (contextAvailable(viewport.renderer.context)) retained?.dispose();
        controller.videoLive = null;
      }
      policy.dispose();
      controller.videoJob = null;
      if (controller.reason) controller.reason = "Video frames are not cached in this preview.";
      if (!stored && valid()) skipPrefetch(controller, frame, skipReason);
      if (!stored || policy.signal.aborted || controller.key !== key) disposeSnapshot(controller);
    }
  }

  function videoPrefetchBlocked(sequence, frame) {
    // Samplers can seek beyond the output frame. Keep video projects with
    // temporal sampling live-only for prefetch until their decode work is bounded.
    const sampling = PZ.zoidium.temporal.usesSingleEvaluation?.(sequence) !== false;
    return model.videoPrefetchBlocked(sequence, frame, sampling);
  }

  function hidden() { return global.document.hidden === true || global.document.visibilityState === "hidden"; }

  function visibilityChanged() {
    if (!hidden()) { if (controllers.size) scheduleIdle(); return; }
    visibilityEpoch += 1;
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = null;
    for (const controller of controllers) {
      controller.videoJob?.cancel();
      if (!controller.prefetching) endVideoQueue(controller);
    }
  }
  global.document.addEventListener("visibilitychange", visibilityChanged);

  function scheduleIdle(delay = IDLE_MS) {
    if (hidden() || idleTimer !== null || disposed || debug.disabled || !store.effectiveLimit) return;
    idleTimer = setTimeout(() => { idleTimer = null; prefetchStep(); }, delay);
  }

  function requestPreparedDraw(controller, key, frame) {
    const { viewport, redraw } = controller;
    const runtime = previewRuntime(viewport);
    if (!redraw?.prepared || redraw.frame !== frame || redraw.epoch !== editSignals.mutationEpoch ||
        redraw.cheap !== controller.cheap || controller.ready !== key + "\n" + frame ||
        viewport.lastFrame !== frame || runtime?.previewPending || runtime?.previewNeutral === false ||
        !contextAvailable(viewport.renderer.context)) return;
    controller.redraw = null;
    controller.requestedFrames.add(frame);
    try { viewport._render(); }
    catch (error) { console.error("[Zoidium] preview capture draw failed:", error); }
  }

  async function prefetchStep() {
    if (hidden() || disposed || debug.disabled || !store.effectiveLimit) {
      for (const controller of controllers) if (!controller.prefetching) endVideoQueue(controller);
      return;
    }
    if (editSignals.gestureActive()) return;
    const quiet = editSignals.quietMs();
    if (quiet < IDLE_MS) { scheduleIdle(IDLE_MS - quiet); return; }
    for (const controller of controllers) {
      if (hidden()) return;
      const viewport = controller.viewport;
      if (!viewport.editor.project) continue;
      if (plainTimeProject(viewport)) {
        if (!controller.prefetching) disposeSnapshot(controller);
        continue;
      }
      if (controller.prefetching || controller.disposed || viewport.renderMode || viewport.__zoidiumImmediateOutput ||
          viewport.__zoidiumLivePreviewGrid ||
          viewport.__zoidiumPlayerPlusExactEffects === true || viewport.enabled === false ||
          viewport.editor.history?.operation || viewport.editor.playback.speed !== 0) continue;
      if (viewport.__zoidiumPlayerPlusPaused) { endVideoQueue(controller); continue; }
      // Draws that ran live left the key unvalidated; validate it now.
      if (currentKey(controller) === LIVE) {
        scheduleIdle(Math.max(50, editSignals.hotWindowMs - quiet));
        continue;
      }
      const key = controller.key;
      if (!key || controller.unsupported === key) continue;
      if (!settle(controller, key)) continue;
      const current = viewport.editor.playback.currentFrame;
      if (controller.snapshot?.videoCurrent !== undefined && controller.snapshot.videoCurrent !== current) endVideoQueue(controller);
      // A playhead outside the live sequence cannot be cached; do not start.
      if (!model.cacheableFrame(current, viewport.editor.project.sequence.length)) continue;
      if (!store.entries.has(entryKey(controller, current))) {
        if (controller.pendingFrames.has(current)) continue;
        const sequence = viewport.editor.project.sequence;
        if (!debug.prefetchDisabled && videoFrames?.eligible(sequence, PZ.zoidium.temporal) &&
            viewport.lastFrame === current &&
            videoFrames.inputs(sequence, current, global.__zoidiumTemporalParts.sampler).length) {
          if (controller.prefetchSkipped.has(current)) continue;
          controller.prefetching = true;
          const visibility = visibilityEpoch;
          try { await fillVideoFrame(controller, key, current); }
          finally { controller.prefetching = false; }
          if (visibility !== visibilityEpoch) scheduleIdle(0);
          controller.videoSlow = (controller.videoSlow || 0) + (debug.videoFillMs > 1000 ? 1 : 0);
          if (store.entries.has(entryKey(controller, current))) scheduleIdle(0);
        } else requestPreparedDraw(controller, key, current);
        continue;
      }
      if (debug.prefetchDisabled) { endVideoQueue(controller); continue; }
      const sequence = viewport.editor.project.sequence;
      const video = videoFrames?.eligible(sequence, PZ.zoidium.temporal) &&
        (sequence.videoSchedules || []).some(schedule => (schedule.items || []).some(item => item?.media));
      if (video && controller.videoSlow >= 2) { endVideoQueue(controller); continue; }
      const frame = nextPrefetchFrame(controller, current, video);
      if (frame === undefined) { endVideoQueue(controller); continue; }
      controller.prefetching = true;
      const visibility = visibilityEpoch;
      let rendered = false;
      try {
        if (video && videoFrames.inputs(sequence, frame, global.__zoidiumTemporalParts.sampler).length) {
          await fillVideoFrame(controller, key, frame, current);
          controller.videoSlow = (controller.videoSlow || 0) + (debug.videoFillMs > 1000 ? 1 : 0);
          rendered = store.entries.has(entryKey(controller, frame));
          if (controller.videoSlow >= 2) { endVideoQueue(controller); return; }
        } else rendered = await prefetchFrame(controller, key, frame, current);
      } catch (error) {
        controller.unsupported = key;
        console.error("[Zoidium] preview prefetch failed:", error);
      } finally {
        controller.prefetching = false;
        if (!rendered) debug.prefetchAborted += 1;
        if (visibility !== visibilityEpoch || hidden() || controller.key !== key || controller.unsupported === key ||
          viewport.editor.playback.speed !== 0) {
          disposeSnapshot(controller);
        }
      }
      // Give the editor time to respond after a slow private draw.
      scheduleIdle(controller.prefetchCost > PREFETCH_SYNC_MS ? Math.min(IDLE_MS, controller.prefetchCost) : 0);
      return;
    }
  }

  function release(viewport) {
    const controller = viewport.__zoidiumOutputFrames;
    if (!controller) return;
    controller.disposed = true;
    reset(controller, "release");
    if (!controller.prefetching) disposeSnapshot(controller);
    viewport.editor.onProjectChanged.unwatch(controller.projectChanged);
    controller.unwatchMutations?.();
    controller.projectSignal?.unwatch(signal);
    controller.resolution?.unwatch(controller.resized);
    viewport.editor.playback.onSpeedChanged?.unwatch(controller.speedChanged);
    controller.canvas?.removeEventListener("webglcontextlost", controller.contextLost);
    controller.canvas?.removeEventListener("webglcontextrestored", controller.contextRestored);
    lostContexts.delete(viewport.renderer.context);
    if (!lostContexts.size) store.restoreContext();
    controller.pass?.material.dispose();
    controller.pass?.quad?.geometry?.dispose?.();
    controllers.delete(controller);
    delete viewport.compositor.__zoidiumOutputFrameOwner;
    delete viewport.__zoidiumOutputFrames;
  }

  // The editor's main viewport is built before Zoidium's subclass exists, so
  // hook the prototype that owns _render (already wrapped by temporal-render).
  let viewportPrototype = PZ.ui.viewport.prototype;
  while (viewportPrototype && !Object.prototype.hasOwnProperty.call(viewportPrototype, "_render")) {
    viewportPrototype = Object.getPrototypeOf(viewportPrototype);
  }
  const originalViewportRender = viewportPrototype._render;
  const originalPickColor = viewportPrototype.pickColor;
  function cachedViewportRender() {
    const args = arguments;
    return render(this, () => originalViewportRender.apply(this, args));
  }
  // CM3's eyedropper reads pixels right after _render(); keep its own draw.
  function immediatePickColor() {
    const previous = this.__zoidiumImmediateOutput, picking = this.__zoidiumPickingColor;
    this.__zoidiumImmediateOutput = true;
    this.__zoidiumPickingColor = true;
    try { return originalPickColor.apply(this, arguments); }
    finally { this.__zoidiumImmediateOutput = previous; this.__zoidiumPickingColor = picking; }
  }
  viewportPrototype._render = cachedViewportRender;
  if (typeof originalPickColor === "function") viewportPrototype.pickColor = immediatePickColor;

  const compositorPrototype = PZ.compositor.prototype;
  const originalUnload = compositorPrototype.unload;
  function unloadWithOutputFrames() {
    if (this.__zoidiumOutputFrameOwner) release(this.__zoidiumOutputFrameOwner);
    return originalUnload.apply(this, arguments);
  }
  compositorPrototype.unload = unloadWithOutputFrames;

  function usageReason(viewport) {
    const deferral = Boolean(viewport) && (editSignals.isHot() ||
      editSignals.gestureActive() || Boolean(viewport.editor?.history?.operation));
    return model.usageReason({ approvalsStale, disposed, limit: store.limit, disabled: debug.disabled,
      contextLost: store.contextLost, effectiveLimit: store.effectiveLimit, viewport,
      plainTime: Boolean(viewport) && plainTimeProject(viewport), deferredReason: DEFERRED_REASON, deferral });
  }

  const api = {
    debug, render, release, capturePreview,
    subscribe: listener => store.subscribe(listener),
    ranges(viewport) {
      const controller = viewport?.__zoidiumOutputFrames;
      return controller ? store.ranges(controller.id) : [];
    },
    usage() {
      const viewport = (global.CM || global.VE)?.mainViewport || controllers.values().next().value?.viewport;
      const gl = viewport?.renderer?.context;
      return { bytes: store.bytes, entries: store.entries.size, limit: store.effectiveLimit,
        width: gl?.drawingBufferWidth || 0, height: gl?.drawingBufferHeight || 0, reason: usageReason(viewport) };
    },
    setSizeMiB(value) {
      const limit = model.sizeMiB(value) * 1024 * 1024;
      if (limit === store.limit) return;
      store.resize(limit);
      for (const controller of controllers) {
        const { key } = controller;
        reset(controller, "size", []);
        controller.key = key;
      }
      scheduleIdle();
    },
    clear() { store.clear(); for (const controller of controllers) reset(controller, "clear"); },
    touch(reason) { editSignals.touch(reason); }, // for project writes made without an edit
    dispose() {
      disposed = true;
      global.document.removeEventListener("visibilitychange", visibilityChanged);
      captures.dispose();
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = null;
      for (const controller of Array.from(controllers)) release(controller.viewport);
      store.clear();
      // The shared edit-signal sources and history hooks stay installed: the
      // temporal input key memo still needs them after the cache goes away.
      editSubscription.unwatch();
      mutations.dispose();
      if (compositorPrototype.unload === unloadWithOutputFrames) compositorPrototype.unload = originalUnload;
      if (viewportPrototype._render === cachedViewportRender) viewportPrototype._render = originalViewportRender;
      if (viewportPrototype.pickColor === immediatePickColor) viewportPrototype.pickColor = originalPickColor;
    },
  };
  global.ZoidiumFrameCache = api;
  PZ.zoidium.debug = PZ.zoidium.debug || {};
  PZ.zoidium.debug.frameCache = debug;
})(typeof window !== "undefined" ? window : globalThis);
