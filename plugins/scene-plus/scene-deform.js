"use strict";

// Scene deformation support: the cached mesh deformer, field guide
// helpers, deformer subdivision levels, and the CM3 scene update patch that
// evaluates every deformer chain in its own frame.

const { fieldFromProperties, numberPropertyValue, optionPropertyValue } = require("./scene-fields.js");
const {
  mapRenderNodes, restoreDeformedTree, traverseDeformMeshes,
} = require("./scene-clone.js");
const state = require("./scene-state.js");
const { installPreviewHold } = require("./effector-preview.js");
const { installFieldEdit } = require("./scene-field-edit.js");
const { installRepeaterPoints } = require("./scene-repeater-points.js");
const legacySubdivision = require("./legacy-subdivision.js");
const PREVIEW_PREPARE_TIMEOUT_MS = 10000;

function liveObjectLayer(object, PZ) {
  if (!object?.threeObj) return null;
  if (typeof object.tryGetParentOfType === "function") {
    if (!object.tryGetParentOfType(PZ.project)) return null;
    return object.tryGetParentOfType(PZ.layer);
  }
  return object.parentLayer || null;
}

function getMeshDeformer(THREE) {
  if (!state.meshDeformerCache || state.meshDeformerThree !== THREE) {
    state.meshDeformerCache = state.library.mesh.createMeshDeformer(THREE, state.meshJobs);
    state.meshDeformerThree = THREE;
  }
  return state.meshDeformerCache;
}

// Use the highest uniform subdivision level requested by active deformers.
function curvePolygonCount(effectors, frame) {
  return curveSubdivision(effectors, frame).polygonCount;
}

function curveSubdivision(effectors, frame) {
  let polygonCount = 1;
  let legacy = false;
  for (const effector of effectors) {
    const p = effector.properties;
    const intensity = p.angle || p.amount;
    if (intensity && !numberPropertyValue(intensity, frame, 0)) continue;
    const isLegacy = effector.zoidiumSubdivisionMode === "legacy" &&
      (effector.zoidiumLegacySubdivisionLevel === undefined ||
        optionPropertyValue(p.subdivision, frame, 2) === effector.zoidiumLegacySubdivisionLevel);
    let requested = 1;
    if (isLegacy) requested = legacySubdivision.curvePolygonCount([effector], frame, { numberPropertyValue, optionPropertyValue });
    else if (p.subdivision) requested = 4 ** state.library.core.clampIndex(optionPropertyValue(p.subdivision, frame, 2), 4);
    else if (p.curveQuality && optionPropertyValue(p.curveQuality, frame, 1)) requested = state.library.core.subdivisionPolygons(numberPropertyValue(p.polygonCount, frame, 16));
    if (requested > polygonCount) { polygonCount = requested; legacy = isLegacy; }
    else if (requested === polygonCount && isLegacy) legacy = true;
  }
  return { polygonCount, legacy };
}

// CM3 constructs BoxHelper at selection time. Field guides use that same
// editor-only layer, never the scene's render/export layer or a separate panel.
function installFieldHelpers(THREE) {
  const Original = THREE.BoxHelper, helpers = new Set();
  if (!Original || !THREE.LineSegments || !THREE.LineBasicMaterial) return () => {};
  const fieldEdit = installFieldEdit(globalThis.PZ || {}, THREE);
  function FieldHelper(root, color) {
    for (const helper of helpers) if (!helper.parent) {
      helper.geometry.dispose(); helper.material.dispose(); helpers.delete(helper);
    }
    const owner = root?.__zoidiumEffectorOwner;
    if (!owner) return new Original(root, color);
    const geometry = new THREE.BufferGeometry();
    geometry.addAttribute("position", new THREE.BufferAttribute(new Float32Array(4096 * 3), 3));
    geometry.attributes.position.dynamic = true;
    geometry.setDrawRange(0, 0);
    const material = new THREE.LineBasicMaterial({ color: 0xffa040, depthTest: false, transparent: true, opacity: 0.8 });
    const helper = new THREE.LineSegments(geometry, material);
    helper.frustumCulled = false;
    helper.layers.set(1);
    helper.update = () => {
      const frame = owner._effectorFrame || 0;
      const field = state.library.core.fieldForBounds(fieldFromProperties(owner.properties, frame, owner._legacyField), owner._fieldBounds);
      const editing = fieldEdit.isEditing(owner);
      material.color?.setHex(editing ? 0x50e0d0 : 0xffa040);
      const key = JSON.stringify([field, editing]);
      if (helper._fieldKey !== key) {
        helper._fieldKey = key;
        const points = fieldGuidePoints(field);
        if (editing) for (let axis = 0; axis < 3; axis++) {
          for (const sign of [-1, 1]) points.push(...field.position.map((v, i) => v + (i === axis ? sign * 5 : 0)));
        }
        geometry.attributes.position.array.set(points);
        geometry.attributes.position.needsUpdate = true;
        geometry.setDrawRange(0, points.length / 3);
      }
      helper.matrixAutoUpdate = false;
      helper.matrix.copy(root.matrixWorld);
      helper.matrixWorld.copy(root.matrixWorld);
    };
    helper.onBeforeRender = helper.update;
    helper.update();
    helpers.add(helper);
    return helper;
  }
  FieldHelper.prototype = Original.prototype;
  THREE.BoxHelper = FieldHelper;
  return () => {
    fieldEdit.dispose();
    if (THREE.BoxHelper === FieldHelper) THREE.BoxHelper = Original;
    for (const helper of helpers) {
      helper.parent?.remove(helper); helper.geometry.dispose(); helper.material.dispose();
    }
    helpers.clear();
  };
}

function fieldGuidePoints(field) {
  const points = [], type = field?.type;
  if (!type || type === 5) return points;
  const legacy = (field.legacy || field.falloff === undefined) &&
    (field.rotation || [0, 0, 0]).every(v => !v) && (field.sweep ?? 100) === 100 &&
    (field.falloff ?? 100) === 100 && !field.curve && !field.invert;
  const scale = legacy ? field.scale : field.worldScale || field.scale;
  const radii = legacy && type === 3 ? [0, 1, 2].map(() => Math.max(Math.abs(scale[0]), 0.001)) :
    scale.map(v => Math.max(Math.abs(v), 0.001) / 2);
  const line = (a, b) => {
    for (const p of [a, b]) {
      const q = state.library.core.rotateXYZ(p, field.rotation || [0, 0, 0]);
      points.push(...q.map((v, i) => v + field.position[i]));
    }
  };
  const falloff = Math.max(0, Math.min(1, (field.falloff ?? 100) / 100));
  const extents = legacy && type === 2 ? [1, 2] : falloff > 0 && falloff < 1 ? [1, 1 - falloff] : [1];
  for (const ratio of extents) {
    const r = radii.map(v => v * ratio);
    if (type === 1) {
      const width = legacy ? Math.abs(scale[0]) : Math.max((field.high - field.low) * falloff, 0.001);
      const plane = legacy ? 0 : field.low - width + (field.high - field.low + width) * field.sweep / 100;
      for (const x of [plane, plane + width]) {
        const corners = [[x, -r[1], -r[2]], [x, r[1], -r[2]], [x, r[1], r[2]], [x, -r[1], r[2]]];
        for (let i = 0; i < 4; i++) line(corners[i], corners[(i + 1) % 4]);
      }
      break;
    }
    if (type === 2) {
      const corners = Array.from({ length: 8 }, (_, i) => r.map((v, a) => i & (1 << a) ? v : -v));
      for (let i = 0; i < 8; i++) for (let a = 0; a < 3; a++) if (!(i & (1 << a))) line(corners[i], corners[i | (1 << a)]);
    } else {
      const circle = (a, b, fixedAxis, fixedValue) => {
        for (let i = 0; i < 48; i++) {
          const p = [0, 0, 0], q = [0, 0, 0];
          p[a] = r[a] * Math.cos(i * Math.PI / 24); p[b] = r[b] * Math.sin(i * Math.PI / 24);
          q[a] = r[a] * Math.cos((i + 1) * Math.PI / 24); q[b] = r[b] * Math.sin((i + 1) * Math.PI / 24);
          if (fixedAxis !== undefined) p[fixedAxis] = q[fixedAxis] = fixedValue;
          line(p, q);
        }
      };
      if (type === 3) { circle(0, 1); circle(1, 2); circle(2, 0); }
      if (type === 4) {
        circle(0, 2, 1, -r[1]); circle(0, 2, 1, r[1]);
        for (const a of [0, 2]) for (const sign of [-1, 1]) {
          const p = [0, -r[1], 0], q = [0, r[1], 0]; p[a] = q[a] = sign * r[a]; line(p, q);
        }
      }
    }
  }
  return points;
}

function createDeformationSupport(PZ, THREE, editor) {
  const sceneClass = PZ.layer?.scene;
  const prototype = sceneClass?.prototype;
  if (!prototype || typeof prototype.update !== "function") {
    throw new Error("Effector requires the CM3 3D scene update API.");
  }
  if (prototype.__zoidiumEffectorDeformPatch) {
    return {
      deactivate() {},
      apply: prototype.__zoidiumEffectorDeformSupport?.apply,
      prepareObject: prototype.__zoidiumEffectorDeformSupport?.prepareObject,
    };
  }

  const layers = new Set();
  const affectedMeshes = new Map();
  const originalUpdate = prototype.update;
  const originalPrepare = prototype.prepare;
  const originalUnload = prototype.unload;
  const objectListPrototype = PZ.objectList?.prototype;
  const originalSplice = objectListPrototype?.splice;
  let structureVersion = 0;
  const versionedSplice = originalSplice && function () {
    structureVersion += 1;
    return originalSplice.apply(this, arguments);
  };
  if (versionedSplice) objectListPrototype.splice = versionedSplice;
  const meshDeformer = getMeshDeformer(THREE);
  const disposeFieldHelpers = installFieldHelpers(THREE);
  const disposeRepeaterPoints = installRepeaterPoints(THREE, editor);
  const presentation = installPreviewHold(PZ, meshDeformer, editor);

  let project = editor?.project, generation = 0;
  let preparedLayers = new WeakSet();
  const previewPrepares = new Map();
  const preparationTokens = new WeakMap();
  let projectPrepare = Promise.resolve();
  function scenePreparation(layer) {
    let token = preparationTokens.get(layer);
    if (!token) { token = {}; preparationTokens.set(layer, token); }
    const started = generation, expectedProject = editor?.project;
    // Private snapshot projects (preview frame cache) prepare scenes outside
    // editor.project, so only require the scene to stay in the project it
    // started in.
    const projectOf = () => PZ.project && typeof layer.tryGetParentOfType === "function"
      ? layer.tryGetParentOfType(PZ.project) || null : undefined;
    const startProject = projectOf();
    const attached = () => projectOf() === startProject;
    return () => started === generation && preparationTokens.get(layer) === token &&
      editor?.project === expectedProject && attached();
  }
  function releaseLayers() {
    generation += 1;
    for (const layer of layers) restore(layer);
    layers.clear();
    affectedMeshes.clear();
    preparedLayers = new WeakSet();
    for (const record of previewPrepares.values()) clearTimeout(record.timer);
    previewPrepares.clear();
  }
  function projectChanged() {
    if (editor.project === project) return;
    project = editor.project;
    releaseLayers();
    prepareProject();
  }
  editor?.onProjectChanged?.watch(projectChanged);

  function prepareProject() {
    const expected = project, started = generation;
    if (!expected?.sequence) { projectPrepare = Promise.resolve(); return; }
    const current = () => expected && editor?.project === expected && generation === started;
    projectPrepare = Promise.resolve(expected?._zoidiumPluginActivationPending).then(async () => {
      if (!current()) return;
      const sequence = expected.sequence, frame = editor?.playback?.currentFrame || 0;
      const objects = Array.from(sequence?.videoTracks || []).flatMap(track =>
        Array.from(track.clips || [], clip => clip.object));
      if (typeof sequence?.prepare !== "function" || !hasActiveEffectors(objects, frame)) return;
      // Start the same exact preparation as export while the project opens.
      // Preview still checks its requested frame and never presents a warmup.
      await sequence.prepare(frame, { sequence });
    }).catch(error => {
      if (current()) console.warn("[Zoidium] Effector project preparation failed", error);
    });
  }

  let preparingMeshes = null;
  let tasks = null;
  function deformMeshesUnder(root, chain, frame) {
    if (!chain.length) return;
    const { polygonCount, legacy } = curveSubdivision(chain.map((entry) => entry.effector), frame);
    traverseDeformMeshes(root, (mesh) => {
      preparingMeshes?.add(mesh);
      if (tasks) tasks.push({ mesh, chain, frame, polygonCount, legacy });
      else meshDeformer.deformMesh(mesh, chain, frame, polygonCount, legacy);
    });
  }

  // The chain lists enabled deformers from outermost to innermost. Each entry
  // keeps the render node that carries the deformer's transform, so deformers
  // evaluate in their own frame.
  function walkRenderedObject(object, chain, frame, renderRoot, nodes) {
    if (!object) return;
    const liveRoot = renderRoot || object.threeObj;
    if (liveRoot) liveRoot.__zoidiumEffectorTransformOwner = object;
    const isDeformer = typeof object.deformPositions === "function";
    const enabled = !object.properties?.enabled ||
      optionPropertyValue(object.properties.enabled, frame, 1) === 1;
    const nextChain = isDeformer && enabled
      ? chain.concat({ effector: object, node: renderRoot || object.threeObj })
      : chain;

    if (object.__zoidiumRepeater) {
      const sources = object.objects && typeof object.objects.length === "number"
        ? Array.from(object.objects)
        : [];
      const byRoot = new Map(sources.map(source => [source?.threeObj, source]));
      for (const instance of object._instanceRoots || []) {
        for (const clone of instance.clones || []) {
          const sourceObject = byRoot.get(clone.source);
          if (sourceObject) {
            walkRenderedObject(sourceObject, nextChain, frame, clone.clone,
              mapRenderNodes(clone.source, clone.clone));
          } else {
            deformMeshesUnder(clone.clone, nextChain, frame);
          }
        }
      }
      return;
    }

    if (object.objects && typeof object.objects.length === "number") {
      for (const child of object.objects) {
        const childRoot = nodes ? (nodes.get(child?.threeObj) || null) : child?.threeObj;
        walkRenderedObject(child, nextChain, frame, childRoot, nodes);
      }
      return;
    }
    deformMeshesUnder(renderRoot || object.threeObj, nextChain, frame);
  }

  function walk(objects, chain, frame) {
    if (!objects || typeof objects.length !== "number") return;
    for (const object of objects) {
      walkRenderedObject(object, chain, frame, object?.threeObj, null);
    }
  }

  function restoreRenderedObject(object, seen) {
    if (!object || seen.has(object)) return;
    seen.add(object);
    if (object.__zoidiumRepeater) {
      for (const instance of object._instanceRoots || []) restoreDeformedTree(instance.root);
    }
    restoreDeformedTree(object.threeObj);
    if (object.objects && typeof object.objects.length === "number") {
      for (const child of object.objects) restoreRenderedObject(child, seen);
    }
  }

  function evaluateTree(run) {
    tasks = [];
    try {
      run();
      const bounds = new Map();
      for (const task of tasks) {
        // Empty chains only restore previously deformed geometry below. They
        // contribute no effector bounds and need no source conversion/staging.
        if (!task.chain.length) continue;
        const stage = meshDeformer.sourceStage(task.mesh);
        if (!stage) continue;
        for (const entry of task.chain) {
          const relation = state.library.core.relativeTransform(entry.node?.matrixWorld?.elements, task.mesh.matrixWorld?.elements);
          if (!relation) continue;
          let b = bounds.get(entry.node);
          if (!b) { b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }; bounds.set(entry.node, b); }
          const m = relation.forward;
          if (!m && stage.min && stage.max) {
            if (stage.min[0] < b.min[0]) b.min[0] = stage.min[0];
            if (stage.max[0] > b.max[0]) b.max[0] = stage.max[0];
            if (stage.min[1] < b.min[1]) b.min[1] = stage.min[1];
            if (stage.max[1] > b.max[1]) b.max[1] = stage.max[1];
            if (stage.min[2] < b.min[2]) b.min[2] = stage.min[2];
            if (stage.max[2] > b.max[2]) b.max[2] = stage.max[2];
          } else if (m && stage.min && stage.max && m[1] === 0 && m[2] === 0 && m[4] === 0 && m[6] === 0 && m[8] === 0 && m[9] === 0) {
            const x0 = m[0] * stage.min[0] + m[12], x1 = m[0] * stage.max[0] + m[12];
            const y0 = m[5] * stage.min[1] + m[13], y1 = m[5] * stage.max[1] + m[13];
            const z0 = m[10] * stage.min[2] + m[14], z1 = m[10] * stage.max[2] + m[14];
            const lx = x0 < x1 ? x0 : x1, hx = x0 < x1 ? x1 : x0;
            const ly = y0 < y1 ? y0 : y1, hy = y0 < y1 ? y1 : y0;
            const lz = z0 < z1 ? z0 : z1, hz = z0 < z1 ? z1 : z0;
            if (lx < b.min[0]) b.min[0] = lx; if (hx > b.max[0]) b.max[0] = hx;
            if (ly < b.min[1]) b.min[1] = ly; if (hy > b.max[1]) b.max[1] = hy;
            if (lz < b.min[2]) b.min[2] = lz; if (hz > b.max[2]) b.max[2] = hz;
          } else {
            const p = stage.positions;
            let bmin0 = b.min[0], bmin1 = b.min[1], bmin2 = b.min[2];
            let bmax0 = b.max[0], bmax1 = b.max[1], bmax2 = b.max[2];
            for (let i = 0; i < p.length; i += 3) {
              const x = p[i], y = p[i + 1], z = p[i + 2];
              const qx = m ? m[0] * x + m[4] * y + m[8] * z + m[12] : x;
              const qy = m ? m[1] * x + m[5] * y + m[9] * z + m[13] : y;
              const qz = m ? m[2] * x + m[6] * y + m[10] * z + m[14] : z;
              if (qx < bmin0) bmin0 = qx; if (qx > bmax0) bmax0 = qx;
              if (qy < bmin1) bmin1 = qy; if (qy > bmax1) bmax1 = qy;
              if (qz < bmin2) bmin2 = qz; if (qz > bmax2) bmax2 = qz;
            }
            b.min[0] = bmin0; b.min[1] = bmin1; b.min[2] = bmin2;
            b.max[0] = bmax0; b.max[1] = bmax1; b.max[2] = bmax2;
          }
        }
      }
      // Every task in this synchronous pass sees the same properties and world
      // transforms. Share their historical reads across characters and nested
      // Delays, then discard them before another pass or a property edit.
      const sampling = { commands: new Map(), worlds: new Map() };
      for (const [index, task] of tasks.entries()) {
        const chain = task.chain.map(entry => ({ ...entry, bounds: bounds.get(entry.node) }));
        for (const entry of chain) { entry.effector._fieldBounds = entry.bounds; entry.effector._effectorFrame = task.frame; }
        meshDeformer.deformMesh(task.mesh, chain, task.frame, task.polygonCount, task.legacy,
          (index + 1) / (tasks.length + 1) * 0.001, sampling);
      }
      return new Set(tasks.map(task => task.mesh));
    } finally { tasks = null; }
  }

  function hasActiveEffectors(objects, frame) {
    return Array.from(objects || []).some(object => object && (
      (typeof object.deformPositions === "function" && (!object.properties?.enabled ||
        optionPropertyValue(object.properties.enabled, frame, 1) === 1)) ||
      hasActiveEffectors(object.objects, frame)));
  }

  function collectEffectors(objects, effectors) {
    if (!objects || typeof objects.length !== "number") return;
    for (const object of objects) {
      if (!object) continue;
      if (typeof object.deformPositions === "function") effectors.push(object);
      collectEffectors(object.objects, effectors);
    }
  }

  const effectorsByLayer = new WeakMap();
  function layerEffectors(layer) {
    const objects = layer.objects;
    if (!versionedSplice) {
      const effectors = [];
      collectEffectors(objects, effectors);
      return effectors;
    }
    const cached = effectorsByLayer.get(layer);
    if (cached && cached.version === structureVersion && cached.objects === objects &&
      cached.length === objects.length) return cached.effectors;
    const effectors = [];
    collectEffectors(objects, effectors);
    effectorsByLayer.set(layer, { version: structureVersion, objects, length: objects.length, effectors });
    return effectors;
  }

  function hasActiveLayerEffectors(layer, frame) {
    for (const effector of layerEffectors(layer)) {
      if (!effector.properties?.enabled ||
        optionPropertyValue(effector.properties.enabled, frame, 1) === 1) return true;
    }
    return false;
  }

  function preparePreview(layer, frame) {
    clearTimeout(previewPrepares.get(layer)?.timer);
    const record = { frame, status: "pending" };
    previewPrepares.set(layer, record);
    const preparing = scenePreparation(layer);
    const current = () => preparing() && previewPrepares.get(layer) === record;
    const redraw = () => {
      const viewport = editor?.mainViewport;
      if (!current() || !viewport?.enabled) return;
      viewport.__zoidiumPlayerPlusRenderOnce = true;
      try { viewport._render?.(); }
      catch (error) { console.warn("[Zoidium] Effector preview redraw failed", error); }
      finally { viewport.__zoidiumPlayerPlusRenderOnce = false; }
    };
    const failed = error => {
      if (!current() || record.status !== "pending") return;
      clearTimeout(record.timer);
      record.status = "failed";
      console.warn("[Zoidium] Effector preview preparation failed", error);
      redraw();
    };
    record.timer = setTimeout(() => failed(new Error("Scene preparation timed out; displaying available content.")),
      PREVIEW_PREPARE_TIMEOUT_MS);
    Promise.resolve(projectPrepare).then(() => current() ? layer.prepare(frame) : undefined).then(() => {
      if (!current()) return;
      clearTimeout(record.timer);
      record.status = "ready";
      redraw();
    }, failed);
    return record;
  }

  function apply(layer, frame) {
    if (!layer?.objects) return;
    frame = Number.isFinite(frame) ? frame : 0;
    const previous = affectedMeshes.get(layer);
    if (!hasActiveLayerEffectors(layer, frame)) {
      clearTimeout(previewPrepares.get(layer)?.timer);
      previewPrepares.delete(layer);
      if (previous) for (const mesh of previous) meshDeformer.restoreMesh(mesh);
      affectedMeshes.delete(layer);
      layers.delete(layer);
      return;
    }
    layers.add(layer);
    // Missing source assets may mean no mesh job exists yet. A failed or
    // timed-out startup releases this frame; a new frame can retry preparation.
    let availablePreview = false;
    if (presentation.isPresenting() && !preparingMeshes && !preparedLayers.has(layer)) {
      let record = previewPrepares.get(layer);
      if (!record || record.frame !== frame) record = preparePreview(layer, frame);
      if (record.status === "pending") presentation.hold();
      availablePreview = record.status === "failed";
    }
    layer.threeObj?.updateMatrixWorld?.(true);
    const current = evaluateTree(() => walk(layer.objects, [], frame));
    if (previous) for (const mesh of previous) if (!current.has(mesh)) meshDeformer.restoreMesh(mesh);
    affectedMeshes.set(layer, current);
    if (!availablePreview) presentation.holdIfPending(current);
  }

  function restore(layer) {
    if (!layer?.objects) return;
    for (const mesh of affectedMeshes.get(layer) || []) meshDeformer.restoreMesh(mesh);
    affectedMeshes.delete(layer);
    const seen = new Set();
    for (const object of layer.objects) restoreRenderedObject(object, seen);
  }

  // CM3 calls Scene.prepare from sequence.prepare before export getVideoFrame.
  // Update after child preparation to capture animated/generated source meshes.
  async function settle(evaluate, current = () => true) {
    const started = generation;
    for (;;) {
      if (started !== generation || !current()) return;
      const meshes = new Set();
      preparingMeshes = meshes;
      try { evaluate(); } finally { preparingMeshes = null; }
      const pending = meshDeformer.pending(meshes);
      if (!pending.length) return;
      // A rejected worker job is reevaluated synchronously on the next pass.
      await Promise.allSettled(pending);
    }
  }

  async function prepareObject(object, frame) {
    if (!state.meshJobs || object.__zoidiumRepeater) return;
    const layer = liveObjectLayer(object, PZ);
    if (!layer) return;
    const started = object._prepareGeneration;
    const preparing = scenePreparation(layer);
    const current = () => preparing() && started === object._prepareGeneration && liveObjectLayer(object, PZ) === layer;
    if (!current()) return;
    // The outer effector prepares the full chain after its children are ready.
    for (let parent = object.parent; parent && parent !== object; parent = parent.parent) {
      if (typeof parent.deformPositions === "function" || parent.__zoidiumRepeater) return;
      if (parent === parent.parent) break;
    }
    object.update(frame);
    layer.threeObj?.updateMatrixWorld?.(true);
    await settle(() => {
      const meshes = evaluateTree(() => walkRenderedObject(object, [], frame, object.threeObj, null));
      if (!meshes.size) return;
      // Object.prepare can finish before Scene.apply has ever run. These
      // working geometries also need restoration if the effector is removed.
      const previous = affectedMeshes.get(layer) || new Set();
      for (const mesh of meshes) previous.add(mesh);
      affectedMeshes.set(layer, previous);
      layers.add(layer);
    }, current);
  }

  const patchedPrepare = async function prepareWithEffectors(frame, ...args) {
    const current = scenePreparation(this);
    if (!current()) return;
    await originalPrepare?.call(this, frame, ...args);
    if (!current() || !state.meshJobs || !layerEffectors(this).length) return;
    originalUpdate.call(this, frame);
    await settle(() => apply(this, frame), current);
    if (current()) preparedLayers.add(this);
  };
  const patchedUnload = function unloadWithEffectors(...args) {
    preparationTokens.delete(this);
    clearTimeout(previewPrepares.get(this)?.timer);
    previewPrepares.delete(this);
    preparedLayers.delete(this);
    restore(this);
    layers.delete(this);
    affectedMeshes.delete(this);
    return originalUnload?.apply(this, args);
  };
  prototype.prepare = patchedPrepare;
  prototype.unload = patchedUnload;

  const patchedUpdate = function updateWithEffectors(frame) {
    originalUpdate.call(this, frame);
    apply(this, frame);
  };
  patchedUpdate.__zoidiumEffectorDeformPatch = true;
  prototype.update = patchedUpdate;
  prototype.__zoidiumEffectorDeformPatch = true;
  prototype.__zoidiumEffectorDeformSupport = { apply, restore, prepareObject };
  prepareProject();

  return {
    apply,
    prepareObject,
    deactivate() {
      editor?.onProjectChanged?.unwatch(projectChanged);
      if (versionedSplice && objectListPrototype.splice === versionedSplice) {
        objectListPrototype.splice = originalSplice;
      }
      releaseLayers();
      disposeFieldHelpers();
      disposeRepeaterPoints();
      presentation.dispose();
      meshDeformer.dispose();
      if (prototype.prepare === patchedPrepare) prototype.prepare = originalPrepare;
      if (prototype.unload === patchedUnload) prototype.unload = originalUnload;
      if (prototype.update === patchedUpdate) prototype.update = originalUpdate;
      delete prototype.__zoidiumEffectorDeformPatch;
      delete prototype.__zoidiumEffectorDeformSupport;
    },
  };
}

module.exports = {
  PREVIEW_PREPARE_TIMEOUT_MS, getMeshDeformer, installFieldHelpers, fieldGuidePoints, curvePolygonCount,
  createDeformationSupport, liveObjectLayer, installRepeaterPoints
};
