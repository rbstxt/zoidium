"use strict";

const graph = require("./constraint-graph.js");
const { sequenceScenes, sceneFrame, outputFrame, partAtFrame } = require("./follow-scenes.js");
const { createEvaluator } = require("./track-to-evaluate.js");

function createFollowEvaluator({ PZ, THREE, store, trackEvaluator, report = console.warn }) {
  const warned = new WeakSet();
  const scratchPos = THREE.Vector3 ? new THREE.Vector3() : null;
  const scratchRot = THREE.Quaternion ? new THREE.Quaternion() : null;
  const scratchScale = THREE.Vector3 ? new THREE.Vector3() : null;
  const scratchMatrix = THREE.Matrix4 ? new THREE.Matrix4() : null;
  const scratchInverse = THREE.Matrix4 ? new THREE.Matrix4() : null;
  const scratchOffsetQuat = THREE.Quaternion ? new THREE.Quaternion() : null;
  const scratchOffsetEuler = THREE.Euler ? new THREE.Euler() : null;
  const scratchOffsetScale = THREE.Vector3 ? new THREE.Vector3() : null;
  const read = (host, key, frame, fallback) => host.properties?.[key]?.get?.(frame) ?? fallback;
  function readVector(host, key, frame, fallback) {
    const value = read(host, key, frame, fallback);
    if (!Array.isArray(value)) return fallback.slice();
    const result = [Number(value[0]), Number(value[1]), Number(value[2])];
    return result.every(Number.isFinite) ? result : fallback.slice();
  }

  // applyScene only writes transforms in `scene` and Track To stays within one
  // scene, so a scene without followers of its own never needs the cross-scene
  // Follow graph.
  function hasFollow(scene) {
    if (!scene) return false;
    if (typeof trackEvaluator.collect === "function") {
      const index = trackEvaluator.collect(scene);
      if (index?.followers) return index.followers.length > 0;
    }
    const pending = Array.from(scene.objects || []);
    while (pending.length) {
      const host = pending.pop();
      if (store.readFollow(host)) return true;
      if (host.objects?.length) pending.push(...host.objects);
    }
    return false;
  }

  function applyFollow(node, target) {
    const { host, frame, threeObj: three } = node;
    const local = Number(read(host, store.KEYS.followSpace, frame, 0)) === 1;
    const position = scratchPos || new THREE.Vector3();
    const rotation = scratchRot || new THREE.Quaternion();
    const scale = scratchScale || new THREE.Vector3();
    const matrix = scratchMatrix || new THREE.Matrix4();
    if (local) matrix.copy(target.threeObj.matrix);
    else matrix.copy(target.threeObj.matrixWorld);
    const p = readVector(host, store.KEYS.positionOffset, frame, [0, 0, 0]);
    const r = readVector(host, store.KEYS.rotationOffset, frame, [0, 0, 0]);
    const s = readVector(host, store.KEYS.scaleOffset, frame, [1, 1, 1]);
    if (r[0] !== 0 || r[1] !== 0 || r[2] !== 0) {
      matrix.decompose(position, rotation, scale);
      const offsetEuler = (scratchOffsetEuler || new THREE.Euler()).set(r[0], r[1], r[2], three.rotation.order);
      rotation.multiply((scratchOffsetQuat || new THREE.Quaternion()).setFromEuler(offsetEuler));
      matrix.compose(position, rotation, scale);
    }
    matrix.elements[12] += p[0]; matrix.elements[13] += p[1]; matrix.elements[14] += p[2];
    matrix.scale((scratchOffsetScale || new THREE.Vector3()).set(s[0], s[1], s[2]));
    if (!local && three.parent) {
      if (Math.abs(three.parent.matrixWorld.determinant()) < 1e-12) return;
      matrix.premultiply((scratchInverse || new THREE.Matrix4()).getInverse(three.parent.matrixWorld));
    }
    matrix.decompose(position, rotation, scale);
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z) ||
        !Number.isFinite(rotation.x) || !Number.isFinite(rotation.y) || !Number.isFinite(rotation.z) || !Number.isFinite(rotation.w) ||
        !Number.isFinite(scale.x) || !Number.isFinite(scale.y) || !Number.isFinite(scale.z)) return;
    if (Number(read(host, store.KEYS.followPosition, frame, 1)) === 1) three.position.copy(position);
    if (Number(read(host, store.KEYS.followRotation, frame, 1)) === 1) three.quaternion.copy(rotation);
    if (Number(read(host, store.KEYS.followScale, frame, 1)) === 1) three.scale.copy(scale);
    three.updateMatrixWorld(true);
  }

  function fallback(node) {
    try {
      const pose = JSON.parse(read(node.host, store.KEYS.fallback, node.frame, ""));
      if (!pose || !Array.isArray(pose.p) || pose.p.length < 3 ||
          !Array.isArray(pose.q) || pose.q.length < 4 ||
          !Array.isArray(pose.s) || pose.s.length < 3) return;
      if (![...pose.p, ...pose.q, ...pose.s].every(Number.isFinite)) return;
      if (Number(read(node.host, store.KEYS.followPosition, node.frame, 1)) === 1) node.threeObj.position.fromArray(pose.p);
      if (Number(read(node.host, store.KEYS.followRotation, node.frame, 1)) === 1) node.threeObj.quaternion.fromArray(pose.q);
      if (Number(read(node.host, store.KEYS.followScale, node.frame, 1)) === 1) node.threeObj.scale.fromArray(pose.s);
      node.threeObj.updateMatrixWorld(true);
    } catch (_error) { /* An unresolved saved link without a fallback keeps its authored pose. */ }
  }

  function applyScene(scene, frame, sampleOffset = 0) {
    if (!hasFollow(scene)) return trackEvaluator.applyScene(scene, frame);
    const absolute = outputFrame(scene, frame, PZ, sampleOffset);
    const entries = sequenceScenes(scene, PZ);
    const root = { objects: [], threeObj: new THREE.Object3D() };
    const nodes = [], byHost = new Map(), byId = new Map(), parts = new Map();
    function add(host, parent, entry, time) {
      if (!host.threeObj) return;
      const nativeCamera = PZ.object3d.camera && host instanceof PZ.object3d.camera;
      const three = nativeCamera ? host.threeObj.clone(false) : new THREE.Object3D();
      const node = { host, entry, scene: entry.scene, frame: time, parent, threeObj: three, objects: [], properties: host.properties };
      nodes.push(node); byHost.set(host, node); parent.objects.push(node); parent.threeObj.add(three);
      const id = store.readId(host);
      if (id) byId.set(id, node);
      for (const origin of id ? [id, ...(store.readSplitFrom?.(host) || [])] : []) {
        if (!parts.has(origin)) parts.set(origin, []);
        parts.get(origin).push(node);
      }
      three.position.fromArray(readVector(host, "position", time, [0, 0, 0]));
      const order = read(host, "eulerOrder", time, host.threeObj.rotation.order);
      three.rotation.set(...readVector(host, "rotation", time, [0, 0, 0]),
        typeof order === "string" ? order : host.threeObj.rotation.order);
      three.scale.fromArray(readVector(host, "scale", time, [1, 1, 1]));
      if (nativeCamera) {
        // Camera shake writes only to this detached camera. The live target
        // can belong to a scene that has never rendered at the requested time.
        const shadow = Object.create(host);
        shadow.threeObj = three;
        host.update.call(shadow, time);
      }
      if (store.classify(host) === "light") {
        three.target = new THREE.Object3D();
        three.target.position.fromArray(readVector(host, "target", time, [0, 0, 0]));
        root.threeObj.add(three.target);
      }
      for (const child of host.objects || []) add(child, node, entry, time);
    }
    for (const entry of entries) {
      const time = entry.scene === scene ? frame : sceneFrame(entry, absolute, PZ);
      for (const host of entry.scene.objects || []) add(host, root, entry, time);
    }
    root.threeObj.updateMatrixWorld(true);
    const active = new Map();
    for (const node of nodes) {
      const link = store.readFollow(node.host);
      let follow = byId.get(link);
      // A split target goes on in another clip. A target in the scene of the
      // follower is always drawn at the same time as the follower.
      if (parts.has(link) && follow?.scene !== node.scene) follow = partAtFrame(parts.get(link), absolute);
      const track = byId.get(store.readTarget(node.host));
      // Track To retains its same-scene contract.
      const targets = { follow, track: track?.scene === node.scene ? track : null };
      if (link && !follow) fallback(node);
      if (targets.follow || targets.track) active.set(node, targets);
    }
    const parentOf = node => node?.parent === root ? null : node?.parent;
    const constraints = Array.from(active, ([node, targets]) => ({ key: node,
      deps: [...new Set(Object.values(targets).flatMap(target => target ?
        graph.constraintDependencies(node, target, parentOf, candidate => active.has(candidate)) : []))],
    }));
    const { order, cyclic } = graph.orderConstraints(constraints);
    for (const node of cyclic) {
      if (!warned.has(node.host)) {
        warned.add(node.host);
        report("[Zoidium] Constraints: Follow or Track To was skipped because it forms a dependency cycle.");
      }
    }
    let tracker = null;
    for (const node of order) {
      const targets = active.get(node);
      if (targets.follow) applyFollow(node, targets.follow);
      if (targets.track) {
        if (!tracker) {
          tracker = createEvaluator({
            THREE,
            store: {
              ...store,
              isAttached: () => true,
              readId: item => store.readId(item.host),
              readTarget: item => store.readTarget(item.host),
              readInfluence: item => store.readInfluence(item.host, item.frame),
              readTrackAxis: item => store.readTrackAxis(item.host),
              readUpAxis: item => store.readUpAxis(item.host),
              classify: item => store.classify(item.host),
            },
            report,
          });
        }
        tracker.applyConstraint(node, targets.track, node.frame);
      }
    }
    // Only publish constrained transforms in the scene being evaluated. Other
    // scenes, materials, renderers and project data are never updated here.
    for (const node of nodes) {
      if (node.scene !== scene || (!active.has(node) && !store.readFollow(node.host))) continue;
      const three = node.host.threeObj, pose = node.threeObj;
      three.position.copy(pose.position); three.quaternion.copy(pose.quaternion); three.scale.copy(pose.scale);
      if (three.target && pose.target) three.target.position.copy(pose.target.position);
    }
    for (const host of scene.objects || []) host.threeObj?.updateMatrixWorld(true);
    return true;
  }

  function captureDeleted(deleted, editor, propertyOps = editor.properties) {
    const ids = new Set();
    function walk(host) {
      const id = store.readId(host);
      if (id) ids.add(id);
      for (const child of host.objects || []) walk(child);
      if (host.object) walk(host.object);
      for (const clip of host.clips || []) walk(clip);
    }
    walk(deleted);
    if (!ids.size) return;
    editor.project.forEachItemOfType(PZ.object3d, host => {
      if (!ids.has(store.readFollow(host))) return;
      const three = host.threeObj;
      if (!three) return;
      const value = JSON.stringify({ p: three.position.toArray(), q: three.quaternion.toArray(), s: three.scale.toArray() });
      propertyOps.setValue({ property: host.properties[store.KEYS.fallback].getAddress(), value });
    });
  }

  return { applyScene, hasFollow, captureDeleted, sequenceScenes: scene => sequenceScenes(scene, PZ) };
}

module.exports = { createFollowEvaluator };
