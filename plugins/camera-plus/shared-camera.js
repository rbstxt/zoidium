// Camera layers and deterministic shared-camera tracking. Based on Davidium's
// camera-layer.js and sequence-tracking.js; no render-history buffers are used.
parts.sharedShutterOffset = function (sample, count, shutter, direction) {
  // A shutter that is not a finite number samples the authored frame only.
  if (!(count > 1) || !Number.isFinite(shutter)) return 0;
  direction = Number(direction);
  const start = direction === 1 ? -shutter : direction === 2 ? 0 : -.5 * shutter;
  return start + sample / count * shutter;
};
// Sequence sample count: 1 when motion blur is off or the samples value is
// not a finite number, otherwise 1 to 128 whole samples.
parts.sharedSampleCount = function (enabled, samples) {
  if (Number(enabled) === 0) return 1;
  const count = Math.floor(Number(samples));
  return Number.isFinite(count) ? Math.max(1, Math.min(128, count)) : 1;
};
parts.shared = function (options) {
  const { PZ, THREE, apis, teardown, patchMethod, migrateCameraData, syncScene, findActiveCamera, nativeCameraObjectOf } = options;
  const TYPE = parts.camera.OBJECT_TYPE;
  class CameraLayer extends PZ.layer.scene {
    load(data) {
      const objects = (data?.objects?.length ? data.objects : [{ type: TYPE }]).map(migrateCameraData);
      super.load(Object.assign({}, data, { effects: data?.effects || [], objects }));
      for (const key of ["position", "scale", "rotation", "rotationX", "rotationY", "depth"]) {
        if (this.properties[key]) this.properties[key].visible = false;
      }
    }
    getCamera(time) {
      function walk(objects) {
        for (const object of objects || []) {
          if (object.properties?.enabled && Number(object.properties.enabled.get(time)) !== 1) continue;
          if (object.__zoidiumRepeater) continue;
          if (object.threeObj && (object.type === 6 || object.type === TYPE && object.isActive())) return object;
          const child = object.objects && walk(object.objects);
          if (child) return child;
        }
        return null;
      }
      return walk(this.objects);
    }
  }
  CameraLayer.prototype.defaultName = "Camera";
  teardown.push(apis.layers.registerType({ id: "camera-plus/camera", type: 9, legacyType: 9, factory: () => new CameraLayer() }));
  teardown.push(apis.timeline.registerTrackField("track3d", { default: false }));
  teardown.push(apis.media.registerPreset({ id: "camera-plus/camera", name: "Camera", icon: "camera", json: {
    assets: [], baseType: "track", data: [{ type: 0, clips: [{ start: 0, length: 180, offset: 0, type: 0, link: null,
      properties: { name: "Camera" }, object: { type: 9, effects: [], objects: [{ type: TYPE, properties: { name: "Camera+" } }] } }] }],
  } }));

  const usageTracks = new Set();
  function trackUsage(track) {
    if (track.track3d && typeof PZ.zoidium?.trackPluginResource === "function") {
      PZ.zoidium.trackPluginResource(track, Object.assign({ id: "camera-plus", name: "Camera+" }, options.plugin, { feature: "track3d", featureName: "3D camera tracking" }));
      usageTracks.add(track);
    } else if (usageTracks.delete(track)) PZ.zoidium.untrackPluginResource(track);
  }
  function releaseTrackUsage() {
    for (const track of usageTracks) PZ.zoidium.untrackPluginResource(track);
    usageTracks.clear();
  }
  teardown.push(releaseTrackUsage);
  function refresh(editor) {
    editor.project.ui.dirty = true;
    apis.timeline.refreshTrackButtons();
  }
  function swapToggle(info) {
    const current = info.track.track3d;
    info.track.track3d = info.value;
    for (const item of info.effects) {
      if (info.value) {
        if (!item.layer.effects.includes(item.effect)) {
          item.effect = PZ.effect.create("transform");
          item.layer.effects.push(item.effect);
          item.effect.loading = item.effect.load(item.data || { type: "transform" });
        }
      } else {
        const index = item.layer.effects.indexOf(item.effect);
        if (index >= 0) {
          // A live effect whose serializer returns undefined stringifies to
          // undefined, which JSON.parse throws on; keep the absent-effect
          // default instead.
          const json = typeof item.effect.toJSON === "function" ? JSON.stringify(item.effect) : undefined;
          item.data = json === undefined ? { type: "transform" } : JSON.parse(json);
          trackedMaterials.delete(item.effect.pass?.quad?.material);
          restoreEffectClipPlanes(item.effect);
          item.effect.unload();
          item.layer.effects.splice(index, 1);
        }
      }
    }
    trackUsage(info.track);
    info.editor.history.pushCommand(swapToggle, Object.assign({}, info, { value: current }));
    refresh(info.editor);
  }
  function toggleTrack3d(track, editor) {
    const effects = [];
    editor.history.startOperation();
    try {
      if (!track.track3d) for (const clip of track.clips) {
        const layer = clip.object;
        if (!layer || layer instanceof PZ.layer.scene || layer instanceof PZ.layer.adjustment) continue;
        if (!layer.effects.some(effect => effect.type === "transform")) effects.push({ layer, effect: null, data: { type: "transform" } });
      }
      swapToggle({ track, editor, value: !track.track3d, effects });
    } finally { editor.history.finishOperation(); }
  }
  teardown.push(apis.timeline.registerTrackButton({ id: "camera-plus/3d", label: "3D", kinds: ["video"],
    title: track => track.track3d ? "3D tracking on: follow the shared camera" : "3D tracking off: enable to follow the shared camera",
    isActive: track => track.track3d,
    onToggle: toggleTrack3d,
  }));

  const depthDefinitions = {
    motionBlurAmount: { dynamic: true, name: "Motion Blur", type: PZ.property.type.NUMBER, value: 1, min: 0, max: 1, step: .01, decimals: 2 },
    depth: { dynamic: true, name: "Depth", type: PZ.property.type.NUMBER, value: 0, min: -1000, max: 1000, step: 1 },
    rotationX: { dynamic: true, name: "Rotation X (3D)", type: PZ.property.type.NUMBER, value: 0, scaleFactor: Math.PI / 180, step: 3, decimals: 1 },
    rotationY: { dynamic: true, name: "Rotation Y (3D)", type: PZ.property.type.NUMBER, value: 0, scaleFactor: Math.PI / 180, step: 3, decimals: 1 },
  };
  const depthKeys = Object.keys(depthDefinitions);
  const touched = new Set();
  const trackedMaterials = new Map();
  const trackedClipPlanes = new Map();
  const trackedEffectCameras = new WeakMap();
  const scratchWorld = THREE.Vector3 ? new THREE.Vector3() : null;
  const scratchRotation = THREE.Euler ? new THREE.Euler() : null;
  const scratchQuaternion = THREE.Quaternion ? new THREE.Quaternion() : null;

  // Native CM3 Transform sets near=1 and far=2*max(resolution) once per
  // resize. A 3D-tracked layer borrows the shared camera, so it must use that
  // camera's clip planes scaled into the layer's unit space (1 world unit is
  // 80 / max(resolution) layer units). Without this the fixed native far plane
  // slices the quad diagonally as soon as the shared camera moves away.
  // Returns strictly positive, ordered planes; a broken source camera falls
  // back to the native Transform planes.
  function sharedClipPlanes(source, unit, resolution) {
    const reference = Math.max(...resolution);
    const nativeFar = 2 * (Number.isFinite(reference) && reference > 0 ? reference : 1920);
    const safeUnit = Number.isFinite(unit) && unit > 0 ? unit : 24;
    const scaledNear = Number(source?.near) * safeUnit;
    const near = Number.isFinite(scaledNear) && scaledNear > 0 ? Math.max(0.1, scaledNear) : 1;
    const scaledFar = Number(source?.far) * safeUnit;
    const far = Number.isFinite(scaledFar) && scaledFar > near
      ? Math.max(scaledFar, nativeFar)
      : Math.max(nativeFar, near * 2);
    return { near, far };
  }
  // Remember the native planes once, refreshing if an external writer (such as
  // native Transform.resize) updates the camera while tracked. Restore only
  // while the camera still holds the value written here.
  function applyClipPlanes(camera, planes) {
    let entry = trackedClipPlanes.get(camera);
    if (!entry) {
      entry = { near: camera.near, far: camera.far, wroteNear: null, wroteFar: null };
      trackedClipPlanes.set(camera, entry);
    } else {
      if (entry.wroteNear !== null && camera.near !== entry.wroteNear) entry.near = camera.near;
      if (entry.wroteFar !== null && camera.far !== entry.wroteFar) entry.far = camera.far;
    }
    const changed = camera.near !== planes.near || camera.far !== planes.far;
    camera.near = planes.near;
    camera.far = planes.far;
    entry.wroteNear = planes.near;
    entry.wroteFar = planes.far;
    if (changed && typeof camera.updateProjectionMatrix === "function") camera.updateProjectionMatrix();
  }
  function restoreClipPlanes(camera) {
    const entry = trackedClipPlanes.get(camera);
    if (!entry) return;
    trackedClipPlanes.delete(camera);
    let changed = false;
    if (entry.wroteNear !== null && camera.near === entry.wroteNear && camera.near !== entry.near) {
      camera.near = entry.near;
      changed = true;
    }
    if (entry.wroteFar !== null && camera.far === entry.wroteFar && camera.far !== entry.far) {
      camera.far = entry.far;
      changed = true;
    }
    if (changed && typeof camera.updateProjectionMatrix === "function") camera.updateProjectionMatrix();
  }
  function restoreEffectClipPlanes(effect) {
    const previous = trackedEffectCameras.get(effect);
    trackedEffectCameras.delete(effect);
    if (previous && previous !== effect.pass?.camera) restoreClipPlanes(previous);
    if (effect.pass?.camera) restoreClipPlanes(effect.pass.camera);
  }
  function restoreLayerClipPlanes(layer) {
    for (const effect of layer.effects) restoreEffectClipPlanes(effect);
  }
  function ensureDepth(layer, data, loading) {
    const props = layer.properties;
    const visible = !(layer instanceof CameraLayer);
    if (!data && !loading && touched.has(layer)) {
      let ready = true;
      for (let i = 0; i < depthKeys.length; i++) {
        const prop = props[depthKeys[i]];
        if (!prop || prop.keyframes?.length === 0) { ready = false; break; }
        prop.visible = visible;
      }
      if (ready) return;
    }
    let saved = data?.properties;
    if (!saved && !loading && typeof layer.toJSON === "function") {
      let missing = false;
      for (let i = 0; i < depthKeys.length; i++) if (!props[depthKeys[i]]) { missing = true; break; }
      if (missing) {
        // Read only the property payload. A Text/Shape layer may not yet have
        // the geometry needed to serialize its full object during load.
        try {
          const properties = layer.toJSON().properties;
          saved = typeof properties?.toJSON === "function" ? properties.toJSON() : properties;
        } catch (_error) { /* native loading will provide the authored values */ }
      }
    }
    for (let i = 0; i < depthKeys.length; i++) {
      const key = depthKeys[i];
      if (!props[key]) {
        props.add(key, PZ.property.create(Object.assign({}, depthDefinitions[key])));
        if (!loading) props[key].load(saved?.[key]);
      }
      if (!loading && props[key].keyframes?.length === 0) props[key].load(saved?.[key]?.keyframes?.length === 0 ? undefined : saved?.[key]);
      props[key].visible = visible;
    }
    touched.add(layer);
  }
  const layerProto = PZ.layer.prototype;
  const originalLoad = layerProto.load;
  patchMethod(layerProto, "load", function (data) {
    ensureDepth(this, data, true);
    return originalLoad.apply(this, arguments);
  }, teardown);
  function restoreMaterialSides(layer) {
    for (const effect of layer.effects) {
      const material = effect.pass?.quad?.material;
      if (!trackedMaterials.has(material)) continue;
      if (material.side === THREE.DoubleSide) {
        material.side = trackedMaterials.get(material);
        material.needsUpdate = true;
      }
      trackedMaterials.delete(material);
    }
  }
  const originalUpdate = layerProto.update;
  patchMethod(layerProto, "update", function (time) {
    ensureDepth(this);
    this.__cameraPlusTime = time;
    // Native CM3 resets only Z rotation; reset X/Y left by a previous 3D draw.
    if (this.composite?.group) {
      this.composite.group.rotation.x = 0;
      this.composite.group.rotation.y = 0;
    }
    const result = originalUpdate.apply(this, arguments);
    if (trackedMaterials.size && !ownerTrack(this)?.track3d) restoreMaterialSides(this);
    return result;
  }, teardown);
  const originalUnload = layerProto.unload;
  patchMethod(layerProto, "unload", function () {
    touched.delete(this);
    for (const effect of this.effects) { trackedMaterials.delete(effect.pass?.quad?.material); restoreEffectClipPlanes(effect); }
    return originalUnload.apply(this, arguments);
  }, teardown);
  teardown.push(() => { for (const [material, side] of trackedMaterials) { if (material.side === THREE.DoubleSide) { material.side = side; material.needsUpdate = true; } } trackedMaterials.clear(); });
  teardown.push(() => { for (const camera of Array.from(trackedClipPlanes.keys())) restoreClipPlanes(camera); });
  teardown.push(() => { for (const layer of touched) for (const key of Object.keys(depthDefinitions)) layer.properties[key].visible = false; });
  const project = options.getProject();
  if (project?.forEachItemOfType) {
    project.forEachItemOfType(PZ.layer, layer => ensureDepth(layer));
    project.forEachItemOfType(PZ.track, trackUsage);
  }

  const cameraSearch = parts.cameraSearch(PZ, TYPE);
  function entries(sequence, time) {
    const out = [];
    function walk(layer, track, index, depth, insideCard) {
      if (!layer || insideCard) return;
      if (layer instanceof PZ.layer.scene) {
        const evaluation = cameraSearch.plan(layer);
        if (!evaluation) return;
        const local = time - (track.getCurrentClip(time)?.start || 0);
        // Explicitly evaluate every candidate at t before scoring. Track/render
        // order and previous pass.camera values never decide the master.
        cameraSearch.update(layer, local, evaluation);
        const camera = layer instanceof CameraLayer ? layer.getCamera(local) : findActiveCamera(layer, local) || nativeCameraObjectOf(layer);
        if (camera?.threeObj && !insideCard) out.push({ layer, track, index, depth, camera, local,
          score: [layer instanceof CameraLayer ? 0 : 1, /camera/i.test((layer.properties.name.get() || "") + " " + (track.getCurrentClip(time)?.properties?.name?.get() || "")) ? 0 : 1, depth, index] });
      } else if (layer.objects) {
        const card = insideCard || layer.effects?.some(effect => effect.type === "transform");
        for (const child of layer.objects) walk(child, track, index, depth + 1, card);
      }
    }
    sequence.videoTracks.forEach((track, index) => {
      if (track.enabled !== false) walk(track.getCurrentClip(time)?.object, track, index, 0, false);
    });
    return out;
  }
  function masterAt(sequence, time) {
    const candidates = entries(sequence, time);
    candidates.sort((a, b) => {
      for (let i = 0; i < a.score.length; i++) if (a.score[i] !== b.score[i]) return a.score[i] - b.score[i];
      return 0;
    });
    return candidates[0] || null;
  }
  function ownerTrack(layer) {
    for (let parent = layer.parent, guard = 0; parent && guard < 32; parent = parent.parent, guard++) {
      if (parent instanceof PZ.track.video) return parent;
      if (parent instanceof PZ.layer.composite && parent.effects.some(effect => effect.type === "transform")) return null;
    }
    return null;
  }
  const sequenceDefinitions = {
    motionBlurTrackFrame: { dynamic: true, name: "Track Frame", type: PZ.property.type.OPTION, value: 0, items: "auto;previous;next" },
    motionBlurSensitivity: { dynamic: true, name: "Motion Sensitivity", type: PZ.property.type.NUMBER, value: 100, min: 0, max: 200, step: 1 },
  };
  const sequences = new Set();
  function ensureSequence(sequence, data, loading) {
    for (const [key, definition] of Object.entries(sequenceDefinitions)) {
      if (!sequence.properties[key]) { sequence.properties.add(key, PZ.property.create(Object.assign({}, definition))); if (!loading) sequence.properties[key].load(data?.properties?.[key]); }
      if (!loading && sequence.properties[key].keyframes?.length === 0) sequence.properties[key].load(data?.properties?.[key]?.keyframes?.length === 0 ? undefined : data?.properties?.[key]);
      sequence.properties[key].visible = true;
    }
    sequences.add(sequence);
  }
  if (PZ.sequence.prototype.load) {
    const load = PZ.sequence.prototype.load;
    patchMethod(PZ.sequence.prototype, "load", function (data) { ensureSequence(this, data, true); return load.apply(this, arguments); }, teardown);
  }
  if (project?.sequence) ensureSequence(project.sequence);
  teardown.push(() => { for (const sequence of sequences) for (const key of Object.keys(sequenceDefinitions)) sequence.properties[key].visible = false; });
  // Single-slot cache of the last master camera evaluated during one
  // renderSequence pass. Because masterAt() mutates master.camera.threeObj in
  // place, a hit is only valid while the sequence and shutter time match the
  // most recent evaluation (and that master layer has not been updated since).
  function cachedMasterAt(compositor, sequence, frame) {
    const cache = compositor.__cameraPlusMasterCache;
    if (cache && cache.sequence === sequence && cache.frame === frame) return cache.master;
    const master = masterAt(sequence, frame);
    if (cache) {
      cache.sequence = sequence;
      cache.frame = frame;
      cache.master = master;
    }
    return master;
  }
  const depthPass = parts.sharedDepth({ PZ, THREE, teardown, patchMethod, masterAt, cachedMasterAt, CameraLayer });
  const sampledScenes = new WeakMap();
  patchMethod(PZ.compositor.prototype, "renderFrameSamplerScene", function (layer, frame) {
    const previous = sampledScenes.get(this);
    sampledScenes.set(this, { layer, frame });
    try {
      return this.renderLayer(layer, 0, false);
    } finally {
      if (previous) sampledScenes.set(this, previous);
      else sampledScenes.delete(this);
    }
  }, teardown);
  const originalRenderLayer = PZ.compositor.prototype.renderLayer;
  patchMethod(PZ.compositor.prototype, "renderLayer", function (layer) {
    if (layer instanceof CameraLayer) return;
    const track = ownerTrack(layer);
    const sample = sampledScenes.get(this);
    const sampled = sample?.layer === layer;
    let master = null;
    const time = layer.__cameraPlusTime ?? 0;
    if (track?.track3d) {
      let root = layer;
      while (root.parent && !(root.parent instanceof PZ.track.video) && root.parent.start === undefined) root = root.parent;
      const frame = sampled ? sample.frame : time + (root.parent?.start || 0);
      // A detached layer has no project; its parentProject getter would throw.
      const sequence = this._sequence || layer.tryGetParentOfType?.(PZ.project)?.sequence;
      if (sequence) master = cachedMasterAt(this, sequence, frame);
    }
    if (!master) {
      if (trackedMaterials.size) restoreMaterialSides(layer);
      if (trackedClipPlanes.size) restoreLayerClipPlanes(layer);
      if (sampled) {
        // Clear any borrowed camera left by a different tap.
        syncScene(layer, time);
        if (!layer.pass?.camera) return;
      }
      return originalRenderLayer.apply(this, arguments);
    }
    if (layer instanceof PZ.layer.scene) {
      syncScene(layer, time, master.camera, master);
      if (sampled && !layer.pass?.camera) return;
    } else if (!(layer instanceof PZ.layer.adjustment)) {
      ensureDepth(layer);
      const world = scratchWorld || new THREE.Vector3();
      const rotation = scratchRotation || new THREE.Euler();
      master.camera.threeObj.getWorldPosition(world);
      const quaternion = scratchQuaternion || new THREE.Quaternion();
      master.camera.threeObj.getWorldQuaternion(quaternion);
      rotation.setFromQuaternion(quaternion, master.camera.threeObj.rotation.order);
      const position = layer.properties.position.get(time);
      const scale = layer.properties.scale.get(time);
      const depth = layer.properties.depth.get(time);
      const transform = layer.effects.find(effect => effect.type === "transform" && effect.pass?.camera && effect.pass?.quad);
      if (transform) {
        const resolution = layer.properties.resolution.get();
        const unit = Math.max(...resolution) / 80;
        const pass = transform.pass;
        pass.camera.position.set(world.x * unit, world.y * unit, (world.z - 80) * unit);
        // Match the master's orientation in every Euler order. Setting the
        // quaternion also re-derives this camera's Euler with its own order,
        // so a non-XYZ master never rotates the layer differently.
        if (pass.camera.quaternion && typeof pass.camera.quaternion.copy === "function") pass.camera.quaternion.copy(quaternion);
        else pass.camera.rotation.set(rotation.x, rotation.y, rotation.z, master.camera.threeObj.rotation.order);
        if (master.camera.threeObj.isPerspectiveCamera && pass.camera.isPerspectiveCamera) {
          pass.camera.fov = master.camera.threeObj.fov;
          pass.camera.updateProjectionMatrix();
        }
        const previousCamera = trackedEffectCameras.get(transform);
        if (previousCamera && previousCamera !== pass.camera) restoreClipPlanes(previousCamera);
        trackedEffectCameras.set(transform, pass.camera);
        const planes = sharedClipPlanes(master.camera.threeObj, unit, resolution);
        applyClipPlanes(pass.camera, planes);
        pass.quad.position.set(position[0], position[1], depth * unit + (transform.offsetZ ?? -Math.max(...resolution)));
        pass.quad.rotation.set(layer.properties.rotationX.get(time), layer.properties.rotationY.get(time), layer.properties.rotation.get(time));
        pass.quad.scale.set(scale[0], scale[1], 1);
        if (!trackedMaterials.has(pass.quad.material)) trackedMaterials.set(pass.quad.material, pass.quad.material.side);
        if (pass.quad.material.side !== THREE.DoubleSide) { pass.quad.material.side = THREE.DoubleSide; pass.quad.material.needsUpdate = true; }
        layer.composite.group.position.set(0, 0, 0);
        layer.composite.group.rotation.set(0, 0, 0);
        layer.composite.group.scale.set(1, 1, 1);
      } else {
        const perspective = 80 / Math.max(world.z - depth, 1);
        layer.composite.group.position.set((position[0] - world.x) * perspective, (position[1] - world.y) * perspective, 0);
        layer.composite.group.rotation.set(layer.properties.rotationX.get(time) - rotation.x, layer.properties.rotationY.get(time) - rotation.y, layer.properties.rotation.get(time) - rotation.z);
        layer.composite.group.scale.set(scale[0] * perspective, scale[1] * perspective, 1);
      }
    }
    return originalRenderLayer.apply(this, arguments);
  }, teardown);
  const renderSequence = PZ.compositor.prototype.renderSequence;
  function renderSharedSequence(frame) {
    const sequence = this._sequence;
    ensureSequence(sequence);
    const properties = sequence.properties;
    const count = parts.sharedSampleCount(properties.motionBlur.get(), properties.motionBlurSamples.get(frame));
    const shutter = properties.motionBlurShutter.get(frame) * properties.motionBlurSensitivity.get(frame) * .01;
    const direction = properties.motionBlurTrackFrame.get(frame);
    this.ratio = this.readBuffer.width / properties.resolution.get()[0];
    if (count > 1) this.renderer.clearTarget(this.accumBuffers[0], true, true, true);
    try {
      depthPass.begin(this, frame);
      for (let sample = 0; sample < count; sample++) {
        this.renderer.setClearColor(0, 1); this.clear(0); this.renderer.setClearColor(0, 0);
        for (const track of sequence.videoTracks) {
          const layer = track.layer;
          if (!layer || track.enabled === false || layer instanceof CameraLayer || layer instanceof PZ.layer.composite && !layer.objects.length) continue;
          const local = frame - layer.parent.start;
          const amount = Number(layer.properties.motionBlurAmount?.get(local) ?? 1);
          // A broken per-layer amount keeps that layer on the authored frame.
          const offset = Number.isFinite(amount) ? parts.sharedShutterOffset(sample, count, shutter, direction) * amount : 0;
          layer.update(local + offset);
          const cache = this.__cameraPlusMasterCache;
          if (cache && cache.master?.layer === layer) cache.frame = NaN;
          this.renderLayer(layer, 0, false);
        }
        if (count > 1) {
          this.mixPass.render(this.renderer, this.accumBuffers[1], this.accumBuffers[0], this.screenBuffers[0], true);
          this.swapAccumBuffers();
        }
      }
      if (!depthPass.finish(this, count)) {
        this.copyPass.uniforms.tDiffuse.value = count === 1 ? this.screenBuffers[0].texture : this.accumBuffers[0].texture;
        this.copyPass.uniforms.opacity.value = 1 / count;
        this.copyPass.render(this.renderer, null, null, true);
      }
    } finally {
      depthPass.end(this);
      this.copyPass.uniforms.opacity.value = 1;
      if (count > 1) for (const track of sequence.videoTracks) if (track.layer) track.layer.update(frame - track.layer.parent.start);
    }
  }
  patchMethod(PZ.compositor.prototype, "renderSequence", function (frame) {
    const sequence = this._sequence;
    if (!sequence?.videoTracks?.some(track => track.track3d || track.layer instanceof CameraLayer)) return renderSequence.apply(this, arguments);
    const temporal = PZ.zoidium?.temporal;
    const draw = () => renderSharedSequence.call(this, frame);
    const previousMasterCache = this.__cameraPlusMasterCache;
    this.__cameraPlusMasterCache = { sequence: null, frame: NaN, master: null };
    try {
      return temporal?.withSequenceContext ? temporal.withSequenceContext(this, frame, draw) : draw();
    } finally {
      if (previousMasterCache) this.__cameraPlusMasterCache = previousMasterCache;
      else delete this.__cameraPlusMasterCache;
    }
  }, teardown);
  return { CameraLayer, masterAt, toggleTrack3d, projectChanged() {
    for (const layer of touched) for (const key of Object.keys(depthDefinitions)) layer.properties[key].visible = false;
    touched.clear();
    releaseTrackUsage();
    for (const [material, side] of trackedMaterials) { if (material.side === THREE.DoubleSide) { material.side = side; material.needsUpdate = true; } }
    trackedMaterials.clear();
    for (const camera of Array.from(trackedClipPlanes.keys())) restoreClipPlanes(camera);
    for (const sequence of sequences) for (const key of Object.keys(sequenceDefinitions)) sequence.properties[key].visible = false;
    sequences.clear();
    const next = options.getProject();
    next?.forEachItemOfType?.(PZ.layer, layer => ensureDepth(layer));
    next?.forEachItemOfType?.(PZ.track, trackUsage);
    if (next?.sequence) ensureSequence(next.sequence);
    apis.timeline.refreshTrackButtons();
  }, cameraFor(scene, time) {
    const track = ownerTrack(scene);
    if (!track?.track3d) return null;
    let node = scene;
    while (node.parent && node.parent.start === undefined) node = node.parent;
    return masterAt(scene.parentProject.sequence, time + (node.parent?.start || 0))?.camera || null;
  } };
};
