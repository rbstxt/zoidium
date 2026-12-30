// Finished preview pixels. Entries own RGBA8 GPU storage, never editor state.
(function outputFrameStoreModule(global) {
  "use strict";

  const DEFAULT_BYTES = 512 * 1024 * 1024;
  const MAX_MIB = 16384;
  const MAX_ENTRIES = 8192;

  function sizeMiB(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.min(MAX_MIB, Math.floor(number))) : 512;
  }

  // A frame the editor can draw and the preview cache may keep: an integer
  // inside the sequence. A playhead that rounds past the last frame evaluates
  // nothing, so its pixels must never be stored or replayed.
  function cacheableFrame(frame, length) {
    return Number.isInteger(frame) && frame >= 0 && frame < length;
  }

  // Why the playhead cannot be cached, or null when it can.
  function playheadProblem(frame, length) {
    if (!Number.isInteger(frame) || frame < 0) return "The playhead is not on a cacheable frame";
    if (!(length > 0)) return "The sequence is empty";
    return frame < length ? null : "The playhead is past the last frame";
  }

  // Both frames of an asynchronous job (the one it keeps on screen and the one
  // it publishes) must stay inside the live sequence, which can shrink while
  // decoders and the GPU check run.
  function framesCacheable(length, shown, published) {
    return cacheableFrame(shown, length) && cacheableFrame(published, length);
  }

  // The status the settings panel shows. `context` carries the cache's own
  // gate flags plus the viewport and the two predicates that inspect the
  // project, so the wording stays in the model and the state stays in the
  // cache. `deferredReason` marks the validation deferral, which is a pending
  // state, not a rejection: it is reported only while a full key is really
  // waiting, and a held rejection always outranks it.
  function usageReason(context) {
    const { approvalsStale, disposed, limit, disabled, contextLost, effectiveLimit, viewport,
      plainTime, deferredReason, deferral } = context;
    if (approvalsStale) return "Preview cache approvals are stale for this build";
    if (disposed) return "Preview cache is unavailable";
    if (!limit || disabled) return "Preview caching is disabled";
    if (contextLost) return "The WebGL context was lost";
    if (!effectiveLimit) return "GPU memory is unavailable for this session";
    if (!viewport) return "Waiting for a preview viewport";
    const controller = viewport.__zoidiumOutputFrames;
    const state = controller?.reason;
    const rejection = controller?.keyReason || (state && state !== deferredReason ? state : null);
    if (viewport.__zoidiumPlayerPlusPaused) {
      return "Preview drawing is paused" + (rejection ? "; " + rejection : "");
    }
    if (viewport.renderMode || !viewport.options?.widget2dObjects) return "The 3D editing camera is active";
    if (plainTime) return "Time operators use live preview evaluation";
    const problem = playheadProblem(viewport.editor.playback.currentFrame,
      viewport.editor.project.sequence.length);
    if (problem) return problem;
    const deferred = state === deferredReason && deferral ? state : null;
    return rejection ?? deferred ?? (controller ? null : "Waiting for a complete preview frame");
  }

  function frameRanges(entries, owner) {
    const frames = Array.from(entries).filter(entry => entry.owner === owner && Number.isInteger(entry.frame))
      .map(entry => entry.frame).sort((a, b) => a - b);
    const ranges = [];
    for (const frame of frames) {
      const last = ranges[ranges.length - 1];
      if (last && frame <= last[1]) last[1] = Math.max(last[1], frame + 1);
      else ranges.push([frame, frame + 1]);
    }
    return ranges;
  }

  class FrameStore {
    constructor(limit = DEFAULT_BYTES, maxEntries = MAX_ENTRIES) {
      this.limit = limit;
      this.maxEntries = Math.max(1, Math.min(MAX_ENTRIES, Math.floor(maxEntries) || MAX_ENTRIES));
      this.ceiling = Infinity;
      this.contextLost = false;
      this.contextLosses = 0;
      this.bytes = 0;
      this.entries = new Map();
      this.focus = 0;
      this.generation = 0;
      this.listeners = new Set();
      this.rangeCache = new Map();
    }
    subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
    changed() { this.rangeCache.clear(); for (const listener of this.listeners) { try { listener(); } catch (_error) { /* Observers must not affect caching. */ } } }
    ranges(owner) {
      if (!this.rangeCache.has(owner)) this.rangeCache.set(owner, frameRanges(this.entries.values(), owner));
      return this.rangeCache.get(owner).map(range => range.slice());
    }
    get effectiveLimit() { return this.contextLost ? 0 : Math.min(this.limit, this.ceiling); }
    get(key) { return this.entries.get(key); }
    // The entry farthest from the playhead is the next to go, so the frames
    // that stay are one piece around it.
    farthest() {
      let farthest, distance = -1;
      for (const entry of this.entries) {
        const away = Math.abs(entry[1].frame - this.focus);
        if (away > distance) { farthest = entry; distance = away; }
      }
      return farthest;
    }
    // Whether `count` more frames fit without an eviction.
    room(bytes, count) {
      return this.bytes + bytes * count <= this.effectiveLimit && this.entries.size + count <= this.maxEntries;
    }
    delete(key, notify = true) {
      const entry = this.entries.get(key);
      if (!entry) return;
      this.entries.delete(key);
      this.bytes -= entry.bytes;
      if (notify) this.changed();
      if (!this.contextLost) entry.dispose();
    }
    reserve(bytes) { return Boolean(this.take(bytes)); }
    take(bytes, matches) {
      if (!(bytes > 0) || bytes > this.effectiveLimit) return null;
      let recycled = null;
      while (this.bytes + bytes > this.effectiveLimit || this.entries.size >= this.maxEntries) {
        const [key, entry] = this.farthest();
        if (!recycled && matches?.(entry)) {
          // Remove ownership before overwriting. No key may display these pixels
          // until the caller completes a fresh full-frame copy and put().
          this.entries.delete(key);
          this.bytes -= entry.bytes;
          this.changed();
          entry.complete = false;
          recycled = entry;
        } else this.delete(key);
      }
      return { recycled };
    }
    put(key, entry, generation = this.generation) {
      if (generation !== this.generation || entry.complete !== true) {
        if (!this.contextLost) entry.dispose();
        return false;
      }
      this.delete(key);
      if (!this.reserve(entry.bytes)) { if (!this.contextLost) entry.dispose(); return false; }
      this.entries.set(key, entry);
      this.bytes += entry.bytes;
      this.changed();
      return true;
    }
    resize(limit) {
      this.limit = Math.max(0, limit);
      this.generation += 1;
      this.trim();
    }
    trim() {
      while (this.bytes > this.effectiveLimit) this.delete(this.farthest()[0]);
    }
    memoryPressure() {
      const usage = this.bytes;
      this.ceiling = Math.min(this.ceiling, Math.floor(usage * 0.9));
      this.generation += 1;
      this.trim();
      return usage;
    }
    loseContext() {
      if (this.contextLost) return;
      this.contextLosses += 1;
      // Allow one conservative recovery. A second loss disables optional
      // captures for this session rather than repeatedly risking the renderer.
      // An empty cache did not use the memory, so its first loss sets no ceiling.
      if (this.contextLosses > 1) this.ceiling = 0;
      else if (this.bytes) this.ceiling = Math.min(this.ceiling, Math.floor(this.bytes / 2));
      this.contextLost = true;
      this.clear();
    }
    restoreContext() {
      this.contextLost = false;
    }
    clear() {
      this.generation += 1;
      const hadEntries = this.entries.size > 0;
      for (const key of this.entries.keys()) this.delete(key, false);
      if (hadEntries) this.changed();
    }
  }

  function assetCompletion(asset, identity) {
    return Array.from(asset.data?.values?.() || [], data => {
      if (!data || typeof data !== "object") return null;
      const image = data.image || data.el;
      const img = image?.tagName === "IMG" ? image : null;
      return [data.zoidiumAssetRevision || 0, data.zoidiumDecodeError, data.zoidiumFont3dState, data.zoidiumFont3dError?.message,
        identity(data.font3d), identity(data.font2d), !!data.gif,
        img ? [identity(img), img.complete, img.naturalWidth, img.naturalHeight] : null];
    });
  }

  function assetsComplete(project) {
    return Object.values(project.assets?.list || {}).every(asset =>
      // Media-only holds and the editor's retention pin store footage; they
      // do not make its decoder a dependency of this rendered frame.
      (global.ZoidiumAssets?.renderNeeded ? !global.ZoidiumAssets.renderNeeded(asset, project) : asset.references === 0) ||
      Array.from(asset.data?.values?.() || []).every(data => {
        if (!data || typeof data !== "object") return true;
        if (data.zoidiumDecodeError) return false;
        if (data.zoidiumFont3dState === "loading" || data.zoidiumFont3dState === "failed") return false;
        const image = data.image || data.el;
        return image?.tagName !== "IMG" || (image.complete === true && image.naturalWidth > 0);
      }));
  }

  function decoderComplete(schedule) {
    const item = schedule.currentItem, video = schedule.el;
    if (!video || !item?.media || schedule.lastFrame < item.start) return true;
    const decoded = schedule.__zoidiumVideoExportState;
    if (decoded?.webcodecs === true && schedule.__zoidiumWebCodecsActive === true && !schedule.__zoidiumWebCodecsPending) {
      return decoded.sourceId === (video.currentSrc || video.src || "");
    }
    return video.paused === true && !video.seeking && video.readyState >= 2 &&
      !!decoded && decoded.sourceId === (video.currentSrc || video.src || "") &&
      // Compare with the clock value accepted by the decoder after the seek.
      // It may be rounded differently from the requested time.
      Math.abs(video.currentTime - decoded.observedTime) <= 1e-7;
  }

  function videoPrefetchBlocked(sequence, frame, temporalSampling) {
    return (sequence.videoSchedules || []).some(schedule => (schedule.items || []).some(item => {
      if (!item?.media) return false;
      // No private decoder may start, including schedule.update()'s padded
      // preload. Temporal taps and multisample blur can cross these bounds.
      if (temporalSampling || sequence.properties?.motionBlur?.get?.()) return true;
      const { start, length } = item, { padding } = schedule;
      if (![start, length, padding].every(Number.isFinite) || length < 0 || padding < 0) return true;
      return frame >= start - padding && frame < start + length;
    }));
  }

  // The full project state that a finished frame depends on. The cache decides
  // when to recompute it (see output-frame-cache.js keyFor()).
  function containsCommunity(value, seen = new Set()) {
    if (!value || typeof value !== "object" || seen.has(value)) return false;
    seen.add(value);
    if (typeof value.type === "string" && value.type.startsWith("community-")) return true;
    return Object.values(value).some(child => containsCommunity(child, seen));
  }

  function hasShapeText(contents) {
    return Array.isArray(contents) && contents.some(item => item?.kind === "text" || hasShapeText(item?.contents));
  }

  function optionEnabled(value) {
    // CM3's static property load unwraps a truthy value, then the material
    // coerces the result to a number. Stored compositions keep the input form.
    return Number(value?.value || value) === 1;
  }

  function materialBlocker(material) {
    const type = material?.type, properties = material?.properties;
    if (type === "nodes" || (type === "pbrplus" && optionEnabled(properties?.useNodeGraph))) {
      // A live draw can use a worker result from another frame while the next
      // bake is pending. Paused prepare() alone cannot protect playback.
      return "Material+ node graphs bake asynchronously, so this project is not cached";
    }
    if (type === "pbrplus" && properties?.environment) {
      return "Material+ environment images can render differently across seeks, so this project is not cached";
    }
    if (type === "pbrplus" && (optionEnabled(properties?.reflection) || optionEnabled(properties?.reflReflection))) {
      return "Material+ scene reflections are not verified for preview caching";
    }
    return null;
  }

  function pluginContentBlocker(content, required) {
    function visit(object) {
      if (!object) return null;
      if (required.has("material-plus")) {
        const reason = materialBlocker(object.material) || (object.type === "zoidium:text-plus/character-material" &&
          (materialBlocker(object.frontMaterial) || materialBlocker(object.sideMaterial)));
        if (reason) return reason;
      }
      if (required.has("shape-plus") && object.type === "zoidium:shape-plus/shape-layer" && hasShapeText(object.contents)) {
        return "Shape+ text fonts load asynchronously, so this project is not cached";
      }
      for (const child of object.objects || []) {
        const blocked = visit(child);
        if (blocked) return blocked;
      }
      return null;
    }
    const tracks = (content.sequence?.videoTracks || []).concat((content.media || [])
      .filter(media => media?.comp?.id).flatMap(media => media.data || []));
    for (const track of tracks) {
      for (const clip of track.clips || []) {
        const reason = visit(clip.object);
        if (reason) return reason;
      }
    }
    return null;
  }

  // Stored compositions can contain effects and materials whose factories
  // have yet to run. These fields are part of their serialized formats.
  const assetPropertyType = 8;
  const assetField = { type: assetPropertyType };
  const layerInputFields = { source: { _zoidiumLayerSource: true }, sourceImage: assetField };
  const storedFields = {
    effect: new Map([
      ["overlay", { texture: assetField }], ["displacementmap", { texture: assetField }], ["cubelut", { lut: assetField }],
      ["layerinput", layerInputFields], ["layerinputdisplacement", layerInputFields], ["timedisplacement", layerInputFields],
    ]),
    material: new Map([
      ["texture", { texture: assetField }], ["custom", { texture: assetField, normalMap: assetField }],
      ["video", { video: assetField }], ["imageplus", { texture: assetField }],
      ["matcap", { matcap: assetField }], ["uvcustom", { texture: assetField, normalMap: assetField }],
      ["layersource", layerInputFields], ["pbrplus", {
        texture: assetField, emissiveMap: assetField, roughnessMap: assetField, metalnessMap: assetField,
        normalMap: assetField, alphaMap: assetField, environment: assetField,
      }],
    ]),
  };

  function savedPropertyDefinitions(kind, type, PZ) {
    if (kind === "layer" && type === 3) {
      return { childProperties: PZ?.layer?.image?.propertyDefinitions || { image: assetField } };
    }
    if (kind === "layer" && type === 7 && PZ?.layer?.shape?.text?.propertyDefinitions) {
      return { childProperties: PZ.layer.shape.text.propertyDefinitions };
    }
    const object3d = PZ?.object3d;
    if (kind === "object3d") {
      if (type === 0) {
        return { geometryProperties: { customGeometry: object3d?.shape?.propertyDefinitions?.customGeometry || assetField } };
      }
      if (type === 1) return object3d?.text?.propertyDefinitions;
      if (type === 4) return object3d?.particles?.propertyDefinitions || { texture: assetField };
      if (type === 13) return { positioning: { customLayers: { layer1: assetField, layer2: assetField, layer3: assetField } } };
    }
    if (kind === "form") {
      const form = object3d?.form?.instance;
      if (form) return { base: form.baseDefinitions, particle: form.particleDefinitions,
        layerMaps: form.layerMapDefinitions, audio: form.audioDefinitions };
    }
    if (kind === "particular") {
      const system = object3d?.particular?.system;
      if (system) return { particle: system.particleDefinitions, layerMaps: system.layerMapDefinitions, audio: system.audioDefinitions };
    }
    if (kind === "plexus") {
      const object = object3d?.plexus?.object;
      if (object) return { geometry: object.geometryDefinitions, effector: object.effectorDefinitions };
    }
    return storedFields[kind]?.get(type);
  }

  function somePropertyValue(value, matches) {
    if (typeof value === "string") return matches(value);
    return !!value && typeof value === "object" &&
      (somePropertyValue(value.value, matches) ||
        (Array.isArray(value.keyframes) && value.keyframes.some(key => somePropertyValue(key?.value, matches))));
  }

  function renderUsesGif(project, content, plugins) {
    const active = plugins.some(plugin => plugin.id === "gif-support" && plugin.enabled);
    const isGif = /\.(gif|apng)([?#].*)?$/i;
    const keys = new Set();
    for (const [key, asset] of Object.entries(project.assets?.list || {})) {
      // Native wrappers can keep their placeholder or last clip-local canvas
      // after disable. New wrappers still read the shared GIF decoder record.
      if ((active && (isGif.test(asset.filename || "") || isGif.test(asset.url || ""))) ||
          Array.from(asset.data?.values?.() || []).some(data => data?.gif)) keys.add(key);
    }
    if (!keys.size) return false;

    const main = content.sequence?.videoTracks || [];
    const live = project.sequence.videoTracks;
    const compositions = new Map((content.media || []).filter(media => media?.comp?.id)
      .map(media => [media.comp.id, media.data]));
    const trackIds = new Map(main.filter(track => track._zoidiumLayerInputId)
      .map(track => [track._zoidiumLayerInputId, track]));
    const liveByTrack = new Map(main.map((track, index) => [track, live[index]]));
    const pending = new Set();
    const PZ = global.PZ;
    const assetType = PZ?.property?.type?.ASSET ?? assetPropertyType;
    const excludedBySolo = (track, tracks) => global.ZoidiumTrackSwitches?.excludedBySolo(track, tracks);
    main.forEach((track, index) => {
      if (live[index]?.enabled !== false && !excludedBySolo(live[index], live)) pending.add(track);
    });
    function includeLayerInputTrack(token) {
      if (token.startsWith("track:id:")) {
        const track = trackIds.get(token.slice("track:id:".length).trim());
        if (track) pending.add(track);
      } else if (token.startsWith("track:")) {
        // Old Layer Input saves use an object address. New saves serialize
        // the resolved track ID, including for pinned positional sources.
        try {
          const address = JSON.parse(token.slice("track:".length));
          const index = Array.isArray(address) ? live.indexOf(project.addressLookup?.(address)) : -1;
          if (main[index]) pending.add(main[index]);
        } catch (_error) { /* A stale address cannot supply an image. */ }
      }
    }
    const layerInput = PZ?.layerInput;
    // CM3 skips an effect, and a native group's children, while Enabled is
    // off. Only a plain keyframe list that is off at every key proves that for
    // the whole clip; any other saved form (expressions, wrappers) is scanned.
    function staysDisabled(enabled) {
      if (!enabled || typeof enabled !== "object") return false;
      if (Object.keys(enabled).some(key => key !== "keyframes" && key !== "animated") ||
        !Array.isArray(enabled.keyframes)) return false;
      return enabled.keyframes.length > 0 && enabled.keyframes.every(key => Number(key?.value) !== 1);
    }
    function liveStaysDisabled(effect) {
      try {
        return staysDisabled(JSON.parse(JSON.stringify(effect?.properties?.enabled ?? null)));
      } catch (_error) {
        return false;
      }
    }
    function includeLiveEffectSources(effect) {
      if (liveStaysDisabled(effect)) return;
      for (const property of effect.customProperties || []) {
        if (!property.definition?._zoidiumLayerSource) continue;
        const value = property.get();
        if (typeof value !== "string" || !value.startsWith("track:") || value.startsWith("track:id:")) continue;
        // A live legacy shader input can stay pinned after a reorder. Its
        // serialized address can resolve differently in the private copy.
        includeLayerInputTrack(layerInput.getSourceToken(effect, property));
      }
      for (const child of effect.objects || []) includeLiveEffectSources(child);
    }

    function includeLiveShaderSources(layer) {
      if (!layer) return;
      for (const effect of layer.effects || []) includeLiveEffectSources(effect);
      if (layer.compId) {
        const tracks = layer.nested || [];
        for (const track of tracks) {
          if (track.enabled === false || excludedBySolo(track, tracks)) continue;
          for (const clip of track.clips) includeLiveShaderSources(clip.object);
        }
      } else {
        for (const child of layer.objects || []) includeLiveShaderSources(child);
      }
    }
    function propertyUsesGif(value, definition) {
      if (definition?._zoidiumLayerSource) {
        somePropertyValue(value, token => {
          includeLayerInputTrack(token);
          return false;
        });
      }
      return definition?.type === assetType && somePropertyValue(value, key => keys.has(key));
    }
    function propertiesUseGif(saved, properties, definitions) {
      return Object.entries(saved || {}).some(([key, value]) => {
        const property = properties?.[key], fallback = definitions?.[key];
        const definition = property?.definition || fallback;
        if (definition && ("type" in definition || definition._zoidiumLayerSource)) {
          return propertyUsesGif(value, definition);
        }
        return (fallback || (PZ?.propertyList && property instanceof PZ.propertyList)) &&
          propertiesUseGif(value, property, fallback);
      });
    }
    function visit(node, instance, kind) {
      if (!node) return false;
      if (kind === "effect" && staysDisabled(node.properties?.enabled)) return false;
      if (kind === "layer" && node.type === 2 && node.compId) {
        const tracks = (compositions.get(node.compId) || []).filter(track => track.type !== 1);
        tracks.forEach((track, index) => {
          const nested = instance?.nested?.[index];
          if (nested && !liveByTrack.has(track)) liveByTrack.set(track, nested);
          if ((track.enabled === undefined || track.enabled) && !excludedBySolo(track, tracks)) pending.add(track);
        });
      }
      const definitions = savedPropertyDefinitions(kind, node.type, PZ);
      if (propertiesUseGif(node.properties, instance?.properties, definitions) ||
          node.customProperties?.some((property, index) =>
            propertyUsesGif(property, instance?.customProperties?.[index]?.definition || property?.type))) return true;

      let objectKind = kind;
      if (kind === "layer" && node.type === 4) objectKind = "object3d";
      if (kind === "object3d" && (node.type === 12 || node.type === "zoidium:trapcode-suite/plexus")) objectKind = "plexus";
      return node.effects?.some((effect, index) => visit(effect, instance?.effects?.[index], "effect")) ||
        node.objects?.some((object, index) => visit(object, instance?.objects?.[index], objectKind)) ||
        node.forms?.some((form, index) => visit(form, instance?.forms?.[index], "form")) ||
        node.systems?.some((system, index) => visit(system, instance?.systems?.[index], "particular")) ||
        visit(node.material, instance?.material, "material") ||
        visit(node.frontMaterial, instance?.frontMaterials?.[0], "material") ||
        visit(node.sideMaterial, instance?.sideMaterials?.[0], "material");
    }
    // Scan authored clips rather than native reference counts. A disabled
    // track can still be sampled, and an unopened composition may own no wrappers.
    for (const track of pending) {
      const instance = liveByTrack.get(track);
      if (track.clips?.some((clip, index) => visit(clip.object, instance?.clips?.[index]?.object, "layer"))) return true;
      if (layerInput?.getSourceToken) {
        for (const clip of instance?.clips || []) includeLiveShaderSources(clip.object);
      }
    }
    return false;
  }

  function revisionOf(viewport, plugins, assetId, fontEpoch = 0, approvedPlugins = null, onReject = () => {},
      observe = null) {
    const project = viewport.editor.project;
    if (global.PZ?.precomp?.isEditing?.(project)) {
      onReject("A Precomp+ composition is open, so this timeline is not cached");
      return null;
    }
    const sequence = project.sequence;
    // Native toJSON() methods return nested live objects. Finish the JSON
    // conversion before scanning, so geometry, parent links and renderer
    // caches cannot enter the dependency walk.
    const content = JSON.parse(JSON.stringify(project, observe));
    const required = new Set((content.plugins || []).map(plugin => plugin.id));
    // A failed bundle fetch cannot have patched rendering. Once registration
    // started, an unrelated error still blocks: rollback is not proof that
    // every global patch was restored. Core scripts run before registration.
    if (plugins.some(plugin => plugin.lastError && (required.has(plugin.id) ||
        plugin.activationStarted !== false || plugin.enabled || plugin.kind === "core" || plugin.id === "core"))) {
      onReject("Plugins are loading or have errors");
      return null;
    }
    // Isolated receipts have their own exact preparation contract. Finished
    // frame caching and private prefetch clones have no approval for them.
    if (containsCommunity(content)) {
      onReject("Community content is not verified for preview caching");
      return null;
    }
    if (required.has("material-plus") || required.has("shape-plus")) {
      const reason = pluginContentBlocker(content, required);
      if (reason) {
        onReject(reason);
        return null;
      }
    }
    if (renderUsesGif(project, content, plugins)) {
      onReject("Animated GIF and image sequence assets are not verified for preview caching");
      return null;
    }
    // Plugin-owned eligibility checks beyond the version allowlist. An
    // expression that may keep values between frames is one: live rendering
    // and export stay exactly as usual, only the preview cache stays off.
    for (const blocker of global.PZ?.zoidium?.previewCacheBlockers || []) {
      let reason = null;
      try { reason = blocker(viewport.editor.project); }
      catch (_error) { reason = "Project state could not be validated"; }
      if (reason) {
        onReject(reason);
        return null;
      }
    }
    for (const requirement of approvedPlugins ? content.plugins || [] : []) {
      const current = plugins.find(plugin => plugin.id === requirement.id);
      if (!current?.enabled || approvedPlugins.get(requirement.id) !== String(current.version)) {
        onReject("Plugin " + requirement.id + (current ? " version " + current.version : "") +
          " is not verified for preview caching");
        return null;
      }
    }
    const gl = viewport.renderer.context;
    return JSON.stringify([
      content,
      sequence.videoTracks.map(track => track.enabled),
      Object.entries(project.assets.list).map(([id, asset]) =>
        [id, assetId(asset), assetId(asset.file), asset.url, asset.sha256, asset.size, asset.filename,
          assetCompletion(asset, assetId)]),
      gl.drawingBufferWidth, gl.drawingBufferHeight,
      viewport.__zoidiumPlayerPlusExactEffects === true,
      viewport.shadingSelect?.value || "Rendered",
      viewport.compositor.readBuffer?.width ?? null,
      viewport.compositor.readBuffer?.height ?? null,
      viewport.compositor.__zoidiumRenderSettings || null,
      viewport.renderer.shadowMap.enabled, viewport.renderer.shadowMap.type,
      viewport.renderer.gammaInput, viewport.renderer.gammaOutput,
      viewport.renderer.toneMapping, viewport.renderer.toneMappingExposure,
      plugins.map(plugin => [plugin.id, plugin.version, plugin.enabled, plugin.phase,
        plugin.activationStarted, !!plugin.lastError]), fontEpoch,
    ]);
  }

  function restoreLinkKeys(source, target) {
    // CM3 rebuilds link keys from Object.keys(), which coerces freshly created
    // numeric keys to strings. Preserve the source representation in the clone.
    for (const [id, link] of Object.entries(source.clipLinks?.links || {})) {
      if (target.clipLinks?.links[id]) target.clipLinks.links[id].key = link.key;
    }
  }

  function canonicalJSON(value) {
    const sort = item => {
      if (Array.isArray(item)) return item.map(sort);
      if (!item || typeof item !== "object") return item;
      return Object.fromEntries(Object.keys(item).sort().map(key => [key, sort(item[key])]));
    };
    return JSON.stringify(sort(JSON.parse(JSON.stringify(value))));
  }

  const api = { assetCompletion, assetsComplete, cacheableFrame, decoderComplete, videoPrefetchBlocked, restoreLinkKeys,
    canonicalJSON, framesCacheable, playheadProblem, usageReason, DEFAULT_BYTES, MAX_MIB, MAX_ENTRIES, FrameStore,
    frameRanges, revisionOf, sizeMiB };
  global.ZoidiumOutputFrameStore = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
