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
      positionFrequency: { dynamic: true, name: "Position Frequency", type: T.NUMBER, value: 2, min: 0, step: 0.01, decimals: 2 },
      enableRotation: { name: "Vibrate Rotation", type: T.OPTION, value: 0, items: "off;on" },
      rotationAmplitude: amplitude("Rotation Amplitude", 1),
      rotationFrequency: { dynamic: true, name: "Rotation Frequency", type: T.NUMBER, value: 2, min: 0, step: 0.01, decimals: 2 },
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
      for (const key of ["positionFrequency", "rotationFrequency"]) {
        if (typeof upgraded[key] === "number") upgraded[key] = { animated: false, keyframes: [{ frame: 0, value: upgraded[key], tween: 1 }] };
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

  const phaseCaches = new WeakMap();

  function frequencyCache(property) {
    let cache = phaseCaches.get(property);
    if (!cache) {
      cache = { version: 0, built: -1, frames: [], values: [], tweens: [], sums: [], constant: false };
      const invalidate = () => { cache.version++; };
      for (const key of ["onKeyframeCreated", "onKeyframeDeleted", "onKeyframeMoved", "onKeyframeChanged"]) property[key]?.watch?.(invalidate);
      property.keyframes?.onListChanged?.watch?.(invalidate);
      phaseCaches.set(property, cache);
    }
    if (cache.built === cache.version) return cache;
    const keyframes = property.keyframes;
    cache.frames.length = cache.values.length = cache.tweens.length = cache.sums.length = 0;
    let sum = 0;
    for (let i = 0; i < keyframes.length; i++) {
      const keyframe = keyframes[i];
      if (i) {
        const before = keyframes[i - 1];
        const width = keyframe.frame - before.frame;
        const flat = (keyframe.tween & 255) === 0 || keyframe.value === before.value;
        sum += flat ? before.value * width : (before.value + keyframe.value) * 0.5 * width;
      }
      cache.frames.push(keyframe.frame);
      cache.values.push(keyframe.value);
      cache.tweens.push(keyframe.tween & 255);
      cache.sums.push(sum);
    }
    cache.constant = keyframes.every(keyframe => keyframe.value === keyframes[0].value);
    cache.built = cache.version;
    return cache;
  }

  function integrateCached(cache, time) {
    const frames = cache.frames, values = cache.values;
    if (time <= frames[0]) return (time - frames[0]) * values[0];
    let low = 0, high = frames.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (frames[middle] <= time) low = middle;
      else high = middle - 1;
    }
    const index = low, start = frames[index], part = time - start;
    if (index === frames.length - 1) return cache.sums[index] + part * values[index];
    const span = frames[index + 1] - start;
    if (!span) return cache.sums[index];
    if (cache.tweens[index + 1] === 0 || values[index + 1] === values[index]) return cache.sums[index] + part * values[index];
    return cache.sums[index] + part * values[index] + 0.5 * (values[index + 1] - values[index]) / span * part * part;
  }

  function integrateExpression(property, start, end) {
    const width = end - start;
    if (!width) return 0;
    const direction = width < 0 ? -1 : 1;
    const length = Math.abs(width);
    const slices = Math.max(1, Math.min(4096, Math.ceil(length * 4)));
    const step = length / slices;
    let sum = 0;
    for (let i = 0; i < slices; i++) sum += Number(property.get(start + direction * (i + 0.5) * step));
    return direction * sum * step;
  }

  function frequencyPhase(property, start, end, width) {
    if (property.expression) return integrateExpression(property, start, end);
    const keyframes = property.keyframes;
    if (!keyframes || keyframes.length < 2) return width * property.get(end);
    const cache = frequencyCache(property);
    if (cache.constant) return width * cache.values[0];
    return integrateCached(cache, end) - integrateCached(cache, start);
  }

  // Writes the vibrate offsets onto the camera transform. `position` and
  // `rotation` are the base pose at time t (degrees are converted here), and
  // `frame` is where the keyframes of the amplitudes are read.
  function applyVibrate(vibrate, t, camera, position, rotation, frame) {
    if (Number(vibrate.enabled.get()) !== 1) return;
    if (frame === undefined) frame = t;
    const seed = vibrate.seed.get();
    const stepped = Number(vibrate.regularPulse.get()) === 1;
    const relative = Number(vibrate.relative.get()) === 1;
    if (Number(vibrate.enablePosition.get()) === 1) {
      const amplitude = vibrate.positionAmplitude.get(frame);
      const phase = frequencyPhase(vibrate.positionFrequency, frame - t, frame, t);
      for (let h = 0; h < 3; h++) {
        let scale = amplitude[h] || 0;
        if (relative) scale = scale * 0.01 * Math.abs(position[h]);
        addOffset(camera.position, AXES[h], sampleNoise(phase, seed + 17 * h, stepped) * scale);
      }
    }
    if (Number(vibrate.enableRotation.get()) === 1) {
      const amplitude = vibrate.rotationAmplitude.get(frame);
      const phase = frequencyPhase(vibrate.rotationFrequency, frame - t, frame, t);
      for (let f = 0; f < 3; f++) {
        let scale = amplitude[f] || 0;
        if (relative) scale = scale * 0.01 * Math.abs(rotation[f]);
        addOffset(camera.rotation, AXES[f], sampleNoise(phase, seed + 101 + 17 * f, stepped) * scale * (Math.PI / 180));
      }
    }
  }

  return { createDefinitions: createDefinitions, createProperties: createProperties, applyVibrate: applyVibrate };
})();
