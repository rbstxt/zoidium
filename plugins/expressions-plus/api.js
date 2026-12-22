"use strict";
const EMPTY_OVERRIDES = new Map();
const WORLD_API = new Set(["toWorld", "fromWorld", "worldPosition", "worldRotation", "toScreen", "fromScreen"]);
// These never read the property's own value before the expression. Any other name can
// reach it: `prop("Position")` or `thisObject.property("Position").value`, for example.
const BASE_FREE_API = new Set(["fps", "seedRandom", "easeIn", "easeOut", "degreesToRadians", "radiansToDegrees", "lookAt", "control", "controls", ...WORLD_API]);
const SIMPLE_API = new Set(["value", "fps", "seedRandom", "wiggle", "easeIn", "easeOut", "degreesToRadians", "radiansToDegrees", "lookAt", ...WORLD_API]);
const curveLinear = t => t;
const curveEase = t => t * t * (3 - 2 * t);
const curveEaseIn = t => t * t;
const curveEaseOut = t => t * (2 - t);
const CURVES = { linear: curveLinear, ease: curveEase, easeIn: curveEaseIn, easeOut: curveEaseOut };
const apiEaseIn = (...args) => interpolate(args, curveEaseIn);
const apiEaseOut = (...args) => interpolate(args, curveEaseOut);
const degreesToRadians = x => x * Math.PI / 180;
const radiansToDegrees = x => x * 180 / Math.PI;
function lookAt(from, to) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  return [Math.atan2(-dy, Math.hypot(dx, dz)), Math.atan2(dx, dz), 0];
}
function copy(v) {
  if (v === null || typeof v !== "object") return typeof v === "function" || typeof v === "symbol" ? undefined : v;
  return Array.isArray(v) ? Array.from(v, copy) : undefined;
}
const record = fields => Object.assign(Object.create(null), fields);
const mix = (a, b, t) => Array.isArray(a) ? a.map((v, i) => mix(v, b[i], t)) : a + (b - a) * t;
function interpolate(args, curve = curveLinear) {
  const [t, lo, hi, a, b] = args;
  if (args.length === 5) {
    const u = hi === lo ? (t < lo ? 0 : 1) : (t - lo) / (hi - lo);
    return mix(a, b, curve(Math.max(0, Math.min(1, u))));
  }
  return mix(lo, hi, curve(Math.max(0, Math.min(1, t))));
}
function ancestor(node, predicate) {
  for (let i = 0; node && i < 256; i++, node = node.parent) if (predicate(node)) return node;
  return null;
}
function ancestorOfType(node, type) {
  if (typeof type !== "function") return null;
  for (let i = 0; node && i < 256; i++, node = node.parent) if (node instanceof type) return node;
  return null;
}
const named = node => { try { return node?.properties?.name?.get?.() || node?.definition?.name || ""; } catch { return ""; } };
function find(list, name) {
  if (!list) return null;
  if (typeof name === "number") {
    if (typeof list.length === "number") return list[name - 1] || null;
    let index = 1;
    for (const item of list) if (index++ === name) return item;
    return null;
  }
  const target = String(name);
  if (typeof list.length === "number") {
    for (let i = 0; i < list.length; i++) if (named(list[i]) === target) return list[i];
    return null;
  }
  for (const item of list) if (named(item) === target) return item;
  return null;
}
function propertyOf(node, name) {
  const props = node?.properties || node;
  if (!props || typeof props !== "object") return null;
  const direct = props[name];
  if (direct && typeof direct.get === "function") return direct;
  for (const key in props) {
    if (!Object.hasOwn(props, key)) continue;
    const p = props[key];
    if (p && typeof p.get === "function" && (p.definition?.name === name || named(p) === name)) return p;
  }
  return find(node?.customProperties || node?.groupProperties, name);
}

const legacyResultCache = new WeakMap();
function createWiggleContext(methods, frame, base, property, wiggleMethods) {
  const privateContext = Object.assign(Object.create(methods), {
    currentFrame: frame, currentValue: base, currentProperty: property,
  });
  if (wiggleMethods) {
    for (const key in wiggleMethods) {
      if (Object.hasOwn(wiggleMethods, key) && typeof wiggleMethods[key] === "function") privateContext[key] = wiggleMethods[key];
    }
  }
  return privateContext;
}
function createLegacyAPI(methods, needs, frame, base, property, wiggleMethods) {
  const wiggleOriginal = methods.wiggle;
  let usesWiggle = false;
  if (wiggleOriginal) {
    const names = needs?.methods;
    if (!names) usesWiggle = true;
    else {
      for (let i = 0; i < names.length; i++) {
        if (methods[names[i]] === wiggleOriginal) { usesWiggle = true; break; }
      }
    }
  }
  if (usesWiggle) {
    const privateContext = createWiggleContext(methods, frame, base, property, wiggleMethods);
    const overrides = new Map();
    overrides.set(wiggleOriginal, (...args) => privateContext.wiggle(...args));
    return { methods, overrides };
  }
  let cached = legacyResultCache.get(methods);
  if (!cached) { cached = { methods, overrides: EMPTY_OVERRIDES }; legacyResultCache.set(methods, cached); }
  return cached;
}
function createAPI(options) {
  if (options.needs?.full === false) {
    return createLegacyAPI(options.methods, options.needs, options.frame, options.base, options.property, options.wiggleMethods);
  }
  const { PZ, owner, property, frame, clockOffset = 0, time, base, read, baseAt, methods, needs } = options;
  const apiList = needs?.api;
  const methodNames = needs ? needs.methods : null;
  const needMethod = name => {
    if (!methodNames) return true;
    const target = methods[name];
    if (!target) return false;
    for (let i = 0; i < methodNames.length; i++) if (methods[methodNames[i]] === target) return true;
    return false;
  };
  const needApi = name => !apiList || apiList.includes(name);
  const needWiggle = (!!methods.wiggle && needMethod("wiggle")) || needApi("wiggle");
  const needSeedRandom = needApi("seedRandom") && needMethod("random");
  let seed = 0, timeless = false, randomIndex = 0, seeded = false;
  let overrides = EMPTY_OVERRIDES;
  let privateContext = null;
  const setOverride = (key, fn) => {
    if (overrides === EMPTY_OVERRIDES) overrides = new Map();
    overrides.set(key, fn);
  };
  if (needSeedRandom || !needs) {
    const nativeRandom = methods.random;
    // random(seed) retains CM3's exact one-argument meaning. No-argument
    // sampling is reset for every property evaluation and has no frame history.
    setOverride(nativeRandom, function (...args) {
      if (args.length || !seeded) return nativeRandom.apply(methods, args);
      const n = seed + (timeless ? 0 : frame + clockOffset) * 17.173 + randomIndex++ * 71.137;
      return nativeRandom ? nativeRandom.call(methods, n) : (Math.sin(n) * 10000 + 10000) % 1;
    });
  }
  for (const name of ["linear", "ease", "easeIn", "easeOut"]) {
    const original = methods[name];
    if (original && (!needs || needMethod(name))) {
      const curve = CURVES[name];
      setOverride(original, (...args) => options.extended !== false && args.length === 5 ? interpolate(args, curve) : original.apply(methods, args));
    }
  }
  if (!needs || needMethod("clamp")) {
    const oldClamp = methods.clamp;
    if (oldClamp !== undefined || !needs) {
      setOverride(oldClamp, (v, a, b) => Array.isArray(v) || options.extended === false ? oldClamp.call(methods, v, a, b) : Math.min(Math.max(v, a), b));
    }
  }
  if (needWiggle) {
    privateContext = createWiggleContext(methods, frame + clockOffset, base, property, options.wiggleMethods);
    if (methods.wiggle) setOverride(methods.wiggle, (...args) => privateContext.wiggle(...args));
  }
  // Expressions that use modern syntax without any API globals (for example
  // `const t = time * 3; [sin(t), cos(t), 0]`) never touch `__z.api`.
  if (apiList && apiList.length === 0) {
    return { api: undefined, methods, time, frame, overrides };
  }
  const clip = options.clip !== undefined ? options.clip : ancestorOfType(owner, PZ.clip);
  const absolute = frame + (clip?.start || 0);
  let sequence = null, sequenceResolved = false, rate = 0;
  function getSequence() {
    if (!sequenceResolved) {
      sequenceResolved = true;
      sequence = ancestorOfType(owner, PZ.sequence) || options.sequence;
    }
    return sequence;
  }
  function getRate() {
    if (!rate) rate = getSequence()?.properties?.rate?.get?.() || 30;
    return rate;
  }
  let worldCache = null;
  function getWorldCache() { return worldCache || (worldCache = new Map()); }
  const seedRandom = (offset = 0, stable = false) => { seed = Number(offset); timeless = !!stable; randomIndex = 0; seeded = true; };
  // Minimal API path when the compiler knows the exact subset of API globals
  // used and none of them need the object/property/control graph.
  if (apiList && apiList.every(name => SIMPLE_API.has(name))) {
    const api = Object.create(null);
    let needWorld = false;
    for (let i = 0; i < apiList.length; i++) {
      const name = apiList[i];
      if (name === "value") api.value = copy(base);
      else if (name === "fps") api.fps = getRate();
      else if (name === "seedRandom") api.seedRandom = seedRandom;
      else if (name === "wiggle" && privateContext?.wiggle) api.wiggle = (...args) => privateContext.wiggle(...args);
      else if (name === "easeIn") api.easeIn = apiEaseIn;
      else if (name === "easeOut") api.easeOut = apiEaseOut;
      else if (name === "degreesToRadians") api.degreesToRadians = degreesToRadians;
      else if (name === "radiansToDegrees") api.radiansToDegrees = radiansToDegrees;
      else if (name === "lookAt") api.lookAt = lookAt;
      else if (WORLD_API.has(name)) needWorld = true;
    }
    if (needWorld && options.world) Object.assign(api, options.world(owner, { frame, absolute, get sequence() { return getSequence(); }, read, get cache() { return getWorldCache(); } }));
    return { api, methods, time, frame, overrides };
  }
  // Times in this clip count from its old start after a cut, like `frame`.
  const offsetOf = p => clockOffset && ancestorOfType(p, PZ.clip) === clip ? clockOffset : 0;
  const localFrame = (p, at = absolute) => at - (ancestorOfType(p, PZ.clip)?.start || 0);
  function propertyHandle(p) {
    if (!p) throw new Error("Expression property was not found");
    const offset = offsetOf(p), fps = getRate();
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
      return record({ index, time: (k.frame + offset) / fps, value: copy(k.value) });
    };
    const derivative = () => {
      const dt = 1 / 100, f = localFrame(p);
      const a = p === property ? baseAt(p, f - dt * fps) : read(p, f - dt * fps);
      const b = p === property ? baseAt(p, f + dt * fps) : read(p, f + dt * fps);
      return Array.isArray(a) ? a.map((v, i) => (b[i] - v) / (2 * dt)) : (b - a) / (2 * dt);
    };
    return {
      __proto__: null,
      name: p.definition?.name || named(p),
      valueAtTime: t => p === property ? copy(baseAt(p, Number(t) * fps - offset)) : get(Number(t) * fps - offset + (ancestorOfType(p, PZ.clip)?.start || 0)),
      key,
      nearestKey(t) {
        const list = keyMetadata();
        if (!list.length) throw new Error("Expression property has no keys");
        let best = 0;
        const distance = k => Math.abs((k.frame + offset) / fps - t);
        list.forEach((k, i) => { if (distance(k) < distance(list[best])) best = i; });
        return key(best + 1);
      },
      get numKeys() { return keyMetadata().length; },
      get value() { return p === property ? copy(base) : get(); },
      get velocity() { return derivative(); },
      get speed() { const v = derivative(); return Array.isArray(v) ? Math.hypot(...v) : Math.abs(v); },
    };
  }
  let handles = null;
  function objectHandle(node) {
    if (!node) return null;
    if (!handles) handles = new WeakMap();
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
      frameDuration: { enumerable: true, get: () => 1 / getRate() },
    });
    if (options.world) Object.assign(handle, options.world(node, { frame: localFrame(node), absolute, get sequence() { return getSequence(); }, read, propertyHandle, get cache() { return getWorldCache(); } }));
    return handle;
  }
  function parentObject(node) {
    return ancestor(node?.parent, n => n !== node && n.properties && !(PZ.propertyList && n instanceof PZ.propertyList));
  }
  function layers(node = getSequence()) {
    const seq = node?.videoTracks ? node : getSequence();
    const out = [];
    for (const track of seq?.videoTracks || []) {
      let c = track.getCurrentClip?.(absolute);
      if (!c && track.clips) {
        for (const candidate of track.clips) {
          if (absolute >= candidate.start && absolute < candidate.start + candidate.length) { c = candidate; break; }
        }
      }
      if (c?.object) out.push(c.object);
    }
    return out;
  }
  let controls = null, controlIds = null;
  function readControl(p) {
    const value = read(p, absolute);
    if (p.definition?.zoidiumControlKind === "Checkbox" && typeof value === "string" && value.trim()) {
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    }
    return copy(value);
  }
  function loadControls() {
    if (controls) return controls;
    controls = Object.create(null);
    controlIds = new Map();
    for (const p of options.controls?.(getSequence()) || []) {
      Object.defineProperty(controls, named(p) || p.definition?.name, { enumerable: true, get: () => readControl(p) });
      if (p.definition?.zoidiumControlId) controlIds.set(p.definition.zoidiumControlId, p);
    }
    return controls;
  }
  let ownProperty;
  const api = {
    __proto__: null,
    value: copy(base),
    layer: name => objectHandle(find(layers(), name)),
    effect: name => objectHandle(owner)?.effect(name),
    object: name => objectHandle(owner)?.object(name),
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
      let node = String(path).startsWith("/") ? getSequence() : owner;
      for (let i = 0; i < segments.length - 1; i++) {
        const s = segments[i];
        if (s === "..") node = parentObject(node);
        else if (s !== ".") node = find(layers(node), s) || find(node?.objects, s) || find(node?.effects, s) || node?.properties?.[s];
        if (!node) throw new Error("Expression path was not found: " + path);
      }
      return propertyHandle(propertyOf(node, segments.at(-1))).value;
    },
    easeIn: apiEaseIn,
    easeOut: apiEaseOut,
    degreesToRadians,
    radiansToDegrees,
    lookAt,
    seedRandom,
    get fps() { return getRate(); },
    get thisProperty() { return ownProperty ||= property ? propertyHandle(property) : record({ value: copy(base) }); },
    get thisObject() { return objectHandle(owner); },
    get thisLayer() { return objectHandle(ancestorOfType(owner, PZ.layer)) || objectHandle(owner); },
    get thisClip() { return objectHandle(clip); },
    get thisSequence() { return objectHandle(getSequence()); },
    get thisComp() { return objectHandle(getSequence()); },
    get controls() { return loadControls(); },
  };
  if (options.world) Object.assign(api, options.world(owner, { frame, absolute, get sequence() { return getSequence(); }, read, propertyHandle, get cache() { return getWorldCache(); } }));
  if (privateContext?.wiggle) api.wiggle = (...args) => privateContext.wiggle(...args);
  return { api, methods, time, frame, overrides };
}
module.exports = { BASE_FREE_API, createAPI, createLegacyAPI, copy, record, interpolate, propertyOf, ancestor, ancestorOfType, named, find };
