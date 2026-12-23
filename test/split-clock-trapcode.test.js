"use strict";
// The second part of a split clip must show the particles of the whole clip.
// It starts at frame CUT of that clip, and its keyframes moved with the cut.
const test = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { loadSuite } = require("./trapcode-env");
const CUT = 40, FRAMES = [CUT, CUT + 1, CUT + 25];

function particular(...files) {
  const { PZ, THREE } = loadSuite(["trapcode-common.js", "particular.js", ...files]);
  Object.assign(THREE, { CustomBlending: 5, Material: class { dispose() {} } });
  THREE.DataTexture.prototype.dispose = () => {};
  PZ.property.prototype.toJSON = function () { return this.get(); };
  return PZ;
}
function ramp(property, offset, from, to) {
  property.animated = true;
  property.get = frame => from + (to - from) * ((frame || 0) + offset) / 100;
}
function cut(object) {
  assert.equal(object.zoidiumClipClock, true);
  Object.defineProperty(object.properties, "zoidiumClockOffset", { configurable: true, writable: true, value: CUT });
}
function compare(make, state) {
  const whole = make(0), part = make(CUT);
  for (const object of part.clocked) cut(object);
  const before = state(whole, 1);
  for (const frame of FRAMES) {
    const expected = state(whole, frame);
    assert.notDeepEqual(expected, before, "the state moves with time");
    assert.ok(isDeepStrictEqual(state(part, frame - CUT), expected), `frame ${frame}`);
  }
}
const round = values => Array.from(values, v => Math.round(v * 1e4) / 1e4);

test("Form keeps its noise, fluid and rotation time after a cut", () => {
  compare(() => {
    const { PZ } = loadSuite(["trapcode-common.js", "form.js"]);
    const root = new PZ.object3d.form(); root.load(null);
    const instance = root.forms[0], p = instance.properties;
    instance.sceneRate = () => 24;
    p.fractal.displace.set(80); p.fractal.flowX.set(30); p.fractal.flowEvolution.set(40);
    p.fluid.fluidMotion.set(1); p.fluid.buoyancy.set(20); p.fluid.vortexStrength.set(50);
    p.particle.degreesPerSecZ.set(90);
    return { instance, clocked: [instance] };
  }, ({ instance }, frame) => {
    instance.update(frame);
    return [instance.material.uniforms.rotationTime.value, ...round(instance.outPositions)];
  });
});

test("Plexus keeps its noise and sound wave after a cut", () => {
  compare(() => {
    const { PZ } = loadSuite(["trapcode-common.js", "plexus.js"]);
    const root = new PZ.object3d.plexus(); root.load(null);
    const effectors = [0, 6].map(subType => {
      const effector = new PZ.object3d.plexus.object();
      root.objects.push(effector);
      effector.load({ objectKind: 1, subType, properties: {} });
      effector.properties.effector.effectorType.set(subType);
      effector.properties.effector.noiseAmount.set(100);
      return effector;
    });
    return { PZ, effectors, clocked: effectors };
  }, ({ PZ, effectors }, frame) => {
    PZ.trapcode.setTime(frame);
    const positions = Float32Array.from({ length: 30 }, (_, i) => i * 13);
    for (const effector of effectors) effector.applyTo(positions, new Float32Array(30), 10);
    return round(positions);
  });
});

test("Particular keeps its particles after a cut, also with moved keyframes", () => {
  for (const physics of [0, 1]) compare(offset => {
    const PZ = particular();
    const root = new PZ.object3d.particular(); root.load({ spinMode: 1 });
    const system = root.systems[0], p = system.properties;
    system.sceneRate = () => 30;
    p.emitter.particlesPerSec.set(20);
    p.physics.enabled.set(physics);
    ramp(p.emitter.velocity, offset, 50, 400);
    return { system, clocked: [system] };
  }, ({ system }, frame) => {
    const state = system.simulateFrame(frame);
    return [state.count, ...round(state.positions), ...round(state.phases)];
  });
});

test("Particular and Form save the cut", () => {
  const PZ = particular("form.js");
  for (const object of [new PZ.object3d.particular.system(), new PZ.object3d.form.instance()]) {
    assert.equal("zoidiumClockOffset" in JSON.parse(JSON.stringify(object.properties)), false);
    cut(object);
    assert.equal(JSON.parse(JSON.stringify(object.properties)).zoidiumClockOffset, CUT);
  }
});

test("Pre-run shows the first frame as if the particles had run before", () => {
  for (const behavior of [0, 1, 2]) {
    const make = preRun => {
      const PZ = particular(), root = new PZ.object3d.particular();
      root.load({ spinMode: 1, properties: preRun === undefined ? {} : { preRun } });
      const system = root.systems[0], p = system.properties;
      system.sceneRate = () => 30;
      p.emitter.emitterBehavior.set(behavior);
      p.emitter.burstCount.set(12);
      p.physics.enabled.set(1);
      return { root, state: frame => { const s = system.simulateFrame(frame); return [s.count, ...round(s.positions), ...round(s.phases)]; } };
    };
    const saved = make(), ahead = make(1.5);
    assert.equal(saved.root.properties.preRun.get(), 0, "saved projects start at the clip start");
    assert.notDeepEqual(saved.state(45), saved.state(0));
    for (const frame of [0, 10]) assert.deepEqual(ahead.state(frame), saved.state(frame + 45));
    const before = ahead.state(0);
    ahead.root.properties.preRun.set(0.5);
    assert.notDeepEqual(ahead.state(0), before, "a change does not reuse the old simulation");
  }
});
