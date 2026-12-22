"use strict";
// Shader+ Path parameter. The row must show its empty choice after a reset
// and keep "Missing source" only for a source that really disappeared. The
// shader must receive the layer-mask or Shape+ path data through the same
// stage the renderer uses.
const test = require("node:test"),
  assert = require("node:assert/strict");
const { PZ } = require("./shape-plus-host.js");
const { createModel } = require("../plugins/shape-plus/model.js");
const { installMaskApi } = require("../plugins/shape-plus/mask-api.js");
const { installPathSampling } = require("../plugins/shader-plus/path-sample.js");
const { installControls } = require("../plugins/shader-plus/controls.js");
const { KINDS } = require("../plugins/shader-plus/kinds.js");
const { FIELD, parseReference, formatReference } = require("../plugins/shape-plus/mask-model.js");
const { document } = require("./property-groups-ui-harness");

function pathData(id) {
  return {
    id,
    kind: "path",
    mode: "add",
    feather: 0,
    opacity: 1,
    invert: 0,
    vertexIds: ["a", "b", "c", "d"],
    vertexModes: {},
    properties: {
      name: "Path " + id,
      enabled: 1,
      closed: 1,
      path: {
        animated: false,
        keyframes: [
          {
            frame: 0,
            value: [0, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 10, 10, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0],
            tween: 1,
          },
        ],
      },
    },
  };
}

function bindingHost() {
  const { Content } = createModel(PZ);
  class Texture {
    constructor(data) {
      this.image = { data };
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
    }
  }
  class Target {
    constructor() {
      this.texture = new Texture();
    }
    dispose() {
      this.texture.disposed = true;
    }
  }
  const THREE = {
    DataTexture: Texture,
    WebGLRenderTarget: Target,
    Scene: class {
      add() {}
    },
    OrthographicCamera: class {
      updateProjectionMatrix() {}
    },
    Mesh: class {
      constructor(geometry) {
        this.geometry = geometry;
      }
    },
    ShaderMaterial: class {
      constructor(options) {
        Object.assign(this, options);
      }
      dispose() {}
    },
    Vector2: class {
      constructor(x, y) {
        this.x = x;
        this.y = y;
      }
    },
    PlaneGeometry: class {
      dispose() {}
    },
  };
  PZ.zoidium = {};
  const api = installMaskApi({ PZ, THREE, Content, onDispose() {} });
  const layer = {
    properties: { resolution: { get: () => [100, 100] } },
    [FIELD]: [pathData("m1")],
  };
  const project = { addressLookup: (address) => (address[0] === 0 ? { object: layer } : null) };
  const stages = [];
  const reports = [];
  class Shader {
    propertyRemoved() {}
    unload() {}
  }
  PZ.effect = { shader: Shader };
  installPathSampling({
    PZ,
    THREE,
    patch(holder, key, wrap) {
      holder[key] = wrap(holder[key]);
    },
    pipeline: {
      register(stage) {
        stages.push(stage);
        return () => {};
      },
    },
    onDispose() {},
    editor: () => null,
    report: (effect, message) => reports.push(message),
  });
  function effectFor(reference) {
    const property = {
      definition: KINDS.path.create(),
      get: () => reference,
      properties: { name: { get: () => "GlowPath" } },
    };
    const effect = new Shader();
    effect.customProperties = [property];
    effect.parentProject = project;
    effect.pass = { uniforms: {} };
    effect.fixPropertyName = (name) => name;
    return effect;
  }
  return { api, Content, layer, project, stages, reports, effectFor };
}

test("a mask Path reference binds coverage, points, length and count", () => {
  const host = bindingHost();
  const reference = formatReference({ source: "mask", mask: "m1", clip: [0] });
  const effect = host.effectFor(reference);
  host.stages[0].beforeUpdate.call(effect, 0);
  const uniforms = effect.pass.uniforms;
  assert.ok(uniforms.GlowPathCoverage?.value, "coverage texture is bound");
  assert.ok(uniforms.GlowPathPoints?.value, "points texture is bound");
  assert.ok(uniforms.GlowPathLength.value > 0, "path length is measured");
  assert.ok(uniforms.GlowPathCount.value > 1, "path points are sampled");
  const coverage = uniforms.GlowPathCoverage.value.image.data;
  assert.ok(Array.from(coverage).some((value, index) => index % 4 === 3 && value > 0), "coverage has painted pixels");
  const points = uniforms.GlowPathPoints.value.image.data;
  assert.ok(Array.from(points).some((value) => value > 0), "points carry coordinates");
  assert.deepEqual(host.reports.filter((message) => /missing or deleted|needs the Shape/.test(message)), []);
});

test("a Shape+ path reference binds the same inputs", () => {
  const host = bindingHost();
  const item = new host.Content("path", pathData("p1"));
  item.load(pathData("p1"));
  host.layer.contents = [item];
  const reference = formatReference({ source: "shape", path: "p1", clip: [0] });
  const effect = host.effectFor(reference);
  host.stages[0].beforeUpdate.call(effect, 0);
  const uniforms = effect.pass.uniforms;
  assert.ok(uniforms.GlowPathCoverage?.value);
  assert.ok(uniforms.GlowPathCount.value > 1);
  assert.ok(uniforms.GlowPathLength.value > 0);
  assert.deepEqual(host.reports.filter((message) => /missing or deleted|needs the Shape/.test(message)), []);
});

test("a deleted source still reports the missing Path input", () => {
  const host = bindingHost();
  const reference = formatReference({ source: "mask", mask: "gone", clip: [0] });
  const effect = host.effectFor(reference);
  host.stages[0].beforeUpdate.call(effect, 0);
  assert.equal(effect.pass.uniforms.GlowPathCount.value, 0);
  assert.match(host.reports.join("\n"), /missing or deleted/);
});

function controlHost() {
  const controls = new Map(),
    doc = document();
  const sources = [
    { kind: "mask", track: 0, clip: [0, 0], layer: "Layer", masks: [{ id: "m1", name: "Mask 1" }] },
  ];
  const api = { listSources: () => sources, parseReference, formatReference };
  const PZ = {
    property: { type: { NUMBER: 0, TEXT: 7, VECTOR4: 3 } },
    ui: { controls: {} },
    zoidium: { layerMask: api },
  };
  const project = { addressLookup: () => property };
  const editor = { project, playback: { currentFrame: 0 } };
  installControls({
    PZ,
    doc,
    register: (id, type, create) => controls.set(id, create),
    editor: () => editor,
  });
  let value = formatReference({ source: "mask", mask: "m1", clip: [0, 0] });
  const property = {
    definition: KINDS.path.create(),
    frameOffset: 0,
    get: () => value,
    set: (next) => {
      value = next;
    },
    getAddress: () => [0],
    properties: { name: { get: () => "GlowPath" } },
  };
  // The row reads the browser globals CM3 provides.
  const previous = { document: globalThis.document, window: globalThis.window };
  globalThis.document = doc;
  globalThis.window = { PZ };
  const box = controls.get("shader-plus/path")(property);
  const status = box.children[2];
  return {
    status,
    restore() {
      globalThis.document = previous.document;
      globalThis.window = previous.window;
    },
    set: (next) => {
      value = next;
      box.pz_update();
    },
  };
}

test("the Path row shows its empty choice after a reset", () => {
  const host = controlHost();
  try {
    assert.match(host.status.textContent, /^✓ Layer \/ Mask 1$/);
    host.set(KINDS.path.create().value);
    assert.equal(KINDS.path.create().value, "null");
    assert.equal(host.status.textContent, "Choose a source");
  } finally {
    host.restore();
  }
});

test("the Path row keeps reporting a source that really disappeared", () => {
  const host = controlHost();
  try {
    host.set(formatReference({ source: "shape", path: "p1", clip: [0, 0] }));
    assert.equal(host.status.textContent, "Missing source");
  } finally {
    host.restore();
  }
});

test("updating a Path reuses the points DataTexture instead of reallocating per frame", () => {
  const host = bindingHost();
  const reference = formatReference({ source: "mask", mask: "m1", clip: [0] });
  const effect = host.effectFor(reference);
  host.stages[0].beforeUpdate.call(effect, 0);
  const firstPoints = effect.pass.uniforms.GlowPathPoints.value;
  let disposed = 0;
  firstPoints.dispose = () => { disposed += 1; };
  firstPoints.needsUpdate = false;
  // Mutate mask geometry so the path signature changes on the next frame.
  host.layer[FIELD][0].properties.path.keyframes[0].value[0] += 2;
  host.stages[0].beforeUpdate.call(effect, 1);
  assert.equal(effect.pass.uniforms.GlowPathPoints.value, firstPoints, "points DataTexture is reused in place");
  assert.equal(disposed, 0, "points DataTexture is not disposed on update");
  assert.equal(firstPoints.needsUpdate, true, "reused points texture uploads new samples");
});
