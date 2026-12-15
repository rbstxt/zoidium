"use strict";

const { frameCount, isMemoryError, projectFrame } = require("./export-math.js");
const { createGifEncoder, gifDelay, gifFrameStep } = require("./gif-encode.js");

const GIF = "gif";
// Finished frames move from the JavaScript heap to a Blob in parts of this size.
const PART_BYTES = 16 * 1024 * 1024;

function isGif(params) { return params?.format === GIF; }

function createGifJob(scope, exporter, hooks) {
  const onFrame = typeof hooks?.onFrame === "function" ? hooks.onFrame : null;
  let cancelled = false;
  const cancelledError = () => new DOMException("GIF export cancelled.", "AbortError");
  function check() {
    exporter.checkExportContext?.();
    if (cancelled) throw cancelledError();
  }
  return {
    cancel() {
      if (cancelled) return;
      cancelled = true;
      try { exporter.failExportFrame?.(cancelledError()); } catch (_error) { /* The export is ending anyway. */ }
    },
    async run() {
      const copy = scope.document.createElement("canvas");
      try {
        const params = exporter.params;
        const total = frameCount(params.length), step = gifFrameStep(params.rate);
        const count = Math.ceil(total / step);
        const canvas = exporter.renderer.domElement;
        const transparent = params.transparentBackground === true;
        copy.width = canvas.width; copy.height = canvas.height;
        const context = copy.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("The browser could not create a canvas for the GIF.");
        const encoder = createGifEncoder({ width: copy.width, height: copy.height, transparent });
        const parts = [];
        let held = [], heldBytes = 0;
        const collect = (chunks, force) => {
          for (const chunk of chunks) { held.push(chunk); heldBytes += chunk.length; }
          if (!force && heldBytes < PART_BYTES) return;
          parts.push(new Blob(held));
          held = []; heldBytes = 0;
        };
        exporter.totalFrames = count;
        exporter.framesRendered = 0;
        const projectRate = exporter.sequence.properties.rate.get();
        for (let index = 0; index < count; index++) {
          check();
          const frame = index * step;
          exporter.frame = projectFrame(frame, params.start, projectRate, params.rate);
          await exporter.renderVideoFrame();
          check();
          if (onFrame) {
            try { onFrame(canvas); } catch (_previewError) { /* Never interrupt the export. */ }
          }
          if (cancelled) throw cancelledError();
          if (transparent) context.clearRect(0, 0, copy.width, copy.height);
          context.drawImage(canvas, 0, 0);
          exporter.checkExportContext?.("before GIF encoding");
          encoder.addFrame(context.getImageData(0, 0, copy.width, copy.height).data,
            gifDelay(frame, Math.min(total, frame + step), params.rate));
          collect(encoder.take());
          exporter.__zoidiumPendingFrame = null;
          exporter.framesRendered = index + 1;
          // Encoding is synchronous. Let Cancel and the progress bar run.
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        check();
        collect(encoder.finish(), true);
        return new Blob(parts, { type: "image/gif" });
      } catch (error) {
        if (cancelled) throw cancelledError();
        try { exporter.failExportFrame?.(error); } catch (_cleanupError) { /* Preserve the export failure. */ }
        if (isMemoryError(error)) {
          throw new Error("The GIF ran out of memory. Reduce the output size, the frame rate or the length and try again.");
        }
        throw error;
      } finally {
        copy.width = copy.height = 0;
      }
    },
  };
}

module.exports = { GIF, isGif, createGifJob };
