"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const file = require.resolve("../plugins/core/shadow-sampler-fallback.js");
const { install, message } = require(file);

const vertex = "#define VERTEX\n#define USE_SHADOWMAP\n#define SHADOWMAP_TYPE_PCF\nvoid main(){}";
const fragment = maps => `#define USE_SHADOWMAP\nuniform sampler2D directionalShadowMap[ ${maps} ];\nuniform sampler2D pointShadowMap[ 2 ];\nuniform sampler2D map;\nvoid main(){}`;

// Links only while no shader asks for shadow maps, unless limit allows them.
function fakeGl({ fits = false, compiles = true, alwaysFails = false } = {}) {
  const log = [];
  return {
    log, LINK_STATUS: 1, COMPILE_STATUS: 2,
    linkProgram(program) {
      log.push("link");
      program.linked = !alwaysFails && (fits || program.shaders.every(s => !s.source.includes("#define USE_SHADOWMAP")));
    },
    getProgramParameter: program => program.linked,
    getAttachedShaders: program => program.shaders,
    getShaderSource: shader => shader.source,
    getShaderParameter: () => compiles,
    shaderSource(shader, source) { shader.source = source; },
    compileShader() { log.push("compile"); },
  };
}
const program = (maps = 12) => ({ shaders: [{ source: vertex }, { source: fragment(maps) }] });

test("a program over the sampler limit links again without received shadows", () => {
  const gl = fakeGl(), seen = [], p = program();
  assert.equal(install(gl, lights => seen.push(lights)), true);
  gl.linkProgram(p);
  assert.equal(p.linked, true);
  assert.deepEqual(seen, [14], "counts every light with a shadow slot");
  assert.equal(p.shaders[1].source.split("\n").length, fragment(12).split("\n").length, "line numbers stay");
  assert.match(p.shaders[0].source, /SHADOWMAP_TYPE_PCF/, "only the shadow switch is removed");
  assert.match(message(14), /14 lights/);
});

test("a program that fits is linked once and never edited", () => {
  const gl = fakeGl({ fits: true }), p = program();
  install(gl, () => assert.fail("no fallback"));
  gl.linkProgram(p);
  assert.deepEqual(gl.log, ["link"]);
  assert.equal(p.shaders[0].source, vertex);
});

test("a shader that does not compile keeps its own error", () => {
  const gl = fakeGl({ compiles: false }), p = program();
  install(gl, () => assert.fail("no fallback"));
  gl.linkProgram(p);
  assert.deepEqual(gl.log, ["link"]);
  assert.equal(p.shaders[0].source, vertex);
});

test("a program without shadow maps, or one that still fails, is restored", () => {
  const plain = fakeGl({ alwaysFails: true });
  install(plain, () => assert.fail("no fallback"));
  plain.linkProgram({ shaders: [{ source: "void main(){}" }, { source: "void main(){}" }] });
  assert.deepEqual(plain.log, ["link"]);

  const gl = fakeGl({ alwaysFails: true }), p = program();
  install(gl, () => assert.fail("no fallback"));
  gl.linkProgram(p);
  assert.equal(p.linked, false);
  assert.equal(p.shaders[0].source, vertex);
  assert.equal(p.shaders[1].source, fragment(12));
});

test("every r91 renderer gets the fallback and one notice per project", () => {
  const notices = [], timers = [];
  function Native(parameters) { this.parameters = parameters; this.context = fakeGl(); }
  Native.prototype = { isRenderer: true };
  const context = vm.createContext({
    THREE: { REVISION: "91", WebGLRenderer: Native }, CM: { project: {} }, console: { warn() {} },
    setTimeout: fn => timers.push(fn), ZoidiumUI: { notify: value => notices.push(value) },
  });
  vm.runInContext(fs.readFileSync(file, "utf8"), context);
  const { THREE } = context;
  const preview = new THREE.WebGLRenderer({ alpha: false }), exporter = new THREE.WebGLRenderer();
  assert.equal(preview instanceof Native, true);
  assert.equal(preview.isRenderer, true);
  assert.deepEqual(preview.parameters, { alpha: false });
  preview.context.linkProgram(program()); exporter.context.linkProgram(program());
  assert.equal(notices.length, 0, "the notice waits for the frame to end");
  timers.forEach(fn => fn());
  assert.equal(notices.length, 1);
  const wrapped = THREE.WebGLRenderer;
  vm.runInContext(fs.readFileSync(file, "utf8"), context);
  assert.equal(THREE.WebGLRenderer, wrapped, "installs once");
});
