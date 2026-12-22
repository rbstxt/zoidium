"use strict";
// Shader+ Path properties: a layer mask or Shape+ path as shader input.
//
// Each Path property holds TEXT JSON referencing a mask or a Shape+ path.
// Per frame the stage evaluates the path through the shape-plus layerMask
// API and binds four uniforms: <Name>Coverage (coverage in shader UV space),
// <Name>Points (256 equally spaced points, xy in UV), <Name>Length (path
// length in u units) and <Name>Count (sampled point count, 0 when missing).
// A missing or deleted source binds an empty input and reports a visible
// shader error; sampling never renders, so cyclic references cannot occur.
const { kindOf, weakMap } = require("./kinds.js");

const POINTS_COUNT = 256;

function propertiesOf(effect) {
  const list = effect.customProperties;
  if (!list || !list.length) return [];
  const out = [];
  for (let i = 0; i < list.length; i++) if (kindOf(list[i]) === "path") out.push(list[i]);
  return out;
}

function installPathSampling({ PZ, THREE, patch, pipeline, onDispose, editor, report }) {
  const entries = weakMap();
  const floatCaps = new WeakMap();
  // Messages already shown, per Path property. Each effect shows its own
  // error, so one property's warning never silences another's.
  let warned = new WeakMap();
  function layerMask() {
    return (PZ && PZ.zoidium && PZ.zoidium.layerMask) || null;
  }
  function renderer() {
    try {
      return editor()?.mainViewport?.renderer || null;
    } catch (_error) {
      return null;
    }
  }
  // Float point textures need OES_texture_float on this WebGL1 runtime;
  // without it the points fall back to 8-bit with a one-time warning.
  function floatSupported() {
    const r = renderer();
    if (!r) return false;
    const cached = floatCaps.get(r);
    if (cached !== undefined) return cached;
    let supported = false;
    try {
      const gl = r.extensions;
      supported = !!(gl && gl.get && gl.get("OES_texture_float"));
    } catch (_error) {
      supported = false;
    }
    floatCaps.set(r, supported);
    return supported;
  }
  function emptyCoverage() {
    const texture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.minFilter = texture.magFilter = THREE.NearestFilter;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  }
  function entryFor(effect, property) {
    let entry = entries.get(property);
    if (!entry) {
      entry = { key: null, effect, coverage: emptyCoverage(), points: null, length: 0, count: 0, useFloat: true };
      entries.set(property, entry);
    }
    entry.effect = effect;
    return entry;
  }
  function releaseCoverage(entry) {
    if (entry.releaseCoverage) entry.releaseCoverage(entry.coverage);
    else entry.coverage?.dispose();
    entry.releaseCoverage = null;
  }
  function pointsTexture(useFloat) {
    const data = useFloat ? new Float32Array(POINTS_COUNT * 4) : new Uint8Array(POINTS_COUNT * 4);
    data[3] = useFloat ? 1 : 255;
    const texture = new THREE.DataTexture(data, POINTS_COUNT, 1, THREE.RGBAFormat, useFloat ? THREE.FloatType : THREE.UnsignedByteType);
    texture.minFilter = texture.magFilter = THREE.NearestFilter;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  }
  function projectOf(effect) {
    try {
      return effect.parentProject || null;
    } catch (_error) {
      return null;
    }
  }
  function clipOf(layer) {
    try {
      return (layer && layer.tryGetParentOfType(PZ.clip)) || null;
    } catch (_error) {
      return null;
    }
  }
  function warn(effect, property, message) {
    let shown = warned.get(property);
    if (!shown) warned.set(property, shown = new Set());
    if (!shown.has(message)) {
      shown.add(message);
      report(effect, message);
    }
  }
  // The caller's frame is the effect owner's clip-local frame; map it onto
  // the source clip through shared project time. A retimed source layer
  // carries its render frame on __zoidiumTemporalSequenceMapping while the
  // host evaluates it; prefer that mapping when present, exactly like the
  // layer-mask composite does. Otherwise project-time mapping keeps parity
  // with Layer Input time samples.
  function sourceFrame(effect, ref, frame) {
    const api = layerMask();
    if (!api || ref == null || ref.clip == null) return frame;
    const project = projectOf(effect);
    if (!project) return frame;
    let sourceClip = null, shaderClip = null;
    try {
      const found = project.addressLookup?.(ref.clip);
      sourceClip = found && found.object ? found : null;
    } catch (_error) {
      sourceClip = null;
    }
    const mapped = sourceClip && sourceClip.object ? sourceClip.object.__zoidiumTemporalSequenceMapping : null;
    if (mapped && typeof mapped.sourceFrame === "number" && Number.isFinite(mapped.sourceFrame)) return mapped.sourceFrame;
    try {
      shaderClip = clipOf(effect.parentLayer);
    } catch (_error) {
      shaderClip = null;
    }
    if (!sourceClip || !shaderClip) return frame;
    return api.toSourceFrame(frame, shaderClip, sourceClip);
  }
  function refresh(effect, property, frame) {
    const entry = entryFor(effect, property);
    const useFloat = floatSupported();
    const api = layerMask();
    const fail = message => {
      if (entry.key !== "missing:" + message) {
        entry.key = "missing:" + message;
        releaseCoverage(entry);
        entry.coverage = emptyCoverage();
        if (entry.points) entry.points.dispose();
        entry.points = pointsTexture(false);
        entry.useFloat = false;
        entry.length = 0;
        entry.count = 0;
      }
      warn(effect, property, message);
      return entry;
    };
    if (!api) return fail("Path inputs need the Shape+ plugin enabled");
    const rawRef = property.get();
    let ref;
    if (entry.rawRef === rawRef && entry.rawRefApi === api) {
      ref = entry.parsedRef;
    } else {
      try {
        ref = api.parseReference(rawRef);
      } catch (_error) {
        ref = null;
      }
      entry.rawRef = rawRef;
      entry.rawRefApi = api;
      entry.parsedRef = ref;
    }
    if (!ref) return fail("Choose a mask or Shape+ path for " + property.properties.name.get());
    const project = projectOf(effect);
    if (!project) return fail("Path input has no project");
    let evaluated = null;
    try {
      evaluated = api.evaluateReference(project, ref, sourceFrame(effect, ref, frame));
    } catch (error) {
      return fail(error.message || "Path evaluation failed");
    }
    if (!evaluated) {
      const label = ref.source === "mask" ? "Mask " + (ref.mask || "?") : "Path " + (ref.path || "?");
      return fail(label + " is missing or deleted");
    }
    // Static paths reuse the cached textures: evaluation above is only
    // interpolation and sampling (sub-millisecond); the coverage rebuild
    // below runs only when the geometry signature changes.
    if (!useFloat && entry.useFloat !== false) warn(effect, property, "Float textures are unavailable; path points use 8-bit precision");
    const activeRenderer = renderer();
    if (entry.key === evaluated.signature && entry.useFloat === useFloat &&
        (api.isCoverageTextureCurrent?.(activeRenderer, evaluated, entry.coverage) ?? true)) return entry;
    releaseCoverage(entry);
    // The layer composite and the Path inputs share one cached GPU
    // coverage; the API falls back to a CPU upload for extreme feather
    // radii or when a probe forces the reference pixels.
    entry.coverage = api.coverageTexture(activeRenderer, evaluated);
    entry.releaseCoverage = api.releaseCoverageTexture?.bind(api) || null;
    // Reuse the points DataTexture in place when its type matches to avoid
    // allocating and disposing a WebGL texture on every animated frame.
    if (!entry.points || entry.useFloat !== useFloat) {
      if (entry.points) entry.points.dispose();
      entry.points = pointsTexture(useFloat);
    }
    const uv = api.toUV(evaluated.points, evaluated.width, evaluated.height);
    const data = entry.points.image.data;
    for (let i = 0; i < POINTS_COUNT; i++) {
      const point = uv[Math.min(i, uv.length - 1)] || [0, 0];
      if (useFloat) {
        data[i * 4] = point[0];
        data[i * 4 + 1] = point[1];
        data[i * 4 + 2] = 0;
        data[i * 4 + 3] = 1;
      } else {
        data[i * 4] = Math.max(0, Math.min(255, Math.round(point[0] * 255)));
        data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(point[1] * 255)));
        data[i * 4 + 2] = 0;
        data[i * 4 + 3] = 255;
      }
    }
    entry.points.needsUpdate = true;
    entry.length = evaluated.width > 0 ? evaluated.length / evaluated.width : 0;
    entry.count = Math.min(uv.length, POINTS_COUNT);
    entry.useFloat = useFloat;
    entry.key = evaluated.signature;
    return entry;
  }
  // Uniform entries are created once and mutated (.value) afterwards; the
  // effect's updateFragmentShader wipes pass.uniforms on every recompile,
  // so entries are re-created here when missing. This matches the
  // time-sample bindings, which likewise mutate stable entries.
  function bind(effect, property, entry) {
    const rawName = property.properties.name.get();
    if (entry.rawName !== rawName) {
      entry.rawName = rawName;
      entry.uniformName = effect.fixPropertyName(rawName);
    }
    const name = entry.uniformName;
    const uniforms = effect.pass.uniforms;
    if (!uniforms[name + "Coverage"] || !uniforms[name + "Points"] || !uniforms[name + "Length"] || !uniforms[name + "Count"]) {
      uniforms[name + "Coverage"] = { type: "t", value: null };
      uniforms[name + "Points"] = { type: "t", value: null };
      uniforms[name + "Length"] = { type: "f", value: 0 };
      uniforms[name + "Count"] = { type: "i", value: 0 };
    }
    uniforms[name + "Coverage"].value = entry.coverage;
    uniforms[name + "Points"].value = entry.points;
    uniforms[name + "Length"].value = entry.length;
    uniforms[name + "Count"].value = entry.count;
  }
  function dispose(property) {
    const entry = entries.get(property);
    if (!entry) return;
    releaseCoverage(entry);
    entry.points?.dispose();
    entries.delete(property);
  }
  onDispose(pipeline.register({
    id: "shader-plus-path",
    declare() {
      for (const property of propertiesOf(this)) {
        const entry = entryFor(this, property);
        if (entry.key === null) refresh(this, property, 0);
        bind(this, property, entry);
      }
    },
    previewDeclare() {
      // Diagnostics compile without textures; per-frame updates own them.
    },
    beforeUpdate(frame) {
      const list = this.customProperties;
      if (!list || !list.length) return;
      for (let i = 0; i < list.length; i++) {
        if (kindOf(list[i]) === "path") bind(this, list[i], refresh(this, list[i], frame ?? 0));
      }
    },
  }));
  const proto = PZ.effect.shader.prototype;
  patch(proto, "propertyRemoved", original => function propertyRemovedPath(property) {
    dispose(property);
    return original.apply(this, arguments);
  });
  patch(proto, "unload", original => function unloadPath() {
    for (const [property, entry] of entries) if (entry.effect === this) dispose(property);
    return original.apply(this, arguments);
  });
  onDispose(() => {
    for (const [property] of entries) dispose(property);
    warned = new WeakMap();
  });
  return { refresh, propertiesOf };
}

module.exports = { installPathSampling, propertiesOf, POINTS_COUNT };
