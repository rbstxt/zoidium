"use strict";

// Mesh evaluation for Effector objects. Every frame each deformed mesh is
// rebuilt from its pristine source data, so the output depends only on the
// source geometry, the effector properties at the requested frame, and the
// transforms of the render nodes. No previous frame is read.
//
// Per-mesh state lives in a WeakMap, never in mesh.userData: Object3D.copy in
// three r91 JSON-clones userData, so state stored there would be serialized into
// every repeater clone.

const core = require("./effector-core.js");

const MAX_DERIVED_ENTRIES = 4;

function sameArray(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function sameBytes(a, b) {
  if (!a || !b) return !a && !b;
  if (a.constructor !== b.constructor || a.byteLength !== b.byteLength) return false;
  const left = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const right = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
}

function createMeshDeformer(THREE, jobs) {
  // Load after this module exports the shared normal helpers. The evaluator
  // imports those helpers too, so a top-level import would create a cycle.
  const { evaluateMesh, evaluateCachedMesh, createStageCache, meshBuildKey, byteSize } = require("./effector-evaluate.js");
  const stageCache = createStageCache(64 * 1024 * 1024, 64);
  const { releaseMaterial, syncMaterial } = require("./effector-material.js").createFractureMaterials(THREE);
  const convertedGeometries = new WeakMap();
  const sourceStages = new WeakMap();
  const sourceSnapshots = new WeakMap();
  const sourceCandidates = new Map();
  let sourceBytes = 0;
  const derivedStages = new WeakMap();
  const meshStates = new WeakMap();
  const warnings = new Set();
  const liveMeshes = new Set();
  const fractureStatuses = new Map();
  let sourceSerial = 0;

  function syncFractureStatus(mesh, state, chain, codes) {
    const owners = new Set(chain.map(entry => entry.effector).filter(owner => owner.setFractureJobStatus));
    for (const owner of new Set([...(state.statusOwners || []), ...owners])) {
      let results = fractureStatuses.get(owner);
      if (!results) fractureStatuses.set(owner, results = new Map());
      if (owners.has(owner)) results.set(mesh, codes);
      else results.delete(mesh);
      // Synchronous meshes complete one by one. Aggregate their diagnostics so
      // the last successful character cannot hide another character's warning.
      owner.setFractureJobStatus(results, true);
      owner.setFractureJobStatus(results, false, Array.from(new Set(Array.from(results.values()).flat())));
      if (!results.size) fractureStatuses.delete(owner);
    }
    state.statusOwners = owners;
    state.fractureCodes = codes;
  }

  function warnOnce(key, message) {
    if (warnings.has(key)) return;
    warnings.add(key);
    console.warn(message);
  }

  // Material+ rewrites the UVs of legacy text geometry in place and bumps
  // `__zoidiumUvRevision`; a new revision needs a fresh conversion.
  function toBufferGeometry(geometry) {
    if (!geometry.isGeometry) return geometry;
    const revision = geometry.__zoidiumUvRevision || 0;
    let converted = convertedGeometries.get(geometry);
    if (!converted || converted.revision !== revision) {
      converted = { buffer: new THREE.BufferGeometry().fromGeometry(geometry), revision };
      convertedGeometries.set(geometry, converted);
    }
    return converted.buffer;
  }

  // A stage is an immutable snapshot of one mesh topology: positions plus
  // named attributes. Stages are never written to; per-frame output goes into
  // separate working arrays.
  function buildSourceStage(base) {
    const attributes = {};
    for (const name of Object.keys(base.attributes)) {
      const attribute = base.attributes[name];
      if (!attribute || !attribute.array || !attribute.itemSize || name === "position") continue;
      attributes[name] = {
        array: new attribute.array.constructor(attribute.array),
        itemSize: attribute.itemSize,
        normalized: Boolean(attribute.normalized),
        ref: attribute,
      };
    }
    const positions = new Float32Array(base.attributes.position.array);
    const groups = (base.groups || []).map((group) => ({
      start: group.start,
      count: group.count,
      materialIndex: group.materialIndex,
    }));
    return {
      sourceId: ++sourceSerial,
      kind: "source",
      smooth: false,
      count: Math.floor(positions.length / 3),
      positions,
      attributes,
      index: base.index ? new base.index.array.constructor(base.index.array) : null,
      indexRef: base.index || null,
      groups,
      uvs: attributes.uv ? attributes.uv.array : null,
      ...core.boundsOf(positions),
    };
  }

  function matchesCachedSource(base, cached) {
    const attrs = base.attributes;
    if (base.index !== cached.index || (base.index?.array) !== cached.indexArray ||
      (base.index?.version || 0) !== cached.indexVersion) return false;
    const groups = base.groups || [];
    if (groups.length !== cached.groups.length) return false;
    for (let i = 0; i < groups.length; i++) {
      const a = groups[i], b = cached.groups[i];
      if (a.start !== b.start || a.count !== b.count || a.materialIndex !== b.materialIndex) return false;
    }
    let count = 0;
    for (const _ in attrs) count++;
    if (count !== cached.names.length) return false;
    for (let i = 0; i < count; i++) {
      const attribute = attrs[cached.names[i]];
      if (!attribute || attribute.array !== cached.arrays[i] ||
        (attribute.version || 0) !== cached.versions[i] ||
        attribute.itemSize !== cached.itemSizes[i] ||
        Boolean(attribute.normalized) !== cached.normalized[i]) return false;
    }
    return true;
  }

  function sourceStage(geometry) {
    const base = toBufferGeometry(geometry);
    const position = base.attributes && base.attributes.position;
    if (!position || !position.array || position.itemSize !== 3) return null;
    const cached = sourceStages.get(base);
    if (cached && matchesCachedSource(base, cached)) return cached.stage;
    const names = Object.keys(base.attributes).sort();
    const refs = [base.index, ...names.map(name => base.attributes[name])];
    const versions = names.map(name => base.attributes[name]?.version || 0);
    const arrays = names.map(name => base.attributes[name]?.array);
    const itemSizes = names.map(name => base.attributes[name]?.itemSize);
    const normalized = names.map(name => Boolean(base.attributes[name]?.normalized));
    const groups = (base.groups || []).map(g => ({ start: g.start, count: g.count, materialIndex: g.materialIndex }));
    const layout = JSON.stringify([names, groups, ...refs.map(attribute => [attribute?.itemSize, attribute?.normalized])]);
    const matches = candidate => candidate?.layout === layout && sameBytes(candidate.stage.positions, position.array) &&
      sameBytes(candidate.stage.index, base.index?.array) && names.every(name => name === "position" ||
        sameBytes(candidate.stage.attributes[name]?.array, base.attributes[name].array));
    let previous = sourceSnapshots.get(geometry);
    if (!matches(previous)) previous = Array.from(sourceCandidates.values()).reverse().find(matches);
    let stage;
    if (previous) {
      // A UV revision or native conversion can replace buffers with identical
      // bytes. Keep the topology identity, but use the current attribute refs.
      stage = { ...previous.stage, indexRef: base.index || null,
        attributes: Object.fromEntries(Object.entries(previous.stage.attributes).map(([name, attribute]) =>
          [name, { ...attribute, ref: base.attributes[name] }])) };
    } else stage = buildSourceStage(base);
    sourceStages.set(base, {
      index: base.index, indexArray: base.index?.array, indexVersion: base.index?.version || 0,
      names, versions, arrays, itemSizes, normalized, groups, layout, stage,
    });
    sourceSnapshots.set(geometry, { layout, stage });
    sourceBytes -= sourceCandidates.get(stage.sourceId)?.bytes || 0;
    sourceCandidates.delete(stage.sourceId);
    const bytes = byteSize(stage);
    sourceCandidates.set(stage.sourceId, { layout, stage, bytes });
    sourceBytes += bytes;
    while (sourceCandidates.size > 16 || sourceBytes > 32 * 1024 * 1024) {
      const key = sourceCandidates.keys().next().value;
      sourceBytes -= sourceCandidates.get(key).bytes;
      sourceCandidates.delete(key);
    }
    return stage;
  }

  // Memoizes derived stages per owner stage. Entries keyed by input positions
  // are reused only while that input is unchanged, so upstream animation
  // rebuilds the derived stage and static upstream reuses it.
  function derive(owner, key, input, build) {
    let map = derivedStages.get(owner);
    if (!map) {
      map = new Map();
      derivedStages.set(owner, map);
    }
    const entry = map.get(key);
    if (entry && (input === null || sameArray(entry.input, input))) {
      map.delete(key);
      map.set(key, entry);
      return entry.value;
    }
    const value = build();
    map.delete(key);
    map.set(key, { input: input ? new Float32Array(input) : null, value });
    while (map.size > MAX_DERIVED_ENTRIES) map.delete(map.keys().next().value);
    return value;
  }

  function subdivided(stage, polygonCount, legacy) {
    return derive(stage, "subdivide:" + polygonCount + ":" + legacy, null, () => core.subdivideStage(stage, polygonCount, legacy));
  }

  function buildWorking(stage) {
    const geometry = new THREE.BufferGeometry();
    geometry.addAttribute("position", new THREE.BufferAttribute(new Float32Array(stage.positions), 3));
    // THREE r91 otherwise reallocates the GPU buffer on every changed frame.
    geometry.attributes.position.dynamic = true;
    for (const name of Object.keys(stage.attributes)) {
      const attribute = stage.attributes[name];
      if (name === "normal") {
        // Normals are always rewritten, so this array must be owned.
        geometry.addAttribute(name, new THREE.BufferAttribute(new Float32Array(attribute.array), attribute.itemSize, attribute.normalized));
        geometry.attributes[name].dynamic = true;
      } else if (attribute.ref && stage.kind === "source") {
        geometry.addAttribute(name, attribute.ref);
      } else {
        geometry.addAttribute(name, new THREE.BufferAttribute(attribute.array, attribute.itemSize, attribute.normalized));
      }
    }
    if (stage.indexRef) geometry.setIndex(stage.indexRef);
    geometry.__zoidiumCapMaterialIndex = stage.capMaterialIndex ?? 1;
    for (const group of stage.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
    return geometry;
  }

  function recomputeNormals(geometry, stage, rigid) {
    if (rigid && geometry.attributes.normal && computeFractureNormals(stage, geometry.attributes.position.array, geometry.attributes.normal.array)) {
      geometry.attributes.normal.needsUpdate = true;
      geometry.computeBoundingSphere();
      return;
    }
    if (stage.smooth || (!stage.index && stage.attributes.normal)) {
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      computeSmoothVertexNormals(geometry, stage);
    } else {
      geometry.computeVertexNormals();
    }
    geometry.computeBoundingSphere();
  }

  // Material+ lays out UVs on the source geometry, not on the working copy.
  function rememberState(mesh, state) {
    meshStates.set(mesh, state);
    mesh.__zoidiumSourceGeometry = state.source;
  }

  function releaseState(mesh, state) {
    syncFractureStatus(mesh, state, [], []);
    meshStates.delete(mesh);
    delete mesh.__zoidiumSourceGeometry;
    releaseMaterial(mesh, state);
    if (mesh.geometry === state.working) mesh.geometry = state.source;
    if (state.working) state.working.dispose();
    state.working = null;
  }

  function restoreMesh(mesh) {
    jobs?.release(mesh);
    liveMeshes.delete(mesh);
    const state = meshStates.get(mesh);
    if (state) releaseState(mesh, state);
    if (state?.sourceId && !Array.from(liveMeshes).some(other => meshStates.get(other)?.sourceId === state.sourceId)) {
      jobs?.forget?.(state.sourceId);
      stageCache.forget(state.sourceId);
    }
  }

  function restoreTree(root) {
    root?.traverse?.((node) => {
      if (node && node.isMesh) restoreMesh(node);
    });
  }

  // Sample native object transforms without updating the scene or touching any
  // live render nodes. Generated clone/character offsets retain their matrices.
  function worldAt(node, time, memo) {
    if (!THREE.Matrix4 || !THREE.Quaternion || !THREE.Euler || !node?.matrix) return node?.matrixWorld?.elements;
    if (memo.has(node)) return memo.get(node);
    const local = node.matrix.clone();
    const owner = node.__zoidiumEffectorTransformOwner;
    const properties = owner?.properties;
    if (properties?.position && properties?.rotation && properties?.scale) {
      // Optional host transform properties can be unavailable on source objects.
      const read = (name, fallback) => { try { return properties[name].get(time); } catch (_) { return fallback; } };
      const p = read("position", [0, 0, 0]), r = read("rotation", [0, 0, 0]), scale = read("scale", [1, 1, 1]);
      const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...r, node.rotation?.order || "XYZ"));
      local.compose(new THREE.Vector3(...p), rotation, new THREE.Vector3(...scale));
    }
    const parent = node.parent ? worldAt(node.parent, time, memo) : null;
    if (parent) local.premultiply(new THREE.Matrix4().fromArray(parent));
    const result = Array.from(local.elements); memo.set(node, result); return result;
  }

  // Evaluates one mesh. `chain` lists {effector, node} outer to inner. The
  // deformers run in their own local space (node.matrixWorld relative to the
  // mesh), so transformed effectors and nested groups act in their own frame.
  function deformMesh(mesh, chain, frame, requestedPolygonCount, legacySubdivision = false, renderOrderOffset = 0, sampling = { commands: new Map(), worlds: new Map() }) {
    let state = meshStates.get(mesh);
    if (!chain.length) {
      jobs?.release(mesh);
      liveMeshes.delete(mesh);
      if (state) releaseState(mesh, state);
      return;
    }
    if (state?.working && mesh.geometry !== state.working) {
      // Something else replaced the geometry; the old working copy is stale.
      if (state.evaluationKey) {
        // Retain the material clone so changing source geometry does not drop
        // THREE's last reference to its compiled shader program.
        if (mesh.geometry !== state.source) {
          jobs?.release(mesh);
          state.working?.dispose();
          state.working = null;
          state.source = mesh.geometry;
          state.evaluationKey = null;
          state.topologyKey = null;
        }
      } else {
        jobs?.release(mesh);
        releaseState(mesh, state);
        state = null;
      }
    }
    const source = mesh.geometry;
    if (!source) return;
    const base = sourceStage(state ? state.source : source);
    if (!base || !base.count) return;

    const triangleCount = Math.max(1, Math.floor((base.index ? base.index.length : base.count) / 3));
    const budget = Math.floor(core.MAX_SMOOTH_TRIANGLES / triangleCount);
    let polygonCount = core.budgetSubdivision(requestedPolygonCount, budget, legacySubdivision);
    // be6ea2b raised the minimum from two to four for uniform subdivision.
    if (polygonCount < (legacySubdivision ? 2 : core.SMOOTH_TRIANGLE_BUDGET_MIN_POLYGONS)) polygonCount = 1;
    // Built-in chains share one evaluator. Cold stages are built in the worker;
    // ready stages use its immutable results locally without a motion queue.
    // Pending jobs keep the mesh untouched until the exact frame is available.
    if (chain.every(entry => typeof entry.effector.workerCommand === "function")) {
      let historyBudget = core.delaySampleBudget(chain.reduce((largest, entry) => Math.max(largest, entry.effector.historyFrames?.(frame) || 0), 0));
      const sampledWorlds = sampling.worlds;
      const commandAt = (effector, time) => {
        let frames = sampling.commands.get(effector);
        if (!frames) sampling.commands.set(effector, frames = new Map());
        if (!frames.has(time)) frames.set(time, effector.workerCommand(time));
        return frames.get(time);
      };
      const relations = new Map();
      const relationAt = (entry, time) => {
        let frames = relations.get(entry.node);
        if (!frames) relations.set(entry.node, frames = new Map());
        if (!frames.has(time)) frames.set(time, core.relativeTransform(world(entry.node, time), world(mesh, time)));
        return frames.get(time);
      };
      const world = (node, time) => {
        if (time === frame) return node?.matrixWorld?.elements;
        if (!sampledWorlds.has(time)) sampledWorlds.set(time, new Map());
        return worldAt(node, time, sampledWorlds.get(time));
      };
      const sampleCommands = (time, length) => chain.slice(0, length).map((entry, index) => {
        const sampled = commandAt(entry.effector, time);
        const command = { ...sampled, bounds: entry.bounds, relation: relationAt(entry, time) };
        command.field = core.fieldForBounds(command.field, entry.bounds);
        if (command.motion) command.motion = { ...command.motion, field: core.fieldForBounds(command.motion.field, entry.bounds) };
        if (command.kind === "delay" && command.strength > 0) {
          command.history = [];
          // A cut or a start trim leaves earlier frames of the clip readable.
          const first = 0 - (entry.effector.properties?.zoidiumClockOffset || 0);
          for (let i = 0; i < command.window && historyBudget > 0; i++) {
            historyBudget--; command.history.push(sampleCommands(Math.max(first, time - i - 1), index));
          }
        }
        return command;
      });
      const commands = sampleCommands(frame, chain.length);
      const sourceMaterial = mesh.material === state?.material?.shown ? state.material.original : mesh.material;
      const materialCount = Array.isArray(sourceMaterial) ? sourceMaterial.length : 1;
      const key = base.sourceId + ":materials:" + materialCount + ":" + polygonCount + ":" + legacySubdivision + ":" + JSON.stringify(commands);
      const colors = chain.reduce((options, entry) => entry.effector.surfaceOptions?.(frame) || options, null);
      if (state?.evaluationKey === key) {
        jobs?.release(mesh);
        syncFractureStatus(mesh, state, chain, state.fractureCodes);
        mesh.geometry = state.working;
        syncMaterial(mesh, state, state.fractured, colors?.vertexColors || false, renderOrderOffset);
        return;
      }
      const input = { sourceId: base.sourceId, polygonCount, legacySubdivision, commands, base, materialCount };
      liveMeshes.add(mesh);
      let result;
      const failures = [];
      const synchronous = () => {
        try { return evaluateMesh(input, stageCache); }
        catch (error) {
          failures.push("mesh evaluation failed; rendering the unbroken source: " + error.message);
          // Keep a failed frame defined in preview and export. The pristine
          // snapshot uses no failed topology or motion, and the key caches it.
          return { ...base, topologyKey: "unbroken:" + key, errors: [], warnings: [] };
        }
      };
      if (jobs?.available) {
        // A cache miss throws before its cold builder runs. Oversized stages
        // also miss here and keep the exact asynchronous presentation path.
        try { result = evaluateCachedMesh(input, stageCache); } catch (_) { /* Retry in the worker. */ }
        const useReady = ready => {
          for (const [stageKey, stage] of ready.stages || []) stageCache.get(stageKey, () => stage);
          try { result = evaluateCachedMesh(input, stageCache); } catch (_) { /* Use the exact worker frame below. */ }
          // Immutable stages normally make the requested frame available
          // locally. An uncacheable oversized result may only exist as the
          // exact worker frame that produced it; never publish another frame.
          if (!result && ready.frameKey === key) result = ready.value;
          return result;
        };
        if (!result) {
          input.buildKey = meshBuildKey(input);
          input.shareStages = true;
          input.frameKey = key;
          const completed = jobs.latest?.(input.buildKey);
          if (completed?.status === "done") useReady(completed);
        }
        if (!result) {
          const entry = jobs.request(mesh, key, input);
          if (entry?.status === "error") {
            failures.push(entry.error.message);
            result = synchronous();
          } else {
            if (entry?.status !== "done") return;
            if (!useReady(entry)) return;
          }
        }
        jobs.release(mesh);
      } else result = synchronous();
      const codes = [...result.errors, ...result.warnings, ...failures];
      for (const code of codes) warnOnce(code, "Effector fracture: " + code + ".");
      const next = state || { source, working: null, material: null };
      syncFractureStatus(mesh, next, chain, codes);
      if (next.evaluationKey !== key) {
        if (!next.working || next.topologyKey !== result.topologyKey ||
          next.working.attributes.position.array.length !== result.positions.length) {
          next.working?.dispose();
          next.working = buildWorking({ ...result, indexRef: result.index ? new THREE.BufferAttribute(result.index, 1) : null });
        } else {
          next.working.attributes.position.array.set(result.positions);
          next.working.attributes.normal.array.set(result.attributes.normal.array);
          next.working.attributes.position.needsUpdate = true;
          next.working.attributes.normal.needsUpdate = true;
        }
        if (result.sphere) {
          next.working.boundingSphere = new THREE.Sphere(new THREE.Vector3(...result.sphere.center), result.sphere.radius);
        } else next.working.computeBoundingSphere();
        next.evaluationKey = key;
        next.topologyKey = result.topologyKey;
      }
      next.stage = null;
      next.sourceId = base.sourceId;
      next.fractured = result.kind === "fracture";
      mesh.geometry = next.working;
      syncMaterial(mesh, next, result.kind === "fracture", colors?.vertexColors || false, renderOrderOffset);
      rememberState(mesh, next);
      return;
    }
    jobs?.release(mesh);
    if (state) syncFractureStatus(mesh, state, [], []);
    liveMeshes.delete(mesh);
    if (!base.pieceIds) Object.assign(base, core.connectedPieces(base));
    let stage = polygonCount > 1 ? subdivided(base, polygonCount, legacySubdivision) : base;

    // Reuse the per-mesh scratch buffer when the topology is unchanged. Effectors
    // may return a different array, so the buffer is only reused when it fits.
    const scratch = state && state.workBuffer && state.workBuffer.length === stage.positions.length
      ? state.workBuffer
      : new Float32Array(stage.positions.length);
    scratch.set(stage.positions);
    let work = scratch;
    let surfaceColors = null;
    for (const entry of chain) {
      const effector = entry.effector;
      if (typeof effector.produceStage === "function") {
        const next = effector.produceStage(work, stage, frame, derive);
        if (next) {
          stage = next;
          work = new Float32Array(next.positions);
        }
      }
      if (typeof effector.surfaceOptions === "function") {
        surfaceColors = effector.surfaceOptions(frame) || surfaceColors;
      }
      if (typeof effector.deformPositions !== "function") continue;
      const deformerWorld = entry.node && entry.node.matrixWorld ? entry.node.matrixWorld.elements : null;
      const meshWorld = mesh.matrixWorld ? mesh.matrixWorld.elements : null;
      const relation = core.relativeTransform(deformerWorld, meshWorld);
      if (!relation) continue;
      if (relation.identity) {
        work = effector.deformPositions(work, frame, { stage, matrix: null, bounds: entry.bounds }) || work;
      } else {
        core.transformPositions(work, relation.forward);
        work = effector.deformPositions(work, frame, { stage, matrix: relation.forward, bounds: entry.bounds }) || work;
        core.transformPositions(work, relation.inverse);
      }
    }

    const next = state || { source, working: null, stage: null, material: null };
    if (!next.working || next.stage !== stage) {
      if (next.working) next.working.dispose();
      next.working = buildWorking(stage);
      next.stage = stage;
      next.fresh = true;
      // A custom callback chain cannot supply a built-in command result.
      next.evaluationKey = null;
      next.topologyKey = null;
    }
    const attribute = next.working.attributes.position;
    const target = attribute.array;
    let changed = next.fresh === true || target.length !== work.length;
    if (!changed) {
      for (let index = 0; index < target.length; index += 1) {
        if (target[index] !== work[index]) {
          changed = true;
          break;
        }
      }
    }
    if (changed) {
      target.set(work);
      attribute.needsUpdate = true;
      // Fracture motion and Plain move whole pieces; Twist and Warp bend them.
      const rigid = chain.every(entry => typeof entry.effector.produceStage === "function" ||
        ["plain", "delay"].includes(entry.effector.workerCommand?.(frame)?.kind));
      recomputeNormals(next.working, stage, rigid);
    }
    next.fresh = false;
    next.workBuffer = work.length === stage.positions.length ? work : null;
    if (mesh.geometry !== next.working) mesh.geometry = next.working;
    syncMaterial(mesh, next, stage.kind === "fracture", surfaceColors ? surfaceColors.vertexColors : false, renderOrderOffset);
    rememberState(mesh, next);
  }

  return {
    deformMesh,
    sourceStage(mesh) { return sourceStage(meshStates.get(mesh)?.source || mesh.geometry); },
    restoreMesh,
    restoreTree,
    warnOnce,
    pending(meshes) { return jobs ? jobs.pending(meshes) : []; },
    dispose() {
      for (const mesh of liveMeshes) restoreMesh(mesh);
      stageCache.clear();
      sourceCandidates.clear(); sourceBytes = 0;
      jobs?.dispose();
    },
    jobStats() { return jobs?.stats(); },
  };
}

// Vertices that share a position, source normal, fracture piece and material
// group are averaged together. Deformation keeps coincident vertices
// coincident, so that sharing belongs to the stage topology: it is built once
// per stage from the rest positions, and each frame only accumulates face
// normals into the shared slots.
const weldsByStage = new WeakMap();
const weldsBySource = new Map();

function buildWeld(positions, count, groups, stage) {
  const groupIds = new Int32Array(count);
  // The first group containing a vertex wins.
  for (let g = (groups || []).length - 1; g >= 0; g -= 1) {
    const group = groups[g];
    const end = Math.min(count, group.start + group.count);
    for (let vertex = Math.max(0, group.start); vertex < end; vertex += 1) groupIds[vertex] = group.materialIndex || 0;
  }
  const source = stage?.attributes?.normal?.array;
  const pieces = stage?.pieceIds;
  const slots = new Int32Array(count);
  const lookup = new Map();
  for (let vertex = 0; vertex < count; vertex += 1) {
    const hardEdge = source ? Math.round(source[vertex * 3] * 10000) + ":" + Math.round(source[vertex * 3 + 1] * 10000) + ":" + Math.round(source[vertex * 3 + 2] * 10000) : "";
    const key = hardEdge + ":" + (pieces?.[vertex] || 0) + ":" + groupIds[vertex] + ":" +
      Math.round(positions[vertex * 3] * 100000) + ":" + Math.round(positions[vertex * 3 + 1] * 100000) + ":" + Math.round(positions[vertex * 3 + 2] * 100000);
    let slot = lookup.get(key);
    if (slot === undefined) {
      slot = lookup.size;
      lookup.set(key, slot);
    }
    slots[vertex] = slot;
  }
  return { slots, slotCount: lookup.size };
}

function weldFor(positions, count, groups, stage) {
  const rest = stage?.positions;
  if (!rest || rest.length !== count * 3) return buildWeld(positions, count, groups, stage);
  let weld = weldsByStage.get(stage);
  if (weld) return weld;
  // Worker messages clone the source stage every frame; its sourceId names
  // the same immutable content.
  const sourceKey = stage.kind === "source" && stage.sourceId !== undefined ? stage.sourceId + ":" + count : null;
  weld = sourceKey ? weldsBySource.get(sourceKey) : null;
  if (!weld) {
    weld = buildWeld(rest, count, groups, stage);
    if (sourceKey) {
      weldsBySource.set(sourceKey, weld);
      while (weldsBySource.size > 8) weldsBySource.delete(weldsBySource.keys().next().value);
    }
  }
  weldsByStage.set(stage, weld);
  return weld;
}

// Average deformed faces at coincident vertices while retaining source normal
// discontinuities, material seams, and separate fracture pieces.
// A single scratch buffer bounds retained memory by the largest weld layout.
// Each call clears its active range; no normals or frame history are cached.
let normalSums = new Float64Array(0);

function computeSmoothVertexNormals(geometry, stage) {
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  if (!position || !normal) return;
  const array = position.array;
  const count = position.count;
  const { slots, slotCount } = weldFor(array, count, geometry.groups, stage);
  const size = slotCount * 3;
  if (normalSums.length < size) normalSums = new Float64Array(size);
  const sums = normalSums;
  sums.fill(0, 0, size);
  const covered = count - count % 3;
  for (let vertex = 0; vertex < covered; vertex += 3) {
    const a = vertex * 3;
    const abx = array[a + 3] - array[a], aby = array[a + 4] - array[a + 1], abz = array[a + 5] - array[a + 2];
    const acx = array[a + 6] - array[a], acy = array[a + 7] - array[a + 1], acz = array[a + 8] - array[a + 2];
    const fx = aby * acz - abz * acy, fy = abz * acx - abx * acz, fz = abx * acy - aby * acx;
    for (let corner = 0; corner < 3; corner += 1) {
      const slot = slots[vertex + corner] * 3;
      sums[slot] += fx;
      sums[slot + 1] += fy;
      sums[slot + 2] += fz;
    }
  }
  // Coincident vertices read exactly the same accumulated Float64 values.
  // Normalize each slot once, preserving the original division and cast order.
  for (let slot = 0; slot < size; slot += 3) {
    const x = sums[slot], y = sums[slot + 1], z = sums[slot + 2];
    const length = Math.hypot(x, y, z) || 1;
    sums[slot] = x / length;
    sums[slot + 1] = y / length;
    sums[slot + 2] = z / length;
  }
  const out = normal.array;
  for (let vertex = 0; vertex < count; vertex += 1) {
    if (vertex >= covered) {
      out[vertex * 3] = 0;
      out[vertex * 3 + 1] = 0;
      out[vertex * 3 + 2] = 1;
      continue;
    }
    const slot = slots[vertex] * 3;
    out[vertex * 3] = sums[slot];
    out[vertex * 3 + 1] = sums[slot + 1];
    out[vertex * 3 + 2] = sums[slot + 2];
  }
  normal.needsUpdate = true;
}

// Fracture pieces move as whole pieces (rotation, translation and scale per
// piece; Plain adds per-axis scale), so their normals are the stage's source
// normals carried through each piece's transform. Recomputing them from the
// deformed faces would shade every cut differently: the clipped walls are full
// of slivers, and pieces resting against each other would show seams that the
// unfractured surface does not have. Each piece's transform is measured from
// four of its rest vertices: the corners of its largest triangle and the vertex
// farthest from that triangle's plane (the triangle's normal for flat pieces).
const fractureReferences = new WeakMap();

function cross(ax, ay, az, bx, by, bz) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function pieceReferences(stage) {
  let references = fractureReferences.get(stage);
  if (references) return references;
  const rest = stage.positions, ids = stage.pieceIds;
  const count = stage.pieceCount || 1;
  const best = new Float64Array(count).fill(-1);
  const triangles = new Int32Array(count).fill(-1);
  for (let vertex = 0; vertex + 2 < stage.count; vertex += 3) {
    const piece = ids[vertex];
    const a = vertex * 3;
    const n = cross(rest[a + 3] - rest[a], rest[a + 4] - rest[a + 1], rest[a + 5] - rest[a + 2],
      rest[a + 6] - rest[a], rest[a + 7] - rest[a + 1], rest[a + 8] - rest[a + 2]);
    const area = n[0] * n[0] + n[1] * n[1] + n[2] * n[2];
    if (area > best[piece]) { best[piece] = area; triangles[piece] = vertex; }
  }
  const apex = new Int32Array(count).fill(-1);
  const height = new Float64Array(count);
  const normals = new Float64Array(count * 3);
  for (let piece = 0; piece < count; piece += 1) {
    const vertex = triangles[piece];
    if (vertex < 0) continue;
    const a = vertex * 3;
    const n = cross(rest[a + 3] - rest[a], rest[a + 4] - rest[a + 1], rest[a + 5] - rest[a + 2],
      rest[a + 6] - rest[a], rest[a + 7] - rest[a + 1], rest[a + 8] - rest[a + 2]);
    const length = Math.hypot(n[0], n[1], n[2]) || 1;
    normals.set([n[0] / length, n[1] / length, n[2] / length], piece * 3);
  }
  for (let vertex = 0; vertex < stage.count; vertex += 1) {
    const piece = ids[vertex], corner = triangles[piece];
    if (corner < 0) continue;
    const a = corner * 3, v = vertex * 3, n = piece * 3;
    const distance = Math.abs((rest[v] - rest[a]) * normals[n] + (rest[v + 1] - rest[a + 1]) * normals[n + 1] + (rest[v + 2] - rest[a + 2]) * normals[n + 2]);
    if (distance > height[piece]) { height[piece] = distance; apex[piece] = vertex; }
  }
  // A piece thinner than this against its own size is treated as flat.
  for (let piece = 0; piece < count; piece += 1) {
    if (triangles[piece] >= 0 && height[piece] <= 1e-4 * Math.sqrt(Math.sqrt(best[piece]))) apex[piece] = -1;
  }
  references = { triangles, apex };
  fractureReferences.set(stage, references);
  return references;
}

// The three edge vectors from a piece's reference corner; the third is the
// scaled triangle normal when the piece is flat.
function pieceFrame(positions, corner, apex) {
  const a = corner * 3;
  const u = [positions[a + 3] - positions[a], positions[a + 4] - positions[a + 1], positions[a + 5] - positions[a + 2]];
  const v = [positions[a + 6] - positions[a], positions[a + 7] - positions[a + 1], positions[a + 8] - positions[a + 2]];
  let w;
  if (apex >= 0) {
    const d = apex * 3;
    w = [positions[d] - positions[a], positions[d + 1] - positions[a + 1], positions[d + 2] - positions[a + 2]];
  } else {
    const n = cross(...u, ...v);
    const length = Math.hypot(n[0], n[1], n[2]);
    const size = Math.sqrt(length) / (length || 1);
    w = [n[0] * size, n[1] * size, n[2] * size];
  }
  return [u, v, w];
}

// Writes normalized normals into `out` and returns true, or returns false when
// the stage is not a fracture with source normals.
function computeFractureNormals(stage, positions, out) {
  const source = stage?.attributes?.normal?.array;
  if (stage?.kind !== "fracture" || stage.index || !stage.pieceIds || !source || !stage.positions ||
    stage.positions.length !== positions.length || out.length !== positions.length) return false;
  const { triangles, apex } = pieceReferences(stage);
  const count = stage.pieceCount || 1;
  // Normal matrix of each piece: inverse transpose of deformed * rest^-1,
  // applied as rest^T then deformed^-T (columns v'×w', w'×u', u'×v' over det').
  const matrices = new Float64Array(count * 18);
  const valid = new Uint8Array(count);
  for (let piece = 0; piece < count; piece += 1) {
    if (triangles[piece] < 0) continue;
    const [ur, vr, wr] = pieceFrame(stage.positions, triangles[piece], apex[piece]);
    const [u, v, w] = pieceFrame(positions, triangles[piece], apex[piece]);
    const vw = cross(...v, ...w), wu = cross(...w, ...u), uv = cross(...u, ...v);
    const det = u[0] * vw[0] + u[1] * vw[1] + u[2] * vw[2];
    if (!(Math.abs(det) > 1e-20)) continue;
    const m = piece * 18, invDet = 1 / det;
    matrices[m] = ur[0]; matrices[m + 1] = ur[1]; matrices[m + 2] = ur[2];
    matrices[m + 3] = vr[0]; matrices[m + 4] = vr[1]; matrices[m + 5] = vr[2];
    matrices[m + 6] = wr[0]; matrices[m + 7] = wr[1]; matrices[m + 8] = wr[2];
    matrices[m + 9] = vw[0] * invDet; matrices[m + 10] = vw[1] * invDet; matrices[m + 11] = vw[2] * invDet;
    matrices[m + 12] = wu[0] * invDet; matrices[m + 13] = wu[1] * invDet; matrices[m + 14] = wu[2] * invDet;
    matrices[m + 15] = uv[0] * invDet; matrices[m + 16] = uv[1] * invDet; matrices[m + 17] = uv[2] * invDet;
    valid[piece] = 1;
  }
  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    const o = vertex * 3;
    const piece = stage.pieceIds[vertex];
    let x = source[o], y = source[o + 1], z = source[o + 2];
    if (valid[piece]) {
      const m = piece * 18;
      const k0 = matrices[m] * x + matrices[m + 1] * y + matrices[m + 2] * z;
      const k1 = matrices[m + 3] * x + matrices[m + 4] * y + matrices[m + 5] * z;
      const k2 = matrices[m + 6] * x + matrices[m + 7] * y + matrices[m + 8] * z;
      x = k0 * matrices[m + 9] + k1 * matrices[m + 12] + k2 * matrices[m + 15];
      y = k0 * matrices[m + 10] + k1 * matrices[m + 13] + k2 * matrices[m + 16];
      z = k0 * matrices[m + 11] + k1 * matrices[m + 14] + k2 * matrices[m + 17];
    }
    const length = Math.hypot(x, y, z) || 1;
    out[o] = x / length;
    out[o + 1] = y / length;
    out[o + 2] = z / length;
  }
  return true;
}

module.exports = { createMeshDeformer, computeSmoothVertexNormals, computeFractureNormals };
