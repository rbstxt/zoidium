"use strict";
// Run with node tools/check-camera-dof.js after installing Playwright Chromium.
const assert = require("node:assert/strict");
const h = require("../test/camera-plus-harness.js");
function shader(src) {
  const parts = {},
    { THREE } = h.createContext();
  new Function("PZ", "THREE", "parts", src)(null, THREE, parts);
  const D = parts.dof.createSceneDofClass(THREE);
  return new D().material.fragmentShader;
}
(async () => {
  const browser = await require("playwright").chromium.launch();
  try {
    const page = await browser.newPage();
    // The opaque center of a 20 px fragment has a 2.16 px blur disc.
    // A distant shard can increase the search radius up to 54 px without
    // changing the center's coverage. Feed that tile maximum directly.
    const coverage = await page.evaluate(
      (fs) => {
        const c = document.createElement("canvas");
        c.width = c.height = 1;
        const g = c.getContext("webgl"),
          p = g.createProgram();
        function add(type, source) {
          const s = g.createShader(type);
          g.shaderSource(s, source);
          g.compileShader(s);
          if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(s));
          g.attachShader(p, s);
        }
        add(
          g.VERTEX_SHADER,
          "varying vec2 vUv,vUvScaled;void main(){vUv=vUvScaled=vec2(0.5);gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=1.;}",
        );
        add(g.FRAGMENT_SHADER, "precision highp float;\n" + fs);
        g.linkProgram(p);
        if (!g.getProgramParameter(p, g.LINK_STATUS)) throw Error(g.getProgramInfoLog(p));
        g.useProgram(p);
        const u = (k) => g.getUniformLocation(p, k);
        for (const [k, v] of Object.entries({
          orthographic: 1,
          near: 1,
          far: 201,
          aperture: 3,
          focusDistance: 100,
          farBlurLevel: 0.16,
        }))
          g.uniform1f(u(k), v);
        g.uniform2f(u("resolution"), 1080, 1080);
        g.uniform2f(u("uvScale"), 1, 1);
        g.uniform2f(u("tileCount"), 1, 1);
        function tex(k, i, n, b) {
          g.activeTexture(g.TEXTURE0 + i);
          g.bindTexture(g.TEXTURE_2D, g.createTexture());
          for (const a of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER])
            g.texParameteri(g.TEXTURE_2D, a, g.NEAREST);
          for (const a of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T])
            g.texParameteri(g.TEXTURE_2D, a, g.CLAMP_TO_EDGE);
          g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, n, n, 0, g.RGBA, g.UNSIGNED_BYTE, b);
          g.uniform1i(u(k), i);
        }
        const color = new Uint8Array(1080 * 1080 * 4);
        for (let y = 530; y < 550; y++) color.fill(255, (1080 * y + 530) * 4, (1080 * y + 550) * 4);
        tex("tColor", 0, 1080, color);
        tex("tDepth", 1, 1, new Uint8Array([0, 0, 0, 255]));
        return [12, 32, 64, 128, 255].map((t) => {
          tex("tTiles", 2, 1, new Uint8Array([t, 0, 0, 255]));
          g.drawArrays(g.POINTS, 0, 1);
          const b = new Uint8Array(4);
          g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, b);
          return b[3];
        });
      },
      shader(h.readPluginSource("scene-dof.js")),
    );
    assert.deepEqual(
      coverage,
      [255, 255, 255, 255, 255],
      "Neighboring blur must not punch holes in an opaque fragment",
    );
  } finally {
    await browser.close();
  }
})();
