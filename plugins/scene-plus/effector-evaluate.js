"use strict";

// The worker and synchronous reference use the same pure geometry functions.
const core = require("./effector-core.js");
const fracture = require("./effector-fracture.js");
const { computeSmoothVertexNormals, computeFractureNormals } = require("./effector-mesh.js");

function byteSize(value, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return 0;
  seen.add(value);
  if (ArrayBuffer.isView(value)) {
    if (seen.has(value.buffer)) return 0;
    seen.add(value.buffer);
    return value.buffer.byteLength;
  }
  return Object.values(value).reduce((sum, item) => sum + byteSize(item, seen), 0);
}

function createStageCache(maxBytes = 64 * 1024 * 1024, maxEntries = 64, maxSampleBytes = 64 * 1024 * 1024) {
  const entries = new Map();
  let bytes = 0;
  // Delay history samples. A sample is a pure function of its key: the source
  // id and every input of the upstream commands. No entry depends on the order
  // frames arrive in, so a hit returns what a rebuild would return. This budget
  // covers samples only, by estimate, and always retains the newest sample.
  // Stages have their own budget above.
  const samples = new Map();
  let sampleBytes = 0;
  function get(key, build, privateEntry = false, estimate = 0) {
    let entry = entries.get(key);
    if (!entry) {
      const value = build();
      entry = { value, bytes: privateEntry && estimate > 0 ? estimate : byteSize(value), privateEntry };
      bytes += entry.bytes;
    } else entries.delete(key);
    entries.set(key, entry);
    while (entries.size > maxEntries || bytes > maxBytes) {
      const first = entries.keys().next().value;
      bytes -= entries.get(first).bytes;
      entries.delete(first);
    }
    return entry.value;
  }
  return {
    get,
    getPrivate(key, build, estimate) { return get(key, build, true, estimate); },
    sample(key, build) {
      let entry = samples.get(key);
      if (entry) samples.delete(key);
      else {
        entry = build();
        // Twice the positions covers the lazily fitted piece transforms.
        entry.bytes = entry.positions.byteLength * 2 + key.length * 2;
        sampleBytes += entry.bytes;
      }
      samples.set(key, entry);
      while (sampleBytes > maxSampleBytes && samples.size > 1) {
        const first = samples.keys().next().value;
        sampleBytes -= samples.get(first).bytes;
        samples.delete(first);
      }
      return entry;
    },
    clear() { entries.clear(); bytes = 0; samples.clear(); sampleBytes = 0; },
    snapshot() { return Array.from(entries).filter(([, entry]) => !entry.privateEntry).map(([key, entry]) => [key, entry.value]); },
    forget(sourceId) {
      for (const [key, entry] of entries) if (key.startsWith(sourceId + ":")) {
        bytes -= entry.bytes; entries.delete(key);
      }
      for (const [key, entry] of samples) if (key.startsWith(sourceId + ":")) {
        sampleBytes -= entry.bytes; samples.delete(key);
      }
    },
  };
}

// Matches THREE r91 BufferGeometry.computeVertexNormals, including its Float32
// accumulation and normalization order. Smooth averaging is shared with preview.
// `rigid`: every command after the fracture moves whole pieces, so fracture
// normals follow the pieces instead of being rebuilt from the cut faces.
function normalsFor(stage, positions, rigid = false) {
  const normal = new Float32Array(positions.length);
  if (rigid && computeFractureNormals(stage, positions, normal)) return normal;
  if (!stage.smooth && (stage.index || !stage.attributes.normal)) {
    if (stage.index) {
      const idx = stage.index;
      const groups = stage.groups.length ? stage.groups : [{ start: 0, count: idx.length }];
      for (const group of groups) for (let i = group.start; i < group.start + group.count; i += 3) {
        const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
        const cbx = positions[c] - positions[b], cby = positions[c + 1] - positions[b + 1], cbz = positions[c + 2] - positions[b + 2];
        const abx = positions[a] - positions[b], aby = positions[a + 1] - positions[b + 1], abz = positions[a + 2] - positions[b + 2];
        const nx = cby * abz - cbz * aby, ny = cbz * abx - cbx * abz, nz = cbx * aby - cby * abx;
        normal[a] += nx; normal[a + 1] += ny; normal[a + 2] += nz;
        normal[b] += nx; normal[b + 1] += ny; normal[b + 2] += nz;
        normal[c] += nx; normal[c + 1] += ny; normal[c + 2] += nz;
      }
    } else {
      for (let a = 0; a + 8 < positions.length; a += 9) {
        const b = a + 3, c = a + 6;
        const cbx = positions[c] - positions[b], cby = positions[c + 1] - positions[b + 1], cbz = positions[c + 2] - positions[b + 2];
        const abx = positions[a] - positions[b], aby = positions[a + 1] - positions[b + 1], abz = positions[a + 2] - positions[b + 2];
        const nx = cby * abz - cbz * aby, ny = cbz * abx - cbx * abz, nz = cbx * aby - cby * abx;
        normal[a] = normal[b] = normal[c] = nx;
        normal[a + 1] = normal[b + 1] = normal[c + 1] = ny;
        normal[a + 2] = normal[b + 2] = normal[c + 2] = nz;
      }
    }
    for (let offset = 0; offset < normal.length; offset += 3) {
      const x = normal[offset], y = normal[offset + 1], z = normal[offset + 2];
      const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      normal[offset] = x * scale;
      normal[offset + 1] = y * scale;
      normal[offset + 2] = z * scale;
    }
  } else {
    computeSmoothVertexNormals({
      attributes: { position: { array: positions, count: positions.length / 3 }, normal: { array: normal } },
      groups: stage.groups,
    }, stage);
  }
  return normal;
}

// Identity of the immutable rest topology. Motion, matrices, fields, bounds,
// and frames never invalidate an in-flight cut; only source and cut settings do.
function meshBuildKey(input) {
  let key = input.sourceId + ":materials:" + (input.materialCount || 1) +
    ":subdivide:" + input.polygonCount + ":" + (input.legacySubdivision || false);
  for (const command of input.commands) {
    if (command.kind === "fracture") key += ":fracture:" + JSON.stringify([command.topology, command.limits]);
  }
  return key;
}

const CACHE_MISS = {};

// Use the same evaluator for ready topology without allowing any cold build on
// the presenting thread. Eviction, edits, and uncached history go to the worker.
function evaluateCachedMesh(input, cache) {
  try {
    return evaluateMesh({ ...input, borrowAttributes: true }, {
      get(key) { return cache.get(key, () => { throw CACHE_MISS; }); },
      sample: cache.sample,
    });
  } catch (error) {
    if (error === CACHE_MISS) return null;
    throw error;
  }
}

// JSON turns NaN and Infinity into null and -0 into 0. Tags keep each number
// exact, so two commands share a key only when every value is identical.
function sampleKeyWithMemo(value, memo) {
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (value === null || value === undefined || typeof value !== "object") return String(value);
  if (memo.has(value)) return memo.get(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    let text = ArrayBuffer.isView(value) ? value.constructor.name + "[" : "[";
    for (let i = 0; i < value.length; i++) text += sampleKeyWithMemo(value[i], memo) + ",";
    text += "]"; memo.set(value, text);
    return text;
  }
  let text = "{";
  for (const key of Object.keys(value)) text += key + ":" + sampleKeyWithMemo(value[key], memo) + ",";
  text += "}"; memo.set(value, text);
  return text;
}

function sampleKeyOf(value) { return sampleKeyWithMemo(value, new WeakMap()); }

// Upstream positions of one Delay history frame. Consecutive frames share all
// but one sample. Callers only read the result.
function historySample(input, commands, cache, sampleKeys, topologyCommands) {
  const { base, polygonCount, legacySubdivision = false, sourceId, materialCount = 1 } = input;
  const build = () => evaluateMesh({ base, commands, polygonCount, legacySubdivision, sourceId, materialCount,
    geometryOnly: true, sampleKeys, topologyCommands }, cache);
  if (!cache.sample) return build();
  const key = sourceId + ":sample:" + polygonCount + ":" + legacySubdivision + ":" + materialCount + ":" +
    sampleKeyWithMemo([commands, topologyCommands.map(command => [command.topology, command.limits])], sampleKeys);
  return cache.sample(key, build);
}

function samePositions(a, b) {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

function pieceLayersOf(stage) {
  const layers = [];
  for (let index = 0; index < (stage.ancestorPieceIds || []).length; index++) {
    layers.push({ ids: stage.ancestorPieceIds[index], count: stage.ancestorPieceCounts?.[index] || 1,
      weights: stage.ancestorPieceWeights?.[index], weightIds: stage.ancestorPieceWeightIds?.[index] });
  }
  if (stage.pieceIds) layers.push({ ids: stage.pieceIds, count: stage.pieceCount || 1 });
  return layers;
}

function evaluateMesh(input, cache = createStageCache()) {
  // Commands stay immutable during one evaluation, including nested histories.
  // Keep exact sample keys for that call only, so edits always read fresh data.
  const sampleKeys = input.sampleKeys || new WeakMap();
  const { base, commands, polygonCount, sourceId, legacySubdivision = false, materialCount = 1 } = input;
  if (!base.pieceIds) Object.assign(base, cache.get(sourceId + ":pieces", () => core.connectedPieces(base)));
  let topologyKey = sourceId + ":subdivide:" + polygonCount + ":" + legacySubdivision + (materialCount > 1 ? ":materials:" + materialCount : "");
  let restStage = polygonCount > 1 ? cache.get(topologyKey, () => core.subdivideStage(base, polygonCount, legacySubdivision)) : base;
  const errors = [];
  const warnings = new Set();

  // Build every cut from immutable rest geometry before any motion. The input
  // piece layers travel through clipping so earlier effectors can keep using
  // the piece identity of their own stage on the final vertex list.
  const topologyCommands = input.topologyCommands || commands.filter(command => command.kind === "fracture");
  const fractureRecords = [];
  let fractureCount = 0;
  for (const command of topologyCommands) {
    const inputKey = topologyKey;
    const key = inputKey + ":fracture:" + JSON.stringify([command.topology, command.limits]);
    const inputStage = restStage;
    const result = cache.get(key, () => fracture.buildVoronoiFracture(
      { positions: inputStage.positions, index: inputStage.index, uvs: inputStage.uvs,
        normals: inputStage.attributes.normal?.array, groups: materialCount > 1 ? inputStage.groups : [],
        materialCount, pieceLayers: pieceLayersOf(inputStage) },
      command.topology, command.limits, build => cache.getPrivate
        // Include the records, coordinate arrays, and spatial index. These
        // private objects stay within the same budget and never cross threads.
        ? cache.getPrivate(inputKey + ":fracture-source", build, (inputStage.index ? inputStage.index.length : inputStage.positions.length / 3) * 300)
        : build()
    ));
    if (result.error) {
      errors.push(result.error);
      fractureRecords.push({ error: result.error });
    } else {
      fractureCount += 1;
      fractureRecords.push({ stage: result, scope: fractureCount });
      restStage = result;
      topologyKey = key;
    }
    if (result.warning) warnings.add(result.warning);
  }

  const stage = restStage;
  const scopedStage = scope => {
    if (!fractureCount || !stage.ancestorPieceIds) return stage;
    const unweighted = { ...stage, pieceWeights: undefined, pieceWeightIds: undefined };
    const index = scope === 0 ? 0 : scope < fractureCount ? scope : -1;
    if (index < 0) return unweighted;
    const ids = stage.ancestorPieceIds[index];
    if (!ids) return unweighted;
    return { ...unweighted, pieceIds: ids, pieceCount: stage.ancestorPieceCounts?.[index] || 1,
      pieceWeights: stage.ancestorPieceWeights?.[index], pieceWeightIds: stage.ancestorPieceWeightIds?.[index] };
  };
  const fractureMotionStage = record => {
    const scoped = scopedStage(record.scope);
    if (scoped === record.stage) return scoped;
    return { ...scoped, pieceCentroids: record.stage.pieceCentroids, center: record.stage.center,
      seed: record.stage.seed, cells: record.stage.cells };
  };

  // Replay motion in the author-visible command order over the final rest
  // vertex list. A fracture itself is topology-only here; its motion runs at
  // its original position with the piece ids created by that cut.
  let work = new Float32Array(stage.positions);
  let curved = false;
  let scope = 0;
  let motionCut = 0;
  for (const command of commands) {
    if (command.kind === "twist" || command.kind === "warp" || command.kind === "shear") curved = true;
    let fractureRecord = null;
    if (command.kind === "fracture") {
      fractureRecord = fractureRecords[motionCut++] || null;
      if (fractureRecord?.stage) scope = fractureRecord.scope;
    }
    const activeStage = scopedStage(scope);
    if (command.kind === "delay" && command.history?.length && command.strength > 0) {
      const sum = new Float64Array(work.length);
      const basis = curved ? null : core.pieceTransformBasis(activeStage);
      const current = basis ? core.fitPieceTransforms(activeStage, work, basis) : null;
      const filtered = current?.map(t => t ? { center: [0,0,0], scale: [0,0,0], rotation: [0,0,0,0] } : null);
      const damping = command.damping ?? core.SPRING_DAMPING, cycles = command.cycles ?? core.SPRING_CYCLES;
      let total = 0, peak = 0;
      for (let i = 0; i < command.history.length; i++) {
        const sample = historySample(input, command.history[i], cache, sampleKeys, topologyCommands);
        // Only matching topology can be interpolated by vertex index.
        if (sample.topologyKey !== topologyKey || sample.positions.length !== work.length) continue;
        const age = (i + 1) / command.history.length;
        const weight = command.mode === 1 ? 1 : command.mode === 2 ? Math.exp(-damping * age) * Math.sin(age * Math.PI * 2 * cycles) : Math.exp(-4 * age);
        total += weight;
        peak = Math.max(peak, Math.abs(weight));
        if (basis) {
          // The topology check above makes this stage the sample's stage.
          const transforms = sample.transforms || (sample.transforms = core.fitPieceTransforms(activeStage, sample.positions, basis));
          transforms.forEach((t,id) => {
            if (!t || !filtered[id]) { filtered[id] = null; return; }
            const sign = t.rotation.reduce((sum,v,a) => sum+v*current[id].rotation[a],0) < 0 ? -1 : 1;
            for(let a=0;a<3;a++) { filtered[id].center[a]+=t.center[a]*weight; filtered[id].scale[a]+=t.scale[a]*weight; }
            for(let a=0;a<4;a++) filtered[id].rotation[a]+=t.rotation[a]*weight*sign;
          });
        }
        for (let v = 0; v < work.length; v++) sum[v] += sample.positions[v] * weight;
      }
      // Spring weights change sign. Custom settings can sample them so that they
      // almost cancel, which would multiply the motion without limit.
      const tuned = command.mode === 2 && (damping !== core.SPRING_DAMPING || cycles !== core.SPRING_CYCLES);
      if (Math.abs(total) > (tuned ? Math.max(1e-6, peak * core.SPRING_MIN_TOTAL) : 1e-6)) {
        const strength = core.clampUnit(command.strength);
        for (let v = 0; v < work.length; v++) work[v] += (sum[v] / total - work[v]) * strength;
        if (basis) {
          filtered.forEach((t,id) => {
            if (!t) return;
            for (let a=0;a<3;a++) {
              t.center[a]=current[id].center[a]*(1-strength)+t.center[a]/total*strength;
              t.scale[a]=current[id].scale[a]*(1-strength)+t.scale[a]/total*strength;
            }
            for(let a=0;a<4;a++) t.rotation[a]=current[id].rotation[a]*(1-strength)+t.rotation[a]/total*strength;
            const length=Math.hypot(...t.rotation);
            if(length<1e-8) t.rotation=current[id].rotation; else t.rotation=t.rotation.map(v=>v/length);
          });
          core.writePieceTransforms(work,activeStage,basis,filtered);
        }
      }
    }
    const restPositions = command.kind === "fracture" ? samePositions(work, stage.positions) : false;
    const relation = command.relation;
    if (relation) {
      if (!relation.identity) core.transformPositions(work, relation.forward);
      if (command.kind === "twist") core.twistPositions(work, command.angle, command.axis, command.offset, command.field, command.bounds);
      if (command.kind === "warp") core.warpPositions(work, command.strength, command.axis, command.offset, command.field, command.bounds);
      if (command.kind === "shear") core.shearPositions(work, command.amount, command.axis, command.direction, command.pivot, command.field);
      if (command.kind === "plain") core.plainPositions(work, activeStage, command);
      if (command.kind === "fracture" && fractureRecord?.stage) {
        fracture.applyFragmentMotion(work, fractureMotionStage(fractureRecord), command.motion,
          relation.identity ? null : relation.forward, !restPositions);
      }
      if (!relation.identity) core.transformPositions(work, relation.inverse);
    }
  }
  if (input.geometryOnly) return { positions: work, topologyKey };
  // Worker results transfer their arrays. Local evaluation can borrow immutable
  // UVs, colors, and indices; only positions and normals change with motion.
  const attributes = {};
  for (const [name, attribute] of Object.entries(stage.attributes)) {
    if (name !== "normal") attributes[name] = { array: input.borrowAttributes ? attribute.array : new attribute.array.constructor(attribute.array), itemSize: attribute.itemSize, normalized: attribute.normalized };
  }
  attributes.normal = { array: normalsFor(stage, work, !curved), itemSize: 3, normalized: false };
  const bounds = core.boundsOf(work);
  const center = bounds.min.map((value, axis) => (value + bounds.max[axis]) * 0.5);
  let radiusSquared = 0;
  for (let i = 0; i < work.length; i += 3) {
    const x = work[i] - center[0], y = work[i + 1] - center[1], z = work[i + 2] - center[2];
    radiusSquared = Math.max(radiusSquared, x * x + y * y + z * z);
  }
  return { kind: stage.kind, smooth: stage.smooth, count: stage.count, positions: work, attributes,
    index: stage.index ? (input.borrowAttributes ? stage.index : new stage.index.constructor(stage.index)) : null,
    groups: stage.groups, capMaterialIndex: stage.capMaterialIndex, topologyKey, errors, warnings: Array.from(warnings), sphere: { center, radius: Math.sqrt(radiusSquared) } };
}
module.exports = { meshBuildKey, byteSize, createStageCache, evaluateMesh, evaluateCachedMesh, normalsFor, sampleKeyOf };
