"use strict";

// ExpressText+ connected letter run: the ordered Texts under one container,
// their undeformed layouts, and the placement each Text's render root needs.

const { LETTERS_SCOPE_PER_TEXT, MAX_ANCESTOR_DEPTH, PZ_EULER_ORDERS, state } = require("./expresstext-constants.js");
const { composeMatrix, identityMatrix, multiplyMatrices, transformPoint } = require("./expresstext-matrix.js");
const { rotateEulerXYZ, worldBaseOf } = require("./expresstext-effectors.js");
const { getAncestorObject, getExpressLayout, lettersScopeOf, propertyValue } = require("./expresstext-layout.js");
const { rawArray } = require("./expresstext-sections.js");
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
// through plain Group wrappers): the connected letter run. Texts count
// wherever they sit — directly under the container or nested in groups.
// Nested ExpressText+ containers and effector instances have their own scope.
// Saved/array-like lists normalize via rawArray.
function containerTexts(container) {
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
      if (child.zoidiumExpressTextObject || child.zoidiumExpressEffector) continue;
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

function localMatrixOf(object, frame) {
  const transform = ownTransformOf(object, frame);
  // Object transform rows already hold radians: CM3 copies them straight into
  // THREE's rotation, and the panel's degree display is a scale factor only.
  return composeMatrix(new Array(16), transform.position, transform.rotation,
    transform.eulerOrder, transform.scale);
}

// Ancestors that turn a Text's rendered root: every 3D object up to (and
// excluding) the ExpressText+ container. The container's own transform is
// shared by all its texts, so it cancels out of relative addressing and is
// left for the guide to apply once.
function ancestorChainOf(textObject, frame) {
  const chain = [];
  try {
    let current = getAncestorObject(textObject);
    for (let depth = 0; current && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
      if (current.zoidiumExpressTextObject === true) break;
      if (current.zoidiumExpressEffector) break;
      if (current.zoidiumTextPlusObject === true && !state.PZ?.object3d?.text?.zoidiumTextPlusRendering) break;
      chain.unshift(current);
      current = getAncestorObject(current);
    }
  } catch (_ancestors) {}
  return chain;
}

// Exact child-to-parent placement of the Text's render root, excluding the
// container: the same undeformed matrix THREE builds for the rendered glyphs
// (native rotation order per object, non-uniform scale, T * R * S).
function textMatrixOf(textObject, frame, chain) {
  let matrix = localMatrixOf(textObject, frame);
  const ancestors = chain || ancestorChainOf(textObject, frame);
  for (const ancestor of ancestors) {
    matrix = multiplyMatrices(new Array(16), localMatrixOf(ancestor, frame), matrix);
  }
  return matrix;
}

// Undeformed container-space position of a letter: its own layout base
// through the exact transform chain, so placement and rotation order feed the
// field exactly as they feed the rendered glyph and the guide matrix.
function fieldBaseOf(base, matrix) {
  if (!Array.isArray(base)) return null;
  return transformPoint(matrix, base);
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

// Any transform row on this object that can move the letter's undeformed
// position between frames: keyframes, an animated vector component, or an
// expression. Static rows mean one captured field sample is exact.
function placementMoves(object) {
  const props = (object && object.properties) || {};
  for (const key of ["position", "rotation", "scale", "eulerOrder", "rotationOrder"]) {
    const row = props[key];
    if (!row) continue;
    try {
      if (row.expression) return true;
      if (row.animated === true) return true;
      const kids = row.objects;
      if (kids) {
        for (let i = 0; i < kids.length; i += 1) {
          const kid = kids[i];
          if (kid && (kid.expression || kid.animated === true)) return true;
        }
      }
    } catch (_row) {}
  }
  return false;
}

function placementSlotAt(placement, index) {
  if (!Array.isArray(placement)) return null;
  for (const slot of placement) {
    if (index >= slot.start && index < slot.start + slot.count) return slot;
  }
  return null;
}

// One slot per text: the objects whose transforms feed its field point, the
// glyph bases in layout order, and whether any of those transforms can move.
function placementOf(text, sizeofText, chain, localBases) {
  return {
    text,
    chain,
    start: sizeofText.start,
    count: sizeofText.count,
    localBases,
    moves: placementMoves(text) || (chain || []).some(placementMoves),
  };
}

function slotLocalBases(entries, count) {
  const localBases = new Array(count).fill(null);
  for (const entry of entries || []) {
    if (entry?.base && entry.index >= 0 && entry.index < count) {
      localBases[entry.index] = vector3(entry.base, [0, 0, 0]);
    }
  }
  return localBases;
}

// Field sampler for one run. A run whose text and wrapper transforms never
// move reuses the captured bases. A run with moving placement reads the exact
// chain at the requested frame, so a Delay step sees the letter where it
// actually sat at that step (capped memo per text and frame).
function createFieldSampler(connected, frame) {
  const placement = connected.placement || [];
  const statics = connected.fieldBases || [];
  const moving = placement.some((slot) => slot.moves);
  const framesBySlot = new Map();
  return {
    placement,
    moving,
    at(index, at) {
      const when = Number.isFinite(at) ? at : frame;
      if (!moving || when === frame) return statics[index];
      const slot = placementSlotAt(placement, index);
      if (!slot) return statics[index];
      const local = slot.localBases[index - slot.start];
      if (!Array.isArray(local)) return null;
      let byFrame = framesBySlot.get(slot);
      if (!byFrame) {
        byFrame = new Map();
        framesBySlot.set(slot, byFrame);
      }
      let matrix = byFrame.get(when);
      if (!matrix) {
        matrix = textMatrixOf(slot.text, when, slot.chain);
        if (byFrame.size >= 4096) byFrame.clear();
        byFrame.set(when, matrix);
      }
      return transformPoint(matrix, local);
    },
  };
}

// Texts that actually produce letters. An empty Text still counts as an
// object in the outliner but not as a letter source, so it must not turn a
// visible text's local field space into a shared one.
function contributingTextCount(texts, frame) {
  let count = 0;
  for (const text of texts || []) {
    const letters = layoutLetterCount(text, frame) ||
      state.splitStates.get(text)?.entries?.length || 0;
    if (letters > 0) count += 1;
  }
  return count;
}

// Build the undeformed layout in outliner order. Missing glyphs still
// occupy a position in the connected run. Two base lists ride the run:
// `fieldBases` are the exact child-to-parent coordinates used by fields,
// `bases` are the historical world bases Orbit and Spline read, so their
// output does not change.
function collectLetterRun(texts, frame, entriesOf) {
  const bases = [];
  const fieldBases = [];
  const starts = [];
  const counts = [];
  const placement = [];
  const byText = new Map();
  let contributing = 0;
  for (const text of texts) {
    const entries = entriesOf(text);
    const selfStart = bases.length;
    const selfCount = layoutLetterCount(text, frame) || state.splitStates.get(text)?.entries?.length || 0;
    const selfWorld = textWorldOf(text, frame);
    const chain = ancestorChainOf(text, frame);
    const matrix = textMatrixOf(text, frame, chain);
    if (selfCount > 0) contributing += 1;
    byText.set(text, { selfStart, selfCount, selfWorld, matrix });
    starts.push(selfStart);
    counts.push(selfCount);
    placement.push(placementOf(text, { start: selfStart, count: selfCount }, chain,
      slotLocalBases(entries, selfCount)));
    for (let index = 0; index < selfCount; index += 1) {
      bases.push(null);
      fieldBases.push(null);
    }
    for (const entry of entries || []) {
      if (entry?.base && entry.index >= 0 && entry.index < selfCount) {
        const at = selfStart + entry.index;
        bases[at] = worldBaseOf(entry.base, selfWorld);
        fieldBases[at] = fieldBaseOf(entry.base, matrix);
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
    fieldBases,
    placement,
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
  const fieldBases = layout.connected.fieldBases.slice(selfStart, selfStart + selfCount);
  return {
    total: selfCount,
    order: letterOrder(selfCount),
    starts: [0],
    counts: [selfCount],
    bases,
    fieldBases,
    // Per text measures its own local space, never the connected run's.
    fieldAcrossTexts: false,
    extent: extentOf(bases),
    selfStart: 0,
    selfCount,
    selfWorld,
  };
}

function readLetterRun(container, text, entries, frame, sharedEntries, perText) {
  const texts = text ? containerTexts(container) : [];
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
  ancestorChainOf, collectLetterRun, containerLetterRun, containerTexts, contributingTextCount,
  createFieldSampler, expressUpdateOf, fieldBaseOf, layoutLetterCount, letterRunFor, localMatrixOf,
  ownTransformOf, placementMoves, runForText, textMatrixOf, textWorldOf, throughParent, withExpressUpdate,
};
