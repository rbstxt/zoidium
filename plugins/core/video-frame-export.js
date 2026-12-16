(function installDeterministicVideoExportPatch() {
  "use strict";

  if (!PZ.schedule || !PZ.export || PZ.schedule.prototype.__zoidiumVideoExportPatch) {
    return;
  }

  const HAVE_METADATA = 1;
  const HAVE_CURRENT_DATA = 2;
  const DEFAULT_TIMEOUT_MS = 15000;
  const FRAME_CALLBACK_GRACE_MS = 500;
  const SAME_TIME_EPSILON = 1e-7;
  // Allow media clocks coarsened by browser timer-precision settings.
  // This tolerance validates seek completion, not reuse of a decoded frame.
  const SEEK_TIME_EPSILON = 2e-3;
  // Each redraw can ask for further frames, for example at a cut.
  const MAX_REDRAWS = 8;

  const diagnostics = (PZ.videoFrameExportDiagnostics =
    PZ.videoFrameExportDiagnostics || {
      enabled: false,
      maxRecords: 2000,
      records: [],
      clear() {
        this.records.length = 0;
      },
    });

  function recordDiagnostic(record) {
    if (!diagnostics.enabled) return;
    diagnostics.records.push(record);
    if (diagnostics.records.length > diagnostics.maxRecords) {
      diagnostics.records.splice(0, diagnostics.records.length - diagnostics.maxRecords);
    }
  }

  function getSourceId(video) {
    return video.currentSrc || video.src || "";
  }

  function clampMediaTime(video, requestedTime) {
    let mediaTime = Number.isFinite(requestedTime) ? requestedTime : 0;
    mediaTime = Math.max(0, mediaTime);

    if (Number.isFinite(video.duration) && video.duration > 0) {
      mediaTime = Math.min(mediaTime, Math.max(0, video.duration - 1e-7));
    }

    return mediaTime;
  }

  function waitForExport(promise, policy) {
    return new Promise((resolve, reject) => {
      const signal = policy.signal;
      const aborted = () => { cleanUp(); reject(signal.reason); };
      const cleanUp = () => signal.removeEventListener("abort", aborted);
      signal.addEventListener("abort", aborted, { once: true });
      Promise.resolve(promise).then(value => { cleanUp(); resolve(value); }, error => { cleanUp(); reject(error); });
      if (signal.aborted) aborted();
    });
  }
  const decoderQueues = new WeakMap();
  function safeMessage(error) {
    return String(error?.message || error || "Unknown video failure")
      .replace(/(?:blob:|file:|https?:)[^\s<>"']+/gi, "[media source]");
  }
  function mediaError(video) {
    if (video.error) throw video.error;
  }
  function waitForEvent(video, event, timeoutMs, policy, action) {
    return new Promise((resolve, reject) => {
      let timeoutId;
      const cleanUp = () => {
        clearTimeout(timeoutId);
        video.removeEventListener(event, done);
        video.removeEventListener("error", failed);
        policy?.signal?.removeEventListener("abort", aborted);
      };
      const fail = error => { cleanUp(); reject(error); };
      const failed = () => fail(video.error || new Error("Video decode failed."));
      const aborted = () => fail(policy.signal.reason || new Error("Export stopped."));
      const done = () => {
        // A queued completion from an earlier playback seek can arrive after
        // this request starts. It does not complete the newer seek.
        if (event === "seeked" && video.seeking) return;
        try { mediaError(video); policy?.check?.(); }
        catch (error) { fail(error); return; }
        cleanUp(); resolve();
      };
      try {
        mediaError(video); policy?.check?.();
        video.addEventListener(event, done);
        video.addEventListener("error", failed);
        policy?.signal?.addEventListener("abort", aborted, { once: true });
        timeoutId = setTimeout(() => fail(new Error(`Timed out waiting for video ${event}.`)), timeoutMs);
        action?.();
      } catch (error) { fail(error); }
    });
  }
  function waitForMetadata(video, timeoutMs, policy) {
    mediaError(video);
    if (video.readyState >= HAVE_METADATA) return Promise.resolve();
    return waitForEvent(video, "loadedmetadata", timeoutMs, policy);
  }
  function presentedFrame(video) {
    if (typeof video.requestVideoFrameCallback !== "function") return { promise: Promise.resolve(null), cancel() {} };
    let callbackId, timeoutId, finish;
    const cancel = () => {
      clearTimeout(timeoutId);
      if (callbackId != null) video.cancelVideoFrameCallback?.(callbackId);
      finish?.(null);
    };
    const promise = new Promise(resolve => {
      finish = resolve;
      timeoutId = setTimeout(cancel, FRAME_CALLBACK_GRACE_MS);
      callbackId = video.requestVideoFrameCallback((_now, metadata) => {
        clearTimeout(timeoutId); callbackId = null; resolve(metadata || null);
      });
    });
    return { promise, cancel };
  }
  async function decode(schedule, requestedTime, context) {
    const video = schedule.el;
    if (!video) return;
    const policy = context?.exportPolicy;
    const timeoutMs = diagnostics.timeoutMs || DEFAULT_TIMEOUT_MS;
    let stage = "metadata";
    for (let attempt = 0; attempt < 2; attempt++) {
      let presentation = null;
      try {
        policy?.check?.();
        stage = "metadata";
        await globalThis.ZoidiumVideoSeekPolicy?.ensure(video, schedule.currentItem?.media);
        await waitForMetadata(video, timeoutMs, policy);
        const mediaTime = clampMediaTime(video, requestedTime);
        const sourceId = getSourceId(video);
        const state = schedule.__zoidiumVideoExportState || {};
        schedule.__zoidiumVideoExportState = state;
        if (state.sourceId && state.sourceId !== sourceId) {
          state.frameStart = undefined;
          state.frameEnd = undefined;
          state.textureUploadedForInterval = false;
          state.webcodecs = false;
        }
        if (globalThis.ZoidiumVideoStream?.decodeExportFrame && !context?.forceElementDecode) {
          stage = "webcodecs";
          const exportContext = context && typeof context === "object" ? {
            ...context,
            renderer: context.renderer || context.compositor?.renderer || null,
            decodeNative: context.decodeNative || (async () => {
              const target = globalThis.ZoidiumVideoSeekPolicy?.seekTime(video, mediaTime) ?? mediaTime;
              if (Math.abs(video.currentTime - target) > SAME_TIME_EPSILON || video.seeking || video.readyState < HAVE_CURRENT_DATA) {
                const p = presentedFrame(video);
                try {
                  await waitForEvent(video, "seeked", timeoutMs, policy, () => { video.currentTime = mediaTime; });
                  await p.promise;
                } finally { p.cancel(); }
              }
            }),
          } : context;
          const wc = await globalThis.ZoidiumVideoStream.decodeExportFrame(schedule, mediaTime, exportContext);
          policy?.check?.();
          if (wc?.handled) {
            const presented = Number.isFinite(wc.pts) ? wc.pts : mediaTime;
            Object.assign(state, {
              sourceId,
              requestedTime: mediaTime,
              observedTime: wc.pts,
              presentedMediaTime: wc.pts,
              frameStart: wc.pts,
              frameEnd: wc.end,
              webcodecs: true,
              textureUploadedForInterval: true,
            });
            recordDiagnostic({
              source: sourceId,
              requestedMediaTime: mediaTime,
              presentedMediaTime: presented,
              difference: presented - mediaTime,
              reused: Boolean(wc.reused),
            });
            return;
          }
        }
        const wasWebcodecs = Boolean(state.webcodecs);
        if (wasWebcodecs || (schedule.texture && "image" in schedule.texture && schedule.texture.image !== video)) {
          if (schedule.texture && ("image" in schedule.texture || wasWebcodecs)) {
            schedule.texture.image = video;
          }
          state.webcodecs = false;
          state.frameStart = undefined;
          state.frameEnd = undefined;
          state.textureUploadedForInterval = false;
        }
        let seekTime = globalThis.ZoidiumVideoSeekPolicy?.seekTime(video, mediaTime) ?? mediaTime;
        if (state.startSourceId === sourceId) seekTime = Math.max(seekTime, state.mediaStart);
        stage = "before seek";
        mediaError(video); policy?.check?.();
        const sameRequest = state.sourceId === sourceId && !wasWebcodecs && state.requestedTime === mediaTime &&
          Math.abs(video.currentTime - state.observedTime) <= SAME_TIME_EPSILON;
        const reused = (Math.abs(video.currentTime - seekTime) <= SAME_TIME_EPSILON || sameRequest) &&
          !video.seeking && video.readyState >= HAVE_CURRENT_DATA &&
          (!state.sourceId || state.sourceId === sourceId);
        const sameInterval = state.sourceId === sourceId && !state.webcodecs &&
          Number.isFinite(state.frameStart) && Number.isFinite(state.frameEnd) &&
          seekTime >= state.frameStart - SAME_TIME_EPSILON &&
          seekTime < state.frameEnd - SAME_TIME_EPSILON &&
          !video.seeking && video.readyState >= HAVE_CURRENT_DATA;
        const skipSeek = reused || sameInterval;
        let metadata = null;
        if (!skipSeek) {
          presentation = presentedFrame(video);
          await waitForEvent(video, "seeked", timeoutMs, policy, () => { video.currentTime = mediaTime; });
          stage = "after seek";
          mediaError(video); policy?.check?.();
          // A seek inside the last frame can end the paused stream. The element
          // reports its duration, and the requested frame stays presented.
          const ended = !video.seeking && video.currentTime > seekTime && video.duration - seekTime <= 1 &&
            video.currentTime >= video.duration - SAME_TIME_EPSILON;
          if (!ended && Math.abs(video.currentTime - seekTime) > SEEK_TIME_EPSILON && video.currentTime > seekTime && !video.seeking) {
            // An offset stream can clamp requests before its first timestamp.
            // Confirm that lower bound with an explicit zero seek. Keep the
            // native timeline, including its frozen first frame before start.
            const observed = video.currentTime;
            metadata = await presentation.promise;
            await waitForEvent(video, "seeked", timeoutMs, policy, () => { video.currentTime = 0; });
            if (Math.abs(video.currentTime - observed) <= SAME_TIME_EPSILON) {
              state.mediaStart = observed; state.startSourceId = sourceId;
              seekTime = Math.max(seekTime, observed);
            }
          }
          if (!ended && (Math.abs(video.currentTime - seekTime) > SEEK_TIME_EPSILON || video.seeking)) {
            throw new Error("Video seek completed at a different requested time.");
          }
          metadata ||= await presentation.promise;
        }
        stage = "texture validation";
        mediaError(video); policy?.check?.();
        if (getSourceId(video) !== sourceId || video.readyState < HAVE_CURRENT_DATA) {
          throw new Error("The requested video frame is unavailable.");
        }
        const presentedMediaTime = Number.isFinite(metadata?.mediaTime)
          ? metadata.mediaTime
          : (skipSeek && state.sourceId === sourceId && Number.isFinite(state.presentedMediaTime)
            ? state.presentedMediaTime : video.currentTime);
        let frameStart = sameInterval ? state.frameStart : undefined;
        let frameEnd = sameInterval ? state.frameEnd : undefined;
        if (!sameInterval) {
          const interval = globalThis.ZoidiumVideoSeekPolicy?.frameInterval?.(video, seekTime);
          if (interval && Number.isFinite(interval.start) && Number.isFinite(interval.end) &&
              presentedMediaTime >= interval.start - SEEK_TIME_EPSILON &&
              presentedMediaTime <= interval.end + SEEK_TIME_EPSILON) {
            frameStart = interval.start;
            frameEnd = interval.end;
          }
        }
        const skipTextureUpload = sameInterval && !sameRequest && Boolean(state.textureUploadedForInterval);
        Object.assign(state, {
          sourceId,
          requestedTime: mediaTime,
          observedTime: video.currentTime,
          presentedMediaTime,
          frameStart,
          frameEnd,
          webcodecs: false,
        });
        if (schedule.texture && !skipTextureUpload) {
          schedule.texture.needsUpdate = true;
          state.textureUploadedForInterval = true;
        }
        recordDiagnostic({
          source: sourceId,
          requestedMediaTime: mediaTime,
          presentedMediaTime: state.presentedMediaTime,
          difference: state.presentedMediaTime - mediaTime,
          reused: skipSeek,
        });
        return;
      } catch (error) {
        presentation?.cancel();
        if (schedule.__zoidiumVideoExportState) {
          schedule.__zoidiumVideoExportState.frameStart = undefined;
          schedule.__zoidiumVideoExportState.frameEnd = undefined;
          schedule.__zoidiumVideoExportState.textureUploadedForInterval = false;
        }
        // Reset the browser decoder once. The HTML element and its texture
        // stay bound to the same clip, and the retry repeats the exact time.
        if (attempt === 0 && policy && video.error && typeof video.load === "function") {
          policy.check?.();
          const source = schedule.currentItem?.media?.url || getSourceId(video);
          if (source) {
            video.pause?.(); video.removeAttribute?.("src"); video.load();
            video.src = source; video.load();
            delete schedule.__zoidiumVideoExportState;
            continue;
          }
        }
        const clip = schedule.currentItem?.clip;
        let name = clip?.name || clip?.object?.name || schedule.currentItem?.media?.filename || "video clip";
        try { name = clip?.properties?.name?.get?.() || name; } catch (_nameError) { /* Retain the clip fallback. */ }
        throw new Error(`Video decode failed for clip "${safeMessage(name)}", requested media time ${Number(requestedTime).toFixed(6)}s, output frame ${policy?.outputIndex ?? "unknown"}, stage ${stage}: ${safeMessage(error)}`, { cause: error });
      } finally { presentation?.cancel(); }
    }
  }
  PZ.schedule.prototype.decodeFrame = function decodeExactExportFrame(time, context) {
    if (!this.el) return Promise.resolve();
    context ||= this.__zoidiumExportContext;
    const element = this.el;
    // Playback ticks must not reposition or start this element while an exact
    // request owns it, including the time spent waiting behind another request.
    element.pause?.();
    this.playing = false;
    this.__zoidiumExactDecodePending = (this.__zoidiumExactDecodePending || 0) + 1;
    const previous = decoderQueues.get(element);
    const run = () => decode(this, time, context);
    const pending = previous ? previous.catch(() => {}).then(run) : run();
    decoderQueues.set(element, pending);
    pending.finally(() => {
      this.__zoidiumExactDecodePending--;
      if (decoderQueues.get(element) === pending) decoderQueues.delete(element);
    }).catch(() => {});
    return pending;
  };

  // Every export owns a private renderer, and three.js only releases its WebGL
  // context through forceContextLoss(). Two references also outlive unload():
  // the compositor watches the shared resolution property, and the renderer
  // adds a dispose listener to each shared texture, material, and geometry.
  // Left alone, each export keeps a context. The browser allows 16, then evicts
  // the oldest one, which is the editor's own viewport once it has gone idle.
  let listenerOwner = null;
  function attributeDisposeListeners(THREE) {
    const types = [THREE?.EventDispatcher, THREE?.Texture, THREE?.Material, THREE?.Geometry, THREE?.BufferGeometry, THREE?.WebGLRenderTarget];
    for (const type of types) {
      const prototype = type?.prototype;
      if (!prototype || !Object.prototype.hasOwnProperty.call(prototype, "addEventListener")) continue;
      const add = prototype.addEventListener;
      prototype.addEventListener = function addAttributedListener(name, listener) {
        if (listenerOwner && name === "dispose") listenerOwner.push([this, listener]);
        return add.call(this, name, listener);
      };
    }
  }
  attributeDisposeListeners(typeof THREE === "undefined" ? null : THREE);

  // JavaScript is single threaded and three.js adds these listeners inside a
  // renderer call, so the renderer on the stack owns each listener it adds.
  function trackRendererListeners(exporter) {
    const renderer = exporter.renderer;
    if (!renderer) return;
    renderer.__zoidiumExportRenderer = true;
    const owned = exporter.__zoidiumRendererListeners = [];
    for (const key of Object.keys(renderer)) {
      const method = renderer[key];
      if (typeof method !== "function") continue;
      renderer[key] = function trackedRendererCall() {
        const previous = listenerOwner;
        listenerOwner = owned;
        try { return method.apply(this, arguments); }
        finally { listenerOwner = previous; }
      };
    }
  }
  function recordAccumulationTargets(exporter) {
    if (exporter.__zoidiumAccumulationRecorded) return;
    const targets = exporter.compositor?.accumBuffers;
    if (!Array.isArray(targets) || !targets.length) return;
    const first = targets[0], width = first?.width, height = first?.height;
    if (!(width > 0 && height > 0) || !targets.every(target => target?.width === width && target?.height === height && target?.texture?.type === THREE.FloatType)) return;
    exporter.__zoidiumAccumulationRecorded = true;
    try { globalThis.ZOIDIUM_DEBUG_LOG?.record?.("export-gpu-target", { owner: "CM3 accumulation", format: "RGBA float", width, height, count: targets.length, estimatedBytes: width * height * 16 * targets.length }); }
    catch (_error) { /* Diagnostics must not interrupt export. */ }
  }
  function recordCompositorTargets(exporter) {
    const compositor = exporter.compositor;
    if (!compositor) return;
    const targets = [...new Set([compositor.readBuffer, compositor.writeBuffer, ...(compositor.screenBuffers || [])].filter(Boolean))];
    const width = targets[0]?.width, height = targets[0]?.height;
    if (!(width > 0 && height > 0) || !targets.every(target => target.width === width && target.height === height)) return;
    if (targets.length <= (exporter.__zoidiumCompositorTargetCount || 0)) return;
    exporter.__zoidiumCompositorTargetCount = targets.length;
    try { globalThis.ZOIDIUM_DEBUG_LOG?.record?.("export-gpu-target", { owner: "CM3 compositor", format: "RGBA8", width, height, count: targets.length, estimatedBytes: width * height * 4 * targets.length }); }
    catch (_error) { /* Diagnostics must not interrupt export. */ }
  }
  // Counts constructed exports. A job compares it to learn whether a later
  // render, in any format, took over the editor.
  let exportGeneration = 0;
  if (PZ.zoidium) PZ.zoidium.exportGeneration = () => exportGeneration;
  function constructTracked(exporter, [sequence, params], construct) {
    const changed = sequence?.properties?.resolution?.onChanged;
    const before = changed?.watchers?.length ?? 0;
    const alphaRender = PZ.zoidium?.alphaExportRender;
    const transparentBackground = Boolean(alphaRender && PZ.zoidium.alphaFormat?.(params));
    const result = transparentBackground ? alphaRender.constructWithAlpha(THREE, true, construct) : construct();
    const target = result && typeof result === "object" ? result : exporter;
    if (transparentBackground && target.renderer) {
      alphaRender.alphaRenderers.add(target.renderer);
      target.__zoidiumAlphaExport = true;
    }
    exportGeneration += 1;
    if (changed?.watchers) target.__zoidiumResolutionWatchers = changed.watchers.slice(before);
    trackRendererListeners(target);
    return result;
  }
  function releaseRenderer(exporter) {
    const changed = exporter.sequence?.properties?.resolution?.onChanged;
    for (const watcher of exporter.__zoidiumResolutionWatchers || []) changed?.unwatch?.(watcher);
    exporter.__zoidiumResolutionWatchers = null;
    for (const [target, listener] of exporter.__zoidiumRendererListeners || []) target.removeEventListener("dispose", listener);
    exporter.__zoidiumRendererListeners = null;
    exporter.renderer?.forceContextLoss?.();
  }
  // render-aspect-ratio.js calls this constructor as a function, so handle both.
  PZ.export = new Proxy(PZ.export, {
    construct(target, args, newTarget) {
      let created = null;
      constructTracked(null, args, () => (created = Reflect.construct(target, args, newTarget)));
      return created;
    },
    apply(target, self, args) {
      return constructTracked(self, args, () => Reflect.apply(target, self, args));
    },
  });

  function exportStopped() {
    const error = new Error("Export stopped.");
    error.name = "AbortError";
    return error;
  }

  // Native Cancel unloads while a frame or an audio segment can still be in
  // flight. The native encoder callback then has no worker of its own: PZ.av
  // already belongs to the next export, and an answer would reach that worker.
  // Nothing is waiting for this result, so leave the promise unsettled.
  function abandonAfterUnload(exporter, work, isStopped) {
    const abandoned = () => new Promise(() => {});
    return work.then(
      value => (exporter.__zoidiumExportDisposed ? abandoned() : value),
      error => {
        if (exporter.__zoidiumExportDisposed && isStopped(error)) return abandoned();
        throw error;
      },
    );
  }

  const originalUnload = PZ.export.prototype.unload;
  PZ.export.prototype.unload = function unloadExportResources() {
    if (this.__zoidiumExportDisposed) return;
    this.__zoidiumExportDisposed = true;
    const guard = this.__zoidiumExportGuard;
    guard?.canvas?.removeEventListener?.("webglcontextlost", guard.onLoss);
    // Stop a frame that is still preparing before its compositor is released.
    guard?.controller.abort(exportStopped());
    if (this.compositor) delete this.compositor.__zoidiumExportPolicy;
    try {
      if (originalUnload) originalUnload.call(this);
      else { this.compositor?.unload?.(); this.renderer?.dispose?.(); }
    } finally { releaseRenderer(this); }
  };
  PZ.export.prototype.checkExportContext = function checkExportContext(stage = "before encoder submission") {
    if (this.__zoidiumExportDisposed) throw exportStopped();
    globalThis.ZoidiumCommunityEffectHost?.assertExport(this.sequence?.parentProject || this.sequence, this);
    let guard = this.__zoidiumExportGuard;
    if (!guard) {
      const controller = new AbortController();
      guard = this.__zoidiumExportGuard = { controller,
        canvas: this.renderer?.domElement || this.renderer?.context?.canvas };
      guard.onLoss = () => { guard.lost = true; controller.abort(this.exportContextError()); };
      guard.canvas?.addEventListener?.("webglcontextlost", guard.onLoss);
      this.exportPolicy = { outputIndex: this.framesRendered, signal: controller.signal,
        communityBypass: Boolean(this.__zoidiumCommunityBypass),
        check: () => this.checkExportContext("during preparation") };
      if (this.__zoidiumAlphaExport) this.exportPolicy.transparentBackground = true;
      if (this.compositor) this.compositor.__zoidiumExportPolicy = this.exportPolicy;
    }
    if (guard.lost || this.renderer?.context?.isContextLost?.() || this.renderer?.getContext?.()?.isContextLost?.()) {
      throw this.exportContextError(stage);
    }
    if (guard.controller.signal.aborted) throw guard.controller.signal.reason;
  };
  PZ.export.prototype.exportContextError = function exportContextError(stage = "context loss event") {
    const pending = this.__zoidiumPendingFrame;
    const index = pending?.index ?? this.exportPolicy?.outputIndex ?? this.framesRendered;
    const frame = pending?.frame ?? this.frame;
    const rate = this.sequence?.properties?.rate?.get?.() || 30;
    return new Error(`WebGL context lost at output index ${index}, project frame ${frame}, time ${(frame / rate).toFixed(6)}s (${stage}). Lower the export resolution or close other GPU-heavy tabs, then start a new export.`);
  };
  PZ.export.prototype.failExportFrame = function failExportFrame(error) {
    this.__zoidiumExportGuard?.controller.abort(error || new Error("Export stopped."));
    if (this.__zoidiumPendingFrame) {
      this.framesRendered = this.__zoidiumPendingFrame.index;
      this.frame = this.__zoidiumPendingFrame.frame;
      this.__zoidiumPendingFrame = null;
    }
    this.frameWaiting = -1; this.framePromise = null;
    // Original schedules belong to the editor. Release their decoder source
    // on failure; update() reloads it from the clip on the next preparation.
    // Cancellation preserves their current frame for the resumed preview.
    if (error?.name !== "AbortError") for (const schedule of this.sequence?.videoSchedules || []) {
      schedule.el?.pause?.(); schedule.el?.removeAttribute?.("src"); schedule.el?.load?.();
      schedule.decoder?.process?.kill?.(); schedule.currentItem = null;
    }
    this.unload();
  };

  PZ.export.prototype.renderVideoFrame = async function renderDeterministicVideoFrame(output) {
    const temporal = PZ.zoidium?.temporal;
    temporal?.registerExportCompositor?.(this.compositor);
    if (this.framesRendered >= this.totalFrames) return 0;

    // Image export uses rate=0. In that mode frameAdvance is Infinity, so
    // calculating the first frame as 0 * Infinity produces NaN. The export
    // constructor already initializes `frame` to the requested start frame;
    // keep using that value so Single Frame Capture also prepares frame 0.
    const projectFrame = this.frame;

    let releaseSamples;
    try {
      this.checkExportContext("before preparation");
      this.exportPolicy.outputIndex = this.framesRendered;
      this.frameSamplerRoot = this.compositor;
      releaseSamples = temporal?.beginExportSamples?.(this.compositor);
      this.frame = projectFrame;
      this.frameWaiting = projectFrame;
      this.framePromise = this.sequence.prepare(projectFrame, this);
      await waitForExport(this.framePromise, this.exportPolicy);
      this.checkExportContext("after preparation");
      await waitForExport(temporal?.prepareExportSamples?.(this, projectFrame), this.exportPolicy);
      this.checkExportContext("after shutter preparation");
      try { recordAccumulationTargets(this); } catch (_error) { /* Diagnostics must not interrupt export. */ }
      const draw = () => {
        if (this.__zoidiumAlphaExport) {
          PZ.zoidium.alphaExportRender.drawTransparentSequence(this.compositor, THREE.NoBlending, null,
            () => this.compositor.renderSequence(projectFrame));
        } else this.compositor.renderSequence(projectFrame);
      };
      draw();
      // A shutter sample can draw an image that preparation did not see. The
      // renderer reports it, and the frame is drawn again when it is ready.
      for (let attempt = 0; this.compositor.zoidiumMissingInputs; attempt++) {
        if (attempt === MAX_REDRAWS) throw new Error("Some images of a sequence were not ready for frame " + projectFrame + ".");
        await waitForExport(this.compositor.zoidiumMissingInputs, this.exportPolicy);
        this.checkExportContext("after decoding more images");
        draw();
      }
      try { recordCompositorTargets(this); } catch (_error) { /* Diagnostics must not interrupt export. */ }
      this.checkExportContext("after composition");

      if (output && this.readPixelsWorkaround) {
        const context = this.renderer.context;
        const drawingBufferWidth = context.drawingBufferWidth;
        const drawingBufferHeight = context.drawingBufferHeight;
        this.readPixelsCtx.drawImage(
          context.canvas,
          0,
          0,
          drawingBufferWidth,
          drawingBufferHeight,
          0,
          -drawingBufferHeight,
          drawingBufferWidth,
          drawingBufferHeight,
        );
        output.set(
          this.readPixelsCtx.getImageData(
            0,
            0,
            drawingBufferWidth,
            drawingBufferHeight,
          ).data,
        );
      } else if (output) {
        const context = this.renderer.context;
        context.readPixels(
          0,
          0,
          this.params.width,
          this.params.height,
          context.RGBA,
          context.UNSIGNED_BYTE,
          output,
        );
      }

      this.checkExportContext("after pixel capture");
      if (!output) this.__zoidiumPendingFrame = { index: this.framesRendered, frame: projectFrame };
      this.framesRendered += 1;
      this.frame += this.frameAdvance;
      this.frameWaiting = -1;
      this.framePromise = null;
      return 1;
    } catch (error) {
      try { this.failExportFrame(error); } catch (_cleanupError) { /* Preserve the frame failure. */ }
      throw error;
    } finally { releaseSamples?.(); }
  };

  PZ.export.prototype.getVideoFrame = function getDeterministicVideoFrame(output) {
    // A frame failure also unloads the export, and that error must still surface.
    return abandonAfterUnload(this, this.renderVideoFrame(output), error => error?.name === "AbortError");
  };

  const nativeAudioSamples = PZ.export.prototype.getAudioSamples;
  if (nativeAudioSamples) {
    PZ.export.prototype.getAudioSamples = function getAudioSamplesUntilUnload() {
      return abandonAfterUnload(this, Promise.resolve(nativeAudioSamples.apply(this, arguments)), () => true);
    };
  }

  PZ.schedule.prototype.__zoidiumVideoExportPatch = true;
})();
