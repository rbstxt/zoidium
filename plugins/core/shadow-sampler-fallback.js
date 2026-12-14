(function installShadowSamplerFallback(global) {
  "use strict";

  // r91 declares one shadow map and one varying per directional, spot and point
  // light as soon as a single light casts shadows. With many lights the shader
  // exceeds the GPU's texture or varying limit, fails to link, and the object
  // disappears. Link it again without received shadows, so the object stays
  // visible and lit. The program object stays the same: r91 reads its uniforms
  // and attributes after linking.
  const DEFINE = /^#define USE_SHADOWMAP$/m;
  const SHADOW_MAPS = /\bsampler2D (?:directional|spot|point)ShadowMap\[\s*(\d+)\s*\]/g;

  function shadowLightCount(source) {
    let count = 0;
    for (const match of String(source).matchAll(SHADOW_MAPS)) count += Number(match[1]);
    return count;
  }

  // Returns the number of lights whose shadows were dropped, or 0.
  function relinkWithoutShadows(gl, link, program) {
    const shaders = gl.getAttachedShaders(program);
    if (!shaders || shaders.length !== 2) return 0;
    const sources = shaders.map(shader => gl.getShaderSource(shader));
    // A compile error belongs to the material. Leave its own message in place.
    if (!sources.every((source, index) => source && DEFINE.test(source)
      && gl.getShaderParameter(shaders[index], gl.COMPILE_STATUS))) return 0;
    const lights = Math.max(...sources.map(shadowLightCount));
    if (!lights) return 0;
    const compile = (list) => {
      shaders.forEach((shader, index) => { gl.shaderSource(shader, list[index]); gl.compileShader(shader); });
      link.call(gl, program);
      return gl.getProgramParameter(program, gl.LINK_STATUS);
    };
    // An empty line keeps the line numbers of any later message.
    if (compile(sources.map(source => source.replace(DEFINE, "")))) return lights;
    compile(sources);
    return 0;
  }

  function install(gl, onFallback) {
    if (!gl || typeof gl.linkProgram !== "function" || gl.linkProgram.__zoidiumShadowFallback) return false;
    const link = gl.linkProgram;
    function linkProgram(program) {
      link.call(this, program);
      if (this.getProgramParameter(program, this.LINK_STATUS) || this.isContextLost?.()) return;
      const lights = relinkWithoutShadows(this, link, program);
      if (lights) onFallback?.(lights);
    }
    linkProgram.__zoidiumShadowFallback = true;
    gl.linkProgram = linkProgram;
    return true;
  }

  function message(lights) {
    return `This scene has ${lights} lights, and each one uses a shadow texture. This GPU cannot fit them together with the object's material, so some objects are drawn without shadows on them. Use fewer lights, or turn off Cast shadows on every light.`;
  }

  const api = { install, message };
  if (typeof module === "object" && module.exports) { module.exports = api; return; }

  const THREE = global.THREE;
  const Native = THREE?.WebGLRenderer;
  if (typeof Native !== "function" || String(THREE.REVISION) !== "91" || Native.__zoidiumShadowFallback) return;
  const notified = new WeakSet();
  function onFallback(lights) {
    const project = global.CM?.project;
    console.warn(`[Zoidium] ${message(lights)}`);
    if (!project || notified.has(project)) return;
    notified.add(project);
    // Linking runs inside a render. Open the notice after the frame.
    global.setTimeout(() => global.ZoidiumUI?.notify?.({ title: "Too many lights for shadows", message: message(lights) }), 0);
  }
  // The preview, exports and thumbnails each create their own renderer.
  function WebGLRenderer(parameters) {
    Native.call(this, parameters);
    install(this.context, onFallback);
  }
  WebGLRenderer.prototype = Native.prototype;
  WebGLRenderer.__zoidiumShadowFallback = true;
  THREE.WebGLRenderer = WebGLRenderer;
})(typeof window !== "undefined" ? window : globalThis);
