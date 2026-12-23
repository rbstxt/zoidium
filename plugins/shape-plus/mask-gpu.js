"use strict";
// GPU layer-mask coverage.
//
// The same coverage the CPU reference raster (mask-raster.js) computes, drawn
// with the GPU: each mask's flattened path triangulates with earcut, renders
// white into a scratch target, grows or shrinks by its expansion, feathers
// through three box blurs and combines in order with the AE blend modes.
// Static masks cost ~0 per frame: re-renders happen only when the signature
// (geometry + expansion + feather + mode stack + resolution, see signatureOf)
// changes. An animated path changes it on every frame, so every step here has
// to be cheap.
//
// Expansion: the signed-distance convention is shared with mask-expansion.js
// (`coverage = clamp(0.5 + s + offset)`, half-coverage boundary). One quad per
// path segment covers the pixels near it, and a MAX blend keeps the nearest
// segment. Without EXT_blend_minmax the caller uses its CPU upload.
//
// Feather: a wide box blurs a smaller copy, which keeps the cost independent of
// the radius. The picture is smooth at that scale, so it stays close to the
// reference (see blurPlan).
//
// Orientation: mask row 0 (mask-space top) renders to the top framebuffer
// row, so texture v = 1 samples the top, exactly like the CPU DataTexture
// with flipY = true and the toUV conversion (v = 1 at top).
const { flattenPath } = require("./path.js");
const earcut = require("./vendor/earcut.js");
const { closeContour } = require("./mask-raster.js");
const { normalizeExpansion, flattenForExpansion } = require("./mask-expansion.js");

// Widest box half on each side of a pixel, in texels of the blurred copy.
const MAX_TAP = 32;
// Shared-cache budget: entries are small (coverage size), evicted oldest.
const MAX_CACHE_ENTRIES = 8;

// Vertices to coverage pixels: mask space (top-left, y down) at the
// coverage scale. The GPU renders scaled geometry into a scaled target, the
// same input the CPU raster takes. Expansion scales like feather (both are
// distances); missing expansion defaults to 0 so old projects pass through
// unchanged. Invalid values throw visibly instead of clamping.
function scaleEvaluated(evaluated, scale) {
  if (!Number.isFinite(scale) || !(scale > 0)) throw Error("Layer mask GPU needs a positive scale");
  return evaluated.map(entry => ({
    ...entry,
    vertices: entry.vertices.map(vertex => ({
      point: [vertex.point[0] * scale, vertex.point[1] * scale],
      in: [vertex.in[0] * scale, vertex.in[1] * scale],
      out: [vertex.out[0] * scale, vertex.out[1] * scale],
    })),
    feather: (entry.feather || 0) * scale,
    expansion: normalizeExpansion(entry ? entry.expansion : undefined) * scale,
  }));
}

// Cache key of everything that affects coverage pixels: geometry (with
// handles, which steer the flatten), closed state, combine parameters,
// expansion and the target size. Missing and explicit-zero expansion share
// the same key (both scale to 0). The same frame always evaluates to the
// same floats, so raw JSON is a stable key.
function signatureOf(scaled, width, height) {
  return JSON.stringify([width, height, scaled.map(entry => [
    entry.vertices.map(vertex => [...vertex.point, ...vertex.in, ...vertex.out]),
    entry.closed ? 1 : 0, entry.mode || "add", entry.feather || 0,
    entry.opacity === undefined ? 1 : entry.opacity, entry.invert ? 1 : 0,
    entry.enabled === false || entry.enabled === 0 ? 0 : 1,
    entry.expansion || 0,
  ])]);
}

// How a clamped 2r+1 box runs: `level` halvings of the picture first, then
// boxes reaching `half` texels to each side of a pixel center. A smaller copy
// has fewer pixels to blur, so it affords wider boxes and stays more exact.
function blurPlan(radius, width, height) {
  const clamped = Math.max(0, Math.min(Math.max(width, height), Math.round(radius)));
  let level = 0;
  while ((clamped + 0.5) / 2 ** level > Math.min(MAX_TAP, 8 * 2 ** Math.max(0, level - 1)) + 0.5) level++;
  return { level, half: (clamped + 0.5) / 2 ** level };
}

function createMaskGpu(THREE) {
  if (!THREE || !THREE.WebGLRenderTarget) throw Error("Layer masks need the Three.js runtime");
  const states = new WeakMap();
  const stats = { hits: 0, misses: 0, cpuFallbacks: 0, lastBuildMs: 0 };
  let forceCpu = false;

  // The compositor leaves autoClear enabled with its own clear color; our
  // passes overwrite every pixel they write, so skip the implicit clear
  // instead of depending on whatever color happens to be set.
  function withoutAutoClear(renderer, fn) {
    const autoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      return fn();
    } finally {
      try {
        renderer.autoClear = autoClear;
      } catch (_error) { /* Best effort. */ }
    }
  }

  function target(width, height, filter) {
    const renderTarget = new THREE.WebGLRenderTarget(width, height, {
      minFilter: filter, magFilter: filter,
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
      depthBuffer: false, stencilBuffer: false,
    });
    renderTarget.texture.generateMipmaps = false;
    return renderTarget;
  }

  function clearToTransparent(renderer, renderTarget) {
    let color = null, alpha = 1, hasColor = false;
    try {
      if (renderer.getClearColor) {
        color = renderer.getClearColor(new THREE.Color());
        hasColor = true;
      }
      if (renderer.getClearAlpha) alpha = renderer.getClearAlpha();
    } catch (_error) { /* Fixed-function state stays as-is. */ }
    try {
      if (renderer.setClearColor) renderer.setClearColor(0x000000, 0);
      renderer.clearTarget(renderTarget, true, false, false);
    } finally {
      try {
        if (renderer.setClearColor && hasColor) renderer.setClearColor(color, alpha);
      } catch (_error) { /* Best effort. */ }
    }
  }

  function stateFor(renderer) {
    let state = states.get(renderer);
    if (state) return state;
    const fillMaterial = new THREE.ShaderMaterial({
      vertexShader: "void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: "void main() { gl_FragColor = vec4(1.0); }",
      depthTest: false, depthWrite: false,
      // Masks author in top-left, y-down space while the fill camera maps
      // y = 0 to NDC +1: contours arrive clockwise in NDC and would be
      // backface-culled. Coverage wants the interior regardless of winding.
      side: THREE.DoubleSide,
    });
    // Coverage of one segment for a path that grows (r) or shrinks (g).
    const bandMaterial = new THREE.ShaderMaterial({
      uniforms: { uOffset: { value: 0 } },
      vertexShader: "attribute vec4 segment; varying vec4 vSegment; varying vec2 vPoint; void main() { vSegment = segment; vPoint = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: [
        "uniform float uOffset;",
        "varying vec4 vSegment;",
        "varying vec2 vPoint;",
        "void main() {",
        "  vec2 along = vSegment.zw - vSegment.xy, from = vPoint - vSegment.xy;",
        "  float d = length(from - along * clamp(dot(from, along) / max(dot(along, along), 1e-9), 0.0, 1.0));",
        "  gl_FragColor = vec4(clamp(0.5 - d + uOffset, 0.0, 1.0), clamp(0.5 - d - uOffset, 0.0, 1.0), 0.0, 1.0);",
        "}",
      ].join("\n"),
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    const quadVertex = "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
    const expandMaterial = new THREE.ShaderMaterial({
      uniforms: { tShape: { type: "t", value: null }, tBand: { type: "t", value: null } },
      vertexShader: quadVertex,
      fragmentShader: [
        "uniform sampler2D tShape, tBand;",
        "varying vec2 vUv;",
        "void main() {",
        "  vec2 band = texture2D(tBand, vUv).rg;",
        "  gl_FragColor = vec4(texture2D(tShape, vUv).a > 0.5 ? 1.0 - band.g : band.r);",
        "}",
      ].join("\n"),
      depthTest: false, depthWrite: false,
    });
    // Averages the four pixels under each pixel of the half-size copy.
    const halveMaterial = new THREE.ShaderMaterial({
      uniforms: { tSrc: { type: "t", value: null }, uTexel: { value: new THREE.Vector2(1, 1) } },
      vertexShader: quadVertex,
      fragmentShader: [
        "uniform sampler2D tSrc;",
        "uniform vec2 uTexel;",
        "varying vec2 vUv;",
        "void main() {",
        "  vec4 o = vec4(uTexel, -uTexel) * 0.25;",
        "  gl_FragColor = 0.25 * (texture2D(tSrc, vUv + o.xy) + texture2D(tSrc, vUv + o.zy) + texture2D(tSrc, vUv + o.xw) + texture2D(tSrc, vUv + o.zw));",
        "}",
      ].join("\n"),
      depthTest: false, depthWrite: false,
    });
    // Separable box blur: one axis per pass. The outermost tap may count in part.
    const blurMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tSrc: { type: "t", value: null },
        uStep: { value: new THREE.Vector2(1, 0) },
        uHalf: { value: 0.5 },
      },
      vertexShader: quadVertex,
      fragmentShader: [
        "uniform sampler2D tSrc;",
        "uniform vec2 uStep;",
        "uniform float uHalf;",
        "varying vec2 vUv;",
        "void main() {",
        "  vec4 sum = texture2D(tSrc, vUv);",
        "  for (int i = 1; i <= " + (MAX_TAP + 1) + "; i++) {",
        "    float weight = min(uHalf + 0.5 - float(i), 1.0);",
        "    if (weight <= 0.0) break;",
        "    sum += weight * (texture2D(tSrc, vUv + uStep * float(i)) + texture2D(tSrc, vUv - uStep * float(i)));",
        "  }",
        "  gl_FragColor = sum / (2.0 * uHalf);",
        "}",
      ].join("\n"),
      depthTest: false, depthWrite: false,
    });
    // AE combine of one blurred mask over the accumulation. uMode: 0 add,
    // 1 subtract, 2 intersect. uFirst ignores the base, matching the CPU
    // combine's isFirst rule (subtract starts at zero).
    const combineMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tBase: { type: "t", value: null },
        tMask: { type: "t", value: null },
        uOpacity: { value: 1 },
        uInvert: { value: 0 },
        uMode: { value: 0 },
        uFirst: { value: 1 },
      },
      vertexShader: quadVertex,
      fragmentShader: [
        "uniform sampler2D tBase;",
        "uniform sampler2D tMask;",
        "uniform float uOpacity;",
        "uniform float uInvert;",
        "uniform int uMode;",
        "uniform int uFirst;",
        "varying vec2 vUv;",
        "void main() {",
        "  float base = texture2D(tBase, vUv).a;",
        "  float alpha = texture2D(tMask, vUv).a * uOpacity;",
        "  if (uInvert > 0.5) alpha = 1.0 - alpha;",
        "  alpha = clamp(alpha, 0.0, 1.0);",
        "  float outA;",
        "  if (uFirst == 1) { outA = (uMode == 1) ? 0.0 : alpha; }",
        "  else if (uMode == 1) { outA = base * (1.0 - alpha); }",
        "  else if (uMode == 2) { outA = min(base, alpha); }",
        "  else { outA = base + alpha * (1.0 - base); }",
        "  gl_FragColor = vec4(1.0, 1.0, 1.0, outA);",
        "}",
      ].join("\n"),
      depthTest: false, depthWrite: false,
    });
    const quadScene = new THREE.Scene();
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blurMaterial);
    quad.frustumCulled = false;
    quadScene.add(quad);
    const fillScene = new THREE.Scene();
    // Mask y = 0 (top) maps to NDC +1 (top framebuffer row): texture v = 1
    // samples mask-space top, the same convention as the flipped CPU
    // upload and toUV. Bounds refresh per coverage size.
    const fillCamera = new THREE.OrthographicCamera(0, 1, 0, 1, -1, 1);
    state = {
      targets: null, width: 0, height: 0,
      materials: { fill: fillMaterial, band: bandMaterial, expand: expandMaterial, halve: halveMaterial, blur: blurMaterial, combine: combineMaterial },
      quadScene, quadCamera, quad, fillScene, fillCamera,
      entries: new Map(),
    };
    states.set(renderer, state);
    // A restored context has empty targets, so draw each coverage again.
    const canvas = renderer.domElement, restored = () => disposeRenderer(renderer);
    canvas?.addEventListener?.("webglcontextrestored", restored);
    state.unwatchContext = () => canvas?.removeEventListener?.("webglcontextrestored", restored);
    return state;
  }

  function ensureScratch(renderer, state, width, height) {
    if (state.targets && state.width === width && state.height === height) return;
    if (state.targets) {
      for (const key of Object.keys(state.targets)) state.targets[key].dispose();
    }
    state.targets = {
      shape: target(width, height, THREE.NearestFilter),
      blur: target(width, height, THREE.NearestFilter),
      accA: target(width, height, THREE.NearestFilter),
      accB: target(width, height, THREE.NearestFilter),
    };
    clearToTransparent(renderer, state.targets.accA);
    clearToTransparent(renderer, state.targets.accB);
    state.width = width;
    state.height = height;
    state.fillCamera.left = 0;
    state.fillCamera.right = width;
    state.fillCamera.top = 0;
    state.fillCamera.bottom = height;
    state.fillCamera.updateProjectionMatrix();
  }

  // Scratch targets most masks never need are made on first use.
  function scratch(state, name, width, height, filter) {
    return state.targets[name] ||= target(width, height, filter);
  }

  function drawQuad(renderer, state, material, destination) {
    state.quad.material = material;
    withoutAutoClear(renderer, () => renderer.render(state.quadScene, state.quadCamera, destination, false));
  }

  function drawTriangles(renderer, state, attributes, material, destination) {
    const geometry = new THREE.BufferGeometry();
    // Three r91 predates setAttribute/setIndex: addAttribute with a plain
    // BufferAttribute over the same layout, one triangle per three vertices.
    for (const [name, array, size] of attributes) geometry.addAttribute(name, new THREE.BufferAttribute(array, size));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    state.fillScene.add(mesh);
    try {
      // No auto-clear: the caller cleared the target to transparent black, and
      // the compositor's clear color is opaque.
      withoutAutoClear(renderer, () => renderer.render(state.fillScene, state.fillCamera, destination, false));
    } finally {
      state.fillScene.remove(mesh);
      geometry.dispose();
    }
  }

  // Triangulate one mask into the shape target. Returns false for degenerate
  // (zero-area) paths, which cover nothing, matching the CPU fill. The
  // fill material is double-sided: mask space is top-left, y-down, so
  // contours arrive clockwise in NDC and would otherwise be culled.
  function renderShape(renderer, state, entry) {
    const contour = closeContour(entry.vertices || [], !!entry.closed);
    if (contour.length < 3) return false;
    const flat = flattenPath({ vertices: contour, closed: true });
    if (flat.points.length < 3) return false;
    const coords = [];
    for (const point of flat.points) coords.push(point[0], point[1]);
    let indices;
    try {
      indices = earcut(coords, null, 2);
    } catch (_error) {
      return false;
    }
    if (!indices || indices.length < 3) return false;
    const positions = new Float32Array((indices.length / 3) * 9);
    for (let i = 0; i + 2 < indices.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const c = indices[i + k] * 2;
        positions[(i / 3) * 9 + k * 3] = coords[c];
        positions[(i / 3) * 9 + k * 3 + 1] = coords[c + 1];
        positions[(i / 3) * 9 + k * 3 + 2] = 0;
      }
    }
    if (!positions.length) return false;
    drawTriangles(renderer, state, [["position", positions, 3]], state.materials.fill, state.targets.shape);
    return true;
  }

  // Grow or shrink the drawn shape. Returns the target holding the result.
  function expand(renderer, state, entry, width, height) {
    const points = flattenForExpansion(entry.vertices, entry.closed);
    if (!points) return state.targets.shape;
    const pad = Math.abs(entry.expansion) + 1, corners = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
    const positions = new Float32Array(points.length * 18), segments = new Float32Array(points.length * 24);
    points.forEach((a, index) => {
      const b = points[(index + 1) % points.length], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const x = length ? (b[0] - a[0]) / length * pad : pad, y = length ? (b[1] - a[1]) / length * pad : 0;
      for (let k = 0; k < 6; k++) {
        const along = corners[k * 2], side = corners[k * 2 + 1], end = along < 0 ? a : b;
        positions.set([end[0] + along * x - side * y, end[1] + along * y + side * x, 0], index * 18 + k * 3);
        segments.set([a[0], a[1], b[0], b[1]], index * 24 + k * 4);
      }
    });
    const band = scratch(state, "band", width, height, THREE.NearestFilter), { materials } = state;
    clearToTransparent(renderer, band);
    materials.band.uniforms.uOffset.value = entry.expansion;
    drawTriangles(renderer, state, [["position", positions, 3], ["segment", segments, 4]], materials.band, band);
    materials.expand.uniforms.tShape.value = state.targets.shape.texture;
    materials.expand.uniforms.tBand.value = band.texture;
    drawQuad(renderer, state, materials.expand, state.targets.blur);
    return state.targets.blur;
  }

  // Three horizontal/vertical passes of the clamped box. Six passes between
  // two targets end in the first one, which is returned.
  function blur(renderer, state, source, radius, width, height) {
    const { level, half } = blurPlan(radius, width, height), { halve, blur: material } = state.materials;
    let read = source, write = source === state.targets.shape ? state.targets.blur : state.targets.shape;
    for (let step = 1; step <= level; step++) {
      const w = Math.ceil(width / 2 ** step), h = Math.ceil(height / 2 ** step);
      const smaller = scratch(state, "half" + step, w, h, THREE.LinearFilter);
      halve.uniforms.tSrc.value = read.texture;
      halve.uniforms.uTexel.value.set(1 / w, 1 / h);
      drawQuad(renderer, state, halve, smaller);
      read = smaller;
      if (step === level) write = scratch(state, "swap" + step, w, h, THREE.LinearFilter);
    }
    for (let pass = 0; pass < 6; pass++) {
      const vertical = pass % 2, size = vertical ? read.height : read.width;
      material.uniforms.tSrc.value = read.texture;
      material.uniforms.uStep.value.set(vertical ? 0 : 1 / size, vertical ? 1 / size : 0);
      // A size rounded up holds slightly smaller texels.
      material.uniforms.uHalf.value = half * size * 2 ** level / (vertical ? height : width);
      drawQuad(renderer, state, material, write);
      [read, write] = [write, read];
    }
    return read;
  }

  function combine(renderer, state, base, mask, entry, first, destination) {
    const material = state.materials.combine;
    material.uniforms.tBase.value = base.texture;
    material.uniforms.tMask.value = mask.texture;
    material.uniforms.uOpacity.value = entry.opacity === undefined ? 1 : entry.opacity;
    material.uniforms.uInvert.value = entry.invert ? 1 : 0;
    material.uniforms.uMode.value = entry.mode === "subtract" ? 1 : entry.mode === "intersect" ? 2 : 0;
    material.uniforms.uFirst.value = first ? 1 : 0;
    drawQuad(renderer, state, material, destination);
  }

  // A target for a new entry. An animated path needs one on every frame, so
  // take over the oldest entry's instead of allocating.
  function entryTargetFor(state, width, height) {
    let reused = null;
    while (state.entries.size >= MAX_CACHE_ENTRIES) {
      const [oldest, victim] = state.entries.entries().next().value;
      state.entries.delete(oldest);
      if (!reused && victim.width === width && victim.height === height) reused = victim;
      else victim.dispose();
    }
    return reused || target(width, height, THREE.LinearFilter);
  }

  // Render (or fetch) the coverage texture for already-scaled entries.
  // Returns null when the caller should use the CPU reference instead.
  function renderCoverage(renderer, scaled, width, height, signature) {
    if (!renderer || forceCpu) return null;
    const live = scaled.filter(entry => entry && entry.enabled !== false && entry.enabled !== 0);
    if (live.some(entry => entry.expansion) && renderer.extensions && !renderer.extensions.get("EXT_blend_minmax")) return null;
    const state = stateFor(renderer);
    const hit = state.entries.get(signature);
    if (hit) {
      state.entries.delete(signature);
      state.entries.set(signature, hit);
      stats.hits++;
      return hit.texture;
    }
    const started = Date.now();
    ensureScratch(renderer, state, width, height);
    const entryTarget = entryTargetFor(state, width, height);
    // A failed pass (a lost context, a driver error) makes the caller fall
    // back to the CPU path; the target never reaches the cache, so free it.
    try {
      if (live.length) {
        let base = state.targets.accA, next = state.targets.accB;
        live.forEach((entry, index) => {
          clearToTransparent(renderer, state.targets.shape);
          const drawn = renderShape(renderer, state, entry);
          let mask = state.targets.shape;
          if (drawn && entry.expansion) mask = expand(renderer, state, entry, width, height);
          if (drawn && Math.round(entry.feather || 0) > 0) mask = blur(renderer, state, mask, entry.feather, width, height);
          combine(renderer, state, base, mask, entry, index === 0, index === live.length - 1 ? entryTarget : next);
          const swap = base;
          base = next;
          next = swap;
        });
      } else {
        clearToTransparent(renderer, entryTarget);
      }
    } catch (error) {
      try {
        entryTarget.dispose();
      } catch (_error) { /* The original error is what matters. */ }
      throw error;
    }
    state.entries.set(signature, entryTarget);
    stats.misses++;
    stats.lastBuildMs = Date.now() - started;
    return entryTarget.texture;
  }

  function disposeRenderer(renderer) {
    const state = states.get(renderer);
    if (!state) return;
    state.unwatchContext();
    if (state.targets) for (const key of Object.keys(state.targets)) state.targets[key].dispose();
    for (const entry of state.entries.values()) {
      try {
        entry.dispose();
      } catch (_error) { /* ignore */ }
    }
    state.entries.clear();
    state.quad.geometry.dispose();
    for (const material of Object.values(state.materials)) material.dispose();
    states.delete(renderer);
  }

  return {
    hasCoverage(renderer, signature, texture) {
      return states.get(renderer)?.entries.get(signature)?.texture === texture;
    },
    coverageTexture(renderer, scaled, width, height, signature) {
      try {
        return renderCoverage(renderer, scaled, width, height, signature);
      } catch (_error) {
        stats.cpuFallbacks++;
        return null;
      }
    },
    setForceCpu(value) { forceCpu = !!value; },
    stats() { return { ...stats }; },
    disposeRenderer,
  };
}

// One GPU coverage cache per bundle: mask rendering and the Shader+ Path
// sampling API share it, so a mask driving both a layer composite and a
// shader binds the same texture. The first THREE runtime wins; Shape+ and
// its consumers always pass the page runtime.
let shared = null;
function sharedGpu(THREE) {
  if (!shared) shared = createMaskGpu(THREE);
  return shared;
}

module.exports = { createMaskGpu, sharedGpu, scaleEvaluated, signatureOf, blurPlan, MAX_TAP, MAX_CACHE_ENTRIES };
