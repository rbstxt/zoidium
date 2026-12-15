// Zoidium Core — temporal math (split from temporal-render.js).
// Pure frame helpers shared by temporal effects. Loads first of the
// temporal core scripts; later scripts read these exports from the shared
// registry (browser classic scripts) or through require (Node tests).
(function temporalMathPart(global) {
  "use strict";

  var registry = global.__zoidiumTemporalParts || (global.__zoidiumTemporalParts = {});

  const EPSILON = 1e-9;
  const PATCH_MARKER = "__zoidiumTemporalRenderPatch";
  const LAYER_UPDATE_MARKER = "__zoidiumTemporalLayerUpdatePatch";
  const EFFECT_UPDATE_MARKER = "__zoidiumTemporalEffectUpdatePatch";
  const SCHEDULE_PREPARE_MARKER = "__zoidiumTemporalSchedulePreparePatch";
  const PLAYBACK_SCHEDULE_MARKER = "__zoidiumTemporalPlaybackSchedulePatch";
  const VIEWPORT_RENDER_MARKER = "__zoidiumTemporalViewportRenderPatch";
  const EXPORT_FRAME_MARKER = "__zoidiumTemporalExportFramePatch";
  const MAX_FRAME_SAMPLES = 16;
  const MAX_FRAME_SAMPLER_DEPTH = 8;
  // Explicit per-tap frame lists (Time Displacement slices, CC Wide Time
  // forward/backward steps) may need more taps than the evenly spaced Echo
  // plan; they stay bounded by their own cap and reuse the same pooled
  // scratch targets.
  const MAX_EXPLICIT_FRAME_SAMPLES = 64;

  function temporalMode(effect) {
    return effect?.zoidiumTemporalMode === "legacy" ? "legacy" : "current";
  }

  function finiteNumber(value, fallback) {
    return Number.isFinite(Number(value)) ? Number(value) : fallback;
  }

  // Canonical frame helpers shared by temporal effects (A10). Older local
  // names below stay as aliases so existing callers keep working.
  // `head` is the number of frames that a cut removed before the clip start and
  // that stay readable (see getClipRange in temporal-layers.js).
  function clampFrame(frame, clipLength, extrapolate, head) {
    const value = finiteNumber(frame, 0);
    if (extrapolate) return value;
    const clamped = Math.max(0 - (head || 0), value);
    if (!(clipLength > 0)) return clamped;
    return Math.min(clamped, Math.max(0, clipLength - EPSILON));
  }

  function clampLocalFrame(frame, clipLength, extrapolate, head) {
    return clampFrame(frame, clipLength, extrapolate, head);
  }

  // The media clamp stops EPSILON before the out point so that schedule lookups
  // stay inside the clip. Media time at that clock rounds up to the first frame
  // after the clip, which a trimmed source can show. Hold the clip's last frame.
  function holdLastMediaFrame(frame, clipLength) {
    const length = finiteNumber(clipLength, 0);
    return length > 0 && frame > 0 && Math.abs(length - frame) <= 2 * EPSILON
      ? Math.max(0, Math.ceil(length) - 1) : frame;
  }

  // `clockOffset` is the number of frames cut from the start of the clip. The
  // steps stay where they were before the cut.
  function quantizeFrame(localFrame, projectRate, targetRate, extrapolate, clockOffset, head) {
    const rate = finiteNumber(projectRate, 30);
    const fps = finiteNumber(targetRate, 0);
    const input = clampFrame(localFrame, 0, extrapolate, head);
    if (!(rate > 0) || !(fps > 0)) return input;

    const offset = finiteNumber(clockOffset, 0);
    const seconds = (input + offset) / rate;
    const quantizedSeconds = Math.floor(seconds * fps + EPSILON) / fps;
    return quantizedSeconds * rate - offset;
  }

  function quantizeLocalFrame(localFrame, projectRate, targetRate, extrapolate, clockOffset, head) {
    return quantizeFrame(localFrame, projectRate, targetRate, extrapolate, clockOffset, head);
  }

  function offsetFrame(frame, offsetFrames) {
    return finiteNumber(frame, 0) + finiteNumber(offsetFrames, 0);
  }

  function readFpsProp(property, frame, fallback) {
    let value;
    try {
      value = Number(property && property.get ? property.get(frame) : NaN);
    } catch (_error) {
      // An unreadable rate property keeps the caller's fallback.
      return fallback;
    }
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }

  function applyTemporalOperators(localFrame, projectRate, operators, clipLength, extrapolate, head) {
    let result = clampLocalFrame(localFrame, clipLength, extrapolate, head);
    for (const operator of operators || []) {
      if (!operator || operator.enabled === false) continue;
      if (operator.kind === "time-offset") {
        result += finiteNumber(operator.offsetFrames, 0);
      } else if (operator.kind === "posterize-time") {
        result = quantizeLocalFrame(result, projectRate, operator.fps, extrapolate, operator.clockOffset, head);
      } else if (operator.kind === "time-remap") {
        // The operator owns its mapping (speed integral or keyed source time)
        // and stays pure: the same input frame always gives the same output.
        // `anchor` is the frame offset of the clock this operator is applied
        // to (0 for clip-local frames, the clip start for project frames).
        if (typeof operator.map === "function") {
          result = finiteNumber(operator.map(result, finiteNumber(operator.anchor, 0)), result);
        }
      }
      result = clampLocalFrame(result, clipLength, extrapolate, head);
    }
    return result;
  }

  // A sampler's clock already includes the prefix's translations. Rebase
  // those translations before replaying its ordered quantizers on a tap.
  // An offset-only prefix therefore leaves its taps unchanged. A time-remap
  // operator is not a translation or an idempotent quantizer: the sampler's
  // control frame is already its output, so replaying it would warp the tap a
  // second time. Only offsets and quantizers are replayed.
  function mapFrameSamplerInputFrame(frame, projectRate, operators, clipLength, extrapolate, head) {
    const active = (operators || []).filter(operator => operator && operator.enabled !== false);
    if (!active.some(operator => operator.kind === "posterize-time")) return frame;
    const replay = active.filter(operator => operator.kind !== "time-remap");
    const translation = replay.reduce((offset, operator) => offset +
      (operator.kind === "time-offset" ? finiteNumber(operator.offsetFrames, 0) : 0), 0);
    return applyTemporalOperators(frame - translation, projectRate, replay, clipLength, extrapolate, head);
  }

  function clampUnit(value, fallback) {
    return Math.min(1, Math.max(0, finiteNumber(value, fallback)));
  }

  function planFrameSamples(
    outputFrame,
    count,
    offsetFrames,
    startOpacity,
    decay,
    minimumFrame,
    maximumFrame,
  ) {
    const total = Math.min(
      MAX_FRAME_SAMPLES,
      Math.max(0, Math.round(finiteNumber(count, 0))),
    );
    const output = finiteNumber(outputFrame, 0);
    const offset = finiteNumber(offsetFrames, 0);
    const opacity = clampUnit(startOpacity, 1);
    const attenuation = clampUnit(decay, 1);
    const minimum = finiteNumber(minimumFrame, Number.NEGATIVE_INFINITY);
    const maximum = finiteNumber(maximumFrame, Number.POSITIVE_INFINITY);
    const lower = Math.min(minimum, maximum);
    const upper = Math.max(minimum, maximum);
    const samples = [];

    for (let index = 1; index <= total; index += 1) {
      const frame = Math.min(upper, Math.max(lower, output + offset * index));
      samples.push({
        frame,
        index,
        opacity: opacity * Math.pow(attenuation, index - 1),
      });
    }
    return samples;
  }

  // buildFrameSamplePlan keeps its historic name; planFrameSamples is the
  // canonical alias other effects should use.
  function buildFrameSamplePlan(
    outputFrame,
    count,
    offsetFrames,
    startOpacity,
    decay,
    minimumFrame,
    maximumFrame,
  ) {
    return planFrameSamples(
      outputFrame,
      count,
      offsetFrames,
      startOpacity,
      decay,
      minimumFrame,
      maximumFrame,
    );
  }

  // Explicit per-tap plan for samplers whose tap times are not evenly spaced
  // (Time Displacement slices, CC Wide Time forward/backward steps).
  // `offsets` are frame offsets relative to `outputFrame`; each tap is
  // clamped to [minimumFrame, maximumFrame] like the Echo plan (frames before
  // the clip start and after its end freeze on the edge frame) and the tap
  // count is capped at MAX_EXPLICIT_FRAME_SAMPLES. Every tap keeps full
  // opacity; the effect owns its own combination weights. Pure and
  // deterministic: same inputs always produce the same plan.
  function planExplicitFrameSamples(outputFrame, offsets, minimumFrame, maximumFrame) {
    const output = finiteNumber(outputFrame, 0);
    const minimum = finiteNumber(minimumFrame, Number.NEGATIVE_INFINITY);
    const maximum = finiteNumber(maximumFrame, Number.POSITIVE_INFINITY);
    const lower = Math.min(minimum, maximum);
    const upper = Math.max(minimum, maximum);
    const list = Array.isArray(offsets) ? offsets : [];
    const total = Math.min(MAX_EXPLICIT_FRAME_SAMPLES, list.length);
    const samples = [];
    for (let index = 0; index < total; index += 1) {
      const frame = Math.min(upper, Math.max(lower, output + finiteNumber(list[index], 0)));
      samples.push({ frame, index, opacity: 1 });
    }
    return samples;
  }

  function mapTemporalFrameWithScopes(
    localFrame,
    projectRate,
    operators,
    scopeOperators,
    clipLength,
    clipStart,
    extrapolate,
    head,
  ) {
    const start = finiteNumber(clipStart, 0);
    const sourceLocalFrame = applyTemporalOperators(
      localFrame,
      projectRate,
      operators,
      clipLength,
      extrapolate,
      head,
    );
    const sourceProjectFrame = applyTemporalOperators(
      start + sourceLocalFrame,
      projectRate,
      scopeOperators,
      undefined,
      extrapolate,
    );
    return clampLocalFrame(sourceProjectFrame - start, clipLength, extrapolate, head);
  }

  registry.math = {
    temporalMode,
    EPSILON: EPSILON,
    PATCH_MARKER: PATCH_MARKER,
    LAYER_UPDATE_MARKER: LAYER_UPDATE_MARKER,
    EFFECT_UPDATE_MARKER: EFFECT_UPDATE_MARKER,
    SCHEDULE_PREPARE_MARKER: SCHEDULE_PREPARE_MARKER,
    PLAYBACK_SCHEDULE_MARKER: PLAYBACK_SCHEDULE_MARKER,
    VIEWPORT_RENDER_MARKER: VIEWPORT_RENDER_MARKER,
    EXPORT_FRAME_MARKER: EXPORT_FRAME_MARKER,
    MAX_FRAME_SAMPLES: MAX_FRAME_SAMPLES,
    MAX_EXPLICIT_FRAME_SAMPLES: MAX_EXPLICIT_FRAME_SAMPLES,
    MAX_FRAME_SAMPLER_DEPTH: MAX_FRAME_SAMPLER_DEPTH,
    finiteNumber: finiteNumber,
    clampFrame: clampFrame,
    clampLocalFrame: clampLocalFrame,
    holdLastMediaFrame: holdLastMediaFrame,
    quantizeFrame: quantizeFrame,
    quantizeLocalFrame: quantizeLocalFrame,
    offsetFrame: offsetFrame,
    readFpsProp: readFpsProp,
    applyTemporalOperators: applyTemporalOperators,
    mapFrameSamplerInputFrame: mapFrameSamplerInputFrame,
    clampUnit: clampUnit,
    planFrameSamples: planFrameSamples,
    planExplicitFrameSamples: planExplicitFrameSamples,
    buildFrameSamplePlan: buildFrameSamplePlan,
    mapTemporalFrameWithScopes: mapTemporalFrameWithScopes,
  };
  if (typeof module === "object" && module.exports) module.exports = registry.math;
})(typeof globalThis !== "undefined" ? globalThis : this);

