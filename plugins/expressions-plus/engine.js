"use strict";
const { compile, createSharedMutationCache, sandboxFunction } = require("./compiler.js");
const { createCallGuard } = require("./call-guard.js");
const { createAPI, createLegacyAPI, copy, ancestorOfType } = require("./api.js");

function installEngine(options) {
  const { PZ, document: doc, patch } = options;
  const compiled = new WeakMap(), active = new Set(), errors = new WeakMap();
  const nativeParse = PZ.expression.prototype.parse;
  const nativeGetCustomProperties = PZ.expression.prototype.getCustomProperties;
  const reported = new Set();
  const sourceKinds = new Map();
  let methodStamp = "";
  const guard = createCallGuard(options.stepLimit);
  // Preview-cache eligibility per expression source text. Compiling on demand
  // (with a bounded cache) keeps expressions that never evaluated from
  // slipping through the key builder. A source that no longer compiles fails
  // closed: it cannot be proven stateless.
  const isSharedMutation = createSharedMutationCache(() => Object.keys(PZ.expression.methods));
  function report(expression, property, error) {
    if (!error) {
      if (expression.error !== null) expression.error = null;
      if (property && errors.has(property)) errors.delete(property);
      return;
    }
    const message = "Expression error: " + String(error.message || error);
    expression.error = message;
    if (property) errors.set(property, message);
    if (!reported.has(expression.source + message)) {
      reported.add(expression.source + message);
      // Bound the diagnostic cache for long editing sessions.
      if (reported.size > 256) reported.delete(reported.values().next().value);
      console.warn("[Zoidium] " + message);
    }
  }
  patch(PZ.expression.prototype, "parse", () => function parseExtended(source) {
    try {
      const result = compile(source, Object.keys(PZ.expression.methods));
      const fn = sandboxFunction(doc, result.code);
      const apiList = result.needs.api;
      const usesBaseApi = !apiList || apiList.includes("value") || apiList.includes("thisProperty") || apiList.includes("wiggle");
      compiled.set(this, { ...result, fn, usesBaseApi }); this.error = null;
      const expression = this;
      // Trapcode's existing adapter invokes .fn with seven legacy arguments
      // instead of chaining evaluate(). Keep that entry point compatible, then
      // use the same guarded evaluator as every native property read.
      return function legacyEntry(frame, time, methods, custom, _parent, property, value) {
        if (property?.get) return evaluate(expression, frame, property.parentObject, property);
        if (!active.size) guard.reset(result.extended);
        const context = createAPI({ PZ, owner: null, property: null, frame, time, base: value, read, baseAt, sequence: options.sequence?.() || options.project?.sequence,
          methods: methods || PZ.expression.methods, wiggleMethods: options.wiggleMethods, controls: options.controls, world: options.world, extended: result.extended, needs: result.needs });
        const previous = guard.swapOverrides(context.overrides), pure = fn.zoidiumPure;
        try { return fn(frame, time, context.methods, custom, pure.Math, { ...guard, api: context.api, pure }); }
        finally { guard.swapOverrides(previous); }
      };
    } catch (error) { report(this, null, error); compiled.set(this, { failed: true }); return this.noop; }
  });
  // Reject unusable scalar results before they reach the property consumer.
  function unusableResult(expression, property, value) {
    if (property?.definition?.type !== PZ.property.type.NUMBER || Number.isFinite(Number(value))) return null;
    return new Error(/\brandom\s*\(\s*\)/.test(expression.source) && !/\bseedRandom\s*\(/.test(expression.source)
      ? "random() needs a seed. Use random(frame), or call seedRandom(1) first."
      : "The result is not a finite number.");
  }
  // Obtain the native value through the original getter, with the expression
  // slot temporarily clear. This keeps native interpolation and plugin fixes.
  const protos = [PZ.property.dynamic.prototype, PZ.property.dynamic.group.prototype, PZ.property.dynamic.keyframes.prototype];
  const baseGetters = protos.map(proto => proto.get);
  const getterCache = new WeakMap();
  function baseAt(p, frame) {
    if (!p) return undefined;
    // A property whose default is an expression, such as CM3's Glitch Time,
    // has no keyframes. Its native getter would read a missing keyframe.
    if (p.keyframes && p.keyframes.length === 0 && protos[2].isPrototypeOf(p)) return undefined;
    const expression = p.expression;
    try {
      // The host stores an observable backing slot. Avoid firing UI events
      // while reading a base value during rendering.
      p._expression = null;
      // The prototype chain of a property never changes; cache the getter directly.
      let getter = getterCache.get(p);
      if (getter === undefined) {
        getter = null;
        for (let i = 0; i < protos.length; i++) if (protos[i].isPrototypeOf(p)) getter = baseGetters[i];
        getterCache.set(p, getter);
      }
      return copy(getter ? getter.call(p, frame) : p.get(frame));
    } finally { p._expression = expression; }
  }
  function read(p, frame) {
    if (active.has(p)) throw new Error("Expression property cycle detected");
    const result = copy(p.get(frame));
    if (active.size && errors.get(p)?.includes("cycle detected")) throw new Error("Expression property cycle detected");
    return result;
  }
  function evaluate(expression, frame, owner, property) {
    let result = compiled.get(expression);
    if (result === undefined) {
      expression.fn = expression.parse(expression.source);
      result = compiled.get(expression);
    }
    // The native base value is only a fallback (failed compiles, cycles and
    // unusable results) plus the `value` observable and the wiggle context.
    // Read it eagerly only when the program can observe it, so the hot path
    // skips the native getter entirely.
    if (!result || result.failed) return baseAt(property, frame);
    if (active.has(property)) { report(expression, property, new Error("Expression property cycle detected")); return baseAt(property, frame); }
    const outer = active.size === 0;
    let previousOverrides;
    if (outer) guard.reset(result.extended);
    active.add(property);
    const needs = result.needs;
    const legacy = needs.full === false;
    const needTime = needs.time !== false;
    const needClip = needTime || (!legacy && (!needs.api || needs.api.length > 0));
    const clip = needClip ? ancestorOfType(owner, PZ.clip) : null;
    const isTime = needTime && clip && property === clip.properties.time;
    const methods = PZ.expression.methods;
    const names = needs.methods, wiggle = methods.wiggle;
    let usesWiggle = !!wiggle && !names;
    if (wiggle && names) for (let i = 0; i < names.length && !usesWiggle; i += 1) usesWiggle = methods[names[i]] === wiggle;
    const needBase = isTime || usesWiggle || (!legacy && result.usesBaseApi);
    const base = needBase ? baseAt(property, frame) : undefined;
    // `frame` still counts from the old start after a cut or a start trim of
    // the clip (clip-keyframe-shift.js in Core). Keyframes use the clip frame.
    const clockOffset = property?.zoidiumClockOffset || 0, clock = frame + clockOffset;
    try {
      const time = needTime && clip ? (isTime ? base : read(clip.properties.time, frame)) : 0;
      const context = legacy
        ? createLegacyAPI(methods, needs, clock, base, property, options.wiggleMethods)
        : createAPI({ PZ, owner, property, clip, frame, clockOffset, time, base, read, baseAt,
          methods, wiggleMethods: options.wiggleMethods,
          controls: options.controls, world: options.world, extended: result.extended, needs });
      const pure = result.fn.zoidiumPure;
      const helpers = context.api === undefined
        ? result.helpers || (result.helpers = { tick: guard.tick, invoke: guard.invoke, safe: guard.safe, guard: guard.guard, receiver: guard.receiver, api: undefined, pure })
        : { tick: guard.tick, invoke: guard.invoke, safe: guard.safe, guard: guard.guard, receiver: guard.receiver, api: context.api, pure };
      previousOverrides = guard.swapOverrides(context.overrides);
      let custom;
      if (needs.properties === false) custom = Object.prototype;
      else if (needs.propKeys && expression.getCustomProperties === nativeGetCustomProperties) {
        const list = owner?.parentObject?.customProperties;
        if (list) {
          custom = {};
          const keys = needs.propKeys;
          for (let i = 0; i < list.length; i++) {
            const name = list[i].properties.name.get();
            if (keys.includes(name)) custom[name] = list[i].get(frame);
          }
        } else custom = Object.prototype;
      } else custom = expression.getCustomProperties(frame, owner);
      const value = result.fn(clock, time, context.methods, custom, pure.Math, helpers);
      const error = unusableResult(expression, property, value);
      report(expression, property, error);
      // Custom properties can expose helper functions to other expressions.
      if (error && typeof value !== "function") return base !== undefined ? base : baseAt(property, frame);
      return value;
    } catch (error) { report(expression, property, error); return base !== undefined ? base : baseAt(property, frame); }
    finally { if (previousOverrides) guard.swapOverrides(previousOverrides); active.delete(property); }
  }
  patch(PZ.expression.prototype, "evaluate", () => function evaluateExtended(frame, owner, property) {
    return evaluate(this, frame, owner, property);
  });
  // Observe assignment, including native load and history replay, instead of
  // adding a dispatch function to every dynamic property read. Only the
  // onExpressionChanged observable of each dynamic property is wrapped, so
  // every other observable in CM3 keeps calling the native update untouched.
  const intercepted = new WeakMap(), hookedUpdates = new WeakMap();
  let enabled = true;
  function hookEvents(property) {
    const observable = property.onExpressionChanged;
    if (!observable || hookedUpdates.has(observable)) return;
    const nativeUpdate = observable.update;
    hookedUpdates.set(observable, nativeUpdate);
    observable.update = function () {
      // A runtime error belongs to the expression that threw it.
      errors.delete(property);
      if (enabled) prepare(property);
      return nativeUpdate.apply(this, arguments);
    };
  }
  function prepare(property) {
    if (!(property instanceof PZ.property.dynamic)) return;
    hookEvents(property);
    const previous = intercepted.get(property);
    if (!property.expression) {
      if (previous) {
        if (property.get === previous.get) {
          if (previous.descriptor) Object.defineProperty(property, "get", previous.descriptor);
          else delete property.get;
        }
        intercepted.delete(property);
      }
      return;
    }
    if (previous) return;
    const descriptor = Object.getOwnPropertyDescriptor(property, "get");
    const original = property.get;
    const get = function (frame) {
      return enabled && this.expression
        ? evaluate(this.expression, frame, this.parentObject, this)
        : original.apply(this, arguments);
    };
    Object.defineProperty(property, "get", { configurable: true, writable: true, value: get });
    intercepted.set(property, { get, descriptor });
  }
  patch(PZ.observable, "defineObservableProp", original => function (object, name) {
    const result = original.apply(this, arguments);
    if (name === "expression" && object instanceof PZ.property.dynamic) prepare(object);
    return result;
  });
  options.project?.forEachItemOfType?.(PZ.property.dynamic, prepare);
  return { baseAt, read, prepare, error: p => errors.get(p) || p?.expression?.error || null,
    isExtended: expression => !!compiled.get(expression)?.extended,
    isSharedMutation, compile, guard,
    requiresSource(source) {
      const methods = Object.keys(PZ.expression.methods), stamp = methods.join("\0");
      if (stamp !== methodStamp) { sourceKinds.clear(); methodStamp = stamp; }
      if (sourceKinds.has(source)) return sourceKinds.get(source);
      let needed;
      try { needed = compile(source, methods).extended; } catch (_error) { return undefined; }
      if (sourceKinds.size >= 512) sourceKinds.delete(sourceKinds.keys().next().value);
      sourceKinds.set(source, needed);return needed;
    },
    restore(project) {
      enabled = false;
      project?.forEachItemOfType?.(PZ.property.dynamic, property => {
        const previous = intercepted.get(property);
        if (previous && property.get === previous.get) {
          if (previous.descriptor) Object.defineProperty(property, "get", previous.descriptor);
          else delete property.get;
        }
        intercepted.delete(property);
        const observable = property.onExpressionChanged, nativeUpdate = observable && hookedUpdates.get(observable);
        if (nativeUpdate && observable.update !== nativeUpdate) observable.update = nativeUpdate;
        if (observable) hookedUpdates.delete(observable);
        const expression = property.expression;
        if (expression) expression.fn = nativeParse.call(expression, expression.source);
      });
    } };
}
module.exports = { installEngine };
