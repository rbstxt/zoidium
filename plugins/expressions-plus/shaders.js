"use strict";
const library = require("./glsl-library.js");
const { ancestorOfType, named } = require("./api.js");
const pipelineCore = typeof window !== "undefined" ? window.ZoidiumShaderPipeline : require("../core/shader-pipeline.js");
const { stripComments } = pipelineCore;
function expandIncludes(source) { return pipelineCore.expandIncludes(source, library); }
function analyze(source) {
  const expanded = expandIncludes(source), text = stripComments(expanded);
  const uniforms = [], wanted = new Set();
  const pattern = /\buniform\s+(?:(?:lowp|mediump|highp)\s+)?(float|int|vec[234])\s+([^;]+);/g;
  for (const match of text.matchAll(pattern)) {
    const [, type, names] = match;
    for (const rawName of names.split(",")) {
      const name = rawName.trim();
      if (/^[A-Za-z_]\w*$/.test(name) && (name === "zTime" || name === "zFrame" || name === "zFps" || name.startsWith("ctl_"))) {
        const size = type.startsWith("vec") ? Number(type[3]) : 1;
        uniforms.push({ name, type, size });
        if (name.startsWith("ctl_")) wanted.add(name.slice(4));
      }
    }
  }
  return { source: expanded, uniforms, wanted, used: expanded !== source || uniforms.length > 0 };
}
function installShaders({ PZ, THREE, store, engine, patch, pipeline = pipelineCore.forHost(PZ, patch), onDispose = () => {} }) {
  const metadata = new WeakMap(), failed = new WeakMap(), lastError = new WeakMap(), reports = new Set();
  onDispose(pipeline.registerIncludes(library));
  onDispose(pipeline.register({
    id: "expressions-plus",
    transformSource(source) {
      const parsed = analyze(source);
      metadata.set(this, parsed);
      return parsed.source;
    },
    declare() {
      const parsed = metadata.get(this);
      for (const uniform of parsed.uniforms) {
        const value = uniform.size === 1 ? 0 : new THREE["Vector" + uniform.size]();
        this.pass.uniforms[uniform.name] = { type: uniform.size === 1 ? uniform.type === "int" ? "i" : "f" : "v" + uniform.size, value };
      }
    },
    beforeUpdate() {
      const prev = failed.get(this);
      if (prev && prev.raw === this.properties.fragShader.get() && prev.version === pipeline.includeVersion) { this.pass.enabled = false; return false; }
      return true;
    },
    update(frame) {
      const parsed = metadata.get(this);
      if (!parsed?.used) return;
      const sequence = ancestorOfType(this, PZ.sequence), clip = ancestorOfType(this, PZ.clip);
      const absolute = frame + (clip?.start || 0);
      let names = null;
      if (sequence && parsed.wanted.size) {
        names = new Map();
        for (const p of store.list(sequence)) {
          const name = named(p).replace(/[^A-Za-z0-9_]/g, "_");
          if (!parsed.wanted.has(name)) continue;
          if (names.has(name)) throw new Error("Control names collide in shader uniform: ctl_" + name);
          names.set(name, p);
        }
      }
      for (const uniform of parsed.uniforms) {
        let value, padAlpha = false;
        if (uniform.name === "zTime") {
          if (uniform.size !== 1) throw new Error("zTime must be a scalar shader uniform");
          value = clip ? engine.read(clip.properties.time, frame) : absolute / (sequence?.properties.rate.get() || 30);
        } else if (uniform.name === "zFps") {
          if (uniform.size !== 1) throw new Error("zFps must be a scalar shader uniform");
          value = sequence?.properties.rate.get() || 30;
        } else if (uniform.name === "zFrame") {
          if (uniform.size !== 1) throw new Error("zFrame must be a scalar shader uniform");
          value = frame + (this.properties.zoidiumClockOffset || 0);
        } else {
          const control = names?.get(uniform.name.slice(4));
          if (!control) throw new Error("Shader control was not found: " + uniform.name);
          value = engine.read(control, absolute);
          if (uniform.size === 4 && Array.isArray(value) && value.length === 3 && control.definition?.zoidiumControlKind === "Color") padAlpha = true;
          else if (uniform.size !== (Array.isArray(value) ? value.length : 1)) throw new Error("Shader control has the wrong dimension: " + uniform.name);
        }
        const slot = this.pass.uniforms[uniform.name];
        if (uniform.size === 1) slot.value = uniform.type === "int" ? Math.trunc(Number(value)) : Number(value);
        else if (uniform.size === 2) slot.value.set(value[0], value[1]);
        else if (uniform.size === 3) slot.value.set(value[0], value[1], value[2]);
        else slot.value.set(value[0], value[1], value[2], padAlpha ? 1 : value[3]);
      }
      if (lastError.has(this)) lastError.delete(this);
    },
    error(error) {
      const raw = this.properties.fragShader.get();
      const message = "Expressions+ shader error: " + error.message;
      if (!reports.has(message)) { reports.add(message); if (reports.size > 128) reports.delete(reports.values().next().value); console.warn("[Zoidium] " + message); }
      if (lastError.get(this) !== message) { lastError.set(this, message); this.onShaderError.update(message); }
      this.pass.enabled = false;
      // Include parse errors cannot recover until source changes. Missing
      // controls can recover immediately after an ordinary control edit.
      if (/include/i.test(error.message)) failed.set(this, { raw, version: pipeline.includeVersion });
      return true;
    },
  }));
  return { analyze, expandIncludes };
}
module.exports = { analyze, expandIncludes, stripComments, installShaders };
