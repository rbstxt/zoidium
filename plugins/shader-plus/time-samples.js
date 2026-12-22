"use strict";
const { kindOf, weakMap, MAX_TIME_SAMPLES } = require("./kinds.js");
const feedback = require("./feedback.js");
const GUARD = "#ifndef ZOIDIUM_TIME_SAMPLES\n#error Shader+ Time sample requires Shader+ v24 or newer\n#endif\n";
// Feedback shares the sampler descriptor, the pass and the cleanup.
function propertiesOf(effect) {
  const list = effect.customProperties;
  if (!list || !list.length) return [];
  const out = [];
  for (let i = 0; i < list.length; i++) if (kindOf(list[i]) === "timeSample") out.push(list[i]);
  return out;
}
function usesSampler(effect) {
  const list = effect.customProperties;
  if (!list || !list.length) return false;
  for (let i = 0; i < list.length; i++) {
    const k = kindOf(list[i]);
    if (k === "timeSample" || k === "feedback") return true;
  }
  return false;
}
function readSamples(effect, frame) {
  const list = effect.customProperties;
  if (!list || !list.length) return [];
  let properties = null;
  for (let i = 0; i < list.length; i++) {
    if (kindOf(list[i]) !== "timeSample") continue;
    if (!properties) properties = [];
    properties.push(list[i]);
    if (properties.length > MAX_TIME_SAMPLES) throw new Error("Shader+ supports at most four Time sample properties per effect");
  }
  if (!properties) return [];
  let rate = 30;
  try { rate = Number(effect.parentProject?.sequence?.properties?.rate?.get?.(frame) || 30); }
  catch (_detached) { /* Detached effects use the default frame rate. */ }
  const result = new Array(properties.length);
  for (let i = 0; i < properties.length; i++) {
    const property = properties[i];
    const value = Number(property.get(frame));
    const offset = property.definition.zoidiumShader.units === "seconds" ? value * rate : value;
    if (!Number.isFinite(offset) || !Number.isFinite(Number(frame || 0) + offset)) throw new Error("Shader+ Time sample offsets must be finite numbers");
    result[i] = { property, name: effect.fixPropertyName(property.properties.name.get()), offset };
  }
  return result;
}
function declareGuards(effect) {
  const { defines } = effect.pass.material;
  const list = effect.customProperties;
  if (!list || !list.length) return;
  let hasTime = false, hasFb = false;
  for (let i = 0; i < list.length; i++) {
    const k = kindOf(list[i]);
    if (k === "timeSample") hasTime = true;
    else if (k === "feedback") hasFb = true;
  }
  if (hasTime) defines.ZOIDIUM_TIME_SAMPLES = 1;
  if (hasFb) defines.ZOIDIUM_SHADER_FEEDBACK = 1;
}
function installTimeSamples({ PZ, patch, pipeline, onDispose, editor = () => null }) {
  const proto = PZ.effect.shader.prototype, live = weakMap(), unloaded = new WeakSet();
  const temporal = () => PZ.zoidium?.temporal;
  function fail(effect, error) {
    effect.onShaderError?.update(error.message);
    if (effect.pass) effect.pass.enabled = false;
  }
  function release(effect) {
    const entry = live.get(effect);
    if (!entry) return;
    temporal()?.releaseFeedback?.(effect);
    // A property can be removed before its owner is detached. Keep the saved
    // owner for effect deletion, where the host's parent getters can throw.
    temporal()?.releaseFrameSamplerTargets?.(entry.layer, entry.sequence);
  }
  // An undo can remove an effect that is still loading. It has no pass yet.
  function restoreRender(entry) {
    if (entry.pass && entry.pass.render === entry.render) entry.pass.render = entry.original;
  }
  function restoreUnload(effect, entry) {
    if (effect.unload !== entry.unload) return;
    if (entry.ownUnload) Object.defineProperty(effect, "unload", entry.ownUnload);
    else delete effect.unload;
  }
  function detach(effect) {
    const entry = live.get(effect);
    if (!entry) return;
    release(effect);
    restoreRender(entry);
    restoreUnload(effect, entry);
    delete effect._zoidiumFrameSampler;
    delete effect._zoidiumFrameSamplerFrame;
    delete effect._zoidiumFeedbackGpu;
    live.delete(effect);
  }
  function sync(effect) {
    if (!usesSampler(effect)) {
      detach(effect);
      return;
    }
    if (!live.has(effect)) {
      let layer, sequence;
      try { layer = effect.parentLayer; sequence = effect.parentProject?.sequence; } catch (_error) { /* Detached authoring facade. */ }
      const entry = { layer, sequence, ownUnload: Object.getOwnPropertyDescriptor(effect, "unload") };
      const originalUnload = effect.unload;
      entry.unload = function unloadTimeSampleOwner() {
        unloaded.add(this); detach(this);
        return originalUnload.apply(this, arguments);
      };
      live.set(effect, entry);
      // Core finds this owner when it releases a closed project.
      effect._zoidiumFeedbackGpu = { isZoidiumGpuOwner: true, dispose: () => temporal()?.releaseFeedback?.(effect) };
      effect.fragmentShaderNeedsUpdate = true;
      // Core keeps an instance unload wrapper after its first layer update.
      // A new activation must own cleanup even when that wrapper predates it.
      effect.unload = entry.unload;
      effect._zoidiumFrameSampler = {
        getRequest(owner, frame) {
          let samples, history;
          try { samples = readSamples(owner, frame); history = feedback.requestFeedback(owner); }
          catch (error) { fail(owner, error); return { enabled: false, frames: [] }; }
          let layer;
          try { layer = owner.parentLayer; } catch (_error) { /* Detached shader. */ }
          const procedural = Boolean((PZ.layer?.scene && layer instanceof PZ.layer.scene) ||
            (PZ.layer?.adjustment && layer instanceof PZ.layer.adjustment));
          const frames = samples.filter(sample => sample.offset !== 0).map(sample => sample.offset);
          // Without a Time sample, the current frame keeps the request active.
          if (history && !frames.length) frames.push(0);
          const request = { enabled: Number(owner.properties.enabled.get(frame)) === 1 && frames.length > 0,
            frames, preserveInputRGB: true, extrapolate: procedural, outputClips: true };
          if (history) request.feedback = history;
          return request;
        },
      };
    }
    const entry = live.get(effect), pass = effect.pass;
    try {
      const layer = effect.parentLayer, sequence = effect.parentProject?.sequence;
      if (entry.layer && entry.layer !== layer) release(effect);
      entry.layer = layer; entry.sequence = sequence;
    } catch (_error) { /* A detached effect has no sampler resources. */ }
    if (!pass?.render || entry.pass === pass) return;
    entry.pass = pass; entry.original = pass.render;
    entry.render = function renderTimeSamples(renderer, output, input) {
      const bindings = readSamples(effect, effect._zoidiumFrameSamplerFrame ?? 0);
      const nonzero = bindings.filter(binding => binding.offset !== 0);
      const samples = nonzero.length ? temporal()?.resolveFrameSamples?.(effect) || [] : [];
      if (samples.length !== nonzero.length) {
        const error = new Error("Shader+ Time sample input is unavailable. Render the frame after temporal preparation completes.");
        fail(effect, error);
        // Never display or export a substituted current or history frame.
        throw error;
      }
      let index = 0;
      for (const binding of bindings) {
        const texture = binding.offset === 0 ? input.texture : samples[index++].texture;
        const uniform = pass.uniforms[binding.name];
        if (uniform) uniform.value = texture;
      }
      let history;
      try { history = feedback.bindFeedback(effect, temporal(), input); }
      catch (error) { fail(effect, error); throw error; }
      const result = entry.original.apply(this, arguments);
      history?.store(output);
      return result;
    };
    pass.render = entry.render;
  }
  for (const method of ["propertyAdded", "propertyRemoved"]) patch(proto, method, original => function timeSampleChanged(property) {
    // propertyRemoved runs after native list removal, including settings edits.
    if (method === "propertyRemoved" && ["timeSample", "feedback"].includes(kindOf(property))) release(this);
    const result = original.apply(this, arguments);
    sync(this);
    return result;
  });
  patch(proto, "load", original => async function loadTimeSamples(data) {
    unloaded.delete(this);
    const source = data?.properties?.fragShader;
    if (typeof source === "string") {
      let authored = source;
      for (const guard of [GUARD, feedback.GUARD]) if (authored.startsWith(guard)) authored = authored.slice(guard.length);
      if (authored !== source) data = { ...data, properties: { ...data.properties, fragShader: authored } };
    }
    const result = await original.call(this, data);
    if (!unloaded.has(this)) sync(this);
    return result;
  });
  patch(proto, "toJSON", original => function serializeTimeSamples() {
    const data = original.apply(this, arguments);
    if (!usesSampler(this)) return data;
    // Native properties serialize to values. Copy before adding the guard so
    // saving never changes the live source, history, or render uniforms.
    const properties = JSON.parse(JSON.stringify(data.properties));
    if (feedback.feedbackOf(this).length && !properties.fragShader.includes(feedback.GUARD)) {
      properties.fragShader = feedback.GUARD + properties.fragShader;
    }
    if (propertiesOf(this).length && !properties.fragShader.startsWith(GUARD)) properties.fragShader = GUARD + properties.fragShader;
    return { ...data, properties };
  });
  patch(proto, "prepare", original => async function prepareTimeSamples(frame, context) {
    if (unloaded.has(this)) return;
    sync(this);
    if (this._zoidiumFrameSampler) {
      // Preparation can run without update. Bind and resolve the same clock
      // that plans these samples, including transitions to or from zero.
      this._zoidiumFrameSamplerFrame = frame;
      const samples = readSamples(this, frame);
      if (feedback.readFeedback(this)) {
        if (!temporal()?.prepareFeedback) throw new Error("Shader+ Feedback requires the temporal sampler");
        await feedback.imagesReady(this);
        await temporal().prepareFeedback(this, frame, context);
        if (unloaded.has(this) || !this._zoidiumFrameSampler) return;
        this._zoidiumFrameSamplerFrame = frame;
      }
      if (samples.some(sample => sample.offset !== 0)) {
        if (!temporal()?.prepareFrameSamples) throw new Error("Shader+ Time sample requires the temporal sampler");
        await temporal().prepareFrameSamples(this, frame, context);
      }
    }
    return original.apply(this, arguments);
  });
  onDispose(pipeline.register({
    id: "shader-plus-time-samples",
    beforeUpdate(frame) {
      if (unloaded.has(this)) { if (this.pass) this.pass.enabled = false; return false; }
      if (!live.has(this) && !usesSampler(this)) return;
      sync(this);
      if (!this._zoidiumFrameSampler) return;
      this._zoidiumFrameSamplerFrame = frame;
      try { readSamples(this, frame); feedback.readFeedback(this); }
      catch (error) { fail(this, error); return false; }
    },
    declare() {
      const properties = [...propertiesOf(this), ...feedback.feedbackOf(this)];
      declareGuards(this);
      for (const property of properties) {
        const name = this.fixPropertyName(property.properties.name.get());
        this.pass.uniforms[name] = { type: "t", value: null };
      }
    },
    previewDeclare() {
      declareGuards(this);
    },
  }));
  onDispose(() => {
    for (const [effect, entry] of live) {
      release(effect);
      restoreRender(entry);
      restoreUnload(effect, entry);
      delete effect._zoidiumFrameSampler;
      delete effect._zoidiumFrameSamplerFrame;
      delete effect._zoidiumFeedbackGpu;
      effect.fragmentShaderNeedsUpdate = true;
      live.delete(effect);
    }
  });
  editor()?.project?.forEachItemOfType?.(PZ.effect.shader, effect => sync(effect));
}
module.exports = { installTimeSamples, readSamples, propertiesOf, GUARD };
