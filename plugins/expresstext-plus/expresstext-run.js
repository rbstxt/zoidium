"use strict";

// ExpressText+ connected letter run: the ordered Texts under one container,
// their undeformed layouts, and the placement each Text's render root needs.

const { LETTERS_SCOPE_PER_TEXT, MAX_ANCESTOR_DEPTH, PZ_EULER_ORDERS, state } = require("./expresstext-constants.js");
const { placementTrackKey } = require("./expresstext-delay-cache.js");
const { mayUseSharedField } = require("./expresstext-eval.js");
const { rotateEulerXYZ } = require("./expresstext-effectors.js");
const { getAncestorObject, lettersScopeOf, propertyValue } = require("./expresstext-layout.js");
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

let chainScratch = null;

function chainScratchFor(THREE) {
  if (!chainScratch || chainScratch.THREE !== THREE) {
    chainScratch = {
      THREE,
      pos: new THREE.Vector3(),
      euler: new THREE.Euler(),
      quat: new THREE.Quaternion(),
      scale: new THREE.Vector3(),
      mat: new THREE.Matrix4(),
    };
  }
  return chainScratch;
}

// Use Three's local matrix composition for both current and historical
// placement. Premultiplication follows the hierarchy from the object outward.
function chainMatrixAt(chain, frame) {
  const THREE = state.THREE;
  const matrix = new THREE.Matrix4();
  const s = chainScratchFor(THREE);
  for (const object of chain) {
    const { position, rotation, eulerOrder, scale } = ownTransformOf(object, frame);
    s.pos.set(position[0], position[1], position[2]);
    s.euler.set(rotation[0], rotation[1], rotation[2], eulerOrder);
    s.quat.setFromEuler(s.euler);
    s.scale.set(scale[0], scale[1], scale[2]);
    s.mat.compose(s.pos, s.quat, s.scale);
    matrix.premultiply(s.mat);
  }
  return matrix;
}

function createFieldSampler(text, frame) {
  const THREE = state.THREE;
  const chain = placementChainOf(text);
  const trackKey = placementTrackKey(chain);
  const point = new THREE.Vector3();
  const matrices = new Map();
  function matrixAt(when) {
    const previous = matrices.get(when);
    if (previous) return previous;
    const matrix = chainMatrixAt(chain, when);
    if (trackKey !== null && matrices.size < 256) matrices.set(when, matrix);
    return matrix;
  }
  return {
    trackKey,
    matrixAt(at = frame) {
      return matrixAt(trackKey === undefined ? frame : at);
    },
    pointAt(base, at = frame) {
      const when = trackKey === undefined ? frame : at;
      point.set(base[0], base[1], base[2]).applyMatrix4(matrixAt(when));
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
    if (!font || !font.data) return 0;
    const props = (textObject && textObject.properties) || {};
    const rawText = propertyValue(props.text, frame, "");
    const str = String(rawText == null ? "" : rawText);
    let count = 0;
    for (let i = 0; i < str.length; i += 1) {
      if (str.charCodeAt(i) !== 10) count += 1;
    }
    return count;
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
  const out = new Array(total);
  for (let i = 0; i < total; i += 1) out[i] = i;
  return out;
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
    if (entries && entries.length) {
      const wp = selfWorld.position;
      const wr = selfWorld.rotation;
      const ws = selfWorld.scale;
      const identityRot = wr[0] === 0 && wr[1] === 0 && wr[2] === 0;
      const identityWorld = identityRot &&
        wp[0] === 0 && wp[1] === 0 && wp[2] === 0 &&
        ws[0] === 1 && ws[1] === 1 && ws[2] === 1;
      const cx = identityRot ? 1 : Math.cos(wr[0]);
      const sx = identityRot ? 0 : Math.sin(wr[0]);
      const cy = identityRot ? 1 : Math.cos(wr[1]);
      const sy = identityRot ? 0 : Math.sin(wr[1]);
      const cz = identityRot ? 1 : Math.cos(wr[2]);
      const sz = identityRot ? 0 : Math.sin(wr[2]);
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (entry?.base && entry.index >= 0 && entry.index < selfCount) {
          const b = entry.base;
          if (identityWorld && Number.isFinite(b[0]) && Number.isFinite(b[1]) && Number.isFinite(b[2])) {
            bases[selfStart + entry.index] = b;
            continue;
          }
          const x0 = numberValue(b[0], 0) * ws[0];
          const y0 = numberValue(b[1], 0) * ws[1];
          const z0 = numberValue(b[2], 0) * ws[2];
          if (identityRot) {
            bases[selfStart + entry.index] = [wp[0] + x0, wp[1] + y0, wp[2] + z0];
          } else {
            const x1 = cz * x0 - sz * y0;
            const y1 = sz * x0 + cz * y0;
            const x2 = cy * x1 + sy * z0;
            const z2 = -sy * x1 + cy * z0;
            bases[selfStart + entry.index] = [
              wp[0] + x2,
              wp[1] + (cx * y1 - sx * z2),
              wp[2] + (sx * y1 + cx * z2),
            ];
          }
        }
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

const PATH_STEPS = 256;

// The object and its parents below the scene layer, inside out.
function objectChainOf(object) {
  const chain = [];
  for (let current = object; current instanceof state.PZ.object3d; current = getAncestorObject(current)) chain.push(current);
  return chain;
}

// Letters spread by distance along the curve, as on the built-in paths, so
// uneven control points do not crowd them. `matrix` leads to the text's space.
function createPathSampler(curve, matrix) {
  const { Vector3 } = state.THREE;
  const at = u => new Vector3(...curve(Math.min(1, Math.max(0, u)))).applyMatrix4(matrix);
  const lengths = [0];
  for (let i = 1, previous = at(0); i <= PATH_STEPS; i++) {
    const point = at(i / PATH_STEPS);
    lengths.push(lengths[i - 1] + point.distanceTo(previous));
    previous = point;
  }
  const facing = new Vector3(0, 0, 1).transformDirection(matrix);
  return amount => {
    const target = Math.min(1, Math.max(0, amount)) * lengths[PATH_STEPS];
    let low = 0, high = PATH_STEPS;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (lengths[middle] <= target) low = middle; else high = middle;
    }
    const span = lengths[high] - lengths[low];
    const u = (low + (span > 0 ? (target - lengths[low]) / span : 0)) / PATH_STEPS;
    const tangent = at(u + 1e-4).sub(at(u - 1e-4)).normalize();
    if (!tangent.lengthSq()) tangent.set(1, 0, 0);
    const normal = facing.clone().addScaledVector(tangent, -facing.dot(tangent));
    if (normal.lengthSq() < 1e-9) normal.set(0, 1, 0).addScaledVector(tangent, -tangent.y);
    return { position: at(u).toArray(), tangent: tangent.toArray(), normal: normal.normalize().toArray() };
  };
}

function isWireShape(object) {
  const Shape = state.PZ?.object3d?.shape;
  return !!Shape && object instanceof Shape && object.objectType === 7;
}

// Rebuild the centered centerline CM3 extrudes for a native Wire shape. The
// visible mesh is centered after extrusion, so the path must use the same
// bounding-box shift or letters drift away from it, most visibly along Z.
function wireSplineAt(wire, frame) {
  const geometry = wire.properties?.geometryProperties;
  if (!geometry?.path_size || !geometry.path_loops || !geometry.path_detail) return null;
  const size = vector3(geometry.path_size.get(frame), [10, 10, 10]);
  const loops = numberValue(geometry.path_loops.get(frame), 5);
  const detail = geometry.path_detail.get(frame);
  const outer = numberValue(Array.isArray(detail) ? detail[1] : detail, 10);
  const key = JSON.stringify([size, loops, outer]);
  const cached = wire.__zoidiumExpressWirePath;
  if (cached && cached.key === key) return cached.fn;
  if (Math.ceil(loops * outer) < 2) return null;

  const points = [];
  for (let index = 0; index < loops * outer; index++) {
    points.push(new state.THREE.Vector3(
      size[0] * Math.cos(2 * Math.PI * index / outer),
      size[1] * Math.sin(2 * Math.PI * index / outer),
      size[2] * index / outer
    ));
  }
  const curve = new state.THREE.CatmullRomCurve3(points);
  const steps = Math.max(2, Math.round(10 * outer));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let step = 0; step <= steps; step++) {
    const point = curve.getPoint(step / steps);
    for (const [axis, value] of [[0, point.x], [1, point.y], [2, point.z]]) {
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  const center = min.map((value, axis) => (value + max[axis]) / 2);
  const fn = u => {
    const point = curve.getPoint(Math.min(1, Math.max(0, u)));
    return [point.x - center[0], point.y - center[1], point.z - center[2]];
  };
  Object.defineProperty(wire, "__zoidiumExpressWirePath", {
    value: { key, fn },
    configurable: true,
    writable: true,
  });
  return fn;
}

// The value that picks each path: its name, or "Name (2)" for the second
// object with the same name. Projects that store a plain name keep the first.
function splineValues(objects) {
  const counts = new Map();
  return objects.map(object => {
    const name = (object.properties?.name?.get() || "3D object"), count = (counts.get(name) || 0) + 1;
    counts.set(name, count);
    return count > 1 ? `${name} (${count})` : name;
  });
}

// Finds Geometry+ Spline objects and native Wire shapes in the text's scene
// for one update.
function createSplineObjectResolver(textObject) {
  const chain = objectChainOf(textObject), splines = [], samplers = new Map();
  let dependencies = null, values = null;
  getAncestorObject(chain[chain.length - 1])?.forEachItemOfType(state.PZ.object3d, object => {
    if (typeof object.zoidiumSplineAt === "function" || isWireShape(object)) splines.push(object);
  });
  return {
    at(frame, name) {
      const key = frame + "|" + name;
      if (samplers.has(key)) return samplers.get(key);
      const spline = name
        ? splines[(values ||= splineValues(splines)).indexOf(name)]
        : splines.find(object => typeof object.zoidiumSplineAt === "function") || splines[0];
      const curve = spline
        ? typeof spline.zoidiumSplineAt === "function" ? spline.zoidiumSplineAt(frame) : wireSplineAt(spline, frame)
        : null;
      const sampler = curve ? createPathSampler(curve, new state.THREE.Matrix4()
        .getInverse(chainMatrixAt(chain, frame)).multiply(chainMatrixAt(objectChainOf(spline), frame))) : null;
      samplers.set(key, sampler);
      return sampler;
    },
    // Everything `at` can read, for the Delay cache.
    dependencies() {
      if (dependencies) return dependencies;
      const transform = ["position", "rotation", "scale", "eulerOrder", "rotationOrder"];
      dependencies = chain.map(object => ({ object, keys: transform }));
      for (const spline of splines) {
        if (isWireShape(spline)) {
          dependencies.push({ object: spline, properties: spline.properties.geometryProperties,
            name: spline.properties.name.get(), keys: ["path_size", "path_loops", "path_detail"] });
        } else {
          const points = Array.from({ length: spline.activePointCount() }, (_, i) => "point" + (i + 1));
          if (spline.properties.interpolation.value === "Bezier") points.push("handles");
          dependencies.push({ object: spline, name: spline.properties.name.get(),
            keys: ["interpolation", "closed", "tension", ...points] });
        }
        for (const object of objectChainOf(spline)) dependencies.push({ object, keys: transform });
      }
      return dependencies;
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
  collectLetterRun, containerLetterRun, containerTexts, createFieldSampler, createSplineObjectResolver, splineValues, expressUpdateOf,
  hasMultipleContributingTexts, layoutLetterCount, letterRunFor, ownTransformOf, runForText, textsForRun, textWorldOf,
  throughParent, withExpressUpdate,
};
