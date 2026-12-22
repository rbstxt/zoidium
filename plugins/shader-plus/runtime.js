"use strict";
// Binds Shader+ kinds to CM3's Custom Shader effect. CM3 compiles first; this
// layer then adds constants, replaces the native `#define` of texture kinds
// with samplers/arrays. Native number values stay unchanged. Shaders
// without Shader+ properties are left exactly as CM3 built them.
const { KINDS, MAX_PALETTE, kindOf, items, constants, weakMap } = require("./kinds.js");
const { SIZE, CURVE_SIZE, parseCurve, parseJSON, bakeGradient, bakeCurve, parsePalette, parseText } = require("./bake.js");
const { rasterize } = require("./text-raster.js");
const { helpers, bindCurveRanges, bindGradientCycles } = require("./glsl-library.js");
const FONT_TIMEOUT_MS = 20000;
const OPTION_KINDS = ["staticDropdown", "feedback"];

function installRuntime({ PZ, THREE, doc, patch, curves, editor, presetFont, pipeline, onDispose = () => {} }) {
  const entries = weakMap();
  const proto = PZ.effect.shader.prototype;
  // CM3 static.load treats a falsy record.value as the entire record. A
  // numeric string keeps native OPTION zero loadable in vanilla CM3 too.
  patch(PZ.property.static.prototype, "toJSON", original => function serializeStaticDropdown() {
    const data = original.apply(this, arguments);
    if (OPTION_KINDS.includes(kindOf(this)) && data.value === 0) data.value = "0";
    return data;
  });
  patch(PZ.property.static.prototype, "load", original => function loadStaticDropdown(data) {
    if (OPTION_KINDS.includes(kindOf(this)) && data?.value === 0) data = { ...data, value: "0" };
    return original.call(this, data);
  });

  function lutTexture(kind) {
    const size = kind === "curve" ? CURVE_SIZE : SIZE;
    const renderer = editor()?.mainViewport?.renderer;
    const half = kind === "curve" && !!renderer?.extensions?.get("OES_texture_half_float") && !!renderer.extensions.get("OES_texture_half_float_linear") && !!renderer.extensions.get("EXT_color_buffer_half_float");
    const texture = new THREE.DataTexture(half ? new Uint16Array(size * 4) : new Uint8Array(size * 4), size, 1, THREE.RGBAFormat, half ? THREE.HalfFloatType : THREE.UnsignedByteType);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false; texture.needsUpdate = true;
    return texture;
  }
  function imageTexture(data, width, height) {
    const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false; texture.needsUpdate = true;
    return texture;
  }

  function report(effect, message) {
    const text = "Shader+: " + message;
    console.warn("[Zoidium] " + text);
    effect?.onShaderError?.update(text);
  }
  function projectOf(effect) {
    try { return effect.parentProject || null; }
    catch (_error) { return null; }
  }
  function refresh(effect) {
    const current = editor();
    // A font can finish while another project is being loaded or exported.
    // Texture readiness changes no authored data and must never dirty the
    // previous project or invalidate its in-progress archive transition.
    const project = projectOf(effect);
    if (!current || !project || current.project !== project) return;
    doc.dispatchEvent(new CustomEvent("zoidium:asset-reloaded", { detail: { source: "shader-plus" } }));
    current.mainViewport?.requestRender?.();
  }

  function entryFor(effect, property, kind) {
    let entry = entries.get(property);
    if (!entry || entry.kind !== kind) {
      if (entry) dispose(property);
      entry = { kind, key: null, effect };
      if (kind === "gradient" || kind === "curve") entry.texture = lutTexture(kind);
      if (kind === "curve") entry.range = new THREE.Vector2(0, 1);
      if (kind === "palette") { entry.vectors = Array.from({ length: MAX_PALETTE }, () => new THREE.Vector4()); entry.count = 0; }
      if (kind === "text") {
        entry.texture = imageTexture(new Uint8Array(4), 1, 1);
        entry.size = new THREE.Vector2(1, 1); entry.grid = new THREE.Vector2(1, 1); entry.aspect = 1; entry.count = 1;
      }
      entries.set(property, entry);
    }
    entry.effect = effect;
    return entry;
  }

  // Font asset references live inside the JSON value, so this layer owns
  // them: the project keeps an imported font while a text property uses it.
  function holdFont(entry, project, key) {
    if (entry.fontKey === key && entry.fontProject === project) return entry.fontAsset;
    if (entry.fontAsset) entry.fontProject?.assets.unload(entry.fontAsset);
    entry.fontProject = project; entry.fontKey = key; entry.fontAsset = key && project ? project.assets.load(key) : null;
    return entry.fontAsset;
  }

  function bakeText(effect, property, entry, value) {
    const options = parseText(value), project = projectOf(effect);
    entry.error = null;
    const asset = holdFont(entry, project, options.font || presetFont());
    const token = entry.token = {};
    entry.pending = (async () => {
      if (!asset) throw new Error("Choose a font for " + property.properties.name.get());
      let timer;
      const font = await Promise.race([
        new PZ.asset.font(asset).getFont(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("The font could not be loaded")), FONT_TIMEOUT_MS); }),
      ]).finally(() => clearTimeout(timer));
      if (entry.token !== token) return;
      const raster = rasterize(doc, font, options);
      entry.texture.dispose();
      entry.texture = imageTexture(raster.data, raster.width, raster.height);
      entry.size.set(raster.width, raster.height); entry.grid.set(raster.grid[0], raster.grid[1]);
      entry.aspect = raster.width / raster.height; entry.count = raster.count;
      refresh(effect);
    })().catch(error => { if (entry.token === token) { entry.error = error; report(effect, error.message); } }).finally(() => { if (entry.token === token) entry.pending = null; });
  }

  function prepareEntry(effect, property, kind) {
    const entry = entryFor(effect, property, kind);
    if (kind === "text" && !projectOf(effect)) return entry;
    const value = property.get();
    if (kind === "gradient") {
      const key = value;
      if (entry.key !== key) {
        const parsed = parseJSON(value);
        entry.texture.image.data.set(bakeGradient(parsed.stops, parsed));
        entry.texture.wrapS = parsed.cyclic ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        entry.texture.needsUpdate = true; entry.key = key;
        const n = Number(parsed.repetitions); entry.repetitions = Number.isFinite(n) ? Math.max(1, n) : 1;
      }
    } else if (kind === "curve") {
      if (entry.key !== value) {
        const half = entry.texture.type === THREE.HalfFloatType;
        const parsed = parseCurve(value, curves);
        const data = bakeCurve(value, curves, half);
        if (half) for (let i = 0; i < data.length; i++) entry.texture.image.data[i] = halfBits(data[i]);
        else entry.texture.image.data.set(data);
        entry.range.fromArray(parsed.range);
        entry.texture.needsUpdate = true; entry.key = value;
      }
    } else if (kind === "palette") {
      if (entry.key !== value) {
        const { colors } = parsePalette(value);
        entry.vectors.forEach((v, i) => v.fromArray(colors[i] || [0, 0, 0, 0]));
        entry.count = colors.length; entry.key = value;
      }
    } else if (kind === "text" && entry.key !== value) { entry.key = value; bakeText(effect, property, entry, value); }
    return entry;
  }

  function configure(effect, source = pipeline.source(effect) || "", preview = false) {
    const uniforms = effect.pass.uniforms, defines = effect.pass.material.defines;
    let referenced = null;
    for (const property of effect.customProperties) {
      const kind = kindOf(property);
      if (!kind) continue;
      const name = effect.fixPropertyName(property.properties.name.get());
      if (kind === "dropdown" || kind === "staticDropdown") {
        if (!referenced) referenced = new Set(source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ").match(/[A-Za-z_]\w*/g) || []);
        for (const [key, index] of Object.entries(constants(name, items(property.definition)))) if (referenced.has(key)) defines[key] = index;
      }
      if (!KINDS[kind].texture) continue;
      // A sampler replaces the number that CM3 defines for an option or a text.
      delete defines[name];
      if (KINDS[kind].sampled) continue;
      if (preview) continue;
      const entry = prepareEntry(effect, property, kind);
      if (kind === "gradient") {
        uniforms[name] = { type: "t", value: entry.texture };
        uniforms[name+"_repetitions"] = { type: "f", value: entry.repetitions };
      }
      if (kind === "curve") {
        uniforms[name] = { type: "t", value: entry.texture };
        uniforms[name + "_range"] = { type: "v2", value: entry.range };
      }
      if (kind === "palette") {
        uniforms[name] = { type: "v4v", value: entry.vectors };
        uniforms[name + "_count"] = { type: "i", value: entry.count };
      }
      if (kind === "text") {
        uniforms[name] = { type: "t", value: entry.texture };
        uniforms[name + "_size"] = { type: "v2", value: entry.size };
        uniforms[name + "_grid"] = { type: "v2", value: entry.grid };
        uniforms[name + "_aspect"] = { type: "f", value: entry.aspect };
        uniforms[name + "_count"] = { type: "f", value: entry.count };
      }
    }
  }

  function dispose(property) {
    const entry = entries.get(property);
    if (!entry) return;
    entry.token = null;
    entry.texture?.dispose();
    if (entry.fontAsset) entry.fontProject?.assets.unload(entry.fontAsset);
    entries.delete(property);
  }

  onDispose(pipeline.registerIncludes(helpers));
  onDispose(pipeline.register({
    id: "shader-plus",
    transformSource(source) {
      let curvesSet = null, gradients = null;
      const list = this.customProperties;
      if (list) for (let i = 0; i < list.length; i++) {
        const k = kindOf(list[i]);
        if (k === "curve") (curvesSet || (curvesSet = new Set())).add(this.fixPropertyName(list[i].properties.name.get()));
        else if (k === "gradient") (gradients || (gradients = new Set())).add(this.fixPropertyName(list[i].properties.name.get()));
      }
      if (curvesSet) source = bindCurveRanges(source, curvesSet);
      return gradients ? bindGradientCycles(source, gradients) : source;
    },
    declare(source) { configure(this, source); },
    previewDeclare(source) { configure(this, source, true); },
    update() {
      // Native NUMBER/VECTOR values are never overridden here.
      const list = this.customProperties;
      if (!list || !list.length) return;
      const uniforms = this.pass.uniforms;
      for (let i = 0; i < list.length; i++) {
        const property = list[i], kind = kindOf(property);
        if (!kind || !KINDS[kind].texture || KINDS[kind].sampled) continue;
        const entry = prepareEntry(this, property, kind);
        const rawName = property.properties.name.get();
        if (entry.rawName !== rawName) {
          entry.rawName = rawName;
          entry.uniformName = this.fixPropertyName(rawName);
        }
        const name = entry.uniformName;
        if (kind === "gradient") {
          const u = uniforms[name + "_repetitions"];
          if (u) u.value = entry.repetitions;
        } else if (kind === "text") {
          const u = uniforms[name];
          if (u) {
            u.value = entry.texture;
            uniforms[name + "_aspect"].value = entry.aspect;
            uniforms[name + "_count"].value = entry.count;
          }
        } else if (kind === "palette") {
          const u = uniforms[name + "_count"];
          if (u) u.value = entry.count;
        }
      }
    },
  }));
  require("./time-samples.js").installTimeSamples({ PZ, patch, pipeline, onDispose, editor });
  require("./path-sample.js").installPathSampling({ PZ, THREE, patch, pipeline, onDispose, editor, report });
  const changed = weakMap();
  patch(proto, "propertyAdded", original => function addShaderProperty(property) {
    const result = original.apply(this, arguments);
    const kind = kindOf(property);
    if (kind && KINDS[kind].texture && !KINDS[kind].sampled) {
      property.onChanged.unwatch(this.updateFn);
      const update = () => { prepareEntry(this, property, kindOf(property)); refresh(this); };
      changed.set(property, { update, effect: this }); property.onChanged.watch(update);
    }
    return result;
  });
  // Exports await font loading so the first frame never misses its text.
  patch(proto, "prepare", original => async function prepareWithShaderPlus() {
    await original.apply(this, arguments);
    for (const property of this.customProperties || []) {
      if (kindOf(property) !== "text") continue;
      prepareEntry(this, property, "text");
      await entries.get(property)?.pending;
      if (entries.get(property)?.error) throw new Error("Shader+ text preparation failed: " + entries.get(property).error.message);
    }
  });
  patch(proto, "load", original => async function loadWithShaderPlus() {
    const result = await original.apply(this, arguments);
    const project = projectOf(this);
    if (!project) return result;
    for (const property of this.customProperties || []) {
      if (kindOf(property) === "text") holdFont(entryFor(this, property, "text"), project, parseText(property.get()).font || presetFont());
    }
    return result;
  });
  patch(proto, "propertyRemoved", original => function propertyRemovedWithShaderPlus(property) {
    if (changed.has(property)) property.onChanged.unwatch(changed.get(property).update);
    changed.delete(property); dispose(property);
    return original.apply(this, arguments);
  });
  patch(proto, "unload", original => function unloadWithShaderPlus() {
    for (const property of this.customProperties || []) {
      if (changed.has(property)) property.onChanged.unwatch(changed.get(property).update);
      changed.delete(property); dispose(property);
    }
    return original.apply(this, arguments);
  });

  return {
    configure, prepareEntry,
    reloadFont(key) {
      for (const [p, entry] of entries) {
        if (entry.kind === "text" && entry.fontKey === key) { entry.key = null; prepareEntry(entry.effect, p, "text"); refresh(entry.effect); }
      }
    },
    entry: property => entries.get(property) || null,
    disposeAll() {
      for (const [property, { update, effect }] of changed) {
        property.onChanged.unwatch(update); property.onChanged.watch(effect.updateFn); effect.fragmentShaderNeedsUpdate = true;
        changed.delete(property);
      }
      for (const [property, entry] of entries) { entry.effect.fragmentShaderNeedsUpdate = true; dispose(property); }
    },
  };
}

// Samples are normalized, so this finite 0..1 conversion covers every LUT.
function halfBits(value) {
  if (value <= 0) return 0;
  if (value < Math.pow(2, -14)) return Math.round(value / Math.pow(2, -24));
  const exponent = Math.floor(Math.log2(value));
  return ((exponent + 15) << 10) + Math.round((value / Math.pow(2, exponent) - 1) * 1024);
}
module.exports = { installRuntime, halfBits };
