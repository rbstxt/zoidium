"use strict";

// Drawing steps for effects that need more than one pass. Render targets are
// created on first use, follow the size asked for and go away with dispose().
const VERTEX = "varying vec2 vUv;\nvoid main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}";
const HALF_FLOAT = ["OES_texture_half_float", "OES_texture_half_float_linear", "EXT_color_buffer_half_float"];
const UNIFORM = {
  sampler2D: () => null,
  float: () => 0,
  vec2: () => new THREE.Vector2(),
  vec3: () => new THREE.Vector3(),
};

function declaredUniforms(shader, shared) {
  const uniforms = {};
  for (const [, type, names] of shader.matchAll(/^uniform (\w+) ([^;]+);/gm)) {
    for (const name of names.split(",")) uniforms[name] = shared[name] || { value: UNIFORM[type]() };
  }
  return uniforms;
}

module.exports = function createPasses(shared = {}) {
  const scene = new THREE.Scene(), camera = new THREE.Camera();
  const geometry = new THREE.PlaneBufferGeometry(2, 2);
  const quad = new THREE.Mesh(geometry, null);
  quad.frustumCulled = false;
  scene.add(quad);
  const materials = [], targets = new Map();
  let type = null;
  return {
    material(body) {
      const fragmentShader = "precision highp float;\nvarying vec2 vUv;\n" + body;
      const material = new THREE.ShaderMaterial({
        uniforms: declaredUniforms(fragmentShader, shared), vertexShader: VERTEX, fragmentShader,
        depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      });
      materials.push(material);
      return material;
    },
    target(renderer, key, [width, height]) {
      let target = targets.get(key);
      if (target?.width === width && target.height === height) return target;
      target?.dispose();
      type ??= HALF_FLOAT.every((name) => renderer.extensions.get(name)) ? THREE.HalfFloatType : THREE.UnsignedByteType;
      target = ZoidiumPluginApis.gl.createRenderTarget(THREE, width, height, {
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat, type, depthBuffer: false, stencilBuffer: false,
      });
      targets.set(key, target);
      return target;
    },
    draw(renderer, material, output, values) {
      for (const [name, value] of Object.entries(values)) {
        const uniform = material.uniforms[name];
        if (Array.isArray(value)) uniform.value.fromArray(value);
        else uniform.value = value;
      }
      quad.material = material;
      renderer.render(scene, camera, output, true);
      return output;
    },
    dispose() {
      for (const target of targets.values()) target.dispose();
      targets.clear();
      for (const material of materials) material.dispose();
      geometry.dispose();
    },
  };
};

// Loads, updates and unloads one effect whose picture comes from
// draw(kit, renderer, output, frame). `frame` holds the property values, the
// input texture and the size of the layer in the input and in the project.
module.exports.install = function install(effect, { name, properties, shared, loaded }, start) {
  effect.defaultName = name;
  effect.propertyDefinitions = properties;
  effect.properties.addAll(properties, effect);
  let kit = null, values = {};
  effect.load = async function (data) {
    kit?.dispose();
    kit = module.exports(shared);
    const drawEffect = start(kit);
    this.pass = {
      enabled: true, needsSwap: true, clear: false, renderToScreen: false,
      uniforms: { uvScale: { value: new THREE.Vector2(1, 1) } },
      render: (renderer, writeBuffer, readBuffer) => {
        const uvScale = this.pass.uniforms.uvScale.value.toArray();
        const size = [readBuffer.width, readBuffer.height].map((v, i) => Math.max(1, Math.round(v * uvScale[i])));
        const resolution = this.parentLayer?.properties.resolution?.get();
        const layer = resolution?.[0] > 0 && resolution[1] > 0 ? resolution : size;
        // Preview pixels per layer pixel, so the look does not depend on preview quality.
        const scale = [size[0] / layer[0], size[1] / layer[1]];
        drawEffect(renderer, writeBuffer, { values, texture: readBuffer.texture, uvScale, size, layer, scale });
      },
    };
    this.properties.load(data && data.properties);
    loaded?.(this);
    this.update(0);
  };
  effect.update = function (frame) {
    if (!this.pass) return;
    values = {};
    for (const key of Object.keys(properties)) {
      const value = this.properties[key].get(frame);
      values[key] = Array.isArray(value) ? value.map(Number) : Number(value);
    }
    this.pass.enabled = values.enabled === 1;
  };
  effect.unload = function () {
    kit?.dispose();
    kit = this.pass = null;
  };
};

module.exports.number = (name, value) => ({ dynamic: true, name, type: PZ.property.type.NUMBER, value });
module.exports.option = (name, value, items) => ({ dynamic: true, name, type: PZ.property.type.OPTION, value, items });
module.exports.color = (name, value) => ({
  dynamic: true, group: true, name, type: PZ.property.type.COLOR,
  objects: ["R", "G", "B"].map((channel, i) => ({
    dynamic: true, name: channel, type: PZ.property.type.NUMBER, value: value[i], min: 0, max: 1,
  })),
});
