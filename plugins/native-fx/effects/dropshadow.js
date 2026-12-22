"use strict";

// Drop Shadow: draw the layer alpha as a colored silhouette, blur it in two
// separable box-blur iterations, then composite it behind the layer. Scratch
// targets are layer-sized; uvScale is needed only while sampling the shared
// input buffer.

var zoidiumProjectOf = function (effect) {
  try { return effect.parentProject || null; } catch (_error) { return null; }
};

this.defaultName = "Drop Shadow";
this.propertyDefinitions = {
  enabled: {
    dynamic: true,
    name: "Enabled",
    type: PZ.property.type.OPTION,
    value: 1,
    items: "off;on",
  },
  color: {
    dynamic: true,
    name: "Shadow Color",
    type: PZ.property.type.COLOR,
    value: [0, 0, 0],
  },
  opacity: {
    dynamic: true,
    name: "Opacity",
    type: PZ.property.type.NUMBER,
    value: 0.5,
    max: 1,
    min: 0,
    step: 0.01,
  },
  angle: {
    dynamic: true,
    name: "Angle",
    type: PZ.property.type.NUMBER,
    value: 135,
    max: 360,
    min: 0,
    step: 1,
  },
  distance: {
    dynamic: true,
    name: "Distance",
    type: PZ.property.type.NUMBER,
    value: 10,
    max: 200,
    min: 0,
    step: 1,
  },
  blur: {
    dynamic: true,
    name: "Blur",
    type: PZ.property.type.NUMBER,
    value: 10,
    max: 50,
    min: 0,
    step: 0.5,
  },
};
this.properties.addAll(this.propertyDefinitions, this);

this.load = async function load(data) {
  const project = zoidiumProjectOf(this);
  if (!project) return;

  const passVertexShader = [
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
    "}",
  ].join("\n");
  const blurFragmentShader = [
    "precision highp float;",
    "uniform sampler2D tDiffuse;",
    "uniform vec2 uStep;",
    "varying vec2 vUv;",
    "float inside(vec2 uv) {",
    "  vec2 k = step(vec2(0.0), uv) * step(uv, vec2(1.0));",
    "  return k.x * k.y;",
    "}",
    "void main() {",
    "  vec4 sum = texture2D(tDiffuse, vUv);",
    "  float total = 1.0;",
    "  for (int i = 1; i <= 10; i++) {",
    "    vec2 d = uStep * float(i);",
    "    vec2 aUv = vUv + d;",
    "    vec2 bUv = vUv - d;",
    "    float a = inside(aUv);",
    "    float b = inside(bUv);",
    "    sum += texture2D(tDiffuse, aUv) * a + texture2D(tDiffuse, bUv) * b;",
    "    total += a + b;",
    "  }",
    "  gl_FragColor = sum / total;",
    "}",
  ].join("\n");
  const makeBlurMaterial = () => new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { type: "t", value: null },
      uStep: { type: "v2", value: new THREE.Vector2(0, 0) },
    },
    vertexShader: passVertexShader,
    fragmentShader: blurFragmentShader,
    transparent: false,
    premultipliedAlpha: true,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  });

  this.shadowMaterial = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      shadowColor: { value: new THREE.Vector3(0, 0, 0) },
      shadowOpacity: { value: 0.5 },
      offset: { value: new THREE.Vector2(0, 0) },
      uvScale: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: passVertexShader,
    fragmentShader: [
      "precision highp float;",
      "uniform sampler2D tDiffuse;",
      "uniform vec3 shadowColor;",
      "uniform float shadowOpacity;",
      "uniform vec2 offset;",
      "uniform vec2 uvScale;",
      "varying vec2 vUv;",
      "void main() {",
      "  vec2 layerUv = vUv - offset;",
      "  if (layerUv.x < 0.0 || layerUv.x > 1.0 || layerUv.y < 0.0 || layerUv.y > 1.0) {",
      "    gl_FragColor = vec4(0.0);",
      "    return;",
      "  }",
      "  vec4 texel = texture2D(tDiffuse, layerUv * uvScale);",
      "  float alpha = texel.a * shadowOpacity;",
      "  gl_FragColor = vec4(shadowColor * alpha, alpha);",
      "}",
    ].join("\n"),
    transparent: false,
    premultipliedAlpha: true,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  });
  this.shadowPass = new THREE.ShaderPass(this.shadowMaterial);

  this.compositeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      tOriginal: { value: null },
      tShadow: { value: null },
      uvScale: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: passVertexShader,
    fragmentShader: [
      "precision highp float;",
      "uniform sampler2D tOriginal;",
      "uniform sampler2D tShadow;",
      "uniform vec2 uvScale;",
      "varying vec2 vUv;",
      "void main() {",
      "  vec4 original = texture2D(tOriginal, vUv * uvScale);",
      "  vec4 shadow = texture2D(tShadow, vUv);",
      "  gl_FragColor = original + shadow * (1.0 - original.a);",
      "}",
    ].join("\n"),
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  });
  this.compositePass = new THREE.ShaderPass(this.compositeMaterial);

  this.blurMaterial_h = makeBlurMaterial();
  this.blurMaterial_v = makeBlurMaterial();
  const targetOptions = {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
  };
  // Shared target factory (zoidium/shared/gl.js, loaded before any plugin
  // code runs). Pinned by test/shared-helpers.test.js.
  const makeTarget = (width, height) => ZoidiumPluginApis.gl.createRenderTarget(THREE, width, height, targetOptions);
  this.shadowBuffer = makeTarget(1, 1);
  this.blurBuffer = makeTarget(1, 1);
  this.blurCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  this.blurScene = new THREE.Scene();
  this.blurQuad = new THREE.Mesh(
    new THREE.PlaneBufferGeometry(2, 2),
    this.blurMaterial_h,
  );
  this.blurScene.add(this.blurQuad);

  this.pass = {
    enabled: true,
    uniforms: { uvScale: { value: new THREE.Vector2(1, 1) } },
    needsSwap: true,
    clear: false,
    renderToScreen: false,
    render: (renderer, writeBuffer, readBuffer) => {
      const color = this.cachedColor || [0, 0, 0];
      const opacity = this.cachedOpacity ?? 0.5;
      if (!(opacity > 0)) {
        this.pass.needsSwap = false;
        return;
      }
      this.pass.needsSwap = true;

      const uvScale = this.pass.uniforms.uvScale.value;
      const width = Math.max(1, Math.round(readBuffer.width * uvScale.x));
      const height = Math.max(1, Math.round(readBuffer.height * uvScale.y));
      if (this.shadowBuffer.width !== width || this.shadowBuffer.height !== height) {
        this.shadowBuffer.setSize(width, height);
        this.blurBuffer.setSize(width, height);
      }

      const angle = this.cachedAngle ?? 135;
      const distance = this.cachedDistance ?? 10;
      const blur = this.cachedBlur ?? 10;
      const resolution = this.cachedResolution || [width, height];
      const radians = (angle * Math.PI) / 180;
      const offsetX = (Math.cos(radians) * distance) / resolution[0];
      const offsetY = (Math.sin(radians) * distance) / resolution[1];

      this.shadowPass.uniforms.tDiffuse.value = readBuffer.texture;
      this.shadowPass.uniforms.shadowColor.value.set(color[0], color[1], color[2]);
      this.shadowPass.uniforms.shadowOpacity.value = opacity;
      this.shadowPass.uniforms.offset.value.set(offsetX, -offsetY);
      this.shadowPass.uniforms.uvScale.value.copy(uvScale);
      this.shadowPass.render(renderer, this.shadowBuffer, readBuffer, false);

      if (blur > 0) {
        // Three 21-tap box iterations of the stock shader (step blur / 10)
        // have 1D variance 1.1 * blur^2. Two iterations of the same kernel
        // with step blur * sqrt(0.015) match it in 84 texture reads instead
        // of 126 and stay dense enough not to moiré.
        const spacing = blur * Math.sqrt(0.015);
        this.blurMaterial_h.uniforms.uStep.value.set(spacing / resolution[0], 0);
        this.blurMaterial_v.uniforms.uStep.value.set(0, spacing / resolution[1]);
        for (let iteration = 0; iteration < 2; iteration += 1) {
          this.blurQuad.material = this.blurMaterial_h;
          this.blurMaterial_h.uniforms.tDiffuse.value = this.shadowBuffer.texture;
          renderer.render(this.blurScene, this.blurCamera, this.blurBuffer, false);
          this.blurQuad.material = this.blurMaterial_v;
          this.blurMaterial_v.uniforms.tDiffuse.value = this.blurBuffer.texture;
          renderer.render(this.blurScene, this.blurCamera, this.shadowBuffer, false);
        }
      }

      this.compositePass.uniforms.tOriginal.value = readBuffer.texture;
      this.compositePass.uniforms.tShadow.value = this.shadowBuffer.texture;
      this.compositePass.uniforms.uvScale.value.copy(uvScale);
      this.compositePass.render(renderer, writeBuffer, null, false);
    },
  };
  this.properties.load(data && data.properties);
};

this.toJSON = function toJSON() {
  return { type: this.type, properties: this.properties };
};

this.unload = function unload() {
  if (this.shadowBuffer) this.shadowBuffer.dispose();
  if (this.blurBuffer) this.blurBuffer.dispose();
  if (this.blurMaterial_h) this.blurMaterial_h.dispose();
  if (this.blurMaterial_v) this.blurMaterial_v.dispose();
  if (this.shadowMaterial) this.shadowMaterial.dispose();
  if (this.compositeMaterial) this.compositeMaterial.dispose();
  if (this.blurQuad) this.blurQuad.geometry.dispose();
  if (this.shadowPass) this.shadowPass.quad.geometry.dispose();
  if (this.compositePass) this.compositePass.quad.geometry.dispose();
};

this.update = function update(frame) {
  if (!this.pass) return;
  this.cachedColor = this.properties.color.get(frame);
  this.cachedOpacity = this.properties.opacity.get(frame);
  this.cachedAngle = this.properties.angle.get(frame);
  this.cachedDistance = this.properties.distance.get(frame);
  this.cachedBlur = this.properties.blur.get(frame);
  this.pass.enabled = Number(this.properties.enabled.get(frame)) === 1;
};

this.resize = function resize() {
  if (this.parentLayer && this.parentLayer.properties) {
    this.cachedResolution = this.parentLayer.properties.resolution.get();
  }
};
