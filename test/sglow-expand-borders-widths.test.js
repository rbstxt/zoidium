"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const support = require("../plugins/sglow-hq-v2-preview/support.js");

// Expand Borders pads the layer by the glow reach. A Glow Width or width
// multiplier from an expression can be NaN or negative, and neither may size
// a render target with a non-finite or shrunken pad.
function renderExpanded(cached) {
  const sizes = [];
  const target = (width, height) => ({
    width, height, texture: {}, viewport: { set() {} },
    clone() { return target(width, height); },
    setSize(w, h) { sizes.push([w, h]); this.width = w; this.height = h; },
    dispose() {},
  });
  class Vector2 { constructor() { this.x = 0; this.y = 0; } set(x, y) { this.x = x; this.y = y; return this; } copy(o) { return this.set(o.x, o.y); } clone() { return new Vector2().copy(this); } }
  const THREE = {
    Vector2,
    ShaderMaterial: class { constructor(options) { Object.assign(this, options); } dispose() {} },
    Scene: class { add() {} },
    Mesh: class { constructor(geometry) { this.geometry = geometry; } },
    PlaneBufferGeometry: class { dispose() {} },
    Camera: class {},
    NoBlending: 0,
  };
  class Compositor {
    renderLayer(layer) {
      for (const item of layer.effects) item.pass.render(renderer, this.writeBuffer, this.readBuffer);
      this.compositeScene();
    }
    compositeScene() {}
  }
  const PZ = { compositor: Compositor, effect: { group: class {} } };
  const renderer = {
    capabilities: { maxTextureSize: 16384 },
    getClearColor() { return { clone() { return this; } }; }, getClearAlpha: () => 1,
    setClearColor() {}, render() {},
  };
  const reads = [];
  const effect = {
    cached: { expandBorders: 1, glowWidth: 96, widthX: 1, widthY: 1, widthRed: 1, widthGreen: 1.2, widthBlue: 1.4, ...cached },
    pass: { enabled: true, uniforms: { uvScale: { value: new Vector2().set(1, 1) } }, render(_renderer, _write, read) { reads.push([read.width, read.height]); } },
  };
  const release = support.install(effect, PZ, THREE, {});
  try {
    const compositor = new Compositor();
    compositor.readBuffer = target(1920, 1080); compositor.writeBuffer = target(1920, 1080);
    const quad = { scale: new Vector2().set(1, 1), onBeforeRender: null };
    const layer = { effects: [effect], composite: { quad }, properties: { resolution: { get: () => [1920, 1080] } } };
    compositor.renderLayer(layer);
    return { sizes, reads };
  } finally {
    effect.borderResources?.dispose();
    release();
  }
}

test("S_Glow pads Expand Borders by the default glow reach", () => {
  // 96 x 1.4 native pixels rounds up to 135, plus the 4 pixel margin.
  const { reads } = renderExpanded({});
  assert.deepEqual(reads, [[1920 + 2 * 139, 1080 + 2 * 139]]);
});

for (const [label, cached] of [
  ["a NaN Glow Width", { glowWidth: NaN }],
  ["a NaN Width X and Width Y", { widthX: NaN, widthY: NaN }],
  ["a NaN channel width", { widthRed: NaN, widthGreen: NaN, widthBlue: NaN }],
  ["a negative Glow Width", { glowWidth: -5000 }],
  ["zero times an infinite width", { glowWidth: 0, widthX: Infinity, widthY: Infinity }],
]) {
  test(`S_Glow keeps only the margin for ${label}`, () => {
    const { sizes, reads } = renderExpanded(cached);
    for (const [width, height] of sizes) {
      assert.ok(Number.isFinite(width) && Number.isFinite(height), `target sized ${width}x${height}`);
    }
    assert.deepEqual(reads, [[1920 + 8, 1080 + 8]]);
  });
}

test("S_Glow caps an infinite width at the layer's reach", () => {
  const { reads } = renderExpanded({ glowWidth: Infinity });
  // The cap is three times half the layer size minus one native pixel.
  assert.deepEqual(reads, [[1920 + 2 * (3 * 959 + 4), 1080 + 2 * (3 * 539 + 4)]]);
});
