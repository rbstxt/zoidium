"use strict";

// The passes and targets of one effect.
function create(THREE, api, getAsset) {
  const passes = [], targets = [];
  const text = name => getAsset("text", "/plugins/native-fx/smart-motion-blur/" + name + ".glsl");
  const vertexShader = "varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";
  function pass(name, vertex) {
    const result = new THREE.ShaderPass(new THREE.ShaderMaterial({
      uniforms: {}, vertexShader: vertex ? text(vertex) : vertexShader, fragmentShader: text(name),
      blending: THREE.NoBlending, depthTest: false, depthWrite: false,
    }));
    passes.push(result);
    return result;
  }
  // Draws one point per four numbers in `candidate`. The nearest one stays.
  function points(name, vertex, candidate) {
    const scene = new THREE.Scene(), viewer = new THREE.Camera(), geometry = new THREE.BufferGeometry();
    geometry.addAttribute("position", new THREE.BufferAttribute(new Float32Array(candidate.length / 4 * 3), 3));
    geometry.addAttribute("candidate", new THREE.BufferAttribute(candidate, 4));
    const material = new THREE.ShaderMaterial({ uniforms: {}, vertexShader: text(vertex), fragmentShader: text(name), blending: THREE.NoBlending });
    const cloud = new THREE.Points(geometry, material);
    cloud.frustumCulled = false;
    scene.add(cloud);
    const result = { material, uniforms: material.uniforms, quad: cloud, render: (renderer, output) => renderer.render(scene, viewer, output, true) };
    passes.push(result);
    return result;
  }
  function target(width, height, { nearest = false, depthBuffer = false } = {}) {
    const filter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
    const result = api.createRenderTarget(THREE, width, height, {
      minFilter: filter, magFilter: filter, format: THREE.RGBAFormat, type: THREE.HalfFloatType,
      depthBuffer, stencilBuffer: false,
    });
    targets.push(result);
    return result;
  }
  function draw(renderer, renderPass, output, values) {
    for (const [key, value] of Object.entries(values)) {
      const uniform = renderPass.uniforms[key] ||= { value: Array.isArray(value) ? new THREE["Vector" + value.length]() : null };
      if (Array.isArray(value)) uniform.value.set(...value);
      else uniform.value = value;
    }
    renderPass.render(renderer, output, null, true);
  }
  function clearTargets() {
    for (const item of targets.splice(0)) api.disposeTarget(item);
  }
  // Core frees a replaced project through this owner. The next draw uploads
  // everything again if the project returns.
  function free() {
    for (const item of targets) api.disposeTarget(item);
    for (const item of passes) api.disposePass(item);
  }
  return { pass, points, target, draw, clearTargets, dispose: free, gpuOwner: { isZoidiumGpuOwner: true, dispose: free } };
}
module.exports = { create };
