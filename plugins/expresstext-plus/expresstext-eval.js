"use strict";

// ExpressText+ Per-letter evaluation helpers: property readers and contexts.

const { state } = require("./expresstext-constants.js");
const { fieldWeight, numberValue, resolveSelection, strengthWeight, vector3 } = require("./expresstext-select.js");
const { isLocalField } = require("./expresstext-field-space.js");
const { staticReaders } = require("./expresstext-delay-cache.js");
const { delayRank } = require("./expresstext-random.js");

/* ------------------------------------------------------- per-letter evaluation */

// Every letter of a text reads the same rows at the output frame. One
// synchronous text update keeps those values here; reads at any other frame
// (staggered letters, Delay history) always go to the row.
let letterReads = null;

function withLetterReads(frame, update) {
  const previous = letterReads;
  letterReads = { frame, readers: new Map(), repeatable: new WeakMap(), selections: new WeakMap(), memo: new WeakMap() };
  try { return update(); }
  finally { letterReads = previous; }
}

const NULL_MEMO_KEY = {};

// Memoize one object for the synchronous output-frame evaluation. Every key
// except null/undefined must be an object; primitive keys opt out rather than
// risking a collision. The memo dies with withLetterReads, so later edits and
// later frames always re-evaluate.
function frameMemoValue(frame, keys, compute) {
  if (!letterReads || frame !== letterReads.frame) return compute();
  const len = keys.length;
  for (let i = 0; i < len; i += 1) {
    const key = keys[i];
    if (key !== null && key !== undefined && typeof key !== "object" && typeof key !== "function") {
      return compute();
    }
  }
  let node = letterReads.memo;
  for (let i = 0; i < len; i += 1) {
    const k = keys[i] ?? NULL_MEMO_KEY;
    let next = node.get(k);
    if (!next) node.set(k, next = { children: new WeakMap(), has: false, value: undefined });
    if (i === len - 1) {
      if (next.has) return next.value;
      const value = compute();
      next.has = true;
      next.value = value;
      return value;
    }
    node = next.children;
  }
  return compute();
}

// Expressions and replaced getters may count their calls, so they always run.
function repeatableRow(property) {
  const P = state.PZ?.property;
  if (!P || Object.hasOwn(property, "get") || Object.hasOwn(property, "getClosestKeyframeIndex") || property.expression) return false;
  const proto = Object.getPrototypeOf(property);
  if (proto === P.dynamic?.group?.prototype) {
    const kids = property.objects;
    const len = kids ? kids.length : 0;
    for (let i = 0; i < len; i += 1) {
      if (!repeatableRow(kids[i])) return false;
    }
    return true;
  }
  return proto === P.dynamic?.keyframes?.prototype || proto === P.static?.prototype;
}

function isPropertyRepeatable(property) {
  if (!property || typeof property.get !== "function") return false;
  const cache = letterReads && letterReads.repeatable;
  if (cache) {
    const hit = cache.get(property);
    if (hit !== undefined) return hit;
    const result = repeatableRow(property);
    cache.set(property, result);
    return result;
  }
  return repeatableRow(property);
}

function isRepeatableProps(props, keys) {
  if (!props || !letterReads) return false;
  const hasGet = typeof props.get === "function";
  for (let i = 0; i < keys.length; i += 1) {
    const property = hasGet ? props.get(keys[i]) : props[keys[i]];
    if (property !== undefined && property !== null && typeof property.get === "function" && !isPropertyRepeatable(property)) {
      return false;
    }
  }
  return true;
}

function isFrameMemoActive(frame) {
  return !!letterReads && frame === letterReads.frame;
}

function readProp(props, key, frame, fallback) {
  if (!props) return fallback;
  if (!letterReads || frame !== letterReads.frame) return readRow(props, key, frame, fallback);
  let rows = letterReads.readers.get(props);
  if (!rows) letterReads.readers.set(props, rows = new Map());
  let known = rows.get(key);
  if (known === undefined) {
    const property = typeof props.get === "function" ? props.get(key) : props[key];
    known = { repeatable: isPropertyRepeatable(property), value: undefined };
    if (known.repeatable) {
      const value = readRow(props, key, frame, undefined);
      // A vector row returns its own working array, which its next read overwrites.
      known.value = Array.isArray(value) ? value.slice() : value;
    }
    rows.set(key, known);
  }
  if (!known.repeatable) return readRow(props, key, frame, fallback);
  return known.value === undefined ? fallback : known.value;
}

function readRow(props, key, frame, fallback) {
  const property = typeof props.get === "function" ? props.get(key) : props[key];
  if (property && typeof property.get === "function") {
    // Fresh rows can carry empty keyframe tracks until the host edit flow
    // initializes them; fall back to the definition value, then the
    // default. Live rows report value: null while unseeded, which must
    // fall through too — returning null would zero every default.
    try {
      const value = property.get(frame);
      if (value !== undefined && value !== null) return value;
    } catch (_get) {}
    try {
      if (property.value !== undefined && property.value !== null) {
        return property.value;
      }
    } catch (_value) {}
    try {
      if (property.definition && property.definition.value !== undefined) {
        return property.definition.value;
      }
    } catch (_def) {}
    return fallback;
  }
  const value = property;
  return value === undefined || value === null ? fallback : value;
}

function readVector(props, key, frame, fallback) {
  return vector3(readProp(props, key, frame, fallback), fallback);
}

// Delay can sample a field that is Infinite at the output frame but finite
// earlier. Only rule it out when the row is known to stay off.
function mayReadNonzero(props, key, fallback, finiteField = false) {
  const row = typeof props?.get === "function" ? props.get(key) : props?.[key];
  const enabled = value => {
    const n = numberValue(value ?? fallback, fallback);
    return finiteField ? Math.round(n) > 0 : n !== 0;
  };
  if (typeof row?.get !== "function") return enabled(row);
  if (Object.hasOwn(row, "get") || Object.hasOwn(row, "getClosestKeyframeIndex") || row.expression) return true;
  const P = state.PZ?.property;
  const proto = Object.getPrototypeOf(row);
  if (proto === P?.static?.prototype) return enabled(row.value ?? row.definition?.value);
  if (proto !== P?.dynamic?.keyframes?.prototype) return true;
  const keys = row.keyframes;
  const first = keys[0]?.value;
  if (first == null) return keys.length > 0 || enabled(row.value ?? row.definition?.value);
  return enabled(first) || keys.some(key => key.value !== first || (key.tween >> 8) === 1);
}

function mayUseSharedField({ kind, props }) {
  return !isLocalField(props) &&
    mayReadNonzero(props, `${kind}Field`, 0, true) &&
    mayReadNonzero(props, `${kind}Enable`, 1);
}

function staticProps(values) {
  const store = {};
  for (const key of Object.keys(values || {})) {
    store[key] = { get: () => values[key] };
  }
  const reader = {
    get(key) {
      return store[key];
    },
  };
  staticReaders.set(reader, { readerGet: reader.get, values, store,
    getters: Object.fromEntries(Object.entries(store).map(([key, row]) => [key, row.get])) });
  return reader;
}

// Effector envelope shared inputs for one letter. plainLists carries the
// literal Letters strings of the stack's Plain layers (in order) so
// "plain-N" tokens resolve; slots counts the selected letters for
// normalized (0..1) stagger shapes.
function letterContext(props, prefix, frame, index, list, plainLists) {
  const { selected, order, ranks } = resolveSelectionPlan(props, prefix, frame, list, plainLists);
  const slots = Math.max(1, order.length);
  const rank = delayRank(
    readProp(props, `${prefix}DelayOrder`, frame, 0),
    ranks ? ranks.get(index) ?? -1 : order.indexOf(index),
    slots,
    readProp(props, `${prefix}Seed`, frame, 1)
  );
  const delay = rank * numberValue(readProp(props, `${prefix}Delay`, frame, 0), 0);
  const strength = strengthWeight(readProp(props, `${prefix}Strength`, frame, 100));
  return { selected, order, ranks, rank, slots, delay, strength };
}

function selectedListOrder(selected, list) {
  if (selected === null) return list.order;
  return list.order.filter((index) => selected.has(index));
}

function applyFieldWeight(weight, props, prefix, frame, base, aux) {
  if (weight <= 0) return 0;
  const kind = Math.round(numberValue(readProp(props, `${prefix}Field`, frame, 0), 0));
  if (kind === 0) return weight;
  // Inline finite fields can share container space. Legacy layers always
  // measure in the text's own space, even when they reach the same letter.
  const point = kind > 0 && !isLocalField(props) ? aux?.fieldPlacement?.pointAt(base, frame) : base;
  const falloff = Math.min(100, Math.max(0, numberValue(readProp(props, `${prefix}FieldFalloff`, frame, 25), 25)));
  const curve = numberValue(readProp(props, `${prefix}FieldCurve`, frame, 0), 0);
  const inside = fieldWeight(
    kind,
    Number.isFinite(point?.[0]) ? point : base,
    readVector(props, `${prefix}FieldPosition`, frame, [0, 0, 0]),
    readVector(props, `${prefix}FieldScale`, frame, [100, 100, 100]),
    falloff / 100
  );
  return weight * (curve === 0 ? inside : inside ** (2 ** (-curve / 50)));
}

// Pre-read one layer's field parameters once per frame so per-letter sampling
// avoids repeated Map lookups, vector allocations and Matrix4 lookups.
function prepareField(props, prefix, frame, aux) {
  const kind = Math.round(numberValue(readProp(props, `${prefix}Field`, frame, 0), 0));
  if (kind <= 0) return null;
  const pos = readVector(props, `${prefix}FieldPosition`, frame, [0, 0, 0]);
  const scl = readVector(props, `${prefix}FieldScale`, frame, [100, 100, 100]);
  const sx = Math.max(0.01, Math.abs(scl[0]));
  const sy = Math.max(0.01, Math.abs(scl[1]));
  const sz = Math.max(0.01, Math.abs(scl[2]));
  const falloff = Math.min(100, Math.max(0, numberValue(readProp(props, `${prefix}FieldFalloff`, frame, 25), 25))) / 100;
  const curve = numberValue(readProp(props, `${prefix}FieldCurve`, frame, 0), 0);
  const placement = !isLocalField(props) ? aux?.fieldPlacement : null;
  const matrix = placement && typeof placement.matrixAt === "function" ? placement.matrixAt(frame) : null;
  return {
    kind,
    cx: pos[0], cy: pos[1], cz: pos[2],
    sx, halfX: sx / 2, halfY: sy / 2, halfZ: sz / 2,
    loX: pos[0] - sx / 2,
    falloff, edgeStart: 1 - falloff,
    curve, curveExp: curve === 0 ? 1 : 2 ** (-curve / 50),
    mat: matrix ? matrix.elements : null,
    placement: matrix ? null : placement,
    frame,
  };
}

function samplePreparedField(field, base) {
  if (!field) return 1;
  const bx = Array.isArray(base) ? numberValue(base[0], 0) : 0;
  const by = Array.isArray(base) ? numberValue(base[1], 0) : 0;
  const bz = Array.isArray(base) ? numberValue(base[2], 0) : 0;
  let px = bx;
  let py = by;
  let pz = bz;
  const e = field.mat;
  if (e) {
    const tx = e[0] * bx + e[4] * by + e[8] * bz + e[12];
    if (Number.isFinite(tx)) {
      px = tx;
      py = e[1] * bx + e[5] * by + e[9] * bz + e[13];
      pz = e[2] * bx + e[6] * by + e[10] * bz + e[14];
    }
  } else if (field.placement) {
    const pt = field.placement.pointAt(base, field.frame);
    if (Number.isFinite(pt?.[0])) {
      px = pt[0];
      py = numberValue(pt[1], 0);
      pz = numberValue(pt[2], 0);
    }
  }
  let inside;
  const kind = field.kind;
  if (kind === 2) {
    const dx = Math.abs(px - field.cx) / field.halfX;
    if (dx >= 1) return 0;
    const dy = Math.abs(py - field.cy) / field.halfY;
    if (dy >= 1) return 0;
    const dz = Math.abs(pz - field.cz) / field.halfZ;
    if (dz >= 1) return 0;
    const d = dx > dy ? (dx > dz ? dx : dz) : (dy > dz ? dy : dz);
    if (d <= field.edgeStart) inside = 1;
    else {
      const u = (d - field.edgeStart) / field.falloff;
      inside = 1 - u * u * (3 - 2 * u);
    }
  } else if (kind === 3) {
    const dx = (px - field.cx) / field.halfX;
    const dy = (py - field.cy) / field.halfY;
    const dz = (pz - field.cz) / field.halfZ;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d >= 1) return 0;
    if (d <= field.edgeStart) inside = 1;
    else {
      const u = (d - field.edgeStart) / field.falloff;
      inside = 1 - u * u * (3 - 2 * u);
    }
  } else {
    const t = (px - field.loX) / field.sx;
    inside = t <= 0 ? 0 : t >= 1 ? 1 : t;
    if (inside <= 0) return 0;
  }
  return field.curve === 0 ? inside : inside ** field.curveExp;
}

function resolveSelectionPlan(props, prefix, frame, list, plainLists) {
  const value = readProp(props, `${prefix}Letters`, frame, "");
  const cacheable = letterReads && typeof value === "string" && !/[a-z]/i.test(value);
  let cache = cacheable && letterReads.selections.get(list.order);
  if (cacheable && !cache) letterReads.selections.set(list.order, cache = new Map());
  let plan = cache && cache.get(value);
  if (!plan || plan.total !== list.total) {
    const selected = resolveSelection(value, list.total, plainLists || []);
    const order = selectedListOrder(selected, list);
    const ranks = cache ? new Map() : null;
    if (ranks) order.forEach((letter, i) => { if (!ranks.has(letter)) ranks.set(letter, i); });
    plan = { selected, order, ranks, total: list.total };
    if (cache && cache.size < 64) cache.set(value, plan);
  }
  return plan;
}

function blankControls() {
  return { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
}

function addScaled(target, vector, amount) {
  target[0] += vector[0] * amount;
  target[1] += vector[1] * amount;
  target[2] += vector[2] * amount;
}

function mulScale(target, vector, amount) {
  target[0] *= 1 + (vector[0] - 1) * amount;
  target[1] *= 1 + (vector[1] - 1) * amount;
  target[2] *= 1 + (vector[2] - 1) * amount;
}


module.exports = { addScaled, applyFieldWeight, blankControls, frameMemoValue, isFrameMemoActive, isRepeatableProps, letterContext, mayUseSharedField, mulScale, prepareField, readProp, readVector, repeatableRow, resolveSelectionPlan, samplePreparedField, selectedListOrder, staticProps, withLetterReads };
