"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");

function install(options = {}) {
  const storage = options.storage || new Map();
  const clock = { calls: 0, time: 0 };
  class Layer {}
  class Effect {}
  class Group extends Effect {
    constructor(objects) { super(); this.objects = objects; this.enabled = true; }
  }
  Effect.group = Group;
  const compositor = {
    renderSequence(layer) { return this.renderLayer(layer); },
    renderEffects(effects) {
      for (const effect of effects) {
        if (effect.bypassed) continue;
        if (effect instanceof Group) {
          if (effect.enabled) this.renderEffects(effect.objects);
        } else if (effect.pass?.enabled) effect.pass.render(this.renderer);
      }
    },
    renderLayer(layer) {
      clock.time += layer.cost || 0;
      for (const child of layer.objects || []) this.renderLayer(child);
      this.renderEffects(layer.effects || []);
    },
    renderer: { context: options.gl || { getExtension() { clock.calls++; } } },
  };
  const project = {};
  const sequence = { properties: { rate: { get: () => 25 } } };
  compositor._sequence = sequence;
  const editor = { project, sequence, playback: { frameRate: 25 } };
  const viewport = { compositor, editor };
  editor.mainViewport = viewport;
  const window = {
    PZ: { layer: Layer, effect: Effect,
      zoidium: { effectBypass: { bypassed: effect => !!effect.bypassed } } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    performance: { now() { clock.calls++; return clock.time; } },
    requestAnimationFrame: options.requestAnimationFrame,
    cancelAnimationFrame: options.cancelAnimationFrame,
  };
  for (const filename of ["render-time-gpu.js", "timeline-render-time.js"]) {
    const code = readFileSync(join(__dirname, "../../plugins/core", filename), "utf8");
    runInNewContext(code, { window, WeakRef }, { filename });
  }
  const api = window.ZoidiumRenderTime;
  const draw = (objects, frame = 0, context) => window.ZoidiumRenderTimeActive
    ? window.ZoidiumRenderTimeActive.draw(viewport, frame, compositor.renderSequence, compositor, [objects], context)
    : compositor.renderSequence(objects);
  const makeLayer = data => Object.assign(new Layer(), data);
  const makeEffect = (ms, enabled = true) => Object.assign(new Effect(),
    { pass: { enabled, render() { clock.time += ms; } } });
  const sample = object => api.read(editor, object);
  return { window, api, clock, storage, editor, sequence, viewport, compositor,
    draw, makeLayer, makeEffect, Group, sample };
}

function fakeGpu(options = {}) {
  let active = null;
  let disjoint = false;
  let lost = false;
  let next = 0;
  const ready = !!options.ready;
  const durations = options.durations || null;
  const callbacks = new Set();
  const queries = new Map();
  const extension = {
    createQueryEXT() {
      if (lost) return null;
      const query = { index: next++ };
      queries.set(query, { ready, index: query.index });
      return query;
    },
    getQueryEXT: () => active,
    beginQueryEXT(_target, query) {
      assert.equal(active, null);
      active = query;
    },
    endQueryEXT() {
      assert.ok(active);
      active = null;
    },
    getQueryObjectEXT(query, parameter) {
      const state = queries.get(query);
      if (parameter === "available" || parameter === "availableEXT") return state.ready;
      assert.equal(state.ready, true);
      if (options.invalid) return NaN;
      const ms = durations ? durations[query.index] ?? durations.at(-1) : 2;
      return ms * 1e6;
    },
    deleteQueryEXT(query) { assert.equal(queries.delete(query), true); },
    QUERY_RESULT_AVAILABLE_EXT: "available",
    CURRENT_QUERY_EXT: "current",
  };
  const gl = {
    getExtension: name => name === "EXT_disjoint_timer_query" ? extension : null,
    getParameter: () => disjoint,
    isContextLost: () => lost,
  };
  function flush() {
    const pendingCallbacks = [...callbacks];
    callbacks.clear();
    pendingCallbacks.forEach(callback => callback());
  }
  function setReady(predicate) {
    for (const state of queries.values()) if (predicate(state)) state.ready = true;
  }
  return {
    queries,
    callbacks,
    gl,
    get active() { return active; },
    hold() {
      active = { external: true };
      return () => { active = null; };
    },
    lose() { lost = true; disjoint = true; },
    requestAnimationFrame(callback) { callbacks.add(callback); return callback; },
    cancelAnimationFrame(callback) { callbacks.delete(callback); },
    flush,
    resolve(flags = {}) {
      if (flags === true) flags = { disjoint: true };
      if (flags.lost !== undefined) lost = !!flags.lost;
      if (flags.disjoint !== undefined) disjoint = !!flags.disjoint;
      setReady(() => true);
      flush();
    },
    resolveOnly(indexes, flags = {}) {
      if (flags.disjoint !== undefined) disjoint = !!flags.disjoint;
      setReady(state => indexes.includes(state.index));
      flush();
    },
  };
}

module.exports = { install, fakeGpu };
