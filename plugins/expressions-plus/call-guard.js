"use strict";
const nativeSource = Function.prototype.toString;
const apply = Reflect.apply;
const construct = Reflect.construct;
const constructors = /^function\s+(?:Function|AsyncFunction|GeneratorFunction|AsyncGeneratorFunction|eval)\s*\([^)]*\)\s*\{\s*\[native code\]\s*\}$/;
// Functions the constructors create report "anonymous" as their source name.
const dynamic = /^(?:async\s+)?function\s*\*?\s*anonymous\s*\(/;
const nativeName = /^function\s+([^ (]*)\s*\([^)]*\)\s*\{\s*\[native code\]\s*\}$/;
const callbackSlots = new Map([
  ["map", [0]], ["flatMap", [0]], ["filter", [0]], ["forEach", [0]], ["some", [0]], ["every", [0]],
  ["find", [0]], ["findIndex", [0]], ["findLast", [0]], ["findLastIndex", [0]], ["sort", [0]],
  ["toSorted", [0]], ["reduce", [0]], ["reduceRight", [0]], ["from", [1]], ["fromAsync", [1]],
  ["groupBy", [1]], ["replace", [1]], ["replaceAll", [1]], ["parse", [1]], ["stringify", [1]],
  ["then", [0, 1]], ["catch", [0]], ["finally", [0]],
]);
// String methods that hand their argument to its Symbol.replace/match/...
// method. That method runs natively, so it is checked before the call.
const protocolMethods = new Map([
  ["replace", "replace"], ["replaceAll", "replace"], ["match", "match"],
  ["matchAll", "matchAll"], ["search", "search"], ["split", "split"],
]);

// Constructors and prototypes of the editor realm. A host value (a method, an
// API result or an error) leads to them through `constructor`, `__proto__`
// or Object.getPrototypeOf; expressions only see read-only views of them.
const INTRINSIC_NAMES = ("Object Function Array Number Boolean String Symbol BigInt Date RegExp Error AggregateError EvalError RangeError " +
  "ReferenceError SyntaxError TypeError URIError Promise Map Set WeakMap WeakSet WeakRef FinalizationRegistry ArrayBuffer SharedArrayBuffer " +
  "DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array BigInt64Array " +
  "BigUint64Array Iterator Proxy Reflect Math JSON Atomics Intl").split(" ");
const intrinsics = new WeakSet();
function addIntrinsic(value) {
  for (; value && (typeof value === "object" || typeof value === "function") && !intrinsics.has(value); value = Object.getPrototypeOf(value)) {
    intrinsics.add(value);
    if (typeof value === "function" && value.prototype && typeof value.prototype === "object") addIntrinsic(value.prototype);
  }
}
for (const name of INTRINSIC_NAMES) addIntrinsic(globalThis[name]);
for (const sample of [async function () {}, function* () {}, async function* () {}]) {
  addIntrinsic(sample); addIntrinsic(Object.getPrototypeOf(sample).constructor); addIntrinsic(sample.prototype);
}
for (const sample of [[][Symbol.iterator](), ""[Symbol.iterator](), new Map().entries(), new Set().values(), /x/[Symbol.matchAll]("")]) addIntrinsic(sample);
addIntrinsic(Object.getPrototypeOf(Int8Array));
const locked = () => { throw new TypeError("Expression cannot change built-in objects or Function constructors"); };
const lockedTraps = { set: locked, defineProperty: locked, deleteProperty: locked, setPrototypeOf: locked, preventExtensions: locked };
// The proxy target stands in for the real object, so reads can return views
// of non-configurable members without breaking proxy invariants.
const shadow = value => typeof value === "function" ? apply(Function.prototype.bind, function () {}, [null]) : Object.create(null);

function createCallGuard(limit = 10000000) {
  let remaining = limit, depth = 0, bounded = true;
  let overrides = new Map();
  const info = new WeakMap(), wrappers = new WeakMap(), receivers = new WeakMap();
  const resolved = new WeakMap();
  const SPECIAL_NATIVES = new Set([
    "call", "apply", "bind", "__defineGetter__", "__defineSetter__",
    "defineProperty", "defineProperties", "create",
    "getOwnPropertyDescriptor", "getOwnPropertyDescriptors",
  ]);
  function tick() { if (bounded && --remaining < 0) throw new Error("Expression iteration/call budget exceeded"); }
  function describe(fn) {
    if (typeof fn !== "function") return Object.create(null);
    if (info.has(fn)) return info.get(fn);
    const source = apply(nativeSource, fn, []);
    const native = nativeName.exec(source)?.[1];
    const slots = callbackSlots.get(native), protocol = protocolMethods.get(native);
    // Precompute everything dispatch derives from the function identity, so a
    // plain call costs one WeakMap lookup instead of repeated Map lookups.
    const value = Object.assign(Object.create(null), {
      forbidden: constructors.test(source) || dynamic.test(source),
      native,
      slots,
      protocol,
      special: slots !== undefined || protocol !== undefined || SPECIAL_NATIVES.has(native),
    });
    info.set(fn, value);
    return value;
  }
  function wrap(fn, receiver, bound = false) {
    if (typeof fn !== "function") return fn;
    if (!bound && wrappers.has(fn)) return wrappers.get(fn);
    // A Function constructor stays callable only through invoke, which
    // rejects it, and is read-only like any other built-in of the editor.
    const forbidden = describe(fn).forbidden;
    const proxy = new Proxy(forbidden ? shadow(fn) : fn, {
      ...(forbidden ? readOnly(fn) : {}),
      apply(_target, own, args) { return invoke(fn, bound ? receiver : own, args); },
      construct(_target, args, newTarget) { return invoke(fn, null, args, newTarget === proxy ? fn : newTarget); },
    });
    // Store the target, including its native identity. Passing an already
    // guarded callable through call/apply must not erase that identity.
    info.set(proxy, Object.assign(Object.create(null), describe(fn), { target: fn, receiver, bound }));
    if (!bound) wrappers.set(fn, proxy);
    return proxy;
  }
  // Traps that forward reads of a real object through safe() and refuse writes.
  function readOnly(real) {
    return {
      ...lockedTraps,
      get: (_target, key) => safe(Reflect.get(real, key)),
      has: (_target, key) => Reflect.has(real, key),
      ownKeys: () => Reflect.ownKeys(real),
      getPrototypeOf: () => safe(Reflect.getPrototypeOf(real)),
      getOwnPropertyDescriptor(_target, key) {
        const descriptor = Reflect.getOwnPropertyDescriptor(real, key);
        if (descriptor) { sanitizeDescriptor(descriptor); descriptor.configurable = true; }
        return descriptor;
      },
    };
  }
  const views = new WeakMap();
  function view(real) {
    if (views.has(real)) return views.get(real);
    const proxy = new Proxy(shadow(real), {
      ...readOnly(real),
      apply: (_target, own, args) => apply(real, own, args),
      construct: (_target, args, newTarget) => construct(real, args, newTarget === proxy ? real : newTarget),
    });
    views.set(real, proxy);
    return proxy;
  }
  // Every value an expression can obtain a Function constructor or an editor
  // built-in from passes through here: risky member reads, call results and
  // property descriptors. Constructors become guarded proxies, built-ins
  // read-only views. Identity is stable for both.
  function safe(value) {
    if (value === null || (typeof value !== "object" && typeof value !== "function")) return value;
    if (typeof value === "function") {
      const meta = describe(value);
      if (meta.target) return value;
      if (meta.forbidden) return wrap(value);
    }
    return intrinsics.has(value) ? view(value) : value;
  }
  function sanitizeDescriptor(descriptor) {
    if (descriptor === null || typeof descriptor !== "object") return descriptor;
    for (const key of ["value", "get", "set"]) if (Object.hasOwn(descriptor, key)) descriptor[key] = safe(descriptor[key]);
    return descriptor;
  }
  function protocolTarget(fn) {
    let meta = describe(fn);
    while (meta.target) { fn = meta.target; meta = describe(fn); }
    return fn;
  }
  function invoke(fn, receiver, args, newTarget) {
    if (++depth > 256 && bounded) { depth--; throw new Error("Expression recursion budget exceeded"); }
    try { return safe(dispatch(fn, receiver, args, newTarget)); }
    finally { depth--; }
  }
  function dispatch(fn, receiver, args, newTarget) {
    tick();
    // Resolve proxy chains once per function. The record keeps the final
    // target, its precomputed description and the receiver the chain fixes
    // (a bound link always wins over the call-site receiver, exactly like the
    // loop this replaces). The overrides table stays dynamic per evaluation.
    let record = resolved.get(fn);
    if (record === undefined) {
      let meta = describe(fn), target = fn, fixed = false, fixedReceiver;
      while (meta.target) {
        if (meta.bound) { fixed = true; fixedReceiver = meta.receiver; }
        target = meta.target; meta = describe(target);
      }
      record = { fn: target, meta, fixed, fixedReceiver };
      resolved.set(fn, record);
    }
    if (record.fixed) receiver = record.fixedReceiver;
    fn = record.fn;
    const meta = record.meta;
    if (meta.forbidden) throw new Error("Expression cannot call Function constructors or eval, or functions they create");
    if (overrides.size && overrides.has(fn)) return apply(overrides.get(fn), receiver, args);
    if (!meta.special) return newTarget ? construct(fn, args, newTarget) : apply(fn, receiver, args);
    if (meta.native === "call") return invoke(receiver, args[0], args.slice(1));
    if (meta.native === "apply") return invoke(receiver, args[0], args[1] == null ? [] : Array.from(args[1]));
    if (meta.native === "bind") {
      // A native callback can invoke a bound target without passing a
      // compiler call site. Bind the guarded callable, including other realms.
      return apply(fn, wrap(receiver), args);
    }
    const slots = meta.slots;
    if (slots !== undefined && slots.some(slot => typeof args[slot] === "function")) {
      args = args.slice();
      for (const slot of slots) if (typeof args[slot] === "function") args[slot] = wrap(args[slot]);
    }
    const protocol = meta.protocol;
    if (protocol !== undefined && args[0] !== null && (typeof args[0] === "object" || typeof args[0] === "function")) {
      // Well-known symbols are shared by every realm.
      if (describe(protocolTarget(args[0][Symbol[protocol]])).forbidden) throw new Error("Expression cannot call Function constructors or eval, or functions they create");
    }
    if (meta.native === "__defineGetter__" || meta.native === "__defineSetter__") { args = args.slice(); args[1] = wrap(args[1]); }
    if (meta.native === "defineProperty" && args[2]) {
      args = args.slice(); args[2] = { ...args[2] };
      for (const key of ["get", "set"]) if (typeof args[2][key] === "function") args[2][key] = wrap(args[2][key]);
    }
    // Object.create takes the same descriptor map as defineProperties. Copy
    // symbol keys too, so accessors stay guarded and none are dropped.
    if ((meta.native === "defineProperties" || meta.native === "create") && args[1] != null) {
      args = args.slice(); const source = Object(args[1]), descriptors = {};
      for (const key of Reflect.ownKeys(source)) {
        if (!Object.prototype.propertyIsEnumerable.call(source, key)) continue;
        descriptors[key] = { ...source[key] };
        for (const k of ["get", "set"]) if (typeof descriptors[key][k] === "function") descriptors[key][k] = wrap(descriptors[key][k]);
      }
      args[1] = descriptors;
    }
    const result = newTarget ? construct(fn, args, newTarget) : apply(fn, receiver, args);
    if (meta.native === "getOwnPropertyDescriptor") return sanitizeDescriptor(result);
    if (meta.native === "getOwnPropertyDescriptors" && result) for (const key of Reflect.ownKeys(result)) sanitizeDescriptor(result[key]);
    return result;
  }
  return {
    tick,
    invoke,
    safe,
    swapOverrides(next) { const previous = overrides; overrides = next; return previous; },
    reset(enableBudget = true) { remaining = limit; bounded = enableBudget; },
    guard: fn => wrap(fn),
    receiver(value) {
      if (value == null) return value;
      const object = Object(value);
      if (receivers.has(object)) return receivers.get(object);
      // Method wrappers for one receiver are stable: the same (object, method)
      // pair returns the identical proxy. The method is still read fresh on
      // every access, so getters that return a new function are never stale;
      // only the wrapper for an unchanged method is reused.
      let byMethod;
      const proxy = new Proxy(Object.create(null), { get(_target, key) {
        const current = Reflect.get(object, key, value);
        if (typeof current !== "function" || (typeof value !== "object" && typeof value !== "function")) return wrap(current, value, true);
        if (!byMethod) byMethod = new Map();
        let bound = byMethod.get(current);
        if (!bound) { bound = wrap(current, value, true); byMethod.set(current, bound); }
        return bound;
      } });
      receivers.set(object, proxy);
      return proxy;
    },
  };
}
module.exports = { createCallGuard };
