// Zoidium Core — feedback history. Gives an effect its own output at the frame
// before. Loads after temporal-sampler.js.
//
// The output at a frame is a pure function of the project: an earlier output is
// always drawn from the first frame of the clip up to the requested one, and the
// cached outputs below only shorten that run. They are keyed by the complete
// input, so a seek, an edit and sequential playback give the same pixels.
(function temporalFeedbackPart(global) {
  "use strict";

  const registry = global.__zoidiumTemporalParts || (global.__zoidiumTemporalParts = {});
  if (typeof module === "object" && module.exports) {
    require("./temporal-math.js");
    require("./temporal-layers.js");
    require("./temporal-sampler.js");
  }
  // RGBA8 outputs of one effect: the newest ones for playback, the others as
  // checkpoints for seeks. Two outputs are the minimum, one to read and one to write.
  const HISTORY_BYTES = 128 * 1024 * 1024, MAX_OUTPUTS = 12, RECENT_OUTPUTS = 4;
  const FIRST_INTERVAL = 8;
  const SLICE_MS = 12, PLAYBACK_MS = 250, KEY_CHECK_MS = 250;
  const runtimes = new Set();

  function now() { return global.performance?.now?.() ?? Date.now(); }
  // Lets input events and playback run. A message is not throttled in a
  // background tab, where a timer would stall a long export.
  function nextTask() {
    return new Promise(resolve => {
      if (typeof global.MessageChannel !== "function") { global.setTimeout(resolve, 0); return; }
      const channel = new global.MessageChannel();
      channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
      channel.port2.postMessage(0);
    });
  }

  function dispose(history) {
    history.disposed = true;
    reset(history, null);
    for (const target of history.free.splice(0)) target.dispose?.();
    history.empty?.dispose?.();
    history.empty = null;
  }
  // Forget every output but keep the targets, so that dragging a property does
  // not allocate GPU memory again on each change.
  function reset(history, key) {
    history.epoch += 1;
    for (const output of history.outputs.values()) history.free.push(output.target);
    history.outputs.clear();
    history.interval = FIRST_INTERVAL;
    history.prepared = null;
    history.key = key;
  }
  function clear(runtime) {
    if (!runtime.feedback) return;
    for (const scopes of runtime.feedback.values()) for (const history of scopes.values()) dispose(history);
    runtime.feedback = null;
    runtime.feedbackCanvas?.removeEventListener?.("webglcontextrestored", runtime.feedbackRestored);
    runtime.feedbackCanvas = runtime.feedbackRestored = null;
    runtimes.delete(runtime);
  }
  function release(effect) {
    for (const runtime of Array.from(runtimes)) {
      const scopes = runtime.feedback.get(effect);
      if (!scopes) continue;
      for (const history of scopes.values()) dispose(history);
      runtime.feedback.delete(effect);
      if (!runtime.feedback.size) clear(runtime);
    }
  }
  // A font or an image that finishes loading changes pixels but not the saved
  // project, so the input key cannot see it.
  if (typeof document !== "undefined") document.addEventListener?.("zoidium:asset-reloaded", () => {
    for (const runtime of runtimes) {
      for (const scopes of runtime.feedback.values()) for (const history of scopes.values()) reset(history, null);
    }
  });

  function historyFor(runtime, root, effect, scope, key) {
    if (!runtime.feedback) {
      runtime.feedback = new Map();
      runtimes.add(runtime);
      // A restored context has empty textures.
      runtime.feedbackCanvas = root.renderer.domElement;
      runtime.feedbackRestored = () => clear(runtime);
      runtime.feedbackCanvas?.addEventListener?.("webglcontextrestored", runtime.feedbackRestored);
    }
    let scopes = runtime.feedback.get(effect);
    if (!scopes) runtime.feedback.set(effect, scopes = new Map());
    const id = scope?.effect ? registry.layers.frameSamplerIdentity(scope.effect) : 0;
    const { width, height } = root.readBuffer;
    let history = scopes.get(id);
    if (history && (history.width !== width || history.height !== height)) { dispose(history); history = null; }
    if (!history) {
      history = { runtime, width, height, outputs: new Map(), free: [], epoch: 0, key: null, clock: 0 };
      reset(history, key);
      scopes.set(id, history);
    } else if (history.key !== key) reset(history, key);
    return history;
  }

  function inputKey(sequence, root, stage, scope, request) {
    const { layers } = registry, own = JSON.stringify(stage.effect);
    // The input key leaves out this effect. Its own expressions, paths and
    // controls can read any layer, and then the whole project is the input.
    const input = request.feedback.readsProject || !layers.frameSamplerSerializedContentIsLocal(own)
      ? layers.frameSamplerInputKey(sequence, root) : layers.frameSamplerInputKey(sequence, root, stage, scope, true);
    return input + "\n" + own;
  }

  function outputAt(history, frame) {
    const output = history.outputs.get(frame);
    if (!output) return null;
    output.used = ++history.clock;
    history.runtime.exportPins?.add(output.target);
    return output.target;
  }
  function isCheckpoint(history, frame) { return frame !== 0 && frame % history.interval === 0; }
  function writableTarget(history, keep) {
    const free = history.free.pop();
    if (free) return free;
    const { outputs, width, height } = history;
    const limit = Math.max(2, Math.min(MAX_OUTPUTS, Math.floor(HISTORY_BYTES / (width * height * 4))));
    // Export pins the outputs that its prepared shutter samples still read.
    const unused = Array.from(outputs).filter(([, output]) => output.target !== keep &&
      !history.runtime.exportPins?.has(output.target));
    if (outputs.size < limit || !unused.length) {
      return ZoidiumPluginApis.gl.createRenderTarget(THREE, width, height, {
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat,
        depthBuffer: false, stencilBuffer: false,
      });
    }
    const checkpoints = Math.max(0, limit - RECENT_OUTPUTS);
    while (checkpoints && Array.from(outputs.keys()).filter(frame => isCheckpoint(history, frame)).length > checkpoints) {
      history.interval *= 2;
    }
    const recent = checkpoints ? unused.filter(([frame]) => !isCheckpoint(history, frame)) : unused;
    const [frame, output] = (recent.length ? recent : unused).reduce((a, b) => b[1].used < a[1].used ? b : a);
    outputs.delete(frame);
    return output.target;
  }
  function keepOutput(history, frame, target) { history.outputs.set(frame, { target, used: ++history.clock }); }

  // The outputs that a frame needs: every whole frame before it, from the first
  // readable frame of the clip or from the last frame where the effect was off.
  function frameRange(stage, request, controlFrame, lead = 0) {
    const last = Math.ceil(controlFrame + lead - registry.math.EPSILON) - 1;
    const clipStart = 0 - registry.layers.getClipRange(stage.clip).head;
    let first = null;
    return {
      last,
      get first() {
        if (first !== null) return first;
        first = Math.ceil(clipStart);
        const { isEnabled } = request.feedback;
        for (let frame = last; isEnabled && frame >= first; frame -= 1) if (!isEnabled(frame)) first = frame + 1;
        return first;
      },
    };
  }
  // The next frame to draw and the output it reads, or null when all are there.
  function nextStep(history, range) {
    if (history.outputs.has(range.last)) return null;
    let frame = range.first - 1;
    if (frame >= range.last) return null;
    for (const key of history.outputs.keys()) if (key <= range.last && key > frame) frame = key;
    return { frame: frame + 1, previous: frame >= range.first ? outputAt(history, frame) : null };
  }

  // The sampler captures the input of an effect. One position further, the same
  // capture is the output of this effect.
  function outputStage(stage) { return Object.assign({}, stage, { effectIndex: stage.effectIndex + 1 }); }

  function drawStep(state, root, output, step, history, restoreFrame, depth, media, context) {
    const { runtime } = history, start = registry.math.finiteNumber(output.clip.start, 0);
    const target = writableTarget(history, step.previous), outer = runtime.feedbackStep;
    runtime.feedbackStep = { effect: output.effect, texture: step.previous?.texture || null, history };
    let drawn = false;
    try {
      drawn = registry.sampler.captureFrameSamplerInput(state, root, runtime, output,
        start + step.frame, restoreFrame, depth, target, media, context, true);
    } finally {
      runtime.feedbackStep = outer;
      if (drawn) keepOutput(history, step.frame, target);
      else history.free.push(target);
    }
    return drawn;
  }

  // Frames after the current one that the host's shutter loop will draw.
  function shutterLead(sequence, frame) {
    const { finiteNumber } = registry.math, properties = sequence.properties;
    if (!Number(properties.motionBlur?.get?.())) return 0;
    const shutter = finiteNumber(properties.motionBlurShutter?.get?.(frame), 0) *
      finiteNumber(properties.motionBlurSensitivity?.get?.(frame), 100) * 0.01;
    return Math.min(RECENT_OUTPUTS, Math.max(0, shutter));
  }

  async function prepare(state, effect, localFrame, context) {
    // The outputs before this one are already there while one of them is drawn.
    if (context?.feedbackEffect === effect) return;
    const { math, layers, sampler, capture } = registry;
    let layer = null;
    try { layer = effect.tryGetParentOfType?.(PZ.layer) || null; } catch (_error) { /* A detached effect has no history. */ }
    const clip = layers.getClipForLayer(layer), sequence = layers.getSequenceForLayer(layer);
    if (!layer || !clip || !sequence) return;
    const start = math.finiteNumber(clip.start, 0), projectFrame = start + math.finiteNumber(localFrame, 0);
    const stage = layers.findFrameSamplerStage(sequence, effect, projectFrame);
    if (!stage) return;
    const parent = state.contexts[state.contexts.length - 1];
    const singleEvaluation = context?.singleEvaluation ?? layers.usesSingleEvaluation(sequence);
    if (singleEvaluation && !context?.singleEvaluation) layers.installSingleEvaluation(state, sequence);
    context = Object.assign({}, context, { singleEvaluation });
    context.exportPolicy ||= parent?.exportPolicy;
    context.resourcePolicy ||= parent?.resourcePolicy;
    const { exportPolicy } = context;
    const depth = math.finiteNumber(context.frameSamplerDepth ?? parent?.frameSamplerDepth, 0) + 1;
    if (depth > math.MAX_FRAME_SAMPLER_DEPTH) {
      if (exportPolicy) throw capture.sampleError(stage, projectFrame, "Maximum sampler nesting depth exceeded");
      return;
    }
    const scope = context.frameSamplerScope || parent?.frameSamplerScope;
    const controlFrame = sampler.getFrameSamplerControlFrame(stage, localFrame, scope);
    const request = effect._zoidiumFrameSampler.getRequest(effect, controlFrame);
    if (!request?.enabled || !request.feedback) return;
    const requestedRoot = context.frameSamplerRoot || context.compositor;
    const roots = requestedRoot ? [requestedRoot] : Array.from(state.compositorsBySequence.get(sequence) || []);
    const range = frameRange(stage, request, controlFrame, shutterLead(sequence, projectFrame));
    const signals = global.ZoidiumEditSignals, began = now();
    // The viewport that waits for this frame. Nested runs always finish, because
    // the sampler around them needs their result.
    const preview = depth === 1 ? context.feedback : null;
    for (const root of roots) {
      if (!root?.renderer || root._sequence !== sequence || !(root.readBuffer?.width > 0) || !(root.readBuffer?.height > 0)) continue;
      const runtime = sampler.getFrameSamplerRuntime(state, root);
      const key = inputKey(sequence, root, stage, scope, request);
      const history = historyFor(runtime, root, effect, scope, key);
      const changedLayers = new Set(), output = outputStage(stage);
      let slice = began, checked = began, epoch = signals?.epoch, stepped = false;
      const keyIsCurrent = () => {
        checked = now(); epoch = signals?.epoch;
        return effect.parent !== null && key === inputKey(sequence, root, stage, scope, request);
      };
      const changed = () => {
        if (history.key === key) reset(history, null);
        if (preview) preview.aborted = true;
        if (exportPolicy) throw new Error("Sample input changed during export preparation");
      };
      try {
        for (let step; (step = nextStep(history, range));) {
          capture.checkPolicy(context);
          if (now() - slice > SLICE_MS) {
            await nextTask();
            slice = now();
            capture.checkPolicy(context);
            if (preview && !preview.isCurrent()) { preview.aborted = true; return; }
            if (preview?.playing() && slice - began > PLAYBACK_MS && step.frame < controlFrame) {
              // Show the newest finished frame instead of holding the display.
              preview.aborted = true;
              preview.lag = step.frame - controlFrame;
              return;
            }
            if (runtime.disposed || (signals?.epoch !== epoch || slice - checked > KEY_CHECK_MS) && !keyIsCurrent()) return changed();
          }
          const sourceFrame = start + step.frame;
          if (exportPolicy) exportPolicy.requestedSampleFrame = sourceFrame;
          const inputFrame = sampler.getFrameSamplerInputFrame(output, sourceFrame), before = history.epoch;
          const stepContext = Object.assign({}, context, {
            feedbackEffect: effect, frameSamplerRoot: root, frameSamplerDepth: depth,
            frameSamplerDecode: request.decodeMedia || context.frameSamplerDecode,
            frameSamplerScope: sampler.ownsFrameSamplerScope(output, sourceFrame) ? output : scope,
            frameSamplerChangedLayers: changedLayers,
          });
          stepped = true;
          stepContext.frameSamplerPreparedLayers =
            await sampler.prepareInputEffects(sequence, output, inputFrame, stepContext, state);
          capture.checkPolicy(context);
          const media = await sampler.prepareLowerSchedules(sequence, output, inputFrame, stepContext, runtime, false, state);
          capture.checkPolicy(context);
          if (runtime.disposed || history.disposed) return changed();
          // A resize, a finished asset or another run can drop outputs while
          // this one waits. Start again from what is left.
          if (history.epoch !== before || (step.previous && history.outputs.get(step.frame - 1)?.target !== step.previous)) {
            if (history.key !== key && keyIsCurrent()) reset(history, key);
            if (history.key !== key) return changed();
            continue;
          }
          if (!drawStep(state, root, output, step, history, projectFrame, depth, media, stepContext)) return;
        }
        if (stepped && !keyIsCurrent()) return changed();
        outputAt(history, range.last);
        history.prepared = controlFrame;
      } catch (error) {
        if (exportPolicy) throw capture.sampleError(stage, exportPolicy.requestedSampleFrame ?? projectFrame, error);
        throw error;
      } finally {
        if (stepped && !exportPolicy?.signal?.aborted && effect.parent !== null) {
          const current = new Set([stage.layer]), tracks = sequence.videoTracks || [];
          for (const track of tracks.slice(0, stage.trackIndex)) current.add(track?.getCurrentClip?.(projectFrame)?.object);
          for (const changedLayer of changedLayers) {
            if (!current.has(changedLayer)) sampler.restoreLayerAtContextFrame(changedLayer, projectFrame, state, exportPolicy);
          }
          await sampler.prepareInputEffects(sequence, stage, projectFrame, context, state, true);
        }
      }
    }
  }

  // Called from the effect's pass. `texture` is the output at the frame before,
  // or null at the first frame. `store` keeps the output that the pass drew.
  // Returns null when the history cannot be drawn synchronously.
  function resolve(state, effect) {
    const { math, layers, sampler, capture } = registry;
    const context = state.contexts[state.contexts.length - 1];
    const root = context?.rootCompositor || context?.compositor;
    const sequence = root?._sequence;
    if (!sequence || !(root.readBuffer?.width > 0)) return null;
    const runtime = sampler.getFrameSamplerRuntime(state, root);
    const step = runtime.feedbackStep;
    if (step?.effect === effect) return { texture: step.texture, empty: emptyTexture(step.history), store() {} };
    const stage = layers.findFrameSamplerStage(sequence, effect, context.outputFrame);
    const authority = stage && capture.drawAuthority(state, effect);
    if (!authority) return null;
    const { controlFrame, frameSamplerDepth: depth } = authority, scope = context.frameSamplerScope;
    const request = effect._zoidiumFrameSampler.getRequest(effect, controlFrame);
    if (!request?.feedback) return null;
    const history = historyFor(runtime, root, effect, scope, inputKey(sequence, root, stage, scope, request));
    const range = frameRange(stage, request, controlFrame), start = math.finiteNumber(stage.clip.start, 0);
    const restoreFrame = start + math.finiteNumber(stage.layer.__zoidiumTemporalLastUpdateFrame, controlFrame);
    const stepStage = outputStage(stage);
    for (let missing; (missing = nextStep(history, range));) {
      capture.checkPolicy(context);
      // A draw cannot wait for a video decoder.
      if (depth > math.MAX_FRAME_SAMPLER_DEPTH || context.resourcePolicy || sampler.frameSamplerMediaInputs(sequence, stepStage,
        sampler.getFrameSamplerInputFrame(stepStage, start + missing.frame)).length) return null;
      if (!drawStep(state, root, stepStage, missing, history, restoreFrame, depth, [], context)) return null;
    }
    const previous = range.last >= range.first ? outputAt(history, range.last) : null;
    return {
      texture: previous?.texture || null,
      empty: emptyTexture(history),
      // The pass just drew the output that the next frame reads. Keep it only if
      // the drawn input is certain to equal a captured one: a prepared frame on
      // the output's own clock, without a transparent export's other blending.
      store(output) {
        const uv = effect.pass?.uniforms?.uvScale?.value;
        if (depth !== 1 || history.prepared !== controlFrame || !Number.isInteger(controlFrame) || scope || !uv ||
          history.outputs.has(controlFrame) || context.exportPolicy?.transparentBackground ||
          layers.usesSingleEvaluation(sequence) || sequence.videoTracks[stage.trackIndex]?.track3d) return;
        const target = writableTarget(history, previous);
        target.viewport.set(0, 0, output.viewport.z, output.viewport.w);
        sampler.copyRenderTarget(root, target, output, uv.x, uv.y, true);
        keepOutput(history, controlFrame, target);
      },
    };
  }
  function emptyTexture(history) {
    if (!history.empty) {
      history.empty = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
      history.empty.needsUpdate = true;
    }
    return history.empty;
  }

  registry.feedback = { prepare, resolve, release, clear, MAX_OUTPUTS };
  if (typeof module === "object" && module.exports) module.exports = registry.feedback;
})(typeof globalThis !== "undefined" ? globalThis : this);
