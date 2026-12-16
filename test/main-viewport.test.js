"use strict";

// Coverage for the main-viewport core script: upstream CM3 builds its main
// viewport without exposing it, while the designer windows borrow
// `editor.mainViewport` for their live previews. The script tracks viewport
// construction and restores the alias once the extension layer is ready.

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");

function loadScript() {
  const full = path.join(projectRoot, "plugins/core/main-viewport.js");
  delete require.cache[require.resolve(full)];
  return require(full);
}

test("viewport construction is tracked and aliased onto editors at ready", () => {
  const g = globalThis;
  const keep = {};
  for (const k of ["PZ", "window", "CM", "VE"]) keep[k] = g[k];
  try {
    class FakeViewport {
      constructor(editor) {
        this.editor = editor || null;
        this.el = { tagName: "DIV" };
      }
    }
    const defined = {};
    const listeners = {};
    g.window = {
      addEventListener: (type, fn) => { listeners[type] = fn; },
    };
    g.PZ = {
      ui: { viewport: FakeViewport },
      zoidium: { define: (name, api) => { defined[name] = api; } },
    };
    loadScript();
    assert.equal(typeof g.PZ.ui.viewport.__zoidiumMainViewport, "boolean");
    // Reloading the script (or a second install) never double-wraps.
    const once = g.PZ.ui.viewport;
    loadScript();
    assert.equal(g.PZ.ui.viewport, once);

    const clipmaker = {};
    const videoeditor = {};
    g.CM = clipmaker;
    g.VE = videoeditor;
    const first = new g.PZ.ui.viewport(clipmaker);
    assert.ok(first instanceof FakeViewport);
    const second = new g.PZ.ui.viewport(videoeditor);
    assert.ok(second instanceof FakeViewport);
    // Nothing aliased before ready fires.
    assert.equal(clipmaker.mainViewport, undefined);
    assert.ok(listeners["zoidium:ready"], "ready listener registered");
    listeners["zoidium:ready"]();
    assert.equal(clipmaker.mainViewport, first);
    assert.equal(videoeditor.mainViewport, second);
    assert.ok(defined.mainViewport, "namespace api published");
    assert.equal(defined.mainViewport.for(clipmaker), first);
  } finally {
    for (const k of ["PZ", "window", "CM", "VE"]) {
      if (keep[k] === undefined) delete g[k];
      else g[k] = keep[k];
    }
  }
});

test("missing viewport class installs nothing and never throws", () => {
  const g = globalThis;
  const keepPZ = g.PZ;
  const keepWindow = g.window;
  try {
    g.PZ = { ui: {} };
    g.window = { addEventListener: () => { throw new Error("must not subscribe"); } };
    loadScript();
    g.PZ = undefined;
    loadScript();
  } finally {
    if (keepPZ === undefined) delete g.PZ;
    else g.PZ = keepPZ;
    if (keepWindow === undefined) delete g.window;
    else g.window = keepWindow;
  }
});

test("failed WebGL startup stops the render loop and can unload safely", () => {
  let rendered = 0;
  let resized = 0;
  let unloaded = 0;
  const cancelled = [];
  class Viewport {
    constructor() { this.enabled = true; this.animFrameReq = 42; }
    render() { rendered += 1; }
    resize() { resized += 1; }
    unload() { unloaded += 1; }
  }
  const context = { PZ: { ui: { viewport: Viewport } }, cancelAnimationFrame: (id) => cancelled.push(id) };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/main-viewport.js"), "utf8"), context);
  const viewport = new context.PZ.ui.viewport();
  viewport.render();
  viewport.resize();
  viewport.unload();
  assert.equal(viewport.enabled, false);
  assert.equal(rendered, 0);
  assert.equal(resized, 0);
  assert.equal(unloaded, 0);
  assert.ok(cancelled.includes(42));
  Object.assign(viewport, { widget2d: {}, widget3d: {}, renderer: {}, compositor: {}, camera: {} });
  viewport.render();
  viewport.resize();
  viewport.unload();
  assert.equal(rendered, 1);
  assert.equal(resized, 1);
  assert.equal(unloaded, 1);
});

test("render exceptions cancel the scheduled frame and report once without looping", () => {
  const cancelled = [];
  const errors = [];
  const notices = [];
  let rendered = 0;
  class Viewport {
    constructor() { Object.assign(this, { widget2d: {}, widget3d: {}, renderer: {}, compositor: {} }); }
    render() { rendered += 1; this.animFrameReq = 0; throw new Error("Plugin render failed"); }
  }
  const context = {
    PZ: { ui: { viewport: Viewport } },
    cancelAnimationFrame: (id) => cancelled.push(id),
    console: { error: (...args) => errors.push(args) },
    ZoidiumUI: { notify: (notice) => notices.push(notice) },
  };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/main-viewport.js"), "utf8"), context);
  const viewport = new context.PZ.ui.viewport();
  for (let i = 0; i < 10; i += 1) viewport.render();
  assert.equal(rendered, 1);
  assert.equal(viewport.enabled, false);
  assert.equal(viewport.animFrameReq, null);
  assert.deepEqual(cancelled, [0]);
  assert.equal(errors.length, 1);
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /Undo your last change.*save your project/);
  new context.PZ.ui.viewport().render();
  assert.equal(errors.length, 2);
  assert.equal(notices.length, 1, "one session notice across failed viewports");
});

test("a render error while the project loads is drawn again instead of stopping the preview", () => {
  const cancelled = [];
  const errors = [];
  let now = 0;
  let loading = true;
  let broken = true;
  let rendered = 0;
  class Viewport {
    constructor(editor) { Object.assign(this, { editor, enabled: true, widget2d: {}, widget3d: {}, renderer: {}, compositor: {} }); }
    render() { this.animFrameReq = 7; if (broken) throw new Error("pass is not ready"); rendered += 1; }
  }
  const project = {};
  const context = {
    PZ: {
      ui: { viewport: Viewport },
      zoidium: { projectResources: { observeEditor() {}, isLoading: (value) => value === project && loading } },
    },
    Date: { now: () => now },
    cancelAnimationFrame: (id) => cancelled.push(id),
    console: { error: (...args) => errors.push(args) },
  };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/main-viewport.js"), "utf8"), context);

  const viewport = new context.PZ.ui.viewport({ project });
  viewport.render();
  assert.equal(viewport.__zoidiumRenderDeferred, true);
  assert.equal(viewport.enabled, true);
  assert.equal(viewport.animFrameReq, 7, "the next frame stays scheduled");
  broken = false;
  viewport.render();
  assert.equal(rendered, 1);
  assert.equal(viewport.__zoidiumRenderDeferred, false);
  assert.equal(errors.length, 0);

  // A later error that has nothing to do with loading still stops the loop.
  broken = true;
  loading = false;
  viewport.render();
  assert.equal(viewport.enabled, false);
  assert.equal(errors.length, 1);

  // A load that never ends cannot keep a broken preview busy for good.
  loading = true;
  const stuck = new context.PZ.ui.viewport({ project });
  stuck.render();
  now = 29999;
  stuck.render();
  assert.equal(stuck.enabled, true);
  now = 30000;
  stuck.render();
  assert.equal(stuck.enabled, false);
  assert.equal(errors.length, 2);
  assert.deepEqual(cancelled, [7, 7]);

  // The next project gets the whole waiting time again.
  now = 90000;
  stuck.enabled = true;
  stuck.render();
  assert.equal(stuck.enabled, true);
  assert.equal(stuck.__zoidiumRenderDeferred, true);
});

test("a stopped preview draws again after an edit that removes the cause", () => {
  const errors = [], timers = [];
  let listener = null, unwatched = 0, broken = "bad effect", rendered = 0;
  class Viewport {
    constructor(editor) { Object.assign(this, { editor, enabled: true, widget2d: {}, widget3d: {}, renderer: {}, compositor: {} }); }
    render() { this.animFrameReq = 1; if (broken) throw broken; rendered += 1; }
  }
  const context = {
    PZ: { ui: { viewport: Viewport } },
    ZoidiumEditSignals: { subscribe(fn) { listener = fn; return { unwatch() { listener = null; unwatched += 1; } }; } },
    cancelAnimationFrame() {}, clearTimeout() {},
    setTimeout: fn => timers.push(fn),
    console: { error: (...args) => errors.push(args[1]) },
  };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/main-viewport.js"), "utf8"), context);
  const viewport = new context.PZ.ui.viewport({});
  const flush = () => { for (const fn of timers.splice(0)) fn(); };
  viewport.render();
  assert.equal(viewport.enabled, false);

  timers.length = 0;
  listener("pointermove");
  assert.equal(timers.length, 0, "only finished edits count");
  listener("history.finishOperation");
  listener("history.finishOperation");
  assert.equal(timers.length, 1);
  flush();
  assert.equal(viewport.enabled, true);
  viewport.render();
  assert.equal(viewport.enabled, false, "the cause is still there");
  assert.equal(errors.length, 1, "the same error is reported once");

  broken = null;
  listener("history.finishOperation");
  flush();
  viewport.render();
  assert.deepEqual([viewport.enabled, rendered, unwatched, listener], [true, 1, 1, null]);

  broken = "another error";
  viewport.render();
  assert.equal(errors.length, 2);
  viewport.unload();
  assert.equal(listener, null);
});

test("project replacement clears retired render lists and viewport unload removes its watcher", () => {
  const watchers = new Set();
  let cleared = 0;
  const editor = { onProjectChanged: {
    watch: callback => watchers.add(callback),
    unwatch: callback => watchers.delete(callback),
  } };
  class Viewport {
    constructor(editor) {
      this.editor = editor;
      this.renderer = { renderLists: { dispose: () => cleared++ } };
      this.compositor = {};
    }
    unload() {}
  }
  const context = { PZ: { ui: { viewport: Viewport } } };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/main-viewport.js"), "utf8"), context);
  const viewport = new context.PZ.ui.viewport(editor);
  for (let reload = 0; reload < 20; reload++) for (const callback of watchers) callback();
  assert.equal(cleared, 20);
  viewport.unload();
  assert.equal(watchers.size, 0);
});

test("retiring r91 scenes clears private light state without disposing the renderer", () => {
  const watchers = new Set(), states = new Map();
  const camera = { id: 7, matrixWorldInverse: {} };
  const retired = { id: 11, traverse(fn) { fn({ isLight: true, parent: this }); } };
  let disposed = 0, cleared = 0;
  const renderer = {
    compile(scene, camera) {
      const lights = [];
      scene.traverse(object => { if (object.isLight) lights.push(object); });
      states.set(scene.id + "," + camera.id, lights);
    },
    render(scene, camera) { this.compile(scene, camera); },
    dispose() { disposed++; }, renderLists: { dispose() { cleared++; } },
  };
  class Viewport { constructor(editor) { this.editor = editor; this.renderer = renderer; } }
  const context = { THREE: { REVISION: "91", Matrix4: class {} }, PZ: { ui: { viewport: Viewport } } };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/main-viewport.js"), "utf8"), context);
  const viewport = new context.PZ.ui.viewport({ onProjectChanged: { watch(fn) { watchers.add(fn); } } });
  renderer.render(retired, camera);
  assert.equal(states.get("11,7")[0].parent, retired);
  for (const fn of watchers) fn();
  assert.equal(states.get("11,7").length, 0);
  assert.equal(disposed, 0);
  assert.equal(cleared, 1);
  renderer.render(retired, camera);
  assert.equal(states.get("11,7").length, 1, "a subsequent draw rebuilds lighting");
  viewport.__zoidiumReleaseRenderState();
  assert.equal(states.get("11,7").length, 0, "clip deletion can retire the same private state");
  assert.equal(cleared, 2);
  renderer.render(retired, camera);
  assert.equal(states.get("11,7")[0].parent, retired, "a restored clip draws with its lights");
});

test("the guide of a 3D selection releases its GPU buffers when the selection changes", () => {
  const keep = { PZ: globalThis.PZ, window: globalThis.window };
  try {
    const part = () => {
      const resource = () => ({ disposed: 0, dispose() { this.disposed += 1; } });
      return { geometry: resource(), material: resource() };
    };
    class Helper {
      objectsChanged() { this.helper = this.next; return "changed"; }
    }
    globalThis.window = { addEventListener() {} };
    globalThis.PZ = { ui: { viewport: class {}, helper3d: Helper } };
    loadScript();
    const helper = new Helper(), parts = [{}, part(), part()];
    const guide = { traverse: visit => parts.forEach(visit) };
    helper.next = guide;
    assert.equal(helper.objectsChanged(), "changed");
    helper.objectsChanged();
    assert.equal(parts[1].geometry.disposed, 0, "a guide that stays keeps its buffers");
    helper.next = null;
    helper.objectsChanged();
    for (const { geometry, material } of parts.slice(1)) assert.deepEqual([geometry.disposed, material.disposed], [1, 1]);
    helper.objectsChanged();
    assert.equal(parts[1].geometry.disposed, 1);
  } finally { Object.assign(globalThis, keep); }
});

test("an object that could not load gets no 3D selection guide", () => {
  const keep = { PZ: globalThis.PZ, window: globalThis.window };
  try {
    // CM3 builds the guide of a light from its Three.js light.
    class Helper {
      objectsChanged() {
        if (this.helper) this.viewport.threeObj.remove(this.helper);
        this.helper = null;
        if (this.objects.length !== 1) return;
        this.helper = { color: this.objects[0].threeObj.color.r, traverse() { released += 1; } };
        this.viewport.threeObj.add(this.helper);
      }
    }
    globalThis.window = { addEventListener() {} };
    globalThis.PZ = { ui: { viewport: class {}, helper3d: Helper } };
    loadScript();
    let released = 0;
    const guides = new Set(), helper = new Helper();
    helper.viewport = { threeObj: { add: guide => guides.add(guide), remove: guide => guides.delete(guide) } };
    const light = { threeObj: { color: { r: 1 } } }, placeholder = { _zoidiumUnavailable: true, threeObj: {} };
    const select = (...objects) => { helper.objects = objects; helper.objectsChanged(); return guides.size; };
    assert.equal(select(placeholder), 0);
    assert.equal(select(light), 1);
    assert.equal(select(placeholder), 0, "the guide of the last selection goes away");
    assert.deepEqual([helper.helper, released], [null, 1]);
    assert.equal(select(light), 1);
    assert.equal(select(), 0);
  } finally { Object.assign(globalThis, keep); }
});

test("a layer that cannot be drawn does not stay in the compositor", () => {
  class Viewport { constructor() { this.enabled = true; } }
  function Compositor() { this.scene = { children: [], remove(child) { this.children.splice(this.children.indexOf(child), 1); } }; }
  let broken = true;
  Compositor.prototype.compositeScene = function () {
    if (broken) throw new Error("no shader");
    while (this.scene.children[0]) this.scene.remove(this.scene.children[0]);
  };
  const context = { PZ: { ui: { viewport: Viewport }, compositor: Compositor } };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/main-viewport.js"), "utf8"), context);
  const compositor = new Compositor();
  compositor.scene.children.push({}, {});
  assert.throws(() => compositor.compositeScene(), /no shader/);
  assert.equal(compositor.scene.children.length, 0);
  broken = false;
  compositor.scene.children.push({});
  compositor.compositeScene();
  assert.equal(compositor.scene.children.length, 0);
});

function contextHost() {
  const canvas = new EventTarget(), listeners = new Set(), scheduled = [], removed = [];
  const add = canvas.addEventListener.bind(canvas), remove = canvas.removeEventListener.bind(canvas);
  canvas.addEventListener = (type, run) => { listeners.add(type); add(type, run); };
  canvas.removeEventListener = (type, run) => { listeners.delete(type); remove(type, run); };
  const gl = {
    lost: false,
    isContextLost() { return this.lost; },
    createTexture() { return { lost: this.lost }; },
    deleteTexture(texture) { removed.push(texture); },
  };
  for (const kind of ["Buffer", "Framebuffer", "Renderbuffer", "Program", "Shader"]) {
    gl["create" + kind] = gl.createTexture; gl["delete" + kind] = gl.deleteTexture;
  }
  let rendered = 0;
  class Viewport {
    constructor() {
      Object.assign(this, { enabled: true, widget2d: {}, widget3d: {}, compositor: {}, _renderFn() {},
        renderer: { context: gl, domElement: canvas } });
    }
    render() { rendered += 1; }
    unload() {}
  }
  const context = { PZ: { ui: { viewport: Viewport } }, requestAnimationFrame: run => scheduled.push(run), cancelAnimationFrame() {} };
  vm.runInNewContext(fs.readFileSync(path.join(projectRoot, "plugins/core/main-viewport.js"), "utf8"), context);
  return { gl, listeners, removed, scheduled, viewport: new context.PZ.ui.viewport(),
    get rendered() { return rendered; },
    lose() { gl.lost = true; canvas.dispatchEvent(new Event("webglcontextlost")); },
    restore() { gl.lost = false; canvas.dispatchEvent(new Event("webglcontextrestored")); } };
}

test("a lost graphics context pauses drawing until it is restored", () => {
  const h = contextHost();
  h.viewport.render();
  assert.equal(h.rendered, 1);
  h.lose(); h.viewport.render();
  assert.equal(h.rendered, 1);
  assert.equal(h.viewport.enabled, true);
  assert.deepEqual(h.scheduled, [h.viewport._renderFn], "the loop waits for the restored context");
  h.restore(); h.viewport.render();
  assert.equal(h.rendered, 2);
  h.viewport.unload();
  assert.equal(h.listeners.size, 0);
});

test("a restored graphics context never deletes the objects of the lost one", () => {
  const h = contextHost(), { gl, removed } = h;
  for (const kind of ["Texture", "Buffer", "Framebuffer", "Renderbuffer", "Program", "Shader"]) {
    removed.length = 0; gl.lost = false;
    const first = gl["create" + kind](), other = gl["create" + kind]();
    if (kind === "Texture") { gl.deleteTexture(other); assert.deepEqual(removed, [other], "no change before a loss"); removed.length = 0; }
    h.lose(); const during = gl["create" + kind](); h.restore();
    const second = gl["create" + kind]();
    for (const object of [first, during, second, null]) gl["delete" + kind](object);
    assert.deepEqual(removed, [second], kind);
    h.lose(); h.restore();
    const third = gl["create" + kind]();
    gl["delete" + kind](second); gl["delete" + kind](third);
    assert.deepEqual(removed, [second, third], kind + " after another loss");
  }
});
