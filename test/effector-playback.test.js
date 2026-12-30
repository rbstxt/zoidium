"use strict";

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const THREE = require(path.join(process.env.ZOIDIUM_RESOURCE_DIR || path.join(__dirname, "../.zoidium-resources"), "three.r91.min.js"));
const { createMeshDeformer } = require("../plugins/scene-plus/effector-mesh.js");
const { createStageCache, evaluateMesh, meshBuildKey } = require("../plugins/scene-plus/effector-evaluate.js");
const core = require("../plugins/scene-plus/effector-core.js");
const fracture = require("../plugins/scene-plus/effector-fracture.js");
const { FRACTURE_LIMITS } = require("../plugins/scene-plus/scene-values.js");

function harness() {
  let requests = 0;
  const jobs = {
    request() { requests++; return { status: "queued" }; },
    latest() { throw new Error("A different frame cannot supply preview geometry"); },
    release() {}, forget() {}, dispose() {}, pending: () => [],
  };
  const mesh = new THREE.Mesh(new THREE.BoxBufferGeometry(4, 5, 6), new THREE.MeshStandardMaterial());
  const deformer = createMeshDeformer(THREE, jobs);
  const base = deformer.sourceStage(mesh);
  const node = new THREE.Object3D();
  const command = frame => ({ kind: "fracture", topology: { cells: 8, seed: 3, closed: true },
    limits: FRACTURE_LIMITS, motion: { distance: frame / 10, spin: frame / 100 }, relation: { identity: true } });
  const effector = {
    workerCommand: command, surfaceOptions: () => ({ vertexColors: false }),
    produceStage() { throw new Error("Built-in effectors use the command evaluator"); },
    deformPositions() { throw new Error("Built-in effectors use the command evaluator"); },
  };
  return { mesh, deformer, base, node, command, effector, requests: () => requests };
}

function assertFrame(h, frame, chain = [{ effector: h.effector, node: h.node }], commands = [h.command(frame)]) {
  h.deformer.deformMesh(h.mesh, chain, frame, 1);
  const expected = evaluateMesh({ base: h.base, sourceId: h.base.sourceId, polygonCount: 1, commands });
  assert.deepEqual(h.mesh.geometry.attributes.position.array, expected.positions);
  assert.deepEqual(h.mesh.geometry.attributes.normal.array, expected.attributes.normal.array);
  assert.deepEqual(h.mesh.geometry.groups, expected.groups);
  assert.equal(h.requests(), 0, "rendering never queues an incomplete frame");
  assert.deepEqual(h.deformer.pending([h.mesh]), []);
}


function cubePositions(offsetX = 0) {
  const corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
    [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return faces.flatMap(face => face.flatMap(index => [corners[index][0] + offsetX, corners[index][1], corners[index][2]]));
}

function twoPieceSource() {
  const positions = new Float32Array([...cubePositions(0), ...cubePositions(3)]);
  const base = { positions, count: positions.length / 3, attributes: {}, groups: [], index: null, uvs: null,
    smooth: false, kind: "source", sourceId: "two-pieces" };
  Object.assign(base, core.connectedPieces(base));
  return base;
}

function playbackInput(base, frame, topology = { cells: 8, seed: 3, closed: true }, commands) {
  return { base, sourceId: base.sourceId, polygonCount: 1, commands: commands || [
    { kind: "plain", position: [frame / 10, 0, 0], rotation: [0, 0, frame], scale: [1, 1, 1], field: { type: 0 }, relation: { identity: true } },
    { kind: "fracture", topology, motion: { distance: frame / 20, scatter: 0, offset: 0, spin: frame / 40, fragmentScale: 100 }, relation: { identity: true } },
  ] };
}

test("thirty animated frames build one rest topology and seek-order playback is bit exact", () => {
  const base = twoPieceSource(), cache = createStageCache();
  let builds = 0;
  const tracked = { get(key, build) { return cache.get(key, () => { if (key.includes(":fracture:")) builds++; return build(); }); },
    getPrivate: cache.getPrivate, sample: cache.sample };
  const frames = [];
  for (let frame = 0; frame < 30; frame++) frames.push(evaluateMesh(playbackInput(base, frame), tracked));
  assert.equal(builds, 1, "motion and frame edits never rebuild the cut");
  const cold = evaluateMesh(playbackInput(base, 29));
  assert.deepEqual(frames[29].positions, cold.positions);
  assert.deepEqual(frames[29].attributes.normal.array, cold.attributes.normal.array);
  assert.notDeepEqual(frames[0].positions, frames[29].positions);
  assert.equal(meshBuildKey(playbackInput(base, 0)), meshBuildKey(playbackInput(base, 29)));
  const moved = playbackInput(base, 29);
  moved.commands[0].bounds = [-20, -20, -20, 20, 20, 20];
  moved.commands[1].motion.distance = 99;
  moved.commands[1].relation = { identity: false, forward: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 5, 6, 1], inverse: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -4, -5, -6, 1] };
  assert.equal(meshBuildKey(moved), meshBuildKey(playbackInput(base, 29)), "bounds, matrices, fields, and motion stay outside the cut key");
});

test("bevel source identity and every cut topology setting change the build key", () => {
  const base = twoPieceSource(), input = playbackInput(base, 0);
  const key = meshBuildKey(input);
  assert.notEqual(meshBuildKey({ ...input, sourceId: "bevel-detail-4" }), key);
  for (const edit of [{ seed: 4 }, { cells: 9 }, { closed: false }]) {
    const changed = playbackInput(base, 0);
    Object.assign(changed.commands[1].topology, edit);
    assert.notEqual(meshBuildKey(changed), key);
  }
});

test("a pre-cut Plain rotates fragments about their uncut connected piece pivot", () => {
  const base = twoPieceSource(), topology = { cells: 8, seed: 3, closed: true };
  const rest = fracture.buildVoronoiFracture({ positions: base.positions, index: null, uvs: null, normals: null,
    groups: [], materialCount: 1, pieceLayers: [{ ids: base.pieceIds, count: base.pieceCount }] }, topology);
  assert.equal(rest.error, undefined);
  const centers = [];
  for (let id = 0; id < base.pieceCount; id++) {
    const vertices = [];
    for (let vertex = 0; vertex < base.count; vertex++) if (base.pieceIds[vertex] === id) vertices.push(vertex);
    centers[id] = [0, 1, 2].map(axis => vertices.reduce((sum, vertex) => sum + base.positions[vertex * 3 + axis], 0) / vertices.length);
  }
  const plain = { kind: "plain", position: [0, 0, 0], rotation: [0, 0, 90], scale: [1, 1, 1], field: { type: 0 }, relation: { identity: true } };
  const cut = { kind: "fracture", topology, motion: { distance: 0, scatter: 0, offset: 0, spin: 0, fragmentScale: 100 }, relation: { identity: true } };
  const result = evaluateMesh(playbackInput(base, 0, topology, [plain, cut]));
  let maximum = 0;
  for (let vertex = 0; vertex < rest.count; vertex++) {
    const piece = rest.ancestorPieceIds[0][vertex], center = centers[piece];
    const x = rest.positions[vertex * 3], y = rest.positions[vertex * 3 + 1], z = rest.positions[vertex * 3 + 2];
    const expected = [center[0] - (y - center[1]), center[1] + (x - center[0]), z];
    for (let axis = 0; axis < 3; axis++) maximum = Math.max(maximum, Math.abs(result.positions[vertex * 3 + axis] - expected[axis]));
  }
  assert.ok(maximum < 2e-6, "fragment rotation pivots match the uncut letters within float error: " + maximum);
});



test("two cuts keep the pivots of the uncut pieces and first shards independent", () => {
  const base = twoPieceSource(), firstTopology = { cells: 8, seed: 3, closed: true }, secondTopology = { cells: 5, seed: 4, closed: true };
  const first = fracture.buildVoronoiFracture({ positions: base.positions, index: null, uvs: null, groups: [], materialCount: 1,
    pieceLayers: [{ ids: base.pieceIds, count: base.pieceCount }] }, firstTopology);
  const layers = first.ancestorPieceIds.map((ids, index) => ({ ids, count: first.ancestorPieceCounts[index],
    weights: first.ancestorPieceWeights[index], weightIds: first.ancestorPieceWeightIds[index] }));
  layers.push({ ids: first.pieceIds, count: first.pieceCount });
  const second = fracture.buildVoronoiFracture({ positions: first.positions, index: null, uvs: null, groups: [], materialCount: 1,
    pieceLayers: layers }, secondTopology);
  const rotate = (point, angle, center) => {
    const turn = angle * Math.PI / 180, cosine = Math.cos(turn), sine = Math.sin(turn), x = point[0] - center[0], y = point[1] - center[1];
    return [center[0] + cosine * x - sine * y, center[1] + sine * x + cosine * y, point[2]];
  };
  const pieceCenters = (positions, ids, count) => {
    const sums = Array.from({ length: count }, () => [0, 0, 0]), sizes = Array(count).fill(0);
    for (let vertex = 0; vertex < positions.length / 3; vertex++) {
      const id = ids[vertex]; sizes[id]++;
      for (let axis = 0; axis < 3; axis++) sums[id][axis] += positions[vertex * 3 + axis];
    }
    return sums.map((sum, id) => sum.map(value => value / (sizes[id] || 1)));
  };
  const firstMoved = new Float32Array(first.positions), uncutCenters = pieceCenters(base.positions, base.pieceIds, base.pieceCount);
  for (let vertex = 0; vertex < first.count; vertex++) {
    const point = rotate([first.positions[vertex * 3], first.positions[vertex * 3 + 1], first.positions[vertex * 3 + 2]], 10, uncutCenters[first.ancestorPieceIds[0][vertex]]);
    for (let axis = 0; axis < 3; axis++) firstMoved[vertex * 3 + axis] = point[axis];
  }
  const shardCenters = pieceCenters(firstMoved, first.pieceIds, first.pieceCount);
  const plain = angle => ({ kind: "plain", position: [0, 0, 0], rotation: [0, 0, angle], scale: [1, 1, 1], field: { type: 0 }, relation: { identity: true } });
  const cut = topology => ({ kind: "fracture", topology, motion: { distance: 0, scatter: 0, offset: 0, spin: 0, fragmentScale: 100 }, relation: { identity: true } });
  const result = evaluateMesh(playbackInput(base, 0, firstTopology, [plain(10), cut(firstTopology), plain(20), cut(secondTopology)]));
  let maximum = 0;
  for (let vertex = 0; vertex < second.count; vertex++) {
    let point = [second.positions[vertex * 3], second.positions[vertex * 3 + 1], second.positions[vertex * 3 + 2]];
    point = rotate(point, 10, uncutCenters[second.ancestorPieceIds[0][vertex]]);
    point = rotate(point, 20, shardCenters[second.ancestorPieceIds[1][vertex]]);
    for (let axis = 0; axis < 3; axis++) maximum = Math.max(maximum, Math.abs(result.positions[vertex * 3 + axis] - point[axis]));
  }
  assert.ok(maximum < 3e-6, "each cut stage keeps its own pivots: " + maximum);
});

test("a post-cut Plain keeps the existing shard pivots bit exactly", () => {
  const base = twoPieceSource(), topology = { cells: 8, seed: 3, closed: true };
  const rest = fracture.buildVoronoiFracture({ positions: base.positions, index: null, uvs: null, normals: null,
    groups: [], materialCount: 1, pieceLayers: [{ ids: base.pieceIds, count: base.pieceCount }] }, topology);
  const plain = { kind: "plain", position: [0.2, 0, 0], rotation: [0, 0, 35], scale: [1.2, 1, 1], field: { type: 0 }, relation: { identity: true } };
  const cut = { kind: "fracture", topology, motion: { distance: 0, scatter: 0, offset: 0, spin: 0, fragmentScale: 100 }, relation: { identity: true } };
  const result = evaluateMesh(playbackInput(base, 0, topology, [cut, plain]));
  const expected = new Float32Array(rest.positions);
  core.plainPositions(expected, { ...rest, pieceWeights: undefined, pieceWeightIds: undefined }, plain);
  assert.deepEqual(result.positions, expected);
});

test("Plain placement, nested letter-shake relation frames, camera movement, and Delay playback stay seek exact", () => {
  const base = twoPieceSource(), topology = { cells: 8, seed: 3, closed: true };
  const relation = (x, y, z) => ({ identity: false,
    forward: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
    inverse: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1] });
  const plain = (frame, rel = { identity: true }) => ({ kind: "plain", position: [frame / 20, 0, 0], rotation: [0, frame / 2, 0],
    scale: [1, 1, 1], field: { type: 0 }, relation: rel });
  const cut = (frame, rel = { identity: true }) => ({ kind: "fracture", topology,
    motion: { distance: frame / 30, spin: frame / 50, scatter: 0, offset: 0, fragmentScale: 100 }, relation: rel });
  const delay = { kind: "delay", mode: 1, strength: 0.5, history: [[plain(4), cut(4)], [plain(3), cut(3)]], relation: { identity: true } };
  const chains = [
    frame => [plain(frame), cut(frame)],
    frame => [cut(frame), plain(frame)],
    frame => [plain(frame), cut(frame), plain(frame - 1)],
    frame => [plain(frame, relation(frame / 10, 2 + frame / 20, 3 - frame / 30)),
      cut(frame, relation(-2 + frame / 15, 1 - frame / 25, frame / 20)), plain(frame - 1, relation(frame / 30, -1, 2 + frame / 35))],
    frame => [plain(frame), cut(frame), { ...delay, history: [[plain(frame - 1), cut(frame - 1)], [plain(frame - 2), cut(frame - 2)]] }],
  ];
  for (const chain of chains) {
    const input = frame => playbackInput(base, frame, topology, chain(frame));
    const cache = createStageCache();
    evaluateMesh(input(0), cache);
    const played = evaluateMesh(input(5), cache), cold = evaluateMesh(input(5));
    assert.deepEqual(played.positions, cold.positions);
    assert.deepEqual(played.attributes.normal.array, cold.attributes.normal.array);
    assert.ok(Array.from(played.positions).every(Number.isFinite));
  }
});

test("the first preview draw and every seek publish exactly the requested fracture frame", () => {
  const h = harness(), source = h.mesh.geometry;
  for (const frame of [0, 8, 2, 9, 0, 2]) {
    assertFrame(h, frame);
    assert.notEqual(h.mesh.geometry, source, "there is no pristine-source placeholder");
  }
  h.deformer.dispose();
  assert.equal(h.mesh.geometry, source);
});

test("small and large built-in chains keep the same evaluator when the chain changes", () => {
  const h = harness();
  const twist = { workerCommand: frame => ({ kind: "twist", angle: frame / 10, axis: 1, offset: 0, relation: { identity: true } }),
    deformPositions() { throw new Error("A small mesh cannot switch to a second evaluator"); } };
  assertFrame(h, 2);
  assertFrame(h, 3, [{ effector: twist, node: h.node }], [twist.workerCommand(3)]);
  assertFrame(h, 2);
  h.deformer.dispose();
});

test("fracture defaults and runtime commands share relaxed bounded limits", () => {
  assert.deepEqual(FRACTURE_LIMITS, fracture.DEFAULT_LIMITS);
  assert.deepEqual(FRACTURE_LIMITS, { maxSourceTriangles: 160000, maxOutputTriangles: 1600000,
    maxCapVertices: 4096, maxClipOperations: 80000000 });
});

// This ring is authored here. It has no font or saved-project dependency.
function bevelledRing() {
  const shape = new THREE.Shape(), hole = new THREE.Path(), count = 160;
  for (let i = 0; i <= count; i++) {
    const angle = 2 * Math.PI * i / count;
    shape[i ? "lineTo" : "moveTo"](10 * Math.cos(angle), 10 * Math.sin(angle));
    hole[i ? "lineTo" : "moveTo"](7 * Math.cos(-angle), 7 * Math.sin(-angle));
  }
  shape.holes.push(hole);
  return new THREE.BufferGeometry().fromGeometry(new THREE.ExtrudeGeometry(shape, {
    amount: 3, bevelEnabled: true, bevelSize: 0.3, bevelThickness: 0.3, bevelSegments: 2, steps: 1,
  }));
}

test("bevelled counters exceeding the former cap budget remain closed and retain their holes", () => {
  const geometry = bevelledRing(), source = { positions: geometry.attributes.position.array };
  const topology = { cells: 2, seed: 3, closed: true, cellScale: [10000, 10000, 1] };
  const old = fracture.buildVoronoiFracture(source, topology, { maxCapVertices: 512 });
  assert.equal(old.warning, "cap-invalid");
  const closed = fracture.buildVoronoiFracture(source, topology);
  assert.equal(closed.error, undefined);
  assert.equal(closed.warning, undefined);
  assert.equal(closed.closed, true);
  assert.ok(closed.capTriangleCount > 0);
  assert.deepEqual(closed.positions.subarray(0, old.positions.length), old.positions, "the outer surface is unchanged");
  for (let i = closed.groups[1].start * 3; i < closed.positions.length; i += 9) {
    const x = (closed.positions[i] + closed.positions[i + 3] + closed.positions[i + 6]) / 3;
    const y = (closed.positions[i + 1] + closed.positions[i + 4] + closed.positions[i + 7]) / 3;
    assert.ok(Math.hypot(x, y) > 6.6, "caps leave the counter open");
  }
  geometry.dispose();
});

test("changing a fracture budget invalidates a cached fallback and retains cached diagnostics", () => {
  const { createStageCache } = require("../plugins/scene-plus/effector-evaluate.js");
  const h = harness(), cache = createStageCache();
  const command = h.command(0), input = { base: h.base, sourceId: h.base.sourceId, polygonCount: 1, commands: [command] };
  command.limits = { maxSourceTriangles: 1 };
  assert.deepEqual(evaluateMesh(input, cache).errors, ["source-limit"]);
  command.limits = FRACTURE_LIMITS;
  const fixed = evaluateMesh(input, cache);
  assert.deepEqual(fixed.errors, []);
  assert.equal(fixed.kind, "fracture");
  command.limits = { maxCapVertices: 3 };
  command.topology = { cells: 12, seed: 3, closed: true };
  const limited = evaluateMesh(input, cache);
  assert.deepEqual(evaluateMesh(input, cache).warnings, limited.warnings);
  h.deformer.dispose();
});

test("a multi-mesh topology cache retains more than four characters while enforcing its byte budget", () => {
  const { createStageCache } = require("../plugins/scene-plus/effector-evaluate.js");
  const cache = createStageCache(64, 64);
  let builds = 0;
  const build = () => { builds++; return new Uint8Array(4); };
  for (let i = 0; i < 12; i++) cache.get(String(i), build);
  for (let i = 0; i < 12; i++) cache.get(String(i), build);
  assert.equal(builds, 12);
  cache.get("oversized", () => new Uint8Array(65));
  cache.get("0", build);
  assert.equal(builds, 13, "oversized topology is not retained");
});

test("synchronous fracture status keeps another mesh's warning and clears repaired results", () => {
  const status = require("../plugins/scene-plus/effector-fracture-status.js");
  const h = harness(), owner = h.effector;
  owner.properties = { addAll(defs) { Object.assign(this, defs); } };
  status.installFractureStatus(owner, { property: { type: { TEXT: 3 } } });
  owner.setFractureJobStatus = (...args) => status.setFractureJobStatus(owner, ...args);
  owner.workerCommand = frame => ({ ...h.command(frame), limits: frame === 0 ? { maxSourceTriangles: 1 } : FRACTURE_LIMITS });
  const other = new THREE.Mesh(h.mesh.geometry, h.mesh.material), chain = [{ effector: owner, node: h.node }];
  h.deformer.deformMesh(h.mesh, chain, 0, 1);
  assert.match(owner._fractureStatus, /Warning:/);
  h.deformer.deformMesh(other, chain, 1, 1);
  assert.match(owner._fractureStatus, /Warning:/, "a successful mesh cannot erase another mesh's fallback");
  h.deformer.deformMesh(h.mesh, chain, 1, 1);
  assert.equal(owner._fractureStatus, "Ready");
  h.deformer.dispose();
  status.disposeFractureStatus(owner);
});

test("the command evaluator ignores incomplete trailing triangles when building normals", () => {
  const { normalsFor } = require("../plugins/scene-plus/effector-evaluate.js");
  const positions = new Float32Array([0, 0, 0, 1, 0, 0]);
  const normals = normalsFor({ attributes: {}, index: null }, positions);
  assert.equal(normals.length, positions.length);
  assert.ok(normals.every(Number.isFinite));
});
