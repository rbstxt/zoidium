"use strict";
const copy = v => Array.isArray(v) ? Array.from(v, copy) : v === null || ["number", "string", "boolean", "undefined"].includes(typeof v) ? v : undefined;
const record = fields => Object.assign(Object.create(null), fields);
const mix = (a, b, t) => Array.isArray(a) ? a.map((v, i) => mix(v, b[i], t)) : a + (b - a) * t;
function interpolate(args, curve = v => v) {
  const [t, lo, hi, a, b] = args;
  return args.length === 5 ? mix(a, b, curve(Math.max(0, Math.min(1, (t - lo) / (hi - lo))))) : mix(lo, hi, curve(Math.max(0, Math.min(1, t))));
}
function ancestor(node, predicate) {
  for (let i = 0; node && i < 256; i++, node = node.parent) if (predicate(node)) return node;
  return null;
}
const named = node => { try { return node?.properties?.name?.get?.() || node?.definition?.name || ""; } catch { return ""; } };
function find(list, name) {
  const items = Array.from(list || []);
  return typeof name === "number" ? items[name - 1] || null : items.find(n => named(n) === String(name)) || null;
}
function propertyOf(node, name) {
  const props = node?.properties || node;
  if (!props || typeof props !== "object") return null;
  for (const key of Object.keys(props)) {
    const p = props[key];
    if (p && typeof p.get === "function" && (key === name || p.definition?.name === name || named(p) === name)) return p;
  }
  return find(node?.customProperties || node?.groupProperties, name);
}

// Per-evaluation legacy context without per-frame allocation. The overrides for
// random/linear/ease/easeIn/easeOut/clamp do not depend on the frame, so they
// are rebuilt only when the methods table (or one of the seven tracked
// originals) changes; only wiggle keeps a per-evaluation private context.
// Membership matches the uncached loop exactly: an override exists if and only
// if the original is present and was statically referenced.
const LEGACY_OVERRIDE_NAMES = ["random", "linear", "ease", "easeIn", "easeOut", "clamp", "wiggle"];
const legacyStaticCache = new WeakMap();
function snapshotMethods(methods) {
  return LEGACY_OVERRIDE_NAMES.map(name => methods[name]);
}
function sameSnapshot(methods, snap) {
  return methods.random === snap[0] && methods.linear === snap[1] && methods.ease === snap[2] &&
    methods.easeIn === snap[3] && methods.easeOut === snap[4] && methods.clamp === snap[5] &&
    methods.wiggle === snap[6];
}
function buildStaticOverrides(methods, used) {
  const overrides = new Map();
  for (const name of LEGACY_OVERRIDE_NAMES) {
    if (name === "wiggle") continue;
    const original = methods[name];
    if (!used.has(original)) continue;
    if (["random", "linear", "ease", "easeIn", "easeOut"].includes(name) && original) {
      overrides.set(original, (...args) => original.apply(methods, args));
    } else if (name === "clamp" && original) {
      overrides.set(original, (v, a, b) => original.call(methods, v, a, b));
    }
  }
  return overrides;
}
function createLegacyAPI(methods, needs, frame, base, property, wiggleMethods) {
  const cacheable = needs !== undefined && needs !== null;
  let cached = legacyStaticCache.get(methods);
  let entry = cacheable && cached ? cached.perNeeds.get(needs) : undefined;
  if (!cached || !sameSnapshot(methods, cached.snap)) {
    cached = { snap: snapshotMethods(methods), perNeeds: new WeakMap() };
    legacyStaticCache.set(methods, cached);
    entry = undefined;
  }
  if (entry === undefined || !sameSnapshot(methods, entry.snap)) {
    const names = needs?.methods || Object.keys(methods);
    const used = new Set(names.map(name => methods[name]));
    entry = { snap: snapshotMethods(methods), used, statics: buildStaticOverrides(methods, used) };
    if (cacheable) cached.perNeeds.set(needs, entry);
  }
  const wiggleOriginal = methods.wiggle;
  if (wiggleOriginal && entry.used.has(wiggleOriginal)) {
    const privateContext = Object.assign(Object.create(methods), {
      currentFrame: frame, currentValue: base, currentProperty: property,
    });
    for (const [key, fn] of Object.entries(wiggleMethods || {})) {
      if (typeof fn === "function") privateContext[key] = fn;
    }
    const overrides = new Map(entry.statics);
    overrides.set(wiggleOriginal, (...args) => privateContext.wiggle(...args));
    return { methods, overrides };
  }
  return entry.cached || (entry.cached = { methods, overrides: entry.statics });
}
function createAPI(options) {
  if (options.needs?.full === false) {
    return createLegacyAPI(options.methods, options.needs, options.frame, options.base, options.property, options.wiggleMethods);
  }
  const { PZ, owner, property, frame, clockOffset = 0, time, base, read, baseAt } = options;
  const is = type => n => typeof type === "function" && n instanceof type;
  const clip = ancestor(owner, is(PZ.clip));
  const sequence = ancestor(owner, is(PZ.sequence)) || options.sequence;
  const rate = sequence?.properties?.rate?.get?.() || 30;
  const absolute = frame + (clip?.start || 0);
  const worldCache = new Map();
  // Times in this clip count from its old start after a cut, like `frame`.
  const offsetOf = p => clockOffset && ancestor(p, is(PZ.clip)) === clip ? clockOffset : 0;
  const localFrame = (p, at = absolute) => at - (ancestor(p, is(PZ.clip))?.start || 0);
  function propertyHandle(p) {
    if (!p) throw new Error("Expression property was not found");
    const offset = offsetOf(p);
    const get = at => copy(read(p, localFrame(p, at)));
    let keys;
    const grouped = !p.keyframes;
    function keyMetadata() {
      return keys ||= grouped
        ? Array.from(new Set(Array.from(p.objects || []).flatMap(axis => Array.from(axis.keyframes || [], k => k.frame)))).sort((a, b) => a - b).map(frame => ({ frame }))
        : Array.from(p.keyframes);
    }
    const key = index => {
      const k = keyMetadata()[index - 1];
      if (!k) throw new Error("Expression key index is out of range");
      // Sample only the selected grouped key. Retain a private copy so key
      // records cannot mutate later reads or the native interpolation result.
      if (grouped && !Object.hasOwn(k, "value")) k.value = copy(baseAt(p, k.frame));
      return record({ index, time: (k.frame + offset) / rate, value: copy(k.value) });
    };
    const derivative = () => {
      const dt = 1 / 100, f = localFrame(p);
      const a = p === property ? baseAt(p, f - dt * rate) : read(p, f - dt * rate);
      const b = p === property ? baseAt(p, f + dt * rate) : read(p, f + dt * rate);
      return Array.isArray(a) ? a.map((v, i) => (b[i] - v) / (2 * dt)) : (b - a) / (2 * dt);
    };
    const handle = record({
      name: p.definition?.name || named(p),
      valueAtTime: t => p === property ? copy(baseAt(p, Number(t) * rate - offset)) : get(Number(t) * rate - offset + (ancestor(p, is(PZ.clip))?.start || 0)),
      key,
      nearestKey(t) {
        const keys = keyMetadata();
        if (!keys.length) throw new Error("Expression property has no keys");
        let best = 0;
        const distance = k => Math.abs((k.frame + offset) / rate - t);
        keys.forEach((k, i) => { if (distance(k) < distance(keys[best])) best = i; });
        return key(best + 1);
      },
    });
    Object.defineProperties(handle, {
      numKeys: { enumerable: true, get: () => keyMetadata().length },
      value: { enumerable: true, get: () => p === property ? copy(base) : get() },
      velocity: { enumerable: true, get: derivative },
      speed: { enumerable: true, get: () => { const v = derivative(); return Array.isArray(v) ? Math.hypot(...v) : Math.abs(v); } },
    });
    return handle;
  }
  const handles = new WeakMap();
  function objectHandle(node) {
    if (!node) return null;
    if (handles.has(node)) return handles.get(node);
    const handle = name => {
      if (typeof name === "number") { let p = node; for (let i = 1; i < name; i++) p = parentObject(p); return objectHandle(p); }
      return propertyHandle(propertyOf(node, String(name))).value;
    };
    Object.setPrototypeOf(handle, null);
    handles.set(node, handle);
    Object.assign(handle, {
      param: name => propertyHandle(propertyOf(node, String(name))).value,
      property: name => propertyHandle(propertyOf(node, String(name))),
      effect: name => objectHandle(find(node.effects, name)),
      object: name => objectHandle(find(node.objects, name)),
      content: name => objectHandle(find(node.contents, name)),
      layer: name => objectHandle(find(layers(node), name)),
    });
    Object.defineProperties(handle, {
      name: { configurable: true, get: () => named(node) },
      parent: { get: () => objectHandle(parentObject(node)) },
      // One frame in seconds at the owning sequence rate, so
      // `valueAtTime(time - thisComp.frameDuration)` samples the previous frame.
      frameDuration: { enumerable: true, get: () => 1 / rate },
    });
    if (options.world) Object.assign(handle, options.world(node, { frame: localFrame(node), absolute, sequence, read, propertyHandle, cache: worldCache }));
    return handle;
  }
  function parentObject(node) {
    return ancestor(node?.parent, n => n !== node && n.properties && !(PZ.propertyList && n instanceof PZ.propertyList));
  }
  function layers(node = sequence) {
    const seq = node?.videoTracks ? node : sequence;
    return Array.from(seq?.videoTracks || []).flatMap(track => {
      const c = track.getCurrentClip?.(absolute) || Array.from(track.clips || []).find(c => absolute >= c.start && absolute < c.start + c.length);
      return c?.object ? [c.object] : [];
    });
  }
  const controls = Object.create(null);
  const controlIds = new Map();
  let controlsReady = false;
  function readControl(p) {
    const value = read(p, absolute);
    if (p.definition?.zoidiumControlKind === "Checkbox" && typeof value === "string" && value.trim()) {
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    }
    return copy(value);
  }
  function loadControls() {
    if (controlsReady) return controls;
    controlsReady = true;
    for (const p of options.controls?.(sequence) || []) {
      Object.defineProperty(controls, named(p) || p.definition?.name, { enumerable: true, get: () => readControl(p) });
      if (p.definition?.zoidiumControlId) controlIds.set(p.definition.zoidiumControlId, p);
    }
    return controls;
  }
  const api = record({
    fps: rate,
    value: copy(base),
    layer: name => objectHandle(find(layers(), name)),
    effect: name => objectHandle(owner)?.effect(name), object: name => objectHandle(owner)?.object(name),
    control(name, id) {
      loadControls();
      if (id) {
        if (!controlIds.has(id)) throw new Error("Expression control was not found: " + name);
        return readControl(controlIds.get(id));
      }
      if (!Object.hasOwn(controls, name)) throw new Error("Expression control was not found: " + name);
      return controls[name];
    },
    prop(path) {
      const segments = String(path).split("/").filter(Boolean);
      let node = String(path).startsWith("/") ? sequence : owner;
      for (let i = 0; i < segments.length - 1; i++) {
        const s = segments[i];
        if (s === "..") node = parentObject(node);
        else if (s !== ".") node = find(layers(node), s) || find(node?.objects, s) || find(node?.effects, s) || node?.properties?.[s];
        if (!node) throw new Error("Expression path was not found: " + path);
      }
      return propertyHandle(propertyOf(node, segments.at(-1))).value;
    },
    easeIn: (...args) => interpolate(args, t => t * t),
    easeOut: (...args) => interpolate(args, t => t * (2 - t)),
    degreesToRadians: x => x * Math.PI / 180,
    radiansToDegrees: x => x * 180 / Math.PI,
    lookAt(from, to) { const d = to.map((v, i) => v - from[i]); return [Math.atan2(-d[1], Math.hypot(d[0], d[2])), Math.atan2(d[0], d[2]), 0]; },
  });
  let ownProperty;
  Object.defineProperties(api, {
    thisProperty: { enumerable: true, get: () => ownProperty ||= property ? propertyHandle(property) : record({ value: copy(base) }) },
    thisObject: { enumerable: true, get: () => objectHandle(owner) },
    thisLayer: { enumerable: true, get: () => objectHandle(ancestor(owner, is(PZ.layer))) || objectHandle(owner) },
    thisClip: { enumerable: true, get: () => objectHandle(clip) },
    thisSequence: { enumerable: true, get: () => objectHandle(sequence) },
    thisComp: { enumerable: true, get: () => objectHandle(sequence) },
    controls: { enumerable: true, get: loadControls },
  });
  if (options.world) Object.assign(api, options.world(owner, { frame, absolute, sequence, read, propertyHandle, cache: worldCache }));
  let seed = 0, timeless = false, randomIndex = 0, seeded = false;
  api.seedRandom = (offset = 0, stable = false) => { seed = Number(offset); timeless = !!stable; randomIndex = 0; seeded = true; };
  const methods = options.methods, overrides = new Map();
  const nativeRandom = methods.random;
  // random(seed) retains CM3's exact one-argument meaning. No-argument
  // sampling is reset for every property evaluation and has no frame history.
  overrides.set(nativeRandom, function (...args) {
    if (args.length || !seeded) return nativeRandom.apply(methods, args);
    const n = seed + (timeless ? 0 : frame + clockOffset) * 17.173 + randomIndex++ * 71.137;
    return nativeRandom ? nativeRandom.call(methods, n) : (Math.sin(n) * 10000 + 10000) % 1;
  });
  for (const name of ["linear", "ease", "easeIn", "easeOut"]) {
    const original = methods[name];
    const curve = name === "easeIn" ? t => t * t : name === "easeOut" ? t => t * (2 - t) : name === "ease" ? t => t * t * (3 - 2 * t) : t => t;
    if (original) overrides.set(original, (...args) => options.extended !== false && args.length === 5 ? interpolate(args, curve) : original.apply(options.methods, args));
  }
  const oldClamp = methods.clamp;
  overrides.set(oldClamp, (v, a, b) => Array.isArray(v) || options.extended === false ? oldClamp.call(options.methods, v, a, b) : Math.min(Math.max(v, a), b));
  const privateContext = Object.assign(Object.create(options.methods), { currentFrame: frame + clockOffset, currentValue: base, currentProperty: property });
  for (const [name, fn] of Object.entries(options.wiggleMethods || {})) {
    if (typeof fn === "function") privateContext[name] = fn;
  }
  if (privateContext.wiggle) api.wiggle = (...args) => privateContext.wiggle(...args);
  if (methods.wiggle) overrides.set(methods.wiggle, (...args) => privateContext.wiggle(...args));
  return { api, methods, time, frame, overrides };
}
module.exports = { createAPI, createLegacyAPI, copy, record, interpolate, propertyOf, ancestor, named, find };
