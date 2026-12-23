"use strict";

// Determinism of the Trapcode Particular CPU simulation: the particle state
// at a project frame is a pure function of (properties, seed, frame). Forward,
// sparse, direct and reverse evaluation, a warm or cold row cache, and parent
// emission must all produce identical particles.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const projectRoot = path.resolve(__dirname, "..");
const suiteDir = path.join(projectRoot, "plugins/trapcode-suite");
const { expandSuiteFiles } = require("./trapcode-env");
const { sample } = require("./helpers/full-tests.js");
const FPS = 30;

function interpolate(keys, frame) {
  if (frame <= keys[0][0]) return keys[0][1];
  const last = keys[keys.length - 1];
  if (frame >= last[0]) return last[1];
  for (let i = 1; i < keys.length; i++) {
    if (frame <= keys[i][0]) {
      const [f0, v0] = keys[i - 1];
      const [f1, v1] = keys[i];
      const k = (frame - f0) / (f1 - f0);
      return Array.isArray(v0) ? v0.map((x, j) => x + (v1[j] - x) * k) : v0 + (v1 - v0) * k;
    }
  }
  return last[1];
}

// Minimal stand-in for CM3 properties: static value or linear keyframes.
class StubProperty {
  constructor(definition) {
    this.definition = definition;
    const value = definition.group && definition.objects
      ? definition.objects.map((child) => child.value)
      : definition.value;
    this.value = Array.isArray(value) ? value.slice() : value;
    this.keys = null;
  }
  get animated() {
    return !!this.keys;
  }
  get(frame) {
    return this.keys ? interpolate(this.keys, frame) : this.value;
  }
  set(value) {
    this.value = Array.isArray(value) ? value.slice() : value;
    this.keys = null;
  }
  animate(keys) {
    this.keys = keys.map((key) => [key[0], key[1]]);
  }
  toJSON() {
    return this.keys ? { animated: true, keyframes: this.keys } : this.value;
  }
}

function loadSystemModule() {
  const PZ = {};
  const THREE = {};
  for (const file of expandSuiteFiles(["trapcode-common.js"])) {
    new Function("PZ", "THREE", fs.readFileSync(path.join(suiteDir, file), "utf8"))(PZ, THREE);
  }

  class StubObject {
    constructor() {
      this.onParentChanged = { watch() {} };
      this.parent = null;
      this.children = [];
    }
    getParentOfType(type) {
      let node = this.parent;
      while (node) {
        if (node instanceof type) return node;
        node = node.parent;
      }
      return null;
    }
    tryGetParentOfType(type) {
      return this.getParentOfType(type);
    }
  }
  PZ.object = StubObject;
  PZ.object3d = class extends StubObject {
    properties = { addAll(list) { Object.assign(this, list); } };
  };
  PZ.objectList = class extends Array {
    constructor() {
      super();
    }
  };
  PZ.property = {
    type: {
      NUMBER: 0, VECTOR2: 1, VECTOR3: 2, VECTOR4: 3, COLOR: 4, GRADIENT: 5, CURVE: 10,
      OPTION: 6, TEXT: 7, ASSET: 8, LIST: 9, SHADER: 11,
    },
    create: (definition) => new StubProperty(definition),
  };
  PZ.propertyList = class {
    constructor(definitions, parent) {
      Object.defineProperty(this, "parent", { value: parent || null, writable: true });
      if (!definitions) return;
      for (const key of Object.keys(definitions)) {
        const def = definitions[key];
        this[key] = def instanceof StubProperty || def instanceof PZ.propertyList
          ? def
          : PZ.property.create(def);
      }
    }
    toJSON() {
      const out = {};
      for (const key of Object.keys(this)) out[key] = this[key];
      return out;
    }
  };
  PZ.asset = { type: { IMAGE: 0, AV: 3 } };

  class Vec {
    constructor(...values) {
      this.values = values;
    }
    set(...values) {
      this.values = values;
      return this;
    }
  }
  class Attribute {
    constructor(array, itemSize) {
      this.array = array;
      this.itemSize = itemSize;
      this.needsUpdate = false;
    }
  }
  class Geometry {
    constructor() {
      this.attributes = {};
    }
    addAttribute(name, attribute) {
      this.attributes[name] = attribute;
    }
    dispose() {}
  }
  class Mesh {
    constructor(geometry, material) {
      this.geometry = geometry;
      this.material = material;
      const pose = () => ({ set(x, y, z) { Object.assign(this, { x, y, z }); } });
      this.position = pose();
      this.scale = pose();
      this.rotation = pose();
    }
  }
  class Material {
    constructor(params) {
      Object.assign(this, params || {});
      this.defines = (params && params.defines) || {};
    }
    dispose() {}
  }
  THREE.Object3D = class extends Mesh {};
  THREE.Points = Mesh;
  THREE.BufferGeometry = Geometry;
  THREE.BufferAttribute = Attribute;
  THREE.Material = Material;
  THREE.ShaderMaterial = Material;
  THREE.Vector2 = Vec;
  THREE.Vector3 = Vec;
  THREE.Vector4 = Vec;
  THREE.DataTexture = class {
    constructor(data, width, height) {
      this.image = { data: data, width: width, height: height };
    }
    dispose() {}
  };
  THREE.NormalBlending = 1;
  THREE.AdditiveBlending = 2;
  THREE.LinearFilter = 1;
  THREE.RGBAFormat = 1;

  for (const file of expandSuiteFiles(["particular.js"])) {
    new Function("PZ", "THREE", fs.readFileSync(path.join(suiteDir, file), "utf8"))(PZ, THREE);
  }
  return PZ;
}

function makeSystem(PZ, configure) {
  const system = new PZ.object3d.particular.system();
  system.sceneRate = () => FPS;
  if (configure) configure(system.properties);
  return system;
}

// A continuous emitter with animated rate, gravity, drag, bounce and turbulence.
function busySystem(PZ) {
  return makeSystem(PZ, (p) => {
    p.emitter.particlesPerSec.animate([[0, 120], [90, 240]]);
    p.emitter.randomSeed.set(4242);
    p.emitter.velocity.set(150);
    p.emitter.velocityRandom.set(30);
    p.emitter.directionSpread.set(40);
    p.emitter.direction.set([0, -1, 0]);
    p.emitter.emitterSize.set(40);
    p.emitter.emitterType.set(1);
    p.particle.life.set(1.5);
    p.particle.lifeRandom.set(40);
    p.physics.gravity.set(200);
    p.physics.drag.set(0.5);
    p.physics.bounceEnabled.set(1);
    p.physics.bounceStrength.set(60);
    p.environment.turbulenceEnabled.set(1);
    p.environment.turbulenceAffectPosition.set(60);
    p.environment.windX.set(20);
  });
}

function snapshot(state) {
  return {
    count: state.count,
    positions: Array.from(state.positions),
    velocities: Array.from(state.velocities),
    phases: Array.from(state.phases),
    pids: Array.from(state.pids),
  };
}

test("continuous particles are identical under forward, sparse, direct and reverse evaluation", () => {
  const PZ = loadSystemModule();
  const forward = busySystem(PZ);
  const frames = [];
  for (let f = 0; f <= 90; f++) frames.push(f);
  const forwardStates = new Map(frames.map((f) => [f, snapshot(forward.simulateFrame(f))]));

  const sparseSystem = busySystem(PZ);
  for (const f of [0, 7, 30, 61, 90]) {
    assert.deepStrictEqual(snapshot(sparseSystem.simulateFrame(f)), forwardStates.get(f), `sparse frame ${f}`);
  }

  for (const f of [45, 90]) {
    const direct = busySystem(PZ);
    assert.deepStrictEqual(snapshot(direct.simulateFrame(f)), forwardStates.get(f), `direct frame ${f}`);
  }

  const reverse = busySystem(PZ);
  for (let f = 90; f >= 0; f--) {
    assert.deepStrictEqual(snapshot(reverse.simulateFrame(f)), forwardStates.get(f), `reverse frame ${f}`);
  }

  const repeated = busySystem(PZ);
  for (const f of [30, 30, 30]) {
    assert.deepStrictEqual(snapshot(repeated.simulateFrame(f)), forwardStates.get(30), `repeat frame ${f}`);
  }
});

test("row cache on and off give identical output", () => {
  const PZ = loadSystemModule();
  const cached = busySystem(PZ);
  const cold = busySystem(PZ);
  for (const f of [0, 12, 40, 75, 120]) {
    const warm = snapshot(cached.simulateFrame(f));
    cold._simTables = null;
    assert.deepStrictEqual(snapshot(cold.simulateFrame(f)), warm, `frame ${f}`);
  }
});

test("checkpoint reuse matches cold integration at sub-step and checkpoint boundaries", () => {
  const PZ = loadSystemModule();
  const warm = busySystem(PZ);
  // Quarter-frame steps at 30 fps are 1/120 s, which straddles the 1/60 s sub-step grid.
  const times = [];
  for (let f = 0; f <= 120; f += 0.25) times.push(f);
  // The warm system takes every step. A cold run per step is slow, so compare
  // each 13th step, which meets every quarter, and one run of adjacent steps.
  // Particles are born all the time, so each frame holds every checkpoint age.
  const compared = new Set(sample(times, (f, step) => step % 13 === 0 || (f >= 60 && f <= 62)));
  for (const f of times) {
    const hot = snapshot(warm.simulateFrame(f));
    if (!compared.has(f)) continue;
    const cold = busySystem(PZ);
    assert.deepStrictEqual(snapshot(cold.simulateFrame(f)), hot, `frame ${f}`);
  }
});

test("a property change invalidates the cache and changes the state deterministically", () => {
  const PZ = loadSystemModule();
  const system = busySystem(PZ);
  const before = snapshot(system.simulateFrame(60));
  system.properties.physics.gravity.set(-300);
  const after = snapshot(system.simulateFrame(60));
  assert.notDeepStrictEqual(after.positions, before.positions);
  const fresh = busySystem(PZ);
  fresh.properties.physics.gravity.set(-300);
  assert.deepStrictEqual(snapshot(fresh.simulateFrame(60)), after);
});

test("continuous emitter reaches steady state at time zero from the pre-roll", () => {
  const PZ = loadSystemModule();
  const system = makeSystem(PZ, (p) => {
    p.emitter.particlesPerSec.set(100);
    p.particle.life.set(2);
    p.particle.lifeRandom.set(0);
  });
  const count = system.simulateFrame(0).count;
  assert.ok(count >= 190 && count <= 210, `expected about 200 live particles, got ${count}`);
});

test("animated emission rate integrates on the grid: no births while the rate is zero", () => {
  const PZ = loadSystemModule();
  const system = makeSystem(PZ, (p) => {
    p.emitter.particlesPerSec.animate([[0, 0], [30, 0], [30.5, 200]]);
    p.particle.life.set(1);
    p.particle.lifeRandom.set(0);
  });
  assert.equal(system.simulateFrame(15).count, 0, "no emission before the rate turns on");
  assert.ok(system.simulateFrame(60).count > 0, "particles after the rate turns on");
  assert.equal(system.simulateFrame(60).count, system.simulateFrame(60).count);
});

test("explode and burst emit deterministic groups", () => {
  const PZ = loadSystemModule();
  const explode = makeSystem(PZ, (p) => {
    p.emitter.emitterBehavior.set(1);
    p.emitter.burstCount.set(50);
    p.emitter.randomSeed.set(77);
    p.particle.life.set(1);
    p.particle.lifeRandom.set(0);
  });
  assert.equal(explode.simulateFrame(0).count, 50);
  assert.equal(explode.simulateFrame(45).count, 0, "explode particles die after life");
  assert.deepStrictEqual(snapshot(explode.simulateFrame(10)), snapshot(explode.simulateFrame(10)));

  const burst = makeSystem(PZ, (p) => {
    p.emitter.emitterBehavior.set(2);
    p.emitter.burstCount.set(30);
    p.emitter.burstInterval.set(1);
    p.emitter.randomSeed.set(9);
    p.particle.life.set(0.5);
    p.particle.lifeRandom.set(0);
  });
  const fromBurst = snapshot(burst.simulateFrame(45));
  const freshBurst = makeSystem(PZ, (p) => {
    p.emitter.emitterBehavior.set(2);
    p.emitter.burstCount.set(30);
    p.emitter.burstInterval.set(1);
    p.emitter.randomSeed.set(9);
    p.particle.life.set(0.5);
    p.particle.lifeRandom.set(0);
  });
  assert.deepStrictEqual(snapshot(freshBurst.simulateFrame(45)), fromBurst);
  assert.ok(fromBurst.count > 0, "a burst is alive shortly after its start");
});

test("parent emission depends only on the parent state at the child birth", () => {
  const PZ = loadSystemModule();
  const container = new PZ.object3d.particular();
  const parent = new PZ.object3d.particular.system();
  const child = new PZ.object3d.particular.system();
  parent.parent = container;
  child.parent = container;
  container.systems.push(parent, child);
  for (const system of [parent, child]) system.sceneRate = () => FPS;
  parent.properties.emitter.particlesPerSec.set(60);
  parent.properties.particle.life.set(1.2);
  parent.properties.particle.lifeRandom.set(0);
  parent.properties.emitter.randomSeed.set(11);
  child.properties.emitter.emitFromParent.set(1);
  child.properties.emitter.parentSystemIndex.set(0);
  child.properties.emitter.particlesPerSec.set(40);
  child.properties.emitter.inheritVelocity.set(50);
  child.properties.particle.life.set(0.8);
  child.properties.emitter.randomSeed.set(12);

  const frames = [10, 20, 33, 45, 60];
  const expected = new Map(frames.map((f) => [f, snapshot(child.simulateFrame(f))]));
  assert.ok(expected.get(45).count > 0, "children spawn from live parents");

  const replay = new PZ.object3d.particular();
  const parentB = new PZ.object3d.particular.system();
  const childB = new PZ.object3d.particular.system();
  parentB.parent = replay;
  childB.parent = replay;
  replay.systems.push(parentB, childB);
  for (const system of [parentB, childB]) system.sceneRate = () => FPS;
  parentB.properties.emitter.particlesPerSec.set(60);
  parentB.properties.particle.life.set(1.2);
  parentB.properties.particle.lifeRandom.set(0);
  parentB.properties.emitter.randomSeed.set(11);
  childB.properties.emitter.emitFromParent.set(1);
  childB.properties.emitter.parentSystemIndex.set(0);
  childB.properties.emitter.particlesPerSec.set(40);
  childB.properties.emitter.inheritVelocity.set(50);
  childB.properties.particle.life.set(0.8);
  childB.properties.emitter.randomSeed.set(12);
  for (const f of [60, 45, 33, 20, 10]) {
    assert.deepStrictEqual(snapshot(childB.simulateFrame(f)), expected.get(f), `parent-emission frame ${f}`);
  }
  parentB._simTables = childB._simTables = null;
  PZ.trapcode.particularSim.SIM.CHECKPOINT_PARTICLES = 0;
  for (const f of [33, 60, 10, 45, 20]) {
    assert.deepStrictEqual(snapshot(childB.simulateFrame(f)), expected.get(f), `full parent replay ${f}`);
  }
});

// Aux streaks: every live parent emits, so children trail along each parent's
// path instead of all spawning from the newest parent at the emitter.
function streakPair(PZ, parentBehavior) {
  const container = new PZ.object3d.particular();
  const parent = new PZ.object3d.particular.system();
  const child = new PZ.object3d.particular.system();
  parent.parent = container;
  child.parent = container;
  container.systems.push(parent, child);
  for (const system of [parent, child]) system.sceneRate = () => FPS;
  const p = parent.properties;
  p.emitter.direction.set([1, 0, 0]);
  p.emitter.velocity.set(300);
  p.emitter.velocityRandom.set(0);
  p.emitter.directionSpread.set(0);
  p.emitter.randomSeed.set(3);
  p.particle.life.set(2);
  p.particle.lifeRandom.set(0);
  if (parentBehavior === 2) {
    p.emitter.emitterBehavior.set(2);
    p.emitter.particlesPerSec.set(0);
    p.emitter.burstCount.set(4);
    p.emitter.burstInterval.set(1);
  } else {
    p.emitter.particlesPerSec.set(4);
  }
  const c = child.properties;
  c.emitter.emitFromParent.set(1);
  c.emitter.parentSystemIndex.set(0);
  c.emitter.particlesPerSec.set(30);
  c.emitter.velocity.set(0);
  c.emitter.velocityRandom.set(0);
  c.emitter.directionSpread.set(0);
  c.emitter.inheritVelocity.set(0);
  c.particle.life.set(1);
  c.particle.lifeRandom.set(0);
  return { parent, child };
}

for (const [label, behavior] of [["continuous", 0], ["burst", 2]]) {
  test(`${label} parents each leave a trail of children`, () => {
    const PZ = loadSystemModule();
    const { parent, child } = streakPair(PZ, behavior);
    const frame = 45;
    const parents = parent.simulateFrame(frame);
    const children = child.simulateFrame(frame);
    assert.ok(parents.count >= 3, "several parents are alive");
    assert.ok(children.count > 20, "children are alive");
    // Children carry no velocity of their own, so each sits where its parent
    // was at its birth: on the x axis, between the emitter and a live parent.
    const xs = [];
    for (let i = 0; i < children.count; i++) {
      assert.ok(Math.abs(children.positions[i * 3 + 1]) < 1e-6);
      xs.push(children.positions[i * 3]);
    }
    let farthestParent = 0;
    for (let i = 0; i < parents.count; i++) farthestParent = Math.max(farthestParent, parents.positions[i * 3]);
    const far = xs.filter((x) => x > farthestParent * 0.5).length;
    assert.ok(far > children.count * 0.25, `children spread along the parent paths (${far}/${children.count})`);
    assert.ok(Math.max(...xs) > farthestParent * 0.75, "the oldest parent has children near it");
  });
}

test("per-evaluation limits bound far seeks and keep the output finite", () => {
  const PZ = loadSystemModule();
  const system = makeSystem(PZ, (p) => {
    p.emitter.particlesPerSec.set(50);
    p.particle.life.set(10000);
    p.particle.lifeRandom.set(0);
  });
  const far = system.simulateFrame(1e7);
  assert.ok(far.count <= PZ.object3d.particular.system.simulation.SIM.MAX_ALIVE);
  for (let i = 0; i < far.positions.length; i++) assert.ok(Number.isFinite(far.positions[i]));
  assert.equal(system.simulateFrame(-40).count, system.simulateFrame(0).count, "negative frames clamp to zero");
});

test("update() writes CPU particles and GPU uniforms through the render path", () => {
  const PZ = loadSystemModule();
  const system = busySystem(PZ);
  system.update(45);
  const expected = system.simulateFrame(45);
  const attrs = system.threeObj.geometry.attributes;
  const alive = Array.from(attrs.life.array).filter((v) => v >= 0).length;
  assert.equal(alive, expected.count);
  assert.equal(system.material.defines.USE_CPU, 1);
  assert.deepStrictEqual(Array.from(attrs.position.array.slice(0, expected.count * 3)), Array.from(expected.positions));

  const gpu = makeSystem(PZ, (p) => {
    p.emitter.particlesPerSec.set(50);
  });
  gpu.update(10);
  assert.equal(gpu.material.defines.USE_CPU, undefined);
  assert.equal(gpu.material.uniforms.audioLevel.value, 1, "reactors off keep the neutral level");
});

test("lighting defaults to off and toggles the shader define", () => {
  const PZ = loadSystemModule();
  const gpu = makeSystem(PZ, (p) => {
    p.emitter.particlesPerSec.set(50);
  });
  gpu.update(10);
  assert.equal(gpu.material.defines.USE_SHADING, undefined, "lighting off leaves the legacy path");
  assert.ok(gpu.material.uniforms.uShadeLightCount, "light uniforms are present");
  gpu.properties.lighting.enabled.set(1);
  gpu.update(10);
  assert.equal(gpu.material.defines.USE_SHADING, 1);
  assert.equal(gpu.material.uniforms.uShadeAmbient.value, 0.2);
  // Same frame renders identically after a reshuffle.
  const first = Array.from(gpu.threeObj.geometry.attributes.pid.array);
  for (const frame of [4, 10, 2]) gpu.update(frame);
  gpu.update(10);
  assert.deepEqual(Array.from(gpu.threeObj.geometry.attributes.pid.array), first);
});

test("a decoded audio source redraws the frame without waiting for export", async () => {
  const PZ = loadSystemModule();
  const T = PZ.trapcode;
  const system = makeSystem(PZ, (p) => {
    p.emitter.particlesPerSec.set(50);
    p.audio.reactor1Enabled.set(1);
    p.audio.reactor1Target.set(0);
    p.audio.reactor1Strength.set(200);
  });
  const source = "preview-clip.wav";
  system.properties.audio.audioLayer.value = source;
  let resolveLoad;
  const gate = new Promise((resolve) => {
    resolveLoad = resolve;
  });
  T.audioAnalysis.load = () => gate.then(() => true);
  let decodedLevel = null;
  T.audioAnalysis.levelAt = () => decodedLevel;
  system.sceneRate = () => 30;
  system.update(10);
  assert.equal(system.material.uniforms.audioLevel.value, 1, "neutral while undecoded");
  decodedLevel = 0.9;
  resolveLoad();
  await gate;
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(
    system.material.uniforms.audioLevel.value > 1,
    "redraw after decode reacts, got " + system.material.uniforms.audioLevel.value
  );
});

test("rolling checkpoints match full replay through eviction, arbitrary seeks and emission modes", () => {
  const PZ = loadSystemModule();
  const sim = PZ.trapcode.particularSim.SIM;
  const limit = sim.CHECKPOINT_PARTICLES;
  // Force eviction with a small cache. Zero retention is the full birth-to-time replay.
  for (const behavior of [0, 1, 2]) {
    const configure = p => {
      p.emitter.emitterBehavior.set(behavior);
      p.emitter.burstCount.set(80);
      p.emitter.burstInterval.set(0.7);
      p.physics.meanderEnabled.set(1);
      p.physics.fluidEnabled.set(1);
      p.physics.fluidSwirlEnabled.set(1);
      p.displace.twist.set(13);
    };
    const warm = busySystem(PZ), replay = busySystem(PZ);
    configure(warm.properties); configure(replay.properties);
    for (const f of [0, 80, 20.25, 120, 60, 0, 120, 79.75, 10, 10, 110]) {
      sim.CHECKPOINT_PARTICLES = 100;
      const actual = snapshot(warm.simulateFrame(f));
      const table = warm.simTable(0);
      assert.ok(table.checkpoints.size <= 100);
      for (const store of table.checkpoints.values()) assert.ok(store.length <= 8);
      sim.CHECKPOINT_PARTICLES = 0;
      assert.deepStrictEqual(actual, snapshot(replay.simulateFrame(f)), `behavior ${behavior}, frame ${f}`);
    }
  }
  sim.CHECKPOINT_PARTICLES = limit;
});

test("every numeric/vector property edit invalidates checkpoints and matches full replay", () => {
  const PZ = loadSystemModule();
  const warm = busySystem(PZ);
  let edits = 0;
  for (const [category, props] of Object.entries(warm.properties)) {
    for (const [key, prop] of Object.entries(props)) {
      if (!prop || typeof prop.get !== "function") continue;
      const value = prop.get(0);
      if (typeof value !== "number" && !(Array.isArray(value) && value.length === 3 && value.every(v => typeof v === "number"))) continue;
      const table = warm.simTable(0);
      warm.simulateFrame(90);
      const changed = Array.isArray(value) ? value.map(v => v + 0.125) : value + 1;
      prop.set(changed);
      assert.notEqual(warm.simTable(0), table, `${category}.${key}`);
      const replay = busySystem(PZ);
      // Use the same cumulative edits in the reference, including animated properties.
      for (const [c, group] of Object.entries(warm.properties)) {
        for (const [k, source] of Object.entries(group)) {
          if (!source || typeof source.get !== "function") continue;
          if (source.keys) replay.properties[c][k].animate(source.keys);
          else replay.properties[c][k].set(source.value);
        }
      }
      PZ.trapcode.particularSim.SIM.CHECKPOINT_PARTICLES = 0;
      const expected = snapshot(replay.simulateFrame(37.25));
      PZ.trapcode.particularSim.SIM.CHECKPOINT_PARTICLES = 40000;
      assert.deepStrictEqual(snapshot(warm.simulateFrame(37.25)), expected, `${category}.${key}`);
      edits++;
    }
  }
  assert.ok(edits > 100, `covered ${edits} controls`);
});

test("fps, grid step, density multiplier and parent edits invalidate checkpoint tables", () => {
  const PZ = loadSystemModule();
  const system = busySystem(PZ), parent = busySystem(PZ);
  Object.defineProperty(system, "parentSystem", { value: parent });
  let table = system.simTable(0);
  for (const change of [
    () => { system.sceneRate = () => 24; },
    () => { system.secondaryCountMultiplier = () => 2; },
    () => { PZ.trapcode.particularSim.SIM.STEP = 1 / 50; },
    () => { parent.properties.emitter.randomSeed.set(987); },
    () => { parent.secondaryCountMultiplier = () => 2; },
  ]) {
    change();
    const next = system.simTable(0);
    assert.notEqual(next, table);
    table = next;
  }
});
