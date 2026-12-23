"use strict";

// ExpressText+ connected letter run: the ordered Texts under one container,
// their undeformed layouts, and the placement each Text's render root needs.

const { LETTERS_SCOPE_PER_TEXT, MAX_ANCESTOR_DEPTH, PZ_EULER_ORDERS, state } = require("./expresstext-constants.js");
const { placementTrackKey } = require("./expresstext-delay-cache.js");
const { mayUseSharedField } = require("./expresstext-eval.js");
const { rotateEulerXYZ, worldBaseOf } = require("./expresstext-effectors.js");
const { getAncestorObject, getExpressLayout, lettersScopeOf, propertyValue } = require("./expresstext-layout.js");
const { customSections, rawArray } = require("./expresstext-sections.js");
const { numberValue, vector3 } = require("./expresstext-select.js");

const activeUpdates = new WeakMap();

// One container update is synchronous. Keep the per-frame plans and prepared
// layouts only until its children finish, so same-frame edits and outliner
// moves are visible on the next draw.
function withExpressUpdate(container, frame, update) {
  const previous = activeUpdates.get(container);
  const current = { frame, plans: new Map(), prepared: new Map() };
  activeUpdates.set(container, current);
  try {
    return update();
  } finally {
    if (previous) activeUpdates.set(container, previous);
    else activeUpdates.delete(container);
  }
}

function expressUpdateOf(container, frame) {
  const update = activeUpdates.get(container);
  return update && Object.is(update.frame, frame) ? update : undefined;
}

// Ordered Text objects under a container (outliner order, descending
// through Group wrappers). Nested ExpressText+ containers have their own
// scope. An inline field can also include texts under legacy effectors.
function containerTexts(container, includeEffectorTexts = false) {
  const out = [];
  const visited = new Set();
  const walk = (node, depth) => {
    if (!node || depth > MAX_ANCESTOR_DEPTH || visited.has(node)) return;
    visited.add(node);
    let kids = [];
    try {
      kids = rawArray(node.objects);
    } catch (_kids) {
      return;
    }
    for (const child of kids) {
      if (!child || visited.has(child)) continue;
      if (child.zoidiumExpressTextObject || (!includeEffectorTexts && child.zoidiumExpressEffector)) continue;
      if (child.zoidiumTextPlusObject === true && !state.PZ?.object3d?.text?.zoidiumTextPlusRendering) continue;
      if (child.font && child.font.font3d && child.properties && "text" in Object(child.properties)) {
        out.push(child);
        continue;
      }
      walk(child, depth + 1);
    }
  };
  try {
    walk(container, 0);
  } catch (_texts) {}
  return out;
}

// A 3D object's own placement at the given frame, including its native
// rotation order. Groups carry the row as well, so a wrapper turns its
// children exactly like the rendered hierarchy.
function ownTransformOf(object, frame) {
  const props = (object && object.properties) || {};
  const order = propertyValue(props.rotationOrder, frame, null) ??
    propertyValue(props.eulerOrder, frame, "XYZ");
  return {
    position: vector3(propertyValue(props.position, frame, [0, 0, 0]), [0, 0, 0]),
    rotation: vector3(propertyValue(props.rotation, frame, [0, 0, 0]), [0, 0, 0]),
    eulerOrder: PZ_EULER_ORDERS.has(order) ? order : "XYZ",
    scale: vector3(propertyValue(props.scale, frame, [1, 1, 1]), [1, 1, 1]),
  };
}

// Compose a child transform through its parent wrapper. Angles add in
// degrees (the C4D display convention used by the spline/orbit helpers) and
// the child keeps its own native order; field coordinates use the exact
// matrix walk below instead, so this stays for compatibility only.
function throughParent(parent, child) {
  const scaled = [
    child.position[0] * parent.scale[0],
    child.position[1] * parent.scale[1],
    child.position[2] * parent.scale[2],
  ];
  const spun = rotateEulerXYZ(scaled, parent.rotation);
  return {
    position: [
      parent.position[0] + spun[0],
      parent.position[1] + spun[1],
      parent.position[2] + spun[2],
    ],
    rotation: [
      parent.rotation[0] + child.rotation[0],
      parent.rotation[1] + child.rotation[1],
      parent.rotation[2] + child.rotation[2],
    ],
    eulerOrder: child.eulerOrder,
    scale: [
      parent.scale[0] * child.scale[0],
      parent.scale[1] * child.scale[1],
      parent.scale[2] * child.scale[2],
    ],
  };
}

// Walk from the text out to the owning container. The container's own matrix
// is common to every text and belongs to the guide, outside the sample space.
function placementChainOf(text) {
  const chain = [text];
  let current = getAncestorObject(text);
  for (let depth = 0; current && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    if (current.zoidiumExpressTextObject === true) break;
    chain.push(current);
    current = getAncestorObject(current);
  }
  return chain;
}

// Use Three's local matrix composition for both current and historical
// placement. Premultiplication follows the hierarchy from the text outward.
function createFieldSampler(text, frame) {
  const THREE = state.THREE;
  const chain = placementChainOf(text);
  const trackKey = placementTrackKey(chain);
  const scratch = new THREE.Object3D();
  const point = new THREE.Vector3();
  const matrices = new Map();
  function matrixAt(when) {
    const previous = matrices.get(when);
    if (previous) return previous;
    const matrix = new THREE.Matrix4();
    for (const object of chain) {
      const { position, rotation, eulerOrder, scale } = ownTransformOf(object, when);
      scratch.position.set(...position);
      scratch.rotation.set(...rotation, eulerOrder);
      scratch.scale.set(...scale);
      scratch.updateMatrix();
      matrix.premultiply(scratch.matrix);
    }
    if (trackKey !== null && matrices.size < 256) matrices.set(when, matrix);
    return matrix;
  }
  return {
    trackKey,
    pointAt(base, at = frame) {
      const when = trackKey === undefined ? frame : at;
      point.set(...base).applyMatrix4(matrixAt(when));
      return [point.x, point.y, point.z];
    },
  };
}

// A text's world placement for the render root: its own transform composed
// through any Group wrappers up to (excluding) the ExpressText container.
// Reads at the given frame so keyframed motion carries.
function textWorldOf(textObject, frame) {
  let world = ownTransformOf(textObject, frame);
  try {
    let current = getAncestorObject(textObject);
    for (let depth = 0; current && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
      if (current.zoidiumExpressTextObject === true) break;
      if (current.zoidiumTextPlusObject === true && !state.PZ?.object3d?.text?.zoidiumTextPlusRendering) break;
      world = throughParent(ownTransformOf(current, frame), world);
      current = getAncestorObject(current);
    }
  } catch (_ancestors) {}
  return world;
}

// Letter count from the live layout, so a Text whose glyphs are not built yet
// still consumes its indices (missing glyphs keep their slot downstream).
function layoutLetterCount(textObject, frame) {
  try {
    const font = textObject && textObject.font && textObject.font.font3d;
    const data = font && font.data;
    if (!data) return 0;
    const props = (textObject && textObject.properties) || {};
    const rawText = propertyValue(props.text, frame, "");
    const rawSize = propertyValue(props.size, frame, [20, 3]);
    const size = Array.isArray(rawSize) ? numberValue(rawSize[0], 20) : 20;
    const spacing = propertyValue(props.spacing, frame, 0);
    const layout = getExpressLayout(String(rawText == null ? "" : rawText), data, size, spacing);
    const units = layout && layout.units;
    return Array.isArray(units) ? units.length : 0;
  } catch (_layout) {
    return 0;
  }
}

function extentOf(bases) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const base of bases) {
    if (!Array.isArray(base) || !Number.isFinite(base[0])) continue;
    if (base[0] < lo) lo = base[0];
    if (base[0] > hi) hi = base[0];
  }
  return hi > lo ? { lo, hi } : null;
}

function letterOrder(total) {
  return Array.from({ length: total }, (_, index) => index);
}

function hasMultipleContributingTexts(texts, frame) {
  let count = 0;
  for (const text of texts) {
    if (layoutLetterCount(text, frame) > 0) count += 1;
    if (count > 1) return true;
  }
  return false;
}

// An inline finite field can reach texts inside legacy effector wrappers.
// Resolve their membership before any child updates. Keep the existing run
// rules when the container has no field shared by contributing texts.
function textsForRun(container, frame, sections = customSections(container)) {
  if (lettersScopeOf(container, frame) !== LETTERS_SCOPE_PER_TEXT && sections.some(mayUseSharedField)) {
    const texts = containerTexts(container, true);
    if (hasMultipleContributingTexts(texts, frame)) return texts;
  }
  return containerTexts(container);
}

// Build the undeformed layout in outliner order. Missing glyphs still
// occupy a position in the connected run. Orbit and Spline read these world
// bases. The field sampler uses the local pose directly.
function collectLetterRun(texts, frame, entriesOf) {
  const bases = [];
  const starts = [];
  const counts = [];
  const byText = new Map();
  let contributing = 0;
  for (const text of texts) {
    const entries = entriesOf(text);
    const selfStart = bases.length;
    const selfCount = layoutLetterCount(text, frame) || state.splitStates.get(text)?.entries?.length || 0;
    const selfWorld = textWorldOf(text, frame);
    if (selfCount > 0) contributing += 1;
    byText.set(text, { selfStart, selfCount, selfWorld });
    starts.push(selfStart);
    counts.push(selfCount);
    for (let index = 0; index < selfCount; index += 1) {
      bases.push(null);
    }
    for (const entry of entries || []) {
      if (entry?.base && entry.index >= 0 && entry.index < selfCount) {
        const at = selfStart + entry.index;
        bases[at] = worldBaseOf(entry.base, selfWorld);
      }
    }
  }
  const total = bases.length;
  // A run of several contributing texts measures fields in one shared space:
  // its bases are the container's undeformed coordinates (each text's exact
  // child-to-parent chain above the texts), so one Linear/Box/Sphere volume
  // ramps over every letter of every text. A run with a single contributing
  // text keeps each letter's own local base, so empty siblings never change
  // a visible text's falloff.
  const connected = {
    total,
    order: letterOrder(total),
    starts,
    counts,
    bases,
    fieldAcrossTexts: contributing > 1,
    extent: extentOf(bases),
  };
  return { byText, connected };
}

function runForText(layout, text, perText, frame) {
  const self = layout.byText.get(text);
  if (!self) {
    return { ...layout.connected, selfStart: 0, selfCount: 0, selfWorld: textWorldOf(text, frame) };
  }
  if (!perText) return { ...layout.connected, ...self };
  const { selfStart, selfCount, selfWorld } = self;
  const bases = layout.connected.bases.slice(selfStart, selfStart + selfCount);
  return {
    total: selfCount,
    order: letterOrder(selfCount),
    starts: [0],
    counts: [selfCount],
    bases,
    // Per text measures its own local space, never the connected run's.
    fieldAcrossTexts: false,
    extent: extentOf(bases),
    selfStart: 0,
    selfCount,
    selfWorld,
  };
}


/* ------------------------------------------------- Geometry+ spline paths */

function sceneRootOf(object) {
  try {
    const layerType = state.PZ?.layer?.scene || state.PZ?.layer;
    const scene = layerType && typeof object?.tryGetParentOfType === "function"
      ? object.tryGetParentOfType(layerType)
      : null;
    if (scene && typeof scene.forEachItemOfType === "function") return scene;
  } catch (_scene) {}
  let root = null;
  let current = object;
  for (let depth = 0; current && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    root = current;
    current = getAncestorObject(current);
  }
  return root && typeof root.forEachItemOfType === "function" ? root : null;
}

function collectSceneObjects(root) {
  const out = [];
  const seen = new Set();
  const add = (object) => {
    if (!object || seen.has(object)) return;
    seen.add(object);
    out.push(object);
  };
  try {
    const type = state.PZ?.object3d;
    if (root && typeof root.forEachItemOfType === "function" && typeof type === "function") {
      root.forEachItemOfType(type, add);
      return out;
    }
  } catch (_items) {}
  const walk = (node, depth) => {
    if (!node || depth > MAX_ANCESTOR_DEPTH) return;
    let children = [];
    try { children = rawArray(node.objects); } catch (_children) { return; }
    for (const child of children) {
      add(child);
      walk(child, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

function transformChainOf(object) {
  const chain = [];
  const type = state.PZ?.object3d;
  let current = object;
  for (let depth = 0; current && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    if (typeof type === "function" && !(current instanceof type)) break;
    chain.push(current);
    current = getAncestorObject(current);
  }
  return chain;
}

// Compose the object chain from properties at the requested frame. The
// chain stops below the scene layer: layer placement is compositing state,
// not part of the 3D object's local space.
function sceneMatrixAt(object, frame) {
  const THREE = state.THREE;
  const matrix = new THREE.Matrix4();
  const scratch = new THREE.Object3D();
  for (const item of transformChainOf(object)) {
    const placement = ownTransformOf(item, frame);
    scratch.position.set(...placement.position);
    scratch.rotation.set(...placement.rotation, placement.eulerOrder);
    scratch.scale.set(...placement.scale);
    scratch.updateMatrix();
    matrix.premultiply(scratch.matrix);
  }
  return matrix;
}

function transformPoint(matrix, point) {
  const e = matrix.elements;
  const x = point[0];
  const y = point[1];
  const z = point[2];
  return [
    e[0] * x + e[4] * y + e[8] * z + e[12],
    e[1] * x + e[5] * y + e[9] * z + e[13],
    e[2] * x + e[6] * y + e[10] * z + e[14],
  ];
}

function transformVector(matrix, vector) {
  const e = matrix.elements;
  const x = vector[0];
  const y = vector[1];
  const z = vector[2];
  return [
    e[0] * x + e[4] * y + e[8] * z,
    e[1] * x + e[5] * y + e[9] * z,
    e[2] * x + e[6] * y + e[10] * z,
  ];
}

function normalizeVector(vector, fallback) {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  if (!(length > 1e-9) || !Number.isFinite(length)) return fallback.slice();
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function perpendicularOf(tangent) {
  const reference = Math.abs(tangent[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  const cross = [
    reference[1] * tangent[2] - reference[2] * tangent[1],
    reference[2] * tangent[0] - reference[0] * tangent[2],
    reference[0] * tangent[1] - reference[1] * tangent[0],
  ];
  return normalizeVector(cross, [0, 0, 1]);
}

// The object sampler returns raw path ingredients in the text's layout
// space. sampleSplinePath applies Tilt and turns tangent/normal into the
// same letter euler shape as the built-in paths.
function convertedSplineSampler(sampler, matrix) {
  return (amount) => {
    const u = Math.min(1, Math.max(0, numberValue(amount, 0)));
    const local = sampler(u);
    const step = 1e-4;
    const lo = Math.max(0, u - step);
    const hi = Math.min(1, u + step);
    const before = sampler(lo);
    const after = sampler(hi);
    const span = Math.max(1e-9, hi - lo);
    const localTangent = [
      (after[0] - before[0]) / span,
      (after[1] - before[1]) / span,
      (after[2] - before[2]) / span,
    ];
    const tangent = normalizeVector(transformVector(matrix, localTangent), [1, 0, 0]);
    let normal = normalizeVector(transformVector(matrix, [0, 0, 1]), [0, 0, 1]);
    const along = normal[0] * tangent[0] + normal[1] * tangent[1] + normal[2] * tangent[2];
    normal = [
      normal[0] - tangent[0] * along,
      normal[1] - tangent[1] * along,
      normal[2] - tangent[2] * along,
    ];
    normal = normalizeVector(normal, perpendicularOf(tangent));
    return {
      position: transformPoint(matrix, local),
      tangent,
      normal,
    };
  };
}

function splineNameOf(object) {
  try {
    return String(object?.properties?.name?.get?.() ?? "");
  } catch (_name) {
    return "";
  }
}

function createSplineObjectResolver(textObject, container) {
  const root = sceneRootOf(container || textObject);
  const frames = new Map();
  let objects = null;
  const sceneObjects = () => {
    if (!objects) objects = collectSceneObjects(root);
    return objects;
  };
  const splines = () => sceneObjects().filter((object) => typeof object.zoidiumSplineAt === "function");
  const entryAt = (frame, name) => {
    let byName = frames.get(frame);
    if (!byName) {
      if (frames.size >= 8192) frames.clear();
      frames.set(frame, byName = new Map());
    }
    if (byName.has(name)) return byName.get(name);
    const candidates = splines();
    const target = name === ""
      ? candidates[0]
      : candidates.find((object) => splineNameOf(object) === name);
    let entry = null;
    const sampler = target && target.zoidiumSplineAt(frame);
    if (sampler) {
      const inverse = new state.THREE.Matrix4().getInverse(sceneMatrixAt(textObject, frame));
      inverse.multiply(sceneMatrixAt(target, frame));
      entry = convertedSplineSampler(sampler, inverse);
    }
    byName.set(name, entry);
    return entry;
  };
  const addDependency = (entries, object, keys) => {
    if (!object) return;
    let entry = entries.find((item) => item.object === object);
    if (!entry) {
      entry = { object, parent: getAncestorObject(object), keys: [] };
      entries.push(entry);
    }
    for (const key of keys) {
      if (!entry.keys.includes(key)) entry.keys.push(key);
    }
  };
  return {
    at: entryAt,
    dependencies() {
      const entries = [];
      const transformKeys = ["position", "rotation", "scale", "eulerOrder", "rotationOrder"];
      for (const spline of splines()) {
        const pointCount = typeof spline.activePointCount === "function"
          ? spline.activePointCount()
          : 0;
        const keys = ["name", "points", "interpolation", "closed", "tension"];
        for (let index = 1; index <= pointCount; index += 1) keys.push("point" + index);
        addDependency(entries, spline, keys);
        for (const item of transformChainOf(spline)) addDependency(entries, item, transformKeys);
      }
      for (const item of transformChainOf(textObject)) addDependency(entries, item, transformKeys);
      return entries;
    },
  };
}

function readLetterRun(container, text, entries, frame, sharedEntries, perText) {
  const texts = text ? textsForRun(container, frame) : [];
  if (text && !texts.includes(text)) texts.push(text);
  const layout = collectLetterRun(texts, frame, current => current === text
    ? entries
    : sharedEntries?.get(current) || state.splitStates.get(current)?.entries);
  return runForText(layout, text, perText, frame);
}

function containerLetterRun(container, text, entries, frame, sharedEntries) {
  return readLetterRun(container, text, entries, frame, sharedEntries, false);
}

function letterRunFor(container, text, entries, frame, sharedEntries) {
  return readLetterRun(container, text, entries, frame, sharedEntries,
    lettersScopeOf(container, frame) === LETTERS_SCOPE_PER_TEXT);
}

module.exports = {
  collectLetterRun, containerLetterRun, containerTexts, createFieldSampler, createSplineObjectResolver, expressUpdateOf,
  hasMultipleContributingTexts, layoutLetterCount, letterRunFor, ownTransformOf, runForText, textsForRun, textWorldOf,
  throughParent, withExpressUpdate,
};
