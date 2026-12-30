(function installViewportShading(window) {
  "use strict";

  const { PZ, THREE, document } = window;
  const viewport = PZ.ui.viewport.prototype;
  const modes = ["Rendered", "Solid", "Wireframe"];
  const key = "zoidium.viewport-shading." + (window.ZOIDIUM_LAYOUT || "clipmaker");

  function activeMode(view) {
    const mode = view.shadingSelect?.value;
    return mode === "Solid" || mode === "Wireframe" ? mode : null;
  }

  function addSelect(view) {
    const camera = document.querySelector('.toolbarpanel button[title="editing camera (c)"]');
    if (!camera) {
      // The first editChanged runs in the viewport constructor, before the toolbar exists.
      if (!view.shadingSelectRetried) {
        view.shadingSelectRetried = true;
        window.setTimeout(() => view.editChanged(), 0);
      }
      return;
    }
    const select = view.shadingSelect = document.createElement("select");
    select.className = "pz-inputbox";
    select.title = "Viewport shading";
    select.setAttribute("aria-label", select.title);
    select.style.cssText = "flex:none;width:96px;height:24px;vertical-align:middle";
    for (const mode of modes) select.add(new window.Option(mode));
    // Only the editing camera remembers its mode. The project camera always starts in Rendered,
    // so a project never opens without its materials.
    view.shadingModes = { editing: "Rendered", project: "Rendered" };
    try {
      const saved = window.localStorage.getItem(key);
      if (modes.includes(saved)) view.shadingModes.editing = saved;
    } catch { /* Storage is optional. */ }
    select.onchange = () => {
      view.shadingModes[view.renderMode ? "editing" : "project"] = select.value;
      if (view.renderMode) {
        try { window.localStorage.setItem(key, select.value); } catch { /* Keep the session choice. */ }
      }
      view.lastFrame = -1; // A paused preview skips frames it already drew.
      select.blur();
    };
    camera.after(select);
  }

  const editChanged = viewport.editChanged;
  viewport.editChanged = function () {
    editChanged.call(this);
    this.renderer.__zoidiumViewportShading = () => activeMode(this);
    if (!this.shadingSelect) addSelect(this);
    if (this.shadingSelect) this.shadingSelect.value = this.shadingModes[this.renderMode ? "editing" : "project"];
  };

  const previews = new WeakMap();
  function preview(source, points) {
    let material = previews.get(source);
    if (!material) {
      // Native particles, Particular and Form calculate positions and sizes in the vertex shader.
      material = points ? new THREE.ShaderMaterial({
        vertexShader: source.vertexShader.replace(/}\s*$/, "gl_PointSize = min(gl_PointSize, 4.0); }"),
        fragmentShader: "varying vec4 vColor; void main(){ gl_FragColor = vColor; }",
        uniforms: source.uniforms, transparent: true, depthWrite: false,
      }) : new THREE.ShaderMaterial({
        uniforms: { tint: { value: new THREE.Color() }, mask: { value: null }, cutoff: { value: 0 } },
        vertexShader: `
          varying float light;
          varying vec2 coords;
          void main() {
            coords = uv;
            light = 0.3 + 0.7 * abs(normalize(normalMatrix * normal).z);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 tint;
          varying float light;
          varying vec2 coords;
          uniform sampler2D mask;
          uniform float cutoff;
          void main() {
            if (cutoff > 0.0 && texture2D(mask, coords).a < cutoff) discard;
            gl_FragColor = vec4(tint * light, 1.0);
          }`,
        side: THREE.DoubleSide,
      });
      previews.set(source, material);
      source.addEventListener("dispose", function release() {
        source.removeEventListener("dispose", release);
        previews.delete(source);
        material.dispose();
      });
    }
    if (points) {
      // Emitter distribution and layer inputs can change while the editor stays in Solid.
      const signature = JSON.stringify(source.defines);
      if (material.previewDefines !== signature) {
        material.previewDefines = signature;
        material.defines = source.defines;
        material.needsUpdate = true;
      }
    }
    return material;
  }

  function skip() {}
  function update(view, frame, colors) {
    const layer = view.layer, saved = [];
    function suspend(object, replacement = skip) {
      saved.push([object, Object.getOwnPropertyDescriptor(object, "update")]);
      object.update = replacement;
    }
    function readColor(time) {
      if (this.properties.color) colors.set(this.threeObj, this.properties.color.get(time));
    }
    function visit(objects) {
      for (const object of objects) {
        if (object.objects) visit(object.objects);
        if (object.material instanceof PZ.material) suspend(object.material, readColor);
        if (object.frontMaterials?.[0]) suspend(object.frontMaterials[0], readColor);
        if (object.sideMaterials?.[0]) suspend(object.sideMaterials[0], readColor);
      }
    }
    try {
      suspend(layer.motionBlur);
      for (const effect of layer.effects) suspend(effect);
      visit(layer.objects);
      layer.update(frame);
    } finally {
      for (let i = saved.length - 1; i >= 0; i--) {
        const [object, descriptor] = saved[i];
        if (descriptor) Object.defineProperty(object, "update", descriptor);
        else delete object.update;
      }
    }
  }

  function drawShaded(renderer, camera, scene, target, mode, colors, draw) {
    const shadows = renderer.shadowMap.render, direct = renderer.renderBufferDirect;
    renderer.shadowMap.render = function (lights, world, eye) {
      if (world !== scene || eye !== camera) return shadows.apply(this, arguments);
    };
    // r91 calls this after onBeforeRender. Keep original materials on the scene for
    // picking, nested offscreen draws, sprites, and editor helpers on layer 1.
    renderer.renderBufferDirect = function (eye, fog, geometry, source, object, group) {
      let material = source;
      if (eye === camera && renderer.getRenderTarget() === target && (object.layers.mask & 1)) {
        if (object.__zoidiumOpticalFlareQuad) return;
        if (object.isPoints && source.vertexShader?.includes("varying vec4 vColor;")) {
          material = preview(source, true);
        } else if (object.isMesh && !geometry.isInstancedBufferGeometry && !source.skinning &&
                   !source.morphTargets && !source.displacementMap) {
          material = preview(source, false);
          const cutout = source.map && (source.transparent || source.alphaTest);
          if (cutout && mode === "Solid") {
            material.uniforms.mask.value = source.map;
            material.uniforms.cutoff.value = source.alphaTest || 0.1;
          } else material.uniforms.cutoff.value = 0;
          material.wireframe = mode === "Wireframe";
          const tint = material.uniforms.tint.value, rgb = colors?.get(source);
          if (rgb) tint.fromArray(rgb);
          else if (source.color) tint.copy(source.color);
          else tint.setHex(0xcccccc);
        }
      }
      return direct.call(this, eye, fog, geometry, material, object, group);
    };
    try {
      return draw();
    } finally {
      renderer.renderBufferDirect = direct;
      renderer.shadowMap.render = shadows;
    }
  }

  const renderPass = THREE.RenderPass?.prototype?.render;
  if (renderPass) {
    THREE.RenderPass.prototype.render = function (renderer, target) {
      const mode = renderer.__zoidiumViewportShading?.();
      if (!mode) return renderPass.apply(this, arguments);
      const args = arguments, pass = this;
      const envMap = pass.envMap, motionBlur = pass.motionBlur;
      const envMapRender = envMap?.render, motionBlurRender = motionBlur?.render;
      return drawShaded(renderer, this.camera, this.scene, target, mode, null, () => {
        if (envMapRender) envMap.render = skip;
        if (motionBlurRender) motionBlur.render = skip;
        try {
          return renderPass.apply(pass, args);
        } finally {
          if (envMapRender) envMap.render = envMapRender;
          if (motionBlurRender) motionBlur.render = motionBlurRender;
        }
      });
    };
  }

  const render = viewport._render;
  viewport._render = function () {
    const mode = activeMode(this);
    if (!this.renderMode || !mode) return render.apply(this, arguments);
    const colors = new Map(), { renderer, camera, scene } = this;
    update(this, this.editor.playback.currentFrame - this.layer.parent.start, colors);
    return drawShaded(renderer, camera, scene, null, mode, colors, () => {
      renderer.render(scene, camera);
      this.lastFrame = -1;
    });
  };
})(window);
