"use strict";

const { chooseCodecs, frameCount, frameTiming, isMemoryError, projectFrame, SAMPLE_RATE } = require("./export-math.js");
const { createStorage } = require("./stream-target.js");
const { createAudioMixer, hasAudio, planAudio } = require("./audio-mix.js");
const { createAudioEncoding } = require("./audio-encode.js");
const { createVideoSource } = require("./video-source.js");
const { createPacketTagger } = require("./avc-vui.js");
const { cancelOutputSafely, settleWithin } = require("./cancel-settle.js");

function cancelledError() {
  return new DOMException("MP4 export cancelled.", "AbortError");
}

function createJob(scope, PZ, exporter, loadBunny, hooks) {
  let cancelled = false;
  let output = null;
  let cancellation = null;
  let videoStats = null;
  const onFrame = hooks && typeof hooks.onFrame === "function" ? hooks.onFrame : null;
  const controller = new AbortController();
  function check() {
    exporter.checkExportContext?.();
    if (cancelled) throw new DOMException("MP4 export cancelled.", "AbortError");
  }
  return {
    // Encoded video only, without audio and container data.
    get videoStats() { return videoStats; },
    cancel() {
      if (cancelled) return;
      cancelled = true;
      controller.abort();
      // The export guard owns the frame that is being prepared. Abort it here
      // so renderVideoFrame() stops waiting; the job's finally block stays the
      // single place that unloads the exporter.
      try { exporter.failExportFrame?.(cancelledError()); } catch (_error) { /* The export is ending anyway. */ }
      if (output && output.state !== "finalized") cancellation ||= cancelOutputSafely(output);
    },
    async run() {
      let storage = null, mixer = null, audio = null, video = null;
      try {
        const params = exporter.params;
        const count = frameCount(params.length);
        // Existing projects can hold audio clips for video-only files. Probe
        // the containers once, so those clips are skipped instead of failing
        // the export, and a project with only such clips exports no audio
        // track, exactly like a project without audio. A project without any
        // audio clip keeps its exact capability-probe timing.
        const probeAudioTrack = scope.ZoidiumVideoSeekPolicy?.probeAudioTrack;
        const audioPlan = hasAudio(exporter.sequence)
          ? await planAudio(exporter.sequence, probeAudioTrack)
          : { present: false, silent: new Set() };
        check();
        const codecs = await chooseCodecs(scope, params, PZ.av.profiles, audioPlan.present);
        check();
        const bunny = loadBunny();
        storage = await createStorage(scope, bunny, {
          signal: controller.signal,
        });
        check();
        output = new bunny.Output({
          // Metadata at the end keeps memory bounded and gives the audio edit
          // list a known duration, including priming and final packet trimming.
          format: new bunny.Mp4OutputFormat({ fastStart: false }),
          target: storage.target,
        });
        const canvas = exporter.renderer.domElement;
        const tagger = createPacketTagger((message) => console.warn(message));
        videoStats = { bytes: 0, seconds: count / params.rate, target: codecs.video.bitrate };
        video = createVideoSource(scope, bunny, {
          canvas,
          codec: codecs.video.codec,
          width: codecs.video.width,
          height: codecs.video.height,
          bitrate: codecs.video.bitrate,
          onEncodedPacket(packet, meta) {
            tagger.handle(packet, meta);
            videoStats.bytes += packet?.byteLength || 0;
          },
          // A lost context must be caught after the last draw and before the
          // encoder accepts the frame.
          beforeSubmit: () => exporter.checkExportContext?.("before encoder submission"),
        });
        output.addVideoTrack(video.source, { frameRate: params.rate });
        if (codecs.audio) {
          audio = await createAudioEncoding(scope, bunny, codecs.audio, count / params.rate, controller.signal);
          output.addAudioTrack(audio.source);
          mixer = createAudioMixer(scope, exporter, check, controller.signal,
            { silent: audioPlan.silent, probeAudioTrack });
        }
        await output.start();
        check();
        const totalSamples = Math.floor(count / params.rate * SAMPLE_RATE);
        let audioOffset = 0;
        const now = () => (scope.performance && typeof scope.performance.now === "function"
          ? scope.performance.now() : Date.now());
        let lastYieldAt = now();
        exporter.totalFrames = count;
        for (let index = 0; index < count; index++) {
          check();
          // Both tracks advance together so the muxer holds only a fragment.
          if (audio && audioOffset < totalSamples && (index + 1) / params.rate > audioOffset / SAMPLE_RATE) {
            const size = Math.min(SAMPLE_RATE, totalSamples - audioOffset);
            const buffer = await mixer.render(audioOffset, size);
            await audio.add(buffer, audioOffset);
            audioOffset += size;
            exporter.samplesRendered = audioOffset;
          }
          check();
          exporter.frame = projectFrame(index, params.start, exporter.sequence.properties.rate.get(), params.rate);
          await exporter.renderVideoFrame();
          check();
          // Copy the finished frame before the encoder consumes it. The
          // preview only reads the canvas the export already rendered.
          if (onFrame) {
            try { onFrame(canvas); } catch (_previewError) { /* Never interrupt the export. */ }
          }
          const timing = frameTiming(index, params.rate);
          await video.add(timing.timestamp / 1000000, timing.duration / 1000000, canvas);
          exporter.__zoidiumPendingFrame = null;
          // Yield periodically so the native Cancel/back button stays
          // responsive without paying per-frame timer clamping overhead.
          if (now() - lastYieldAt >= 16) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            lastYieldAt = now();
          }
        }
        check();
        await video.flush?.();
        check();
        await audio?.finish();
        await output.finalize();
        check();
        return await storage.finish();
      } catch (error) {
        const failure = cancelled ? cancelledError() : error;
        try { exporter.failExportFrame?.(failure); } catch (_cleanupError) { /* Preserve the export failure. */ }
        if (cancelled) throw failure;
        if (isMemoryError(error)) {
          throw new Error("MP4 ran out of memory or temporary storage. Reduce the output size or close other projects and try again.");
        }
        throw error;
      } finally {
        // A cancel or a stalled muxer must not hold the caller: cleanup runs,
        // but a step that never answers stops blocking after a bounded wait.
        if (output && output.state !== "finalized") {
          cancellation ||= cancelOutputSafely(output);
          await cancellation;
        }
        // Cleanup failures must never replace the export result: a file that
        // was written stays a success even when a dispose step later fails.
        // Every step still runs, and each failure is reported once.
        const cleanups = [
          ["audio", () => audio?.dispose()],
          ["mixer", () => mixer?.dispose()],
          ["video", () => video?.dispose()],
          ["storage", () => storage?.dispose()],
        ];
        for (const [name, dispose] of cleanups) {
          try {
            await settleWithin(dispose());
          } catch (cleanupError) {
            console.warn("[Zoidium] MP4 export cleanup failed (" + name + "): " +
              (cleanupError && cleanupError.message ? cleanupError.message : String(cleanupError)));
          }
        }
      }
    },
  };
}

module.exports = { createJob };
