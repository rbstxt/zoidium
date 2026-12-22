"use strict";

const UV_LAYOUT_SOURCE = "./plugins/material-plus/uv-layout.js";
const MATERIAL_ROOT = "./plugins/material-plus/";
const BAKE_SIZES = [128, 256, 512, 1024, 2048];
const DISABLED_BAKE_KEY = "disabled";
const EMPTY_GRAPH = Object.freeze({ schemaVersion: 1, nodes: Object.freeze([]), links: Object.freeze([]) });
let active = null;

function projectAssetsOf(material) {
  // Detached materials (clip deleted) throw when reading parentProject.
  try {
    return material?.parentProject?.assets || null;
  } catch (_error) {
    return null;
  }
}

const reportedFailures = new WeakMap();
function warnBake(material, message, error) {
  let failures = reportedFailures.get(material);
  if (!failures) reportedFailures.set(material, failures = new Set());
  const diagnostic = message + ":" + error.message;
  if (failures.has(diagnostic)) return;
  failures.add(diagnostic);
  console.warn("[Zoidium] Material+: " + message, error);
}

function activate(context) {
  if (active) return;
  const PZ = context.PZ || context.window.PZ;
  const THREE = context.window.THREE;
  const doc = context.document || context.window.document;
  // The graph and surface runtimes are split into several bundle files. Load
  // them through the shared bundle module loader instead of evaluating the
  // entry sources directly.
  const sharedCreateRequire = context.apis?.modules?.createRequire
    || globalThis.ZoidiumPluginApis?.modules?.createRequire;
  if (typeof sharedCreateRequire !== "function") {
    throw new Error("Material+ Node Material requires the Zoidium bundle module loader.");
  }
  const bundleRequire = sharedCreateRequire(context.getAsset, { root: MATERIAL_ROOT });
  const nodes = bundleRequire("./graph-runtime.js")(PZ, doc);
  const surface = bundleRequire("./surface-runtime.js");
  const legacyUv = bundleRequire("./legacy-pbr-uv.js");
  // PBR+ and Node Material sample their maps through the shared UV layout.
  const uvLayout = new Function(context.getAsset("text", UV_LAYOUT_SOURCE))()();
  const { createGraphWorkerSource, GRAPH_MODULES } = bundleRequire("./graph-worker.js");
  const graphSources = {};
  for (const name of GRAPH_MODULES) graphSources[name] = context.getAsset("text", MATERIAL_ROOT + name);
  const graphWorkerSource = createGraphWorkerSource(graphSources);
  const owned = new Map();
  const materials = new WeakMap(), materialRefs = new Set();
  const collectedMaterials = new FinalizationRegistry(ref => materialRefs.delete(ref));
  const collectedWorkers = new FinalizationRegistry(({ worker, url }) => {
    worker.terminate();
    context.window.URL.revokeObjectURL(url);
  });
  function* liveMaterials() {
    for (const ref of materialRefs) {
      const material = ref.deref();
      if (material) yield material;
      else materialRefs.delete(ref);
    }
  }
  const assets = context.apis?.assets || context.window.ZoidiumAssets;
  if (assets?.registerReloader) context.lifecycle.onDispose(assets.registerReloader({
    id: "material-plus/graph-images",
    async reload(key, asset) {
      await Promise.all(Array.from(liveMaterials(), async material => {
        if (material.pzEnvironment?.key === key && material.pzEnvironment.asset === asset) {
          material.pzLoadEnvironment();
          await material.pzEnvironment?.loading;
        }
        if (!await nodes.reloadImages(material, key, asset)) return;
        material.pzBakeKey = null;
        await material._surfacePrepare?.(material._surfaceFrame || 0);
      }));
    },
  }));
  const ids = new WeakMap();
  let nextId = 0;
  const previous = context.window.ZoidiumMaterialPlus;
  context.lifecycle.onDispose(() => {
    for (const material of liveMaterials()) material._surfaceDispose?.();
    for (const [id, entry] of owned) if (PZ.material.fnList[id] === entry.factory) {
      if (entry.previous) PZ.material.fnList[id] = entry.previous;
      else delete PZ.material.fnList[id];
    }
    if (context.window.ZoidiumMaterialPlus === api) {
      if (previous) context.window.ZoidiumMaterialPlus = previous;
      else delete context.window.ZoidiumMaterialPlus;
    }
    active = null;
  });

  function install(material, nodeMode) {
    material._nodeBaseMap = nodeMode;
    material.zoidiumClipClock = true;
    const donor = { properties: { addAll(defs) { donor.defs = defs; } } };
    surface.call(donor, PZ, THREE, nodes, doc);
    const excluded = new Set(["load", "update", "unload", "prepare", "toJSON", "properties", "defs", "defaultName", "props"]);
    for (const [key, value] of Object.entries(donor)) if (!excluded.has(key)) material[key] = value;
    const extra = {};
    for (const [key, def] of Object.entries(donor.defs)) if (!material.properties[key]) extra[key] = def;
    extra.nodeImage = { name: "Selected node image", visible: false, type: PZ.property.type.ASSET, assetType: PZ.asset.type.IMAGE, accept: "image/*", value: null, changed: function () {
      const owner = this.parentObject;
      if (!owner._selectedImageNode) return;
      const graph = nodes.parse(nodes.parse(owner.properties.graph.get()));
      const node = graph.nodes.find(n => n.id === owner._selectedImageNode);
      if (!node) return;
      node.params.asset = this.value || "";
      const CM = context.window.CM;
      const property = owner.properties.graph;
      const value = JSON.stringify(graph);
      if (CM?.history?.operation) (CM.propertyOps || new PZ.ui.properties(CM)).setValue({ property: property.getAddress(), frame: 0, value, oldValue: property.get() });
      else property.set(value);
    } };
    extra.useNodeGraph = { name: "Use node graph", type: PZ.property.type.OPTION, items: "off;on", value: nodeMode ? 1 : 0, changed() {
      // PBR+ shows its Node Editor button only while the graph is in use.
      if (!this.parentObject?.pzLoading) context.window.setTimeout(() => context.ui?.refreshEditors?.(), 0);
    } };
    if (nodeMode) {
      extra.graph.value = JSON.stringify({ ...nodes.defaultGraph(), schemaVersion: 1 });
      extra.bumpStrength.value = 1;
    }
    material.pzLoading = true;
    material.properties.addAll(extra);
    material.pzLoading = false;
    material._surfaceInit = () => {
      donor.load.call(material, { surfaceOnly: true });
      material._surfaceReady = true;
    };
    // Graph maps take precedence only while enabled; disconnected channels restore native maps.
    material.bindGraphChannel = function (slot) {
      if (slot === "emission") {
        this.pzUniforms.uPzGraphEmission.value = this.pzGraphTextures.emission;
        return false;
      }
      if (slot === "normal") {
        this.pzUniforms.uPzGraphNormal.value = this.pzGraphTextures.normal;
        return this.pzAssignMap("normalMap", this.pzTextures.normalMap || this._zoidiumTextureSlots?.normalMap?.texture || this.pzGraphTextures.normal);
      }
      const map = { color: null, luminance: "emissiveMap", roughness: "roughnessMap", metalness: "metalnessMap", bump: "bumpMap", opacity: "alphaMap" }[slot];
      const texture = this.pzGraphTextures[slot];
      if (slot === "color") {
        this.pzUniforms.uPzGraphColor.value = nodeMode ? null : texture;
        return nodeMode ? this.pzAssignMap("map", texture || this.pzTextures.texture) : false;
      }
      if (slot === "bump" && Number(this.properties.bumpNoise.get()) === 1) return this.pzAssignMap(map, this.pzNoiseTexture);
      return this.pzAssignMap(map, texture || this._zoidiumTextureSlots?.[map]?.texture);
    };
    material.refreshBindings = function () {
      for (const slot of Object.keys(this.pzGraphTextures)) if (this.bindGraphChannel(slot)) this.threeObj.needsUpdate = true;
      this.pzUniforms.uPzAOMap.value = this.pzTextures.ao || null;
      this.updateDefines();
    };
    let environmentSource = null;
    if (nodeMode) material.initReflection = function () {
      const enabled = Number(this.properties.reflection.get()) === 1 || Number(this.properties.reflReflection.get()) === 1;
      const custom = this.pzEnvironment?.texture;
      const source = !custom && enabled ? this.parentLayer?.envMap : null;
      if (source === environmentSource) {
        if (custom ? this.threeObj.envMap === custom : source || !this.threeObj.envMap) return;
      }
      environmentSource?.releaseTexture?.();
      environmentSource = source || null;
      this.threeObj.envMap = custom || environmentSource?.getTexture?.() || null;
      this.threeObj.needsUpdate = true;
    };
    let worker = null;
    let workerUrl = null;
    let request = 0;
    let latestKey = null;
    let pending = null;
    let disposed = false;
    let refinement = null;
    let preparing = false;
    let prepareQueue = Promise.resolve();
    let lastIdentity = null;
    let lastRawGraph = null;
    let lastFastGraph = null;
    let lastFastChosen = 0;
    let lastFastSize = 0;
    let lastFastFrame = NaN;
    let lastFastRate = 0;
    let lastFastAnimated = false;
    let lastFastHasAssets = false;
    const previewListeners = new Set();
    material._zoidiumGraphListeners = previewListeners;
    const clock = () => context.window.performance?.now?.() ?? Date.now();
    const trace = (event, job, extra = {}) => material._surfaceBakeTrace?.({ event, key: job.key, size: job.size, time: job.time, at: clock(), ...extra });
    // One worker per material, one active bake and one replaceable pending request.
    function ensureWorker() {
      if (!worker && context.window.Worker && context.window.Blob && context.window.URL?.createObjectURL) {
        workerUrl = context.window.URL.createObjectURL(new context.window.Blob([graphWorkerSource], { type: "text/javascript" }));
        worker = new context.window.Worker(workerUrl);
        collectedWorkers.register(material, { worker, url: workerUrl }, material);
      }
    }
    function apply(outputs, size) {
      if (outputs.__fresnel) {
        material.pzFresnel = outputs.__fresnel;
        material.pzUniforms.uPzFresnelColor.value.set(...material.pzFresnel.color);
        material.pzUniforms.uPzFresnelPower.value = material.pzFresnel.power;
        material.pzUniforms.uPzFresnelMix.value = material.pzFresnel.mix;
      }
      for (const slot of Object.keys(material.pzGraphTextures)) {
        const pixels = outputs[slot];
        let canvas = null;
        if (pixels) {
          canvas = material.pzGraphTextures[slot]?.image || doc.createElement("canvas");
          if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
          const ctx = canvas.getContext("2d");
          const texture = material.pzGraphTextures[slot];
          const image = texture?._graphPixels?.width === size ? texture._graphPixels : ctx.createImageData(size, size);
          image.data.set(pixels);
          ctx.putImageData(image, 0, 0);
          canvas._graphPixels = image;
        }
        material.setGraphChannel(slot, canvas, true);
        const texture = material.pzGraphTextures[slot];
        if (texture) { texture._graphPixels = canvas._graphPixels; material.applyWrap(texture); }
      }
      const transparent = !!material.pzGraphTextures.opacity || Number(material.properties.transparent.get()) === 1;
      if (material.threeObj.transparent !== transparent) { material.threeObj.transparent = transparent; material.threeObj.needsUpdate = true; }
      if (nodeMode) {
        const lit = material.pzGraphTextures.luminance ? 1 : 0;
        material.threeObj.emissive.setRGB(lit, lit, lit);
      }
      material.updateDefines();
      for (const listener of previewListeners) listener();
    }
    const pure = bundleRequire("./graph-runtime.js")({}, null);
    let cancelBake = null;
    function run(job) {
      ensureWorker();
      const id = ++request;
      trace("started", job);
      return new Promise((resolve, reject) => {
        if (!worker) {
          try { resolve(pure.evaluate(job.graph, job.size, job.time, { images: job.images })); } catch (error) { reject(error); }
          return;
        }
        cancelBake = () => { cancelBake = null; resolve({}); };
        const finish = () => { worker.onmessage = worker.onerror = null; cancelBake = null; };
        worker.onmessage = ({ data }) => {
          if (data.id !== id) return;
          finish();
          trace("finished", job, { duration: data.duration });
          if (data.error) reject(new Error(data.error)); else resolve(data.outputs);
        };
        worker.onerror = (event) => { finish(); reject(new Error(event.message || "Material+ graph worker failed.")); };
        try { worker.postMessage({ ...job, id }); }
        catch (error) { finish(); reject(error); }
      });
    }
    async function drain() {
      while (pending && !disposed) {
        const job = pending;
        pending = null;
        let outputs;
        try { outputs = await run(job); }
        catch (error) {
          if (latestKey === job.key) throw error;
          warnBake(material, "superseded graph bake failed", error);
          continue;
        }
        // A completed preview remains useful even when a newer frame is pending.
        // Disabled graphs and export preparations must never receive stale maps.
        if (!disposed && Number(material.properties.useNodeGraph.get()) === 1 && (!preparing || latestKey === job.key)) {
          apply(outputs, job.size);
          material.pzBakeKey = job.key;
          trace("applied", job);
          context.window.CM?.viewport?.requestRender?.();
        }
      }
    }
    let running = null;
    function startDrain() {
      if (running || !pending || disposed) return;
      material._surfaceError = null;
      running = drain().catch(error => {
        material._surfaceError = error;
        warnBake(material, "graph bake failed", error);
      }).finally(() => {
        running = null;
        startDrain();
      });
    }
    material.bakeGraph = function () { if (this._surfaceReady) this._surfaceUpdate(this._surfaceFrame || 0); };
    material._surfaceUpdate = function (frame, exact = false, skipSurfaceControls = false) {
      if (!disposed) legacyUv.ensureMaterial(this, uvLayout);
      if (!this._surfaceReady || disposed || (preparing && !exact)) return;
      this._surfaceFrame = frame;
      let rate = 30;
      try {
        rate = Number(this.parentProject?.sequence?.properties?.rate?.get()) || 30;
      } catch (_error) { /* Detached materials use the default frame rate. */ }
      const clock = (frame || 0) + (this.properties.zoidiumClockOffset || 0);
      const time = clock / rate;
      const enabled = Number(this.properties.useNodeGraph.get()) === 1;
      if (!enabled) {
        this.pzGraph = EMPTY_GRAPH;
        const hadFresnel = Boolean(this.pzFresnel);
        this.pzFresnel = null;
        if (hadFresnel) this.updateDefines();
        donor.update.call(this, frame, true, time);
        if (nodeMode) {
          this.initReflection();
          this.threeObj.roughness = this.properties.roughness.get(frame);
          this.threeObj.metalness = this.properties.metalness.get(frame);
          this.threeObj.envMapIntensity = this.properties.reflectionBrightness.get(frame);
          this.threeObj.emissiveIntensity = this.properties.luminanceBrightness.get(frame);
          const lit = this.pzGraphTextures.luminance ? 1 : 0;
          this.threeObj.emissive.setRGB(lit, lit, lit);
        }
        if (!skipSurfaceControls) this.pzUpdateSurfaceControls(frame);
        if (!exact && lastIdentity === DISABLED_BAKE_KEY && this.pzBakeKey === DISABLED_BAKE_KEY) return;
        lastIdentity = DISABLED_BAKE_KEY;
        lastFastGraph = null;
        if (refinement !== null) clearTimeout(refinement);
        refinement = null;
        if (!running && !pending && this.pzBakeKey === DISABLED_BAKE_KEY) { latestKey = DISABLED_BAKE_KEY; return; }
        latestKey = DISABLED_BAKE_KEY;
        pending = null;
        this._surfaceAssets = Promise.resolve();
        this._surfaceError = null;
        apply({}, 128);
        this.pzBakeKey = DISABLED_BAKE_KEY;
        return;
      }
      const rawGraph = this.properties.graph.get(frame);
      const chosenSize = BAKE_SIZES[this.properties.bakeResolution.get()] || 256;
      const size = exact ? chosenSize : Math.min(chosenSize, 128);
      const sameRawStatic = !exact && typeof rawGraph === "string" && rawGraph === lastRawGraph && !lastFastAnimated && !lastFastHasAssets;
      const graph = sameRawStatic ? lastFastGraph : nodes.parse(rawGraph);
      const isAnimated = sameRawStatic ? false : nodes.isAnimated(graph, this);
      const hasAssets = sameRawStatic ? false : nodes.hasAssetNodes(graph);
      const bakeFrame = isAnimated ? clock : 0;
      const fastHit = !exact && !hasAssets && graph === lastFastGraph && chosenSize === lastFastChosen
        && size === lastFastSize && bakeFrame === lastFastFrame && rate === lastFastRate;
      this.pzGraph = graph;
      const prevFresnel = this.pzFresnel;
      let identity = null;
      let key = null;
      if (!fastHit) {
        const dependencies = { rate, images: hasAssets ? nodes.dependencySignature(graph, this) : [] };
        identity = nodes.cacheKey(graph, chosenSize, bakeFrame, dependencies);
        key = size === chosenSize ? identity : nodes.cacheKey(graph, size, bakeFrame, dependencies);
        this.pzFresnel = this.pzBakeKey === key ? this.pzFresnel : nodes.fresnelSettings(graph, time);
      }
      if (this.pzFresnel) {
        this.pzUniforms.uPzFresnelColor.value.set(this.pzFresnel.color[0], this.pzFresnel.color[1], this.pzFresnel.color[2]);
        this.pzUniforms.uPzFresnelPower.value = this.pzFresnel.power;
        this.pzUniforms.uPzFresnelMix.value = this.pzFresnel.mix;
      }
      if (Boolean(prevFresnel) !== Boolean(this.pzFresnel)) this.updateDefines();
      // Update the shared shader parameters without starting a donor bake.
      donor.update.call(this, frame, true, time);
      if (nodeMode) {
        this.initReflection();
        this.threeObj.roughness = this.properties.roughness.get(frame);
        this.threeObj.metalness = this.properties.metalness.get(frame);
        this.threeObj.envMapIntensity = this.properties.reflectionBrightness.get(frame);
        this.threeObj.emissiveIntensity = this.properties.luminanceBrightness.get(frame);
        const lit = this.pzGraphTextures.luminance ? 1 : 0;
        this.threeObj.emissive.setRGB(lit, lit, lit);
      }
      if (!skipSurfaceControls) this.pzUpdateSurfaceControls(frame);
      if (fastHit) return;
      if (!exact && lastIdentity === identity) {
        if (!hasAssets) {
          lastRawGraph = typeof rawGraph === "string" ? rawGraph : null;
          lastFastGraph = graph; lastFastChosen = chosenSize; lastFastSize = size;
          lastFastFrame = bakeFrame; lastFastRate = rate;
          lastFastAnimated = isAnimated; lastFastHasAssets = hasAssets;
        }
        return;
      }
      lastIdentity = identity;
      if (!hasAssets) {
        lastRawGraph = typeof rawGraph === "string" ? rawGraph : null;
        lastFastGraph = graph; lastFastChosen = chosenSize; lastFastSize = size;
        lastFastFrame = bakeFrame; lastFastRate = rate;
        lastFastAnimated = isAnimated; lastFastHasAssets = hasAssets;
      } else {
        lastRawGraph = null;
        lastFastGraph = null;
      }
      if (refinement !== null) clearTimeout(refinement);
      refinement = null;
      if (!running && !pending && (this.pzBakeKey === key || this.pzBakeKey === identity)) { latestKey = this.pzBakeKey; return; }
      if (latestKey === key) return;
      latestKey = key;
      const queue = () => {
        if (disposed || latestKey !== key) return;
        pending = { key, graph, size, time, images: nodes.imageBuffers(graph, size, this, time) };
        trace("requested", pending);
        startDrain();
      };
      if (!exact && size < chosenSize) {
        const refine = () => {
          refinement = null;
          if (disposed || preparing || lastIdentity !== identity) return;
          // A slow viewport can pause updates for longer than the idle delay.
          // Keep playback at preview size even in that case.
          if (context.window.CM?.playback?.speed) { refinement = setTimeout(refine, 250); return; }
          this._surfaceUpdate(frame, true);
        };
        refinement = setTimeout(refine, 180);
      }
      // Asset loading always completes before a bake enters the worker.
      this._surfaceAssets = nodes.prepareImages(graph, this, time).then(queue).catch(error => {
        warnBake(material, "could not load a graph project image", error);
        if (latestKey === key) this._surfaceError = error;
      });
    };
    material._surfacePrepare = function (frame) {
      // Export calls are serialized and protected from interactive updates.
      const prepare = async () => {
        if (disposed) return;
        preparing = true;
        try {
          const graph = nodes.parse(Number(this.properties.useNodeGraph.get()) === 1 ? this.properties.graph.get(frame) : { nodes: [], links: [] });
          await nodes.prepareImages(graph, this);
          if (disposed) return;
          this._surfaceUpdate(frame, true);
          await this._surfaceAssets;
          while (running) await running;
          if (disposed) return;
          if (this._surfaceError) throw this._surfaceError;
          await Promise.all(Object.values(this.pzImages || {}).map(image => image?.loading));
          await this.pzEnvironment?.loading;
          if (!disposed) this.pzUpdateSurfaceControls(frame);
        } finally { preparing = false; }
      };
      const result = prepareQueue.then(prepare);
      // Keep the queue usable; the returned result still rejects for export.
      prepareQueue = result.catch(() => {});
      return result;
    };
    material._surfaceDispose = function () {
      if (disposed) return;
      disposed = true;
      uvLayout.releaseMaterial(this);
      this.pzDisposeEnvironment();
      if (refinement !== null) clearTimeout(refinement);
      pending = null;
      cancelBake?.();
      collectedWorkers.unregister(this);
      worker?.terminate();
      if (workerUrl) context.window.URL.revokeObjectURL(workerUrl);
      nodes.releaseImages(this);
      for (const texture of Object.values(this.pzGraphTextures || {})) texture?.dispose();
      const assets = projectAssetsOf(this);
      for (const key of Object.keys(this.pzImages || {})) {
        if (this.pzImages[key] && assets) assets.unload(this.pzImages[key]);
        this.pzTextures[key]?.dispose();
      }
      environmentSource?.releaseTexture?.();
      environmentSource = null;
      this.pzNoiseTexture?.dispose();
      this.pzRampTexture?.dispose();
      const ref = materials.get(this);
      if (ref) { materialRefs.delete(ref); collectedMaterials.unregister(ref); }
      materials.delete(this);
    };
    if (!materials.has(material)) {
      const ref = new WeakRef(material);
      materials.set(material, ref); materialRefs.add(ref);
      collectedMaterials.register(material, ref, ref);
    }
  }

  function nodeFactory() {
    const material = this;
    material.defaultName = "Node Material";
    install(material, true);
    material.properties.addAll({
      reflectionBrightness: { name: "Reflection brightness", dynamic: true, type: PZ.property.type.NUMBER, value: 1, min: 0, max: 2, step: 0.01 },
      luminanceBrightness: { name: "Luminance brightness", dynamic: true, type: PZ.property.type.NUMBER, value: 1, min: 0, max: 4, step: 0.01 },
    });
    material.load = function (data) {
      this.threeObj = new THREE.MeshPhysicalMaterial();
      this._surfaceInit();
      this.pzLoading = true;
      try { this.properties.load(data?.properties); } finally { this.pzLoading = false; }
      this.properties.graph.value = JSON.stringify(nodes.parse(this.properties.graph.get()));
      this.syncRamp();
      for (const [key, slot] of [["texture", "texture"], ["normalMap", "normalMap"], ["aoTexture", "ao"]]) {
        const value = this.properties[key].get();
        if (value) this.setImage(slot, value);
      }
      this.threeObj.map = this.pzTextures.texture || null;
      this.threeObj.normalMap = this.pzTextures.normalMap || null;
      this.refreshAO();
      this.updateBumpMap();
      this.pzLoadEnvironment();
      this.initReflection();
      this.threeObj.transparent = Number(this.properties.transparent.get()) === 1;
      this.threeObj.blending = Number(this.properties.blending.get());
      this.threeObj.side = [THREE.FrontSide, THREE.BackSide, THREE.DoubleSide][Number(this.properties.side.get())];
      this.update(0);
      PZ.zoidium?.trackPluginMaterial?.(this, { ...context.plugin, material: "nodes", materialName: "Node Material", compatibility: "incompatible" }, false);
    };
    material.update = function (frame) { this._surfaceUpdate(frame); };
    material.prepare = function (frame) { return this._surfacePrepare(frame); };
    material.toJSON = function () { return { type: this.type, properties: this.properties }; };
    material.unload = function () { this._surfaceDispose(); PZ.zoidium?.untrackPluginMaterial?.(this); this.threeObj?.dispose(); };
  }
  const api = { install, nodes };
  context.window.ZoidiumMaterialPlus = api;
  const factory = Promise.resolve(nodeFactory);
  factory._zoidiumMaterialMode = "native";
  owned.set("nodes", { factory, previous: PZ.material.fnList.nodes });
  PZ.material.fnList.nodes = factory;

  function editorGraph(material) {
    return toEditorGraph(nodes.parse(material.properties.graph.get()));
  }
  function toEditorGraph(graph) {
    return { schemaVersion: 1, nodes: graph.nodes.map(n => ({ ...n, params: Object.fromEntries(Object.entries(n.params).map(([k, v]) => [k, nodes.types[n.type].params.find(p => p.key === k)?.type === "color" ? "#" + v.map(c => Math.round(c * 255).toString(16).padStart(2, "0")).join("") : v])) })), links: graph.links.map((l, i) => ({ id: "l" + i, from: { node: l.from, port: l.fromPort }, to: { node: l.to, port: l.toPort } })) };
  }
  function openEditor(material) {
    if (!ids.has(material)) ids.set(material, ++nextId);
    const CM = context.window.CM;
    const project = CM.project;
    return context.ui.openWindow({ id: "nodes:" + ids.get(material), title: "Node Editor", width: 1000, height: 620, placement: "center", maximizable: true, persistKey: "node-editor", isValid: () => materials.has(material) && CM.project === project, mount(body) {
      body.style.display = "flex";
      if (!doc.getElementById("zoidium-node-curves-style")) {
        const style = doc.createElement("style"); style.id = "zoidium-node-curves-style";
        style.textContent = context.getAsset("text", "./plugins/native-fx/colorcurves.css"); doc.head.appendChild(style);
        context.lifecycle.onDispose(() => style.remove());
      }
      const host = doc.createElement("div"); host.style.cssText = "flex:1;min-width:0;height:100%";
      const strip = doc.createElement("div"); strip.style.cssText = "width:140px;padding:8px;overflow:auto";
      const canvas = doc.createElement("canvas"); canvas.width = canvas.height = 128; canvas.style.width = "128px";
      // The canvas shows the graph's Color result; it is not an input. Image and
      // Texture nodes take their picture from the row shown below it on selection.
      const caption = context.ui.controls.note("Color output").element;
      const note = context.ui.controls.note("Select an Image or Texture node, then use Selected node image and the project asset picker to choose its picture.").element;
      note.title = "The preview shows Color output. Images come from the selected node's project asset, not the preview.";
      const bakeHelp = context.ui.controls.note("Repeat tiles the baked map across the object's UVs. Bake resolution sets pixels per tile: higher values show more detail and take longer to update.").element;
      const previewChildren = [caption, canvas, note, bakeHelp];
      strip.append(...previewChildren);
      body.append(host, strip);
      const registry = {};
      for (const [id, def] of Object.entries(nodes.types)) registry[id] = {
        aliases: def.aliases, title: def.name, category: def.category, hidden: def.hidden, hint: def.hint, ...(id === "output" ? { maxInstances: 1, deletable: false } : {}),
        inputs: def.inputs.map(p => ({ id: p.key, label: p.name, type: p.type === "number" || (id === "math" && ["a", "b"].includes(p.key)) ? "float" : p.key === "uv" ? "vector" : ["t", "roughness", "metalness", "bump", "opacity", "fresnel"].includes(p.key) ? "float" : "color" })),
        outputs: def.outputs.map(p => ({ id: p.key, label: p.name, type: ["projection", "uvw"].includes(id) ? "vector" : ["Value", "Distance", "Alpha", "Mortar", "Red", "Green", "Blue", "Hue", "Saturation"].includes(p.name) ? "float" : p.name === "Position" ? "vector" : "color" })),
        params: def.params.filter(p => p.type !== "asset").map(p => ({ id: p.key, label: p.name, socket: ["number", "color"].includes(p.type), control: p.type === "option" ? "select" : p.type,
          ...(p.type === "ramp" ? { sample: bundleRequire("./graph-catalogue.js").rampSample } : {}),
          ...(p.type === "curve" ? { createControl(value, commit) {
            const curves = bundleRequire("./graph-curves.js"); let current = value, original = value;
            return curves.createCurveControl({ get: () => current, set: value => { current = value; } }, { document: doc, controls: {
              editStart() { original = current; }, editFinish(property, discard) { if (discard) current = original; else if (current !== original) commit(current); },
            } });
          } } : {}), min: p.min, max: p.max, step: p.step, default: p.type === "color" ? "#" + p.value.map(c => Math.round(c * 255).toString(16).padStart(2, "0")).join("") : p.value, options: p.items?.map((label, value) => ({ label, value })) })),
      };
      function commit(graph) {
        const previous = new Map(nodes.parse(material.properties.graph.get()).nodes.map(n => [n.id, n]));
        for (const n of graph.nodes) for (const p of nodes.types[n.type]?.params || []) if (p.type === "color" && typeof n.params[p.key] === "string") {
          const color = n.params[p.key];
          const old = previous.get(n.id)?.params[p.key] || p.value;
          const oldHex = "#" + old.map(c => Math.round(c * 255).toString(16).padStart(2, "0")).join("");
          n.params[p.key] = color.toLowerCase() === oldHex ? old.slice() : [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
        }
        const value = JSON.stringify(nodes.parse(graph));
        const property = material.properties.graph;
        if (value === property.get()) return;
        CM.history.startOperation();
        try { (CM.propertyOps || new PZ.ui.properties(CM)).setValue({ property: property.getAddress(), frame: 0, value, oldValue: property.get() }); }
        finally { CM.history.finishOperation(); }
      }
      let editorDisposed = false;
      function showImageField(selectedId) {
        assetView?.dispose(); assetView = null;
        material._selectedImageNode = null;
        material.properties.nodeImage.definition.visible = false;
        // The field only mirrors the selected image node. Keeping its value
        // after the node is gone would leave a reference to a removed image.
        material.properties.nodeImage.value = null;
        // The field mirrors the selected node and is written asynchronously.
        globalThis.ZoidiumFrameCache?.touch?.("material-plus-node-image");
        strip.replaceChildren(...previewChildren);
        const graph = nodes.parse(material.properties.graph.get());
        const node = graph.nodes.find(n => n.id === selectedId && ["image", "texture"].includes(n.type));
        if (!node) return;
        material.properties.nodeImage.definition.visible = true;
        assetView = context.ui.properties({ target: material, keys: ["nodeImage"] });
        material._selectedImageNode = node.id;
        material.properties.nodeImage.value = node.params.asset || null;
        globalThis.ZoidiumFrameCache?.touch?.("material-plus-node-image");
        assetView.refresh();
        strip.replaceChildren(caption, canvas, assetView.element);
      }
      const editor = context.window.ZoidiumUI.nodeEditor({ recipes: bundleRequire("./graph-recipes.js")(nodes).map(recipe => ({ label: recipe.label, graph: toEditorGraph(recipe.graph) })), nodeTypes: registry, canConnect: () => true, graph: editorGraph(material), onChange: commit, onSelect(selected) {
        const selectedId = selected[0];
        // The host selects a newly added node before committing the gesture.
        Promise.resolve().then(() => {
          if (editorDisposed) return;
          showImageField(selectedId);
        });
      } });
      let assetView = null, assetRefreshPending = false;
      // Choosing or clearing the image changes the graph while the field's own
      // edit is still open. Rebuilding its row then would lose the edit.
      const refreshAssetView = () => {
        if (assetRefreshPending) return;
        assetRefreshPending = true;
        Promise.resolve().then(() => {
          assetRefreshPending = false;
          if (!editorDisposed) assetView?.refresh();
        });
      };
      const syncGraph = () => {
        editor.setGraph(editorGraph(material));
        const node = nodes.parse(material.properties.graph.get()).nodes.find(n => n.id === material._selectedImageNode);
        if (node && ["image", "texture"].includes(node.type)) {
          material.properties.nodeImage.value = node.params.asset || null;
          refreshAssetView();
        } else if (material._selectedImageNode) {
          // Undo removed the node. An image picked in its field would be lost.
          showImageField(null);
        }
      };
      material.properties.graph.onChanged.watch(syncGraph);
      host.appendChild(editor.element);
      let fitRequest = context.window.requestAnimationFrame(() => {
        fitRequest = context.window.requestAnimationFrame(() => editor.frameAll());
      });
      const drawPreview = () => {
        const ctx = canvas.getContext("2d");
        const image = material.pzGraphTextures?.color?.image;
        if (image) ctx?.drawImage?.(image, 0, 0, 128, 128);
        else ctx?.clearRect?.(0, 0, 128, 128);
      };
      drawPreview();
      material._zoidiumGraphListeners?.add(drawPreview);
      return () => { editorDisposed = true; material._zoidiumGraphListeners?.delete(drawPreview); context.window.cancelAnimationFrame(fitRequest); material._selectedImageNode = null; material.properties.nodeImage.definition.visible = false; material.properties.nodeImage.value = null; globalThis.ZoidiumFrameCache?.touch?.("material-plus-node-image"); material.properties.graph.onChanged.unwatch(syncGraph); assetView?.dispose(); editor.destroy(); };
    } });
  }
  context.ui?.registerEditor({ title: "Node Editor", match: target => target?.type === "nodes" || (target?.type === "pbrplus" && Number(target.properties?.useNodeGraph?.get?.()) === 1), open: openEditor });
  active = api;
}

module.exports = { activate };
