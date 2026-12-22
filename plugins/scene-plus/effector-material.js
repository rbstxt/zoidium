"use strict";

const OWN_KEYS = new Set(["id", "uuid", "name", "type", "side", "vertexColors", "uniforms",
  "version", "needsUpdate", "userData", "_listeners"]);

function copyMaterialState(original, clone) {
  for (const key of Object.keys(original)) {
    if (OWN_KEYS.has(key)) continue;
    const value = original[key], target = clone[key];
    if (value && target && target !== value && !value.isTexture && typeof target.copy === "function" &&
      value.constructor === target.constructor) target.copy(value);
    else clone[key] = value;
  }
}

const TEXTURE_SLOTS = ["map", "normalMap", "envMap", "bumpMap", "alphaMap", "emissiveMap",
  "roughnessMap", "metalnessMap", "lightMap", "aoMap", "specularMap", "displacementMap", "gradientMap"];

function sameShallowObject(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  let countA = 0, countB = 0;
  for (const key in a) {
    countA++;
    if (!(key in b) || a[key] !== b[key]) return false;
  }
  for (const _ in b) countB++;
  return countA === countB;
}

function sameUniformKeys(a, b) {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  let countA = 0, countB = 0;
  for (const key in a) { countA++; if (!(key in b)) return false; }
  for (const _ in b) countB++;
  return countA === countB;
}

function sameProgram(previous, source) {
  if (!previous) return false;
  if (previous.vertexShader !== source.vertexShader || previous.fragmentShader !== source.fragmentShader ||
    previous.flatShading !== source.flatShading || previous.transparent !== source.transparent ||
    previous.alphaTest !== source.alphaTest || previous.precision !== source.precision ||
    previous.skinning !== source.skinning || previous.morphTargets !== source.morphTargets ||
    !sameShallowObject(previous.defines, source.defines) || !sameUniformKeys(previous.uniformKeys, source.uniforms)) {
    return false;
  }
  const textures = previous.textures;
  for (let i = 0; i < TEXTURE_SLOTS.length; i++) {
    const texture = source[TEXTURE_SLOTS[i]], prev = textures[i];
    if (!texture) { if (prev) return false; continue; }
    if (!prev || prev.mapping !== texture.mapping || prev.encoding !== texture.encoding ||
      prev.format !== texture.format || prev.type !== texture.type) return false;
  }
  return true;
}

function captureProgram(source) {
  const textures = new Array(TEXTURE_SLOTS.length);
  for (let i = 0; i < TEXTURE_SLOTS.length; i++) {
    const texture = source[TEXTURE_SLOTS[i]];
    textures[i] = texture
      ? { mapping: texture.mapping, encoding: texture.encoding, format: texture.format, type: texture.type }
      : null;
  }
  return {
    vertexShader: source.vertexShader,
    fragmentShader: source.fragmentShader,
    defines: source.defines ? { ...source.defines } : source.defines,
    uniformKeys: source.uniforms ? { ...source.uniforms } : null,
    flatShading: source.flatShading,
    transparent: source.transparent,
    alphaTest: source.alphaTest,
    precision: source.precision,
    skinning: source.skinning,
    morphTargets: source.morphTargets,
    textures,
    version: source.version,
    hook: source.onBeforeCompile,
    uniforms: source.uniforms,
  };
}

function createFractureMaterials(THREE) {
  function releaseMaterial(mesh, state) {
    if (!state.material) return;
    if (mesh.material === state.material.shown) mesh.material = state.material.original;
    const order = state.material.renderOrder;
    if (order && mesh.renderOrder === order.shown) mesh.renderOrder = order.original;
    for (const clone of state.material.shown) clone.dispose();
    state.material = null;
  }

  function syncMaterial(mesh, state, wantFracture, vertexColors, renderOrderOffset = 0) {
    if (!wantFracture) { releaseMaterial(mesh, state); return; }
    const original = mesh.material === state.material?.shown ? state.material.original : mesh.material;
    if (!original) return;
    const sources = Array.isArray(original) ? original : [original];
    if (!sources.length) { releaseMaterial(mesh, state); return; }
    const capIndex = mesh.geometry.__zoidiumCapMaterialIndex ?? 1;
    if (!state.material || state.material.original !== original || state.material.sources.length !== sources.length ||
      sources.some((source, i) => source !== state.material.sources[i]) || state.material.capIndex !== capIndex) {
      releaseMaterial(mesh, state);
      // Outer groups retain their source material slots. Caps use slot zero's
      // material and yield to the outer surface at equal depth.
      const shown = sources.map(source => source.clone());
      shown[capIndex] = sources[0].clone();
      // Layout ownership belongs to source faces. The extra cap slot must not
      // change Text+'s source UV mask while these clones are displayed.
      Object.defineProperty(shown, "__zoidiumSourceMaterials", { value: original });
      state.material = { original, sources: sources.slice(), shown, capIndex, signatures: [] };
    }
    const material = state.material;
    if (renderOrderOffset) {
      // Shader and material IDs reflect compilation history. Give opaque
      // fragments a hierarchy order so equal-depth overlaps stay deterministic.
      if (!material.renderOrder || mesh.renderOrder !== material.renderOrder.shown) {
        material.renderOrder = { original: mesh.renderOrder };
      }
      const base = material.renderOrder.original;
      const ordered = sources.every(source => !source.transparent) && Number.isFinite(base);
      mesh.renderOrder = ordered ? base + renderOrderOffset : base;
      material.renderOrder.shown = mesh.renderOrder;
    }
    const hasCaps = mesh.geometry.groups.some(group => group.materialIndex === capIndex && group.count > 0);
    for (let index = 0; index < material.shown.length; index++) {
      const clone = material.shown[index];
      const source = sources[index === capIndex ? 0 : index];
      const previous = material.signatures[index];
      const side = index === capIndex || !hasCaps ? THREE.DoubleSide : source.side;
      const colors = Boolean(vertexColors);
      const recompile = !sameProgram(previous, source) || previous.version !== source.version ||
        previous.hook !== source.onBeforeCompile || previous.uniforms !== source.uniforms ||
        clone.side !== side || clone.vertexColors !== colors;
      // r91 keeps its shader record when needsUpdate produces the same program
      // code. That record still owns the old uniform table and hook bindings.
      // Dispose only a replaced binding; value animation keeps its program.
      if (previous && (previous.hook !== source.onBeforeCompile || previous.uniforms !== source.uniforms)) clone.dispose();
      copyMaterialState(source, clone);
      clone.onBeforeCompile = source.onBeforeCompile;
      clone.defines = source.defines;
      clone.side = side;
      clone.vertexColors = colors;
      // Sharing the whole table covers replaced uniforms and new graph inputs.
      // Three r91 caches the compiled uniform list, so schema changes recompile.
      if (source.uniforms) clone.uniforms = source.uniforms;
      if (index === capIndex) {
        clone.polygonOffset = true;
        clone.polygonOffsetFactor = 1;
        clone.polygonOffsetUnits = 1;
      }
      if (recompile) {
        clone.needsUpdate = true;
        material.signatures[index] = captureProgram(source);
      }
    }
    mesh.material = material.shown;
  }
  return { releaseMaterial, syncMaterial };
}

module.exports = { createFractureMaterials };
