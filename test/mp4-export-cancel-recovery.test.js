"use strict";

// Cancelling an MP4 export while a frame is still preparing must unwind the
// export: the exporter's guard is aborted, renderVideoFrame() rejects, the
// job's cleanup runs, and the editor is enabled again.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");

const params = { width: 64, height: 36, rate: 30, quality: 2, bitrateScale: 1, start: 0, length: 1 };
const profiles = Array.from({ length: 5 }, () => ({ bitrate: 1 }));

// A PZ export patched by the real video-frame-export core script, so the
// cancel path runs against the same guard, unload, and frame code as the app.
function patchedExport() {
  class Dispatcher {
    addEventListener(name, listener) { (this.listeners ||= {}); (this.listeners[name] ||= []).push(listener); }
    removeEventListener(name, listener) {
      const list = this.listeners?.[name] || [];
      if (list.includes(listener)) list.splice(list.indexOf(listener), 1);
    }
  }
  const onChanged = { watchers: [], watch(fn, now) { this.watchers.push(fn); if (now) fn(); }, unwatch(fn) {
    const index = this.watchers.indexOf(fn); if (index >= 0) this.watchers.splice(index, 1);
  } };
  let unloads = 0;
  class Native {
    constructor(sequence) {
      this.sequence = sequence;
      this.renderer = {
        context: { isContextLost: () => false },
        domElement: new EventTarget(),
        dispose() {},
        forceContextLoss() {},
      };
      this.compositor = { unload() { unloads += 1; } };
      sequence.properties.resolution.onChanged.watch(() => {}, true);
    }
  }
  const PZ = { schedule: class {}, export: Native };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/video-frame-export.js"), "utf8"), {
    PZ, setTimeout, clearTimeout, AbortController, THREE: { EventDispatcher: Dispatcher },
  });
  return { PZ, unloads: () => unloads };
}

function hangingSequence() {
  return {
    videoSchedules: [],
    properties: { resolution: { onChanged: { watchers: [], watch(fn) { this.watchers.push(fn); }, unwatch() {} } },
      rate: { get: () => 30 } },
    prepare() { return new Promise(() => {}); },
  };
}

function supports(predicate) {
  return { async isConfigSupported(config) { return { supported: predicate(config), config }; } };
}

function fakeBunny() {
  return {
    StreamTarget: class { constructor(stream) { this.stream = stream; } },
    Output: class {
      constructor(options) { this.target = options.target; this.state = "pending"; }
      addVideoTrack() {}
      addAudioTrack() {}
      async start() { this.state = "started"; }
      async finalize() { this.state = "finalized"; }
      async cancel() { this.state = "canceled"; }
    },
    Mp4OutputFormat: class {}, Quality: class {},
    CanvasSource: class { async add() {} },
    AudioSampleSource: class { async add() {} },
    AudioSample: { fromAudioBuffer() { return []; } },
    EncodedAudioPacketSource: class { async add() {} close() {} },
    EncodedPacket: { fromEncodedChunk(chunk) { return chunk; } },
  };
}

function recordingScope() {
  const canvas = { width: 64, height: 36, getContext() { return { fillRect() {}, drawImage() {} }; } };
  return {
    VideoEncoder: supports(() => true),
    navigator: {},
    document: { createElement() { return canvas; } },
    performance,
  };
}

function patchedExporter(PZ) {
  const exporter = new PZ.export(hangingSequence());
  Object.assign(exporter, {
    frame: 0, frameAdvance: 1, framesRendered: 0, totalFrames: 1, params,
    renderer: exporter.renderer,
  });
  return exporter;
}

test("cancelling while a frame prepares aborts the exporter and unwinds the job", async () => {
  const { PZ } = patchedExport();
  const { createJob } = require("../plugins/mp4-export/render.js");
  const exporter = patchedExporter(PZ);

  const job = createJob(recordingScope(), { av: { profiles } }, exporter, () => fakeBunny());
  const running = job.run();
  // Let the export reach the hanging frame preparation.
  for (let turn = 0; turn < 40; turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(exporter.__zoidiumExportDisposed, undefined, "the export is still running before cancel");

  job.cancel();
  await assert.rejects(running, (error) => error?.name === "AbortError",
    "the job unwinds with the cancel error instead of waiting for the frame");

  assert.equal(exporter.__zoidiumExportDisposed, true, "cancel unloaded the exporter");
  assert.equal(exporter.__zoidiumExportGuard.controller.signal.aborted, true, "the export guard is aborted");
  assert.equal(exporter.__zoidiumExportGuard.controller.signal.reason?.name, "AbortError",
    "a cancel keeps an AbortError reason, which preserves preview schedules");
});

test("a cancel that lands before the exporter exists still settles the job", async () => {
  const { PZ } = patchedExport();
  const { createJob } = require("../plugins/mp4-export/render.js");
  const exporter = patchedExporter(PZ);
  const job = createJob(recordingScope(), { av: { profiles } }, exporter, () => fakeBunny());
  job.cancel();
  job.cancel();
  await assert.rejects(job.run(), (error) => error?.name === "AbortError");
});

test("unloading twice after a cancel does not double-release the export", async () => {
  const { PZ, unloads } = patchedExport();
  const { createJob } = require("../plugins/mp4-export/render.js");
  const exporter = patchedExporter(PZ);
  const job = createJob(recordingScope(), { av: { profiles } }, exporter, () => fakeBunny());
  const running = job.run();
  for (let turn = 0; turn < 40; turn++) await new Promise((resolve) => setImmediate(resolve));
  job.cancel();
  await assert.rejects(running, (error) => error?.name === "AbortError");
  // The job's finally and the cancel both reach unload(); it stays idempotent.
  exporter.unload();
  exporter.unload();
  assert.equal(unloads(), 1, "the compositor is released exactly once");
});

// The progress page owns the editor lock. A cancelled render must return it,
// even when the job's own promise settles late or never.
function progressHarness() {
  const plugin = require("../plugins/mp4-export/mp4-export.js");
  const { PZ } = patchedExport();
  let generation = 0;
  const disposers = [];
  class Export {
    constructor(sequence) {
      generation += 1;
      this.sequence = sequence;
      this.framesRendered = 0;
      this.totalFrames = 1;
      this.unloaded = 0;
    }
    unload() { this.unloaded += 1; }
  }
  const control = () => ({ pz_update() {} });
  PZ.zoidium = { exportGeneration: () => generation };
  PZ.ui = {
    controls: { legacy: { generateDescription: control, generateProgressbar: control, generateValue: control } },
    export: { device: { prototype: { createOptionsPage() {}, createProgressPage() {}, createFinishedPage() {} } } },
  };
  const exporters = [];
  const job = {
    cancelled: false,
    cancel() { this.cancelled = true; },
    run() { return new Promise(() => {}); },
  };
  const modules = {
    "./render.js": { createJob: (_scope, _PZ, exporter) => { exporters.push(exporter); return job; } },
    "./audio-only.js": { ...require("../plugins/mp4-export/audio-only.js"), createAudioJob: () => job },
  };
  plugin.activate({
    PZ,
    apis: { modules: { createRequire: () => (file) => modules[file] || require("../plugins/mp4-export/" + file) } },
    lifecycle: { onDispose(fn) { disposers.push(fn); } },
    getAsset: () => "module.exports = {};",
  });
  let back;
  const owner = {
    params: { format: "mp4_h264" },
    editor: { enabled: true, playback: { enabled: true }, sequence: hangingSequence() },
    export: {
      createPage(_title, _hasBack, onBack) { back = onBack; return { appendChild: (item) => item }; },
      navigate() {},
    },
    createFinishedPage() {},
    renderCleanUp() {},
  };
  const start = () => PZ.ui.export.device.prototype.createProgressPage.call(owner);
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  return {
    PZ, plugin, owner, start, settled, exporters, job,
    cancel: () => back(),
    dispose: () => { for (const fn of disposers.splice(0).reverse()) fn(); },
  };
}

test("cancelling the progress page returns the editor and clears isInUse", async () => {
  const run = progressHarness();
  try {
    const page = run.start();
    assert.ok(page, "the progress page is created");
    await run.settled();
    assert.equal(run.owner.editor.enabled, false, "the editor is locked while rendering");
    assert.equal(run.plugin.isInUse(), true, "the plugin reports an active job");

    run.cancel();
    assert.equal(run.job.cancelled, true, "Back cancels the job");
    // The job's own promise never settles. The page must still release the
    // editor as soon as the cancel is handled.
    await run.settled();
    assert.equal(run.owner.editor.enabled, true, "a cancelled render enables the editor");
    assert.equal(run.owner.editor.playback.enabled, true, "a cancelled render enables playback");
  } finally {
    run.dispose();
  }
});

test("the plugin reports no job in use after every page is closed", async () => {
  const run = progressHarness();
  try {
    run.start();
    await run.settled();
    run.cancel();
    await run.settled();
    assert.equal(run.plugin.isInUse(), false, "isInUse is false once the cancel settled");
  } finally {
    run.dispose();
  }
});
