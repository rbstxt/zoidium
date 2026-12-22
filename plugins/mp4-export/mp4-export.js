"use strict";

let activeJobs = 0;
let hasAlphaJob;

function install(context) {
  const PZ = context.PZ || globalThis.PZ;
  const scope = globalThis;
  const load = context.apis.modules.createRequire(context.getAsset, { root: "./plugins/mp4-export/" });
  const { MP4_FORMAT, describeVideoBitrate, isMp4, frameCount } = load("./export-math.js");
  const { createPreviewPanel } = load("./export-preview.js");
  const { createJob } = load("./render.js");
  const { installAlphaVideo } = load("./alpha-video.js");
  const { WAV, isAudio, createAudioJob } = load("./audio-only.js");
  const { addFormatOptions } = load("./format-options.js");
  const { isGif, createGifJob } = load("./gif-export.js");
  const { isPngSequence, createPngSequenceJob } = load("./png-sequence-export.js");
  const { createMediabunnyLoader, sharedMediabunny } = load("./mediabunny-shared.js");
  // One module per page: playback, this export, and the motion blur preview
  // all use the same instance.
  const evaluateBunny = createMediabunnyLoader(file => load(file));
  const loadBunny = async () => {
    if (!sharedMediabunny()) await context.getAsset.loadOptional?.("mediabunny");
    return evaluateBunny();
  };
  // The library is large and only an export needs it: fetch it after start-up.
  scope.ZoidiumPluginManagerInternals?.registryReady.then(() => scope.requestIdleCallback(() => {
    context.getAsset.loadOptional("mediabunny").catch(() => {});
  }));
  const prototype = PZ.ui.export.device.prototype;
  // The page owns its restoration record. The activation only keeps weak
  // page references so closed dialogs and their devices can be collected.
  const owned = new Set();
  const records = new WeakMap();
  const collected = new FinalizationRegistry(ref => owned.delete(ref));
  const qualityHint = "MP4 quality uses the Bitrate setting. Quality presets apply to MKV/WebM.";
  const handles = params => isMp4(params) || isAudio(params) || isGif(params) || isPngSequence(params);
  function fileOf(params) {
    if (isPngSequence(params)) return { extension: "zip", format: "PNG sequence", filename: "frames.zip" };
    const extension = isGif(params) ? "gif" : !isAudio(params) ? "mp4" : params.format === WAV ? "wav" : "m4a";
    return { extension, format: extension.toUpperCase(),
      filename: (isAudio(params) ? "audio." : isGif(params) ? "animation." : "video.") + extension };
  }
  function patch(key, wrap) {
    const original = prototype[key];
    const replacement = wrap(original);
    context.lifecycle.onDispose(() => {
      if (prototype[key] === replacement) prototype[key] = original;
    });
    prototype[key] = replacement;
  }
  function recordExport(method, arg1, arg2) {
    try {
      const api = scope && scope.ZOIDIUM_DEBUG_LOG;
      if (api && typeof api[method] === "function") api[method](arg1, arg2);
    } catch (_ignored) {
      // Diagnostics must never interrupt an export.
    }
  }
  context.lifecycle.onDispose(() => {
    for (const ref of owned) {
      collected.unregister(ref);
      const page = ref.deref();
      const record = page && records.get(page);
      if (!record) continue;
      records.delete(page);
      const { select, change, wrapped, option, owner, params, restoreQuality, formatOptions } = record;
      if (select.onchange === wrapped) select.onchange = change;
      const currentPage = owner.params === params;
      if (currentPage && handles(params)) {
        params.format = owner.DEVICE_FORMATS[0];
        select.selectedIndex = 0;
      }
      option.remove();
      formatOptions.dispose();
      restoreQuality();
      if (currentPage) page.__zoidiumRefreshAlphaOption?.();
    }
    owned.clear();
  });
  // Lifecycle cleanups run in reverse order. Remove the provider before
  // refreshing alpha controls on the open Device page.
  hasAlphaJob = installAlphaVideo(PZ, loadBunny,
    callback => context.lifecycle.onDispose(callback));
  patch("createOptionsPage", (original) => function mp4OptionsPage() {
    const page = original.apply(this, arguments);
    const select = Array.from(page.querySelectorAll("select")).find(
      (element) => Array.from(element.options).some((option) => option.text.includes(".mkv")),
    );
    if (!select) return page;
    const option = document.createElement("option");
    option.text = ".mp4 (H.264 / AAC or Opus)";
    option.value = String(select.options.length);
    const index = select.options.length;
    select.appendChild(option);
    const owner = this;
    const params = owner.params;
    const formatOptions = addFormatOptions(page, select, owner);
    const change = select.onchange;
    const quality = Array.from(page.querySelectorAll("select")).find(
      (element) => element.options.length === 5 && /^very low/.test(element.options[0].text),
    );
    const qualityDisabled = quality?.disabled;
    const qualityTitle = quality?.title;
    function restoreQuality() {
      if (quality?.title === qualityHint) {
        quality.disabled = qualityDisabled;
        quality.title = qualityTitle;
      }
    }
    const wrapped = function mp4FormatChange(event) {
      if (page.isConnected === false || owner.params !== params) return;
      let result;
      if (formatOptions.select()) {
        restoreQuality();
      } else if (select.selectedIndex === index) {
        params.format = MP4_FORMAT;
        formatOptions.update();
        if (quality) { quality.disabled = true; quality.title = qualityHint; }
      } else {
        restoreQuality();
        result = change?.call(this, event);
        formatOptions.update();
      }
      // The alpha change listener may have read the previous format.
      page.__zoidiumRefreshAlphaOption?.();
      return result;
    };
    records.set(page, { select, change, wrapped, option, owner, params, restoreQuality, formatOptions });
    const ref = new WeakRef(page);
    owned.add(ref);
    collected.register(page, ref, ref);
    select.onchange = wrapped;
    return page;
  });
  patch("createProgressPage", (original) => function mp4ProgressPage() {
    if (!handles(this.params)) return original.apply(this, arguments);
    const owner = this;
    const audioOnly = isAudio(this.params), gif = isGif(this.params), images = isPngSequence(this.params);
    const { extension, format, filename } = fileOf(this.params);
    const controls = PZ.ui.controls.legacy;
    let cancelled = false, settled = false, job = null, timer = null, finished = false, createdExports = 0;
    let exporter = null, preview = null;
    // One release per render: Back can finish it before the job's own promise
    // settles, and the finally block then finds the work already done.
    function finishExport() {
      if (finished) return;
      finished = true;
      activeJobs = Math.max(0, activeJobs - 1);
      releaseEditor(createdExports);
      settled = true;
    }
    const page = this.export.createPage("Rendering " + format + "...", true, () => {
      if (!settled) {
        cancelled = true;
        job?.cancel();
        // A job stuck behind a stalled decode or muxer never reaches its
        // finally block, so release the visible resources here.
        try { preview?.dispose(); } catch (_previewError) { /* The page is leaving. */ }
        try { exporter?.unload(); } catch (_unloadError) { /* The export is ending anyway. */ }
      } else owner.renderCleanUp();
      clearInterval(timer);
      // Cancelling must restore the editor even when the job's own promise is
      // stuck behind a stalled decode or muxer.
      finishExport();
      return true;
    });
    page.appendChild(controls.generateDescription({
      content: audioOnly ? "Your audio is being rendered." :
        images ? "Your PNG sequence is being rendered. The images are saved in one ZIP file and have no audio." :
        gif ? "Your GIF is being rendered. A GIF has no audio." : "Your MP4 is being rendered. Audio uses AAC when available, otherwise Opus. Opus in MP4 requires a compatible player.",
    }));
    this.editor.enabled = false;
    this.editor.playback.enabled = false;
    activeJobs++;
    const startedGeneration = PZ.zoidium?.exportGeneration?.();
    // Begin after returning the page to CM3, including failures constructing
    // the renderer or loading the bundled writer.
    Promise.resolve().then(async () => {
      const started = performance.now();
      try {
        if (cancelled) return;
        let startFrames = null;
        try {
          if (Number.isFinite(owner.params.length)) startFrames = frameCount(owner.params.length);
        } catch (_ignored) {
          startFrames = null;
        }
        recordExport("recordExportStart", {
          format: extension,
          width: owner.params.width,
          height: owner.params.height,
          fps: owner.params.rate,
          frames: startFrames,
          bitrateScale: owner.params.bitrateScale,
        });
        if (!audioOnly) {
          try {
            preview = createPreviewPanel({ document: scope.document });
            if (preview.element) {
              page.appendChild(preview.element);
              preview.updateProgress(0, startFrames, started);
            }
          } catch (_previewError) {
            // A preview UI failure must not stop the export.
            preview = null;
          }
        }
        const showPreview = Boolean(preview && preview.element);
        let renderStartedAt = null;
        exporter = new PZ.export(owner.editor.sequence, owner.params);
        createdExports = 1;
        const hooks = showPreview ? {
          onFrame: (canvas) => {
            // Estimate the remaining time from rendered frames, not from
            // capability probing and writer setup.
            renderStartedAt ??= performance.now();
            preview.update(canvas);
          },
        } : null;
        job = audioOnly ? createAudioJob(scope, exporter, loadBunny) :
          gif ? createGifJob(scope, exporter, hooks) :
          images ? createPngSequenceJob(scope, exporter, hooks) : createJob(scope, PZ, exporter, loadBunny, hooks);
        const progress = page.appendChild(controls.generateProgressbar({
          get() { return exporter.framesRendered / exporter.totalFrames * 100; },
        }, owner));
        let time = null;
        if (!showPreview) {
          time = page.appendChild(controls.generateValue({
            title: "Time left:",
            get() {
              if (!exporter.framesRendered) return "Preparing...";
              const seconds = (performance.now() - started) / 1000 / exporter.framesRendered *
                (exporter.totalFrames - exporter.framesRendered);
              return seconds > 0 ? PZ.ui.controls.getTimeString(seconds) : "Finalizing...";
            },
          }, owner));
        }
        timer = setInterval(() => {
          progress.pz_update();
          if (showPreview) preview.updateProgress(exporter.framesRendered, exporter.totalFrames, renderStartedAt ?? started);
          else time.pz_update();
        }, 250);
        const blob = await job.run();
        if (cancelled) return;
        PZ.downloadBlob = blob;
        PZ.downloadFilename = filename;
        recordExport("recordExportComplete", {
          format: extension,
          durationMs: Math.round(performance.now() - started),
          bytes: blob && blob.size,
          filename,
        });
        settled = true;
        const finishedPage = owner.createFinishedPage();
        const bitrate = describeVideoBitrate(job.videoStats);
        if (bitrate) finishedPage.appendChild(controls.generateDescription({ content: bitrate }));
        owner.export.navigate(finishedPage);
      } catch (error) {
        if (cancelled) return;
        recordExport("recordExportError", error, { format: extension, stage: "render" });
        // Native error pages interpolate HTML. Keep encoder messages as text.
        const failed = owner.export.createPage("Render error", true, () => { owner.renderCleanUp(); return true; });
        const description = controls.generateDescription({ content: "" });
        description.textContent = format + " export failed. " + (error?.message || "Try a smaller size or MKV/WebM.");
        failed.appendChild(description);
        settled = true;
        owner.export.navigate(failed);
      } finally {
        clearInterval(timer);
        try { preview?.dispose(); } catch (_previewError) { /* The page is leaving. */ }
        // unload() is idempotent, and cancel() already aborted the guard, so a
        // double unload after a cancel releases the context exactly once.
        try { exporter?.unload(); } catch (_unloadError) { /* The export is ending anyway. */ }
        finishExport();
      }
    });
    // The editor returns as soon as no export job is running. Back calls this
    // immediately, so a job stuck behind a stalled decode cannot keep the
    // editor locked; its own finish later finds the work already done.
    function releaseEditor(createdExports) {
      if (activeJobs > 0) return;
      // A cancelled job can finish after the user started another render.
      // That render owns the editor now and returns it when it ends.
      const generation = PZ.zoidium?.exportGeneration?.();
      if (generation !== undefined && generation !== startedGeneration + createdExports) return;
      owner.editor.enabled = true;
      owner.editor.playback.enabled = true;
    }
    return page;
  });
  patch("createFinishedPage", (original) => function mp4FinishedPage() {
    if (!handles(this.params)) return original.apply(this, arguments);
    const { format, filename } = fileOf(this.params);
    const page = this.export.createPage("Render complete", true, () => { this.renderCleanUp(); return true; });
    const controls = PZ.ui.controls.legacy;
    page.appendChild(controls.generateDescription({ content: "Your " + format + " is finished. Click below to download." }));
    const button = controls.generateButton({ title: isPngSequence(this.params) ? "Download your images (ZIP)" : isGif(this.params) ? "Download your GIF" : isAudio(this.params) ? "Download your audio" : "Download your video", clickfn() {} }, this);
    const manager = scope.ZoidiumDownloads;
    if (!manager) throw new Error("The download adapter is unavailable. Reload the editor and try again.");
    const artifact = manager.capture(PZ.downloadBlob, filename);
    manager.bind(button, artifact);
    page.appendChild(button);
    return page;
  });
}

module.exports = {
  activate: install,
  isInUse() { return activeJobs > 0 || Boolean(hasAlphaJob?.()); },
  inUseReason() { return "Finish or cancel the export before disabling MP4 Export."; },
};
