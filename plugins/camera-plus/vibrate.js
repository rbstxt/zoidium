// Camera+ vibrate: seeded, stateless camera shake.
//
// Every offset is a pure function of the stored properties and the evaluation
// time t. Nothing is accumulated between calls, so repeated, reversed, or
// direct evaluation of the same time yields the same pose.
//
// Evaluated with (PZ, THREE, parts) by camera-runtime.js; publishes parts.vibrate.
parts.vibrate = (function () {
  // Shared seeded noise (zoidium/shared/random.js, loaded before any plugin
  // code runs). Pinned bit-for-bit by test/shared-random.test.js.
  function hashNoise(index, seed) {
    return ZoidiumPluginApis.random.vibrateHashNoise(index, seed);
  }

  // Value noise between integer lattice points. `stepped` rounds the blend
  // weight, giving a regular pulse instead of a smooth wobble.
  function sampleNoise(x, seed, stepped) {
    return ZoidiumPluginApis.random.vibrateSampleNoise(x, seed, stepped);
  }

  function createDefinitions(PZ) {
    const T = PZ.property.type;
    const amplitude = (name, decimals) => ({
      dynamic: true, group: true, name, type: T.VECTOR3,
      objects: ["X", "Y", "Z"].map(axis => ({ dynamic: true, name: name + "." + axis, type: T.NUMBER, value: 0, min: 0, step: 1, decimals })),
    });
    // The panel shows these rows between other camera settings, without a heading.
    return {
      enabled: { name: "Vibrate", type: T.OPTION, value: 1, items: "off;on" },
      regularPulse: { name: "Vibrate Regular Pulse", type: T.OPTION, value: 0, items: "off;on" },
      relative: { name: "Vibrate Relative", type: T.OPTION, value: 0, items: "off;on" },
      seed: { name: "Vibrate Seed", type: T.NUMBER, value: 0, min: 0, max: 100000, step: 1, decimals: 0 },
      enablePosition: { name: "Vibrate Position", type: T.OPTION, value: 0, items: "off;on" },
      positionAmplitude: amplitude("Position Amplitude", 2),
      positionFrequency: { name: "Position Frequency", type: T.NUMBER, value: 2, min: 0, step: 0.01, decimals: 2 },
      enableRotation: { name: "Vibrate Rotation", type: T.OPTION, value: 0, items: "off;on" },
      rotationAmplitude: amplitude("Rotation Amplitude", 1),
      rotationFrequency: { name: "Rotation Frequency", type: T.NUMBER, value: 2, min: 0, step: 0.01, decimals: 2 },
    };
  }

  function createProperties(PZ) {
    const list = new PZ.propertyList(createDefinitions(PZ));
    // Projects saved before the amplitudes had keyframes hold plain [x, y, z].
    Object.defineProperty(list, "load", { value(data) {
      const upgraded = { ...data };
      for (const key of ["positionAmplitude", "rotationAmplitude"]) {
        if (Array.isArray(upgraded[key])) upgraded[key] = { animated: false, keyframes: [{ frame: 0, value: upgraded[key], tween: 1 }] };
      }
      PZ.propertyList.prototype.load.call(list, upgraded);
    } });
    return list;
  }

  // A setting that is not a finite number (a broken expression, an infinite
  // frequency) would turn the whole pose into NaN and hide the scene. Such an
  // axis keeps its base pose instead.
  function addOffset(target, axis, offset) {
    if (Number.isFinite(offset)) target[axis] += offset;
  }

  const AXES = ["x", "y", "z"];

  // Writes the vibrate offsets onto the camera transform. `position` and
  // `rotation` are the base pose at time t (degrees are converted here), and
  // `frame` is where the keyframes of the amplitudes are read.
  function applyVibrate(vibrate, t, camera, position, rotation, frame) {
    if (Number(vibrate.enabled.get()) !== 1) return;
    const seed = vibrate.seed.get();
    const stepped = Number(vibrate.regularPulse.get()) === 1;
    const relative = Number(vibrate.relative.get()) === 1;
    if (Number(vibrate.enablePosition.get()) === 1) {
      const amplitude = vibrate.positionAmplitude.get(frame);
      const frequency = vibrate.positionFrequency.get();
      for (let h = 0; h < 3; h++) {
        let scale = amplitude[h] || 0;
        if (relative) scale = scale * 0.01 * Math.abs(position[h]);
        addOffset(camera.position, AXES[h], sampleNoise(t * frequency, seed + 17 * h, stepped) * scale);
      }
    }
    if (Number(vibrate.enableRotation.get()) === 1) {
      const amplitude = vibrate.rotationAmplitude.get(frame);
      const frequency = vibrate.rotationFrequency.get();
      for (let f = 0; f < 3; f++) {
        let scale = amplitude[f] || 0;
        if (relative) scale = scale * 0.01 * Math.abs(rotation[f]);
        addOffset(camera.rotation, AXES[f], sampleNoise(t * frequency, seed + 101 + 17 * f, stepped) * scale * (Math.PI / 180));
      }
    }
  }

  return { createDefinitions: createDefinitions, createProperties: createProperties, applyVibrate: applyVibrate };
})();
