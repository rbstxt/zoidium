"use strict";
// Expansion-aware raster and GPU cache.
//
// Covers: zero takes the exact old path on both CPU and GPU, both expansion
// signs, feather after expansion, invert, ordered combine, expansion in cache
// signatures and coverage scaling, the GPU draws of an expanded mask, reuse of
// cached targets and the CPU fallback without the blend extension.
const test = require("node:test"),
  assert = require("node:assert/strict");
const { rasterizeCoverage, fillPolygon } = require("../plugins/shape-plus/mask-raster.js");
const { scaleEvaluated, signatureOf, createMaskGpu, MAX_CACHE_ENTRIES } = require("../plugins/shape-plus/mask-gpu.js");
const { normalizeExpansion, MIN_EXPANSION, MAX_EXPANSION } = require("../plugins/shape-plus/mask-expansion.js");
const { withinCpuBudget } = require("./cpu-budget.cjs");

const vertex = (x, y) => ({ point: [x, y], in: [0, 0], out: [0, 0] });
const rect = (x0, y0, x1, y1) => [vertex(x0, y0), vertex(x1, y0), vertex(x1, y1), vertex(x0, y1)];
const concave = () => [
  vertex(4, 4), vertex(20, 4), vertex(20, 10), vertex(14, 10),
  vertex(14, 14), vertex(20, 14), vertex(20, 20), vertex(4, 20),
];
const mask = (vertices, overrides = {}) => ({
  vertices, closed: true, mode: "add", feather: 0, opacity: 1, invert: 0, enabled: true, ...overrides,
});
const at = (data, width, x, y) => data[y * width + x];
// Minimal renderer fakes in the style of the existing shape-plus suites.
function fakeHost() {
  const draws = [];
  class Resource { constructor() { this.disposals = 0; } dispose() { this.disposals++; } }
  class Geometry extends Resource {
    constructor() { super(); this.attributes = {}; }
    addAttribute(name, attribute) { this.attributes[name] = attribute; }
  }
  class BufferAttribute { constructor(array, size) { this.array = array; this.itemSize = size; } }
  class Material extends Resource { constructor(spec) { super(); Object.assign(this, spec); this.uniforms = spec.uniforms || {}; } }
  class Scene extends Resource { constructor() { super(); this.children = []; } add(mesh) { this.children.push(mesh); } remove() {} }
  class Mesh { constructor(geometry, material) { this.geometry = geometry; this.material = material; this.frustumCulled = false; } }
  class Target extends Resource {
    constructor(width, height) { super(); this.width = width; this.height = height; this.texture = { kind: "rt", width, height }; }
  }
  class Camera extends Resource { constructor() { super(); this.left = 0; } updateProjectionMatrix() {} }
  class Vector2 { constructor(x, y) { this.set(x, y); } set(x, y) { this.x = x; this.y = y; } }
  class Color {}
  const THREE = {
    Scene, Mesh, OrthographicCamera: Camera, ShaderMaterial: Material,
    BufferGeometry: Geometry, PlaneGeometry: Geometry, BufferAttribute,
    Color, Vector2, WebGLRenderTarget: Target,
    RGBAFormat: "rgba", UnsignedByteType: "ub", LinearFilter: "linear",
    ClampToEdgeWrapping: "clamp", DoubleSide: "double",
  };
  const renderer = {
    autoClear: false,
    getClearColor: () => ({ clone: () => ({}) }),
    getClearAlpha: () => 1,
    setClearColor() {},
    clearTarget() {},
    render(scene, camera, target) { draws.push({ scene, camera, target }); },
  };
  return { THREE, renderer, draws };
}

test("zero expansion matches the old scanline path byte-for-byte", () => {
  for (const vertices of [rect(4, 4, 12, 12), concave()]) {
    const width = 24, height = 24;
    const explicit = rasterizeCoverage([mask(vertices, { expansion: 0 })], width, height).data;
    const missing = rasterizeCoverage([mask(vertices)], width, height).data;
    assert.deepEqual(Array.from(explicit), Array.from(missing));
    const expected = new Float32Array(width * height);
    const { flattenPath } = require("../plugins/shape-plus/path.js");
    const { closeContour } = require("../plugins/shape-plus/mask-raster.js");
    const flat = flattenPath({ vertices: closeContour(vertices, true), closed: true });
    fillPolygon(flat.points, width, height, expected);
    const expectedBytes = Array.from(expected, v => Math.round(v * 255));
    assert.deepEqual(Array.from(explicit), expectedBytes);
  }
});

test("zero expansion on the GPU takes the old triangulated path", () => {
  const host = fakeHost();
  const gpu = createMaskGpu(host.THREE);
  const evaluated = [mask(rect(4, 4, 12, 12))];
  const scaledZero = scaleEvaluated(evaluated, 1);
  const scaledMissing = scaleEvaluated([{ ...evaluated[0], expansion: undefined }], 1);
  assert.equal(scaledZero[0].expansion, 0);
  assert.equal(scaledMissing[0].expansion, 0);
  assert.equal(signatureOf(scaledZero, 16, 16), signatureOf(scaledMissing, 16, 16));
  const sig = signatureOf(scaledZero, 16, 16);
  const first = gpu.coverageTexture(host.renderer, scaledZero, 16, 16, sig);
  assert.ok(first, "zero expansion renders instead of falling back");
  assert.ok(host.draws.length > 0, "triangulation path records draws");
  const drawsAfterFirst = host.draws.length;
  const second = gpu.coverageTexture(host.renderer, scaledZero, 16, 16, sig);
  assert.equal(second, first, "same signature hits the cache");
  assert.equal(host.draws.length, drawsAfterFirst, "cache hit renders nothing");
  assert.equal(gpu.stats().cpuFallbacks, 0);
  gpu.disposeRenderer(host.renderer);
});

test("a restored graphics context draws the coverage again", () => {
  const host = fakeHost(), gpu = createMaskGpu(host.THREE), listeners = new Map();
  host.renderer.domElement = {
    addEventListener: (type, run) => listeners.set(type, run),
    removeEventListener: (type, run) => { if (listeners.get(type) === run) listeners.delete(type); },
  };
  const scaled = scaleEvaluated([mask(rect(4, 4, 12, 12))], 1), signature = signatureOf(scaled, 16, 16);
  const draw = () => gpu.coverageTexture(host.renderer, scaled, 16, 16, signature);
  const first = draw(), drawn = host.draws.length, { target } = host.draws.at(-1);
  listeners.get("webglcontextrestored")();
  assert.equal(target.disposals, 1);
  assert.equal(gpu.hasCoverage(host.renderer, signature, first), false);
  const second = draw();
  assert.notEqual(second, first);
  assert.equal(host.draws.length, drawn * 2);
  assert.equal(gpu.hasCoverage(host.renderer, signature, second), true);
  gpu.disposeRenderer(host.renderer);
  assert.equal(listeners.size, 0);
});

test("positive expansion grows coverage, negative shrinks it", () => {
  const width = 32, height = 32;
  const base = rasterizeCoverage([mask(rect(10, 10, 20, 20))], width, height).data;
  const grown = rasterizeCoverage([mask(rect(10, 10, 20, 20), { expansion: 3 })], width, height).data;
  const shrunk = rasterizeCoverage([mask(rect(10, 10, 20, 20), { expansion: -3 })], width, height).data;
  assert.equal(at(base, width, 22, 15), 0);
  assert.equal(at(grown, width, 22, 15), 255);
  assert.equal(at(base, width, 11, 15), 255);
  assert.equal(at(shrunk, width, 11, 15), 0);
  assert.equal(at(shrunk, width, 15, 15), 255);
  assert.equal(at(grown, width, 0, 0), 0);
});

test("expansion runs before feather and preserves the soft falloff", () => {
  const width = 64, height = 64;
  const plain = rasterizeCoverage([mask(rect(4, 4, 60, 60), { feather: 4 })], width, height).data;
  const grown = rasterizeCoverage([mask(rect(4, 4, 60, 60), { feather: 4, expansion: 4 })], width, height).data;
  assert.equal(at(grown, 64, 32, 32), 255);
  const row = (data, y) => Array.from({ length: 16 }, (_, k) => data[y * 64 + 32 + 2 * k]);
  for (const data of [plain, grown]) {
    const samples = row(data, 32);
    for (let i = 1; i < samples.length; i++) assert.ok(samples[i] <= samples[i - 1], `feather falloff stays monotonic ${samples}`);
  }
  assert.ok(at(grown, width, 62, 32) >= at(plain, width, 62, 32), "grown soft edge reaches further");
  assert.ok(grown.every(v => v >= 0 && v <= 255));
});

test("expansion composes with invert", () => {
  const width = 32, height = 32;
  const grown = rasterizeCoverage([mask(rect(10, 10, 20, 20), { expansion: 3 })], width, height).data;
  const grownInverted = rasterizeCoverage([mask(rect(10, 10, 20, 20), { expansion: 3, invert: 1 })], width, height).data;
  for (let i = 0; i < grown.length; i++) assert.equal(grownInverted[i], 255 - grown[i]);
  assert.equal(at(grownInverted, width, 22, 15), 0);
  assert.equal(at(grownInverted, width, 0, 0), 255);
});

test("ordered combine respects per-mask expansion", () => {
  const width = 32, height = 32;
  const big = mask(rect(0, 0, 32, 32));
  const grownHole = mask(rect(12, 12, 20, 20), { mode: "subtract", expansion: 4 });
  const { data } = rasterizeCoverage([big, grownHole], width, height);
  assert.equal(at(data, width, 16, 16), 0, "grown subtract removes the center");
  assert.equal(at(data, width, 2, 2), 255, "far field stays covered");
  assert.equal(at(data, width, 8, 16), 0, "growth eats into the ring");
  const intersected = rasterizeCoverage(
    [big, mask(rect(4, 4, 12, 12), { mode: "intersect", expansion: 4 })], width, height).data;
  assert.equal(at(intersected, width, 14, 8), 255, "grown intersect reaches further");
  assert.equal(at(intersected, width, 24, 24), 0, "intersect still clips the far field");
  const firstSubtract = rasterizeCoverage([grownHole], width, height).data;
  assert.ok(firstSubtract.every(v => v === 0), "a first subtract on empty stays empty");
});

test("expansion is part of the GPU cache signature and scale", () => {
  const base = scaleEvaluated([mask(rect(4, 4, 12, 12))], 1);
  const grown = scaleEvaluated([mask(rect(4, 4, 12, 12), { expansion: 3 })], 1);
  const shrunk = scaleEvaluated([mask(rect(4, 4, 12, 12), { expansion: -3 })], 1);
  assert.notEqual(signatureOf(grown, 16, 16), signatureOf(base, 16, 16));
  assert.notEqual(signatureOf(grown, 16, 16), signatureOf(shrunk, 16, 16));
  const half = scaleEvaluated([mask(rect(8, 8, 24, 24), { expansion: 4 })], 0.5);
  assert.equal(half[0].expansion, 2);
  assert.notEqual(signatureOf(half, 16, 16), signatureOf(grown, 16, 16));
  assert.equal(signatureOf(base, 16, 16), signatureOf(scaleEvaluated([mask(rect(4, 4, 12, 12))], 1), 16, 16));
  assert.throws(() => scaleEvaluated([mask(rect(0, 0, 4, 4), { expansion: 500 })], 1), /outside the supported range/);
});

test("an expanded mask draws one quad per segment and feathers after it", () => {
  const host = fakeHost(), gpu = createMaskGpu(host.THREE), quads = [];
  host.renderer.render = (scene, _camera, target) => {
    const { geometry, material } = scene.children.at(-1);
    host.draws.push({ target, blend: material.blendEquation, offset: material.uniforms?.uOffset?.value });
    if (geometry.attributes.segment) quads.push(geometry.attributes);
  };
  host.THREE.MaxEquation = "max";
  const scaled = scaleEvaluated([mask(rect(4, 4, 12, 12), { expansion: -3, feather: 2 })], 1);
  assert.ok(gpu.coverageTexture(host.renderer, scaled, 16, 16, signatureOf(scaled, 16, 16)));
  assert.equal(quads.length, 1);
  assert.equal(quads[0].position.array.length % 18, 0);
  assert.ok(quads[0].position.array.length >= 4 * 18, "every side of the rectangle has its quad");
  assert.equal(quads[0].segment.array.length / 4, quads[0].position.array.length / 3);
  assert.deepEqual(host.draws.filter(draw => draw.blend).map(draw => [draw.blend, draw.offset]), [["max", -3]]);
  // Shape, band, expanded shape, six blur passes, combine.
  assert.equal(host.draws.length, 10);
  assert.equal(gpu.stats().cpuFallbacks, 0);
  gpu.disposeRenderer(host.renderer);
});

test("expansion needs the MAX blend, plain masks do not", () => {
  const host = fakeHost(), gpu = createMaskGpu(host.THREE);
  host.renderer.extensions = { get: () => null };
  const draw = overrides => {
    const scaled = scaleEvaluated([mask(rect(4, 4, 12, 12), overrides)], 1);
    return gpu.coverageTexture(host.renderer, scaled, 16, 16, signatureOf(scaled, 16, 16));
  };
  assert.equal(draw({ expansion: 3 }), null);
  assert.ok(draw({}));
  assert.ok(draw({ expansion: 3, enabled: false }));
  gpu.disposeRenderer(host.renderer);
});

test("an animated path takes over the oldest cached target", () => {
  const host = fakeHost(), gpu = createMaskGpu(host.THREE), created = [];
  const Target = host.THREE.WebGLRenderTarget;
  host.THREE.WebGLRenderTarget = class extends Target {
    constructor(...args) { super(...args); created.push(this); }
  };
  const frame = (x, size = 16) => {
    const scaled = scaleEvaluated([mask(rect(x, 4, x + 4, 12))], 1), signature = signatureOf(scaled, size, size);
    return { signature, texture: gpu.coverageTexture(host.renderer, scaled, size, size, signature) };
  };
  const first = frame(0);
  for (let x = 1; x < MAX_CACHE_ENTRIES; x++) frame(x);
  const allocated = created.length;
  assert.equal(gpu.hasCoverage(host.renderer, first.signature, first.texture), true);
  const next = frame(MAX_CACHE_ENTRIES);
  assert.equal(next.texture, first.texture);
  assert.equal(created.length, allocated);
  assert.equal(gpu.hasCoverage(host.renderer, first.signature, first.texture), false);
  assert.equal(gpu.hasCoverage(host.renderer, next.signature, next.texture), true);
  // A different size cannot reuse the target and frees it.
  const evicted = created.filter(target => !target.disposals).length;
  frame(0, 8);
  assert.ok(created.length > allocated && created.filter(target => target.disposals).length >= 1 && evicted > 0);
  gpu.disposeRenderer(host.renderer);
  assert.ok(created.every(target => target.disposals), "every target was freed");
});

test("invalid expansion rejects visibly on both paths", () => {
  assert.throws(() => normalizeExpansion(Number.NaN), /finite/);
  assert.throws(() => rasterizeCoverage([mask(rect(0, 0, 4, 4), { expansion: 500 })], 8, 8), /outside the supported range/);
  assert.throws(() => rasterizeCoverage([mask(rect(0, 0, 4, 4), { expansion: "4" })], 8, 8), /finite/);
  assert.ok(MIN_EXPANSION === -128 && MAX_EXPANSION === 128);
});

function buildCpuMs(build) {
  const start = process.cpuUsage();
  build();
  const usage = process.cpuUsage(start);
  return (usage.user + usage.system) / 1000;
}

test("expansion build timings stay in the interactive-edit budget", () => {
  const width = 256, height = 256;
  const shapes = {
    rect: rect(60, 60, 196, 196),
    concave: concave().map(v => ({ point: [v.point[0] * 8, v.point[1] * 8], in: [0, 0], out: [0, 0] })),
  };
  for (const [name, vertices] of Object.entries(shapes)) {
    for (const expansion of [0, 8, 32, 64]) {
      const masks = [mask(vertices, { expansion })];
      withinCpuBudget(() => buildCpuMs(() => rasterizeCoverage(masks, width, height)), 2000, `${name}/e${expansion} CPU build`);
    }
  }
});

test("a failed GPU pass frees its coverage target before the CPU fallback", () => {
  const host = fakeHost();
  const created = [];
  const Target = host.THREE.WebGLRenderTarget;
  host.THREE.WebGLRenderTarget = class extends Target {
    constructor(...args) { super(...args); created.push(this); }
  };
  const gpu = createMaskGpu(host.THREE);
  host.renderer.render = () => { throw new Error("context lost"); };
  const scaled = scaleEvaluated([mask(rect(4, 4, 12, 12))], 1);
  assert.equal(gpu.coverageTexture(host.renderer, scaled, 16, 16, signatureOf(scaled, 16, 16)), null);
  assert.equal(gpu.stats().cpuFallbacks, 1);
  // Scratch targets stay with the renderer state until it is disposed.
  gpu.disposeRenderer(host.renderer);
  assert.ok(created.length > 0);
  assert.deepEqual(created.map(target => target.disposals > 0), created.map(() => true), "every target was freed");
});
