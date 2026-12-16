"use strict";

const { frameCount, isMemoryError, projectFrame } = require("./export-math.js");

const PNG_SEQUENCE = "png_sequence";
// The ZIP writer has no ZIP64 support. Stop while the frames still fit, not
// after the whole project was rendered.
const ZIP_LIMIT = 0xffffffff - 64 * 1024 * 1024;

function isPngSequence(params) { return params?.format === PNG_SEQUENCE; }

// Numbers start at 1 and have one width, so every program sorts them alike.
function frameName(index, total) {
  return "frame_" + String(index + 1).padStart(Math.max(4, String(total).length), "0") + ".png";
}

function createPngSequenceJob(scope, exporter, hooks) {
  const onFrame = typeof hooks?.onFrame === "function" ? hooks.onFrame : null;
  let cancelled = false;
  const cancelledError = () => new DOMException("PNG sequence export cancelled.", "AbortError");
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
      const entries = [];
      try {
        const zip = scope.ZoidiumAssetRegistryParts?.zip;
        if (!zip) throw new Error("The ZIP writer is unavailable. Reload the editor and try again.");
        const { params, renderer, sequence } = exporter;
        const total = frameCount(params.length);
        const canvas = renderer.domElement;
        const projectRate = sequence.properties.rate.get();
        let bytes = 0;
        exporter.totalFrames = total;
        exporter.framesRendered = 0;
        for (let index = 0; index < total; index++) {
          check();
          exporter.frame = projectFrame(index, params.start, projectRate, params.rate);
          await exporter.renderVideoFrame();
          check();
          if (onFrame) {
            try { onFrame(canvas); } catch (_previewError) { /* Never interrupt the export. */ }
          }
          // toBlob reads the premultiplied canvas and writes straight alpha.
          const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
          check();
          if (blob?.type !== "image/png" || !blob.size) throw new Error("The browser could not encode frame " + (index + 1) + " as PNG.");
          bytes += blob.size;
          if (bytes > ZIP_LIMIT) {
            throw new Error("The images are larger than 4 GB at frame " + (index + 1) + " of " + total +
              ". Reduce the output size, or export a shorter part.");
          }
          entries.push({ path: frameName(index, total), blob });
          exporter.__zoidiumPendingFrame = null;
          exporter.framesRendered = index + 1;
          // Let Cancel and the progress bar run.
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        const archive = await zip.create(entries);
        check();
        return archive;
      } catch (error) {
        if (cancelled) throw cancelledError();
        try { exporter.failExportFrame?.(error); } catch (_cleanupError) { /* Preserve the export failure. */ }
        if (isMemoryError(error)) {
          throw new Error("The PNG sequence ran out of memory. Reduce the output size or the length and try again.");
        }
        throw error;
      } finally {
        entries.length = 0;
      }
    },
  };
}

module.exports = { PNG_SEQUENCE, isPngSequence, frameName, createPngSequenceJob };
