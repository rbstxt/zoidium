"use strict";

// ExpressText+ Delay chase simulation over the effector stack.

const { delayEntryFor, delayPartitionFor, holdConstantRows, readCachedDelayParams, readCachedDelayTarget } = require("./expresstext-delay-cache.js");
const { PZ_EULER_ORDERS } = require("./expresstext-constants.js");
const { isLetterSelected, numberValue, resolveSelection, strengthWeight } = require("./expresstext-select.js");
const { applyFieldWeight, blankControls, frameMemoValue, isFrameMemoActive, readProp } = require("./expresstext-eval.js");
const { applyPreparedPlain, evaluateFormula, evaluateOrbit, evaluatePlain, evaluateRandom, evaluateShake, evaluateSpline, evaluateTwist, evaluateWrap, prepareEffectorLayer } = require("./expresstext-effectors.js");

// Delay chase calibration (see the Delay section below). Each letter
// chases its own target, so forward and reversed sweeps time identically:
// the cascade comes from the field sweep itself, the Delay only trails.
// Even closes in at uniform speed covering the letter's whole travel in
// DELAY_EVEN_SPAN frames at full strength (Strength adjusts the speed,
// per the manual). Blend catches up DELAY_BLEND_CATCH of the gap per
// frame; Spring rides DELAY_SPRING_STIFF stiffness retaining
// DELAY_SPRING_DAMP of its velocity (higher Strength softens toward these
// through a square-root ramp, so mid strengths already wobble). Long
// timelines warm-start the last DELAY_SIM_WINDOW frames; older history
// cannot move a trail.
const DELAY_EVEN_SPAN = 2.5;
const DELAY_BLEND_CATCH = 0.25;
const DELAY_SPRING_STIFF = 0.08;
const DELAY_SPRING_DAMP = 0.9;
const DELAY_SPRING_DAMP_MIN = 0.5;
const DELAY_SIM_WINDOW = 7200;
const DELAY_HOLD_STEPS = 16;

// Per-letter Delay parameters for one simulation step. null means the
// letter bypasses the chase and follows its own target (disabled layer,
// unselected letter, or zero field weight — like unselected clones in C4D).
function delayLinkParams(props, frame, index, list, base, plainLists, aux) {
  if (!numberValue(readProp(props, "delayEnable", frame, 1), 1)) return null;
  const selected = resolveSelection(
    readProp(props, "delayLetters", frame, ""),
    list.total,
    plainLists || []
  );
  if (!isLetterSelected(selected, index)) return null;
  const gated = applyFieldWeight(
    strengthWeight(readProp(props, "delayStrength", frame, 100)),
    props,
    "delay",
    frame,
    base,
    aux
  );
  if (!(gated > 0)) return null;
  return {
    strength: Math.min(1, Math.max(0, gated)),
    mode: Math.round(numberValue(readProp(props, "delayMode", frame, 0), 0)),
    position: !!numberValue(readProp(props, "delayPosition", frame, 1), 1),
    scale: !!numberValue(readProp(props, "delayScale", frame, 1), 1),
    rotation: !!numberValue(readProp(props, "delayRotation", frame, 1), 1),
  };
}

function chaseAxisGroup(cur, vel, want, snap, chase, enabled, travelVec, step) {
  if (!chase || !enabled || !(chase.strength > 0)) {
    cur[0] = snap[0]; vel[0] = 0;
    cur[1] = snap[1]; vel[1] = 0;
    cur[2] = snap[2]; vel[2] = 0;
    return;
  }
  const s = chase.strength;
  const mode = chase.mode;
  if (mode === 2) {
    const soft = Math.sqrt(Math.min(1, Math.max(0, s)));
    const stiff = 1 + (DELAY_SPRING_STIFF - 1) * soft;
    const damp = Math.pow(DELAY_SPRING_DAMP_MIN + (DELAY_SPRING_DAMP - DELAY_SPRING_DAMP_MIN) * s, step);
    for (let axis = 0; axis < 3; axis += 1) {
      const from = numberValue(cur[axis], 0);
      const to = numberValue(want[axis], 0);
      vel[axis] += (to - from) * stiff * step;
      vel[axis] *= damp;
      cur[axis] = from + vel[axis] * step;
    }
  } else if (mode === 1) {
    const factor = Math.min(1, (1 + (DELAY_BLEND_CATCH - 1) * s) * step);
    for (let axis = 0; axis < 3; axis += 1) {
      const from = numberValue(cur[axis], 0);
      const to = numberValue(want[axis], 0);
      cur[axis] = from + (to - from) * factor;
    }
  } else {
    const denom = Math.max(s * DELAY_EVEN_SPAN, 1e-9);
    for (let axis = 0; axis < 3; axis += 1) {
      const from = numberValue(cur[axis], 0);
      const to = numberValue(want[axis], 0);
      const pace = numberValue(travelVec ? travelVec[axis] : 0, 0);
      const rate = pace > 0 ? (pace / denom) * step : 0;
      const diff = to - from;
      cur[axis] = from + Math.max(-rate, Math.min(rate, diff));
    }
  }
}

// One chase step for a single letter: move state toward pred (the
// letter's own target). snap is the same target: bypassed letters (null
// chase, strength 0, toggled-off channel) snap to it, so unaffected
// clones follow the raw effector result exactly and stale spring velocity
// is always cleared on bypass. mode 0 closes at uniform speed paced by
// travel (the letter's whole motion over the window), mode 1 closes
// fast-then-slow, mode 2 rides a damper.
function chaseToward(state, velocity, pred, snap, chase, travel, dt) {
  const step = Math.max(0, numberValue(dt, 1));
  chaseAxisGroup(state.position, velocity.positionVelocity, pred.position, snap.position, chase, chase ? chase.position : false, travel && travel.position, step);
  chaseAxisGroup(state.rotation, velocity.rotationVelocity, pred.rotation, snap.rotation, chase, chase ? chase.rotation : false, travel && travel.rotation, step);
  chaseAxisGroup(state.scale, velocity.scaleVelocity, pred.scale, snap.scale, chase, chase ? chase.scale : false, travel && travel.scale, step);
}

function blankDelayVelocity() {
  return {
    positionVelocity: [0, 0, 0],
    rotationVelocity: [0, 0, 0],
    scaleVelocity: [0, 0, 0],
  };
}

function evaluateOneEffector(layer, frame, index, list, base, out, plainLists, aux) {
  if (layer.kind === "shake") evaluateShake(layer.props, frame, index, list, base, out, plainLists, aux);
  else if (layer.kind === "plain") evaluatePlain(layer.props, frame, index, list, base, out, plainLists, aux);
  else if (layer.kind === "random") evaluateRandom(layer.props, frame, index, list, base, out, plainLists, aux);
  else if (layer.kind === "formula") evaluateFormula(layer.props, frame, index, list, base, out, plainLists, aux);
  else if (layer.kind === "twist") evaluateTwist(layer.props, frame, index, list, base, out, plainLists, aux);
  else if (layer.kind === "wrap") evaluateWrap(layer.props, frame, index, list, base, out, plainLists, aux);
  else if (layer.kind === "orbit") evaluateOrbit(layer.props, frame, index, list, base, out, plainLists, aux);
  else if (layer.kind === "spline") evaluateSpline(layer.props, frame, index, list, base, out, plainLists, aux);
}

const PREPARED_LAYERS_TAG = {};
const PLAIN_LISTS_TAG = {};
const DELAY_PARTITION_TAG = {};

function prepareFrameLayers(layers, frame, list, plainLists, aux) {
  return frameMemoValue(frame, [PREPARED_LAYERS_TAG, layers, list.order, plainLists, aux], () => {
    const out = [];
    for (let i = 0; i < layers.length; i += 1) {
      const prepared = prepareEffectorLayer(layers[i], frame, list, plainLists, aux);
      if (prepared) out.push(prepared);
    }
    return out;
  });
}

function evaluateEffectorsInto(layers, frame, index, list, base, plainLists, aux, out) {
  out.position[0] = 0; out.position[1] = 0; out.position[2] = 0;
  out.rotation[0] = 0; out.rotation[1] = 0; out.rotation[2] = 0;
  out.scale[0] = 1; out.scale[1] = 1; out.scale[2] = 1;
  if (isFrameMemoActive(frame)) {
    const prepared = prepareFrameLayers(layers, frame, list, plainLists, aux);
    for (let i = 0; i < prepared.length; i += 1) {
      const item = prepared[i];
      if (item.kind === "fallback") {
        evaluateOneEffector(item.layer, frame, index, list, base, out, plainLists, aux);
      } else {
        applyPreparedPlain(item, frame, index, base, out);
      }
    }
    return out;
  }
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i];
    if (!layer || layer.kind === "delay") continue;
    evaluateOneEffector(layer, frame, index, list, base, out, plainLists, aux);
  }
  return out;
}

// Every non-delay effector at one frame, merged into fresh controls.
function evaluateEffectors(layers, frame, index, list, base, plainLists, aux) {
  return evaluateEffectorsInto(layers, frame, index, list, base, plainLists, aux, blankControls());
}

// Full stack for one letter across ancestor layers (outermost first).
// Delay layers drag a trail behind the motion: each letter chases its own
// target, and static stacks simply hold their pose (like C4D: still in,
// still out). aux carries shared line data both paths can use (notably
// the Spline Relative extent); without it those fall back gracefully.
// Unknown kinds are ignored so future effectors compose without changes.
function evaluateStackInto(stack, containerProps, frame, index, list, base, aux, selectionLayers, out) {
  const order = readProp(containerProps, "rotationOrder", frame, "XYZ");
  out.eulerOrder = PZ_EULER_ORDERS.has(order) ? order : "XYZ";
  const layers = stack || [];
  let delays = null;
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i];
    if (layer && layer.kind === "delay") {
      if (!delays) delays = [];
      delays.push(layer);
    }
  }
  if (!delays) {
    return evaluateEffectorsInto(layers, frame, index, list, base, plainListsAt(selectionLayers, frame), aux, out);
  }
  const controls = simulateDelayLetter(layers, delays, frame, index, list, base, aux, selectionLayers);
  out.position[0] = controls.position[0]; out.position[1] = controls.position[1]; out.position[2] = controls.position[2];
  out.rotation[0] = controls.rotation[0]; out.rotation[1] = controls.rotation[1]; out.rotation[2] = controls.rotation[2];
  out.scale[0] = controls.scale[0]; out.scale[1] = controls.scale[1]; out.scale[2] = controls.scale[2];
  return out;
}

function evaluateStack(stack, containerProps, frame, index, list, base, aux, selectionLayers = stack) {
  return evaluateStackInto(stack, containerProps, frame, index, list, base, aux, selectionLayers, blankControls());
}

function plainListsAt(layers, frame) {
  return frameMemoValue(frame, [PLAIN_LISTS_TAG, layers], () => collectPlainLists(layers, frame));
}

function collectPlainLists(layers, frame) {
  const plainLists = [];
  // Section selections by kind for kind-N tokens ("plain-2",
  // "voronoi-1", ...): rides the array so every existing caller and
  // test passing plain lists keeps working unchanged.
  const sections = {};
  for (const layer of layers) {
    if (!layer || !layer.kind) continue;
    const letters = readProp(layer.props, `${layer.kind}Letters`, frame, "");
    if (layer.kind === "plain") plainLists.push(letters);
    (sections[layer.kind] = sections[layer.kind] || []).push(letters);
  }
  plainLists.sections = sections;
  return plainLists;
}

function copyDelayState(state) {
  return {
    position: state.position.slice(),
    rotation: state.rotation.slice(),
    scale: state.scale.slice(),
  };
}

// Standard effector Strength: the trail blends between the undelayed
// target (0%, off) and the fully chased state (100%). Bypassed letters
// read strength 0 and follow their target exactly.
function blendDelayOutput(target, chased, s) {
  if (!(s > 0)) {
    return {
      position: target.position.slice(),
      rotation: target.rotation.slice(),
      scale: target.scale.slice(),
    };
  }
  if (s >= 1) return chased;
  const out = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [0, 0, 0] };
  for (const key of ["position", "rotation", "scale"]) {
    for (let axis = 0; axis < 3; axis += 1) {
      out[key][axis] = target[key][axis] + (chased[key][axis] - target[key][axis]) * s;
    }
  }
  return out;
}

function copyDelayVelocity(velocity) {
  return {
    positionVelocity: velocity.positionVelocity.slice(),
    rotationVelocity: velocity.rotationVelocity.slice(),
    scaleVelocity: velocity.scaleVelocity.slice(),
  };
}

function sampleStageTarget(layers, stepFrame, letterIndex, list, base, aux, selectionLayers = layers) {
  const pose = evaluateEffectors(
    layers,
    stepFrame,
    letterIndex,
    list,
    base,
    plainListsAt(selectionLayers, stepFrame),
    aux
  );
  return {
    position: pose.position.slice(),
    rotation: pose.rotation.slice(),
    scale: pose.scale.slice(),
  };
}

// One Delay layer for one letter: the letter chases its own stage input,
// so forward and reversed sweeps time identically and static targets hold
// exactly. Even closes in at uniform speed, Blend fast-then-slow, Spring
// on a damper. Stacked Delays chain the same way C4D stacks them. The full
// simulation below replays the whole window; sequential playback instead
// continues the stored checkpoint (see extendDelayStage) and only falls
// back here when the window slides, the timeline scrubs, or the travel
// grows. Both paths share chaseStep/tailForEndFrame so they stay identical.
function chaseForParams(params) {
  if (!params) return { mode: 0, chase: null };
  const mode = params.mode === 1 || params.mode === 2 ? params.mode : 0;
  return {
    mode,
    chase: {
      mode,
      strength: params.strength,
      position: params.position,
      scale: params.scale,
      rotation: params.rotation,
    },
  };
}

// One integer chase step from state toward own. Returns the next state and
// its output (Spring blends the off-ramp; Even and Blend carry it in the
// pacing and catch-up). Values match the historical inline loop exactly.
function chaseStep(state, velocity, own, params, travel, dt) {
  const { mode, chase } = chaseForParams(params);
  const chased = copyDelayState(state);
  chaseToward(chased, velocity, own, own, chase, travel, dt);
  const output = mode === 2 ? blendDelayOutput(own, chased, params ? params.strength : 0) : chased;
  return { state: chased, output };
}

// Fractional tail at the exact end frame from a finished integer state.
function tailForEndFrame(paramsAt, sampleInput, endFrame, state, velocity, travel, frac) {
  const params = paramsAt(endFrame);
  const own = sampleInput(endFrame);
  const { mode, chase } = chaseForParams(params);
  const chased = copyDelayState(state);
  const nextVel = copyDelayVelocity(velocity);
  chaseToward(chased, nextVel, own, own, chase, travel, frac);
  return mode === 2 ? blendDelayOutput(own, chased, params ? params.strength : 0) : chased;
}
function runDelayLetterStage(layers, delayProps, sampleInput, endFrame, lastStep, index, list, base, retainTable = true, sampleParams, aux) {
  const firstStep = Math.max(0, lastStep - DELAY_SIM_WINDOW);
  const listsAt = (f) => plainListsAt(layers, f);
  const paramsAt = sampleParams || ((f) => delayLinkParams(delayProps, f, index, list, base, listsAt(f), aux));
  // Stage targets over the window in one flat typed array; Even paces on their travel.
  const count = lastStep - firstStep + 1;
  const raw = new Float64Array(count * 9);
  const scratchTarget = blankControls();
  const scratchParams = { strength: 0, mode: 0, position: false, scale: false, rotation: false };
  const lo = { position: [Infinity, Infinity, Infinity], rotation: [Infinity, Infinity, Infinity], scale: [Infinity, Infinity, Infinity] };
  const hi = { position: [-Infinity, -Infinity, -Infinity], rotation: [-Infinity, -Infinity, -Infinity], scale: [-Infinity, -Infinity, -Infinity] };
  for (let k = 0; k < count; k += 1) {
    const own = sampleInput(firstStep + k, scratchTarget);
    const off = k * 9;
    const p = own.position;
    const r = own.rotation;
    const s = own.scale;
    raw[off] = p[0]; raw[off + 1] = p[1]; raw[off + 2] = p[2];
    raw[off + 3] = r[0]; raw[off + 4] = r[1]; raw[off + 5] = r[2];
    raw[off + 6] = s[0]; raw[off + 7] = s[1]; raw[off + 8] = s[2];
    if (p[0] < lo.position[0]) lo.position[0] = p[0];
    if (p[0] > hi.position[0]) hi.position[0] = p[0];
    if (p[1] < lo.position[1]) lo.position[1] = p[1];
    if (p[1] > hi.position[1]) hi.position[1] = p[1];
    if (p[2] < lo.position[2]) lo.position[2] = p[2];
    if (p[2] > hi.position[2]) hi.position[2] = p[2];
    if (r[0] < lo.rotation[0]) lo.rotation[0] = r[0];
    if (r[0] > hi.rotation[0]) hi.rotation[0] = r[0];
    if (r[1] < lo.rotation[1]) lo.rotation[1] = r[1];
    if (r[1] > hi.rotation[1]) hi.rotation[1] = r[1];
    if (r[2] < lo.rotation[2]) lo.rotation[2] = r[2];
    if (r[2] > hi.rotation[2]) hi.rotation[2] = r[2];
    if (s[0] < lo.scale[0]) lo.scale[0] = s[0];
    if (s[0] > hi.scale[0]) hi.scale[0] = s[0];
    if (s[1] < lo.scale[1]) lo.scale[1] = s[1];
    if (s[1] > hi.scale[1]) hi.scale[1] = s[1];
    if (s[2] < lo.scale[2]) lo.scale[2] = s[2];
    if (s[2] > hi.scale[2]) hi.scale[2] = s[2];
  }
  const travel = {
    position: [
      hi.position[0] > lo.position[0] ? hi.position[0] - lo.position[0] : 0,
      hi.position[1] > lo.position[1] ? hi.position[1] - lo.position[1] : 0,
      hi.position[2] > lo.position[2] ? hi.position[2] - lo.position[2] : 0,
    ],
    rotation: [
      hi.rotation[0] > lo.rotation[0] ? hi.rotation[0] - lo.rotation[0] : 0,
      hi.rotation[1] > lo.rotation[1] ? hi.rotation[1] - lo.rotation[1] : 0,
      hi.rotation[2] > lo.rotation[2] ? hi.rotation[2] - lo.rotation[2] : 0,
    ],
    scale: [
      hi.scale[0] > lo.scale[0] ? hi.scale[0] - lo.scale[0] : 0,
      hi.scale[1] > lo.scale[1] ? hi.scale[1] - lo.scale[1] : 0,
      hi.scale[2] > lo.scale[2] ? hi.scale[2] - lo.scale[2] : 0,
    ],
  };
  // Chase the letter's own target; static targets hold exactly.
  const state = {
    position: [raw[0], raw[1], raw[2]],
    rotation: [raw[3], raw[4], raw[5]],
    scale: [raw[6], raw[7], raw[8]],
  };
  const velocity = blankDelayVelocity();
  const chase = { mode: 0, strength: 0, position: false, scale: false, rotation: false };
  const table = [];
  let usedEven = false;
  let lastOutput = null;
  for (let k = 0; k < count; k += 1) {
    const off = k * 9;
    scratchTarget.position[0] = raw[off]; scratchTarget.position[1] = raw[off + 1]; scratchTarget.position[2] = raw[off + 2];
    scratchTarget.rotation[0] = raw[off + 3]; scratchTarget.rotation[1] = raw[off + 4]; scratchTarget.rotation[2] = raw[off + 5];
    scratchTarget.scale[0] = raw[off + 6]; scratchTarget.scale[1] = raw[off + 7]; scratchTarget.scale[2] = raw[off + 8];
    const params = paramsAt(firstStep + k, scratchParams);
    let activeChase = null;
    let mode = 0;
    if (params) {
      mode = params.mode === 1 || params.mode === 2 ? params.mode : 0;
      if (mode === 0) usedEven = true;
      chase.mode = mode;
      chase.strength = params.strength;
      chase.position = params.position;
      chase.scale = params.scale;
      chase.rotation = params.rotation;
      activeChase = chase;
    }
    chaseToward(state, velocity, scratchTarget, scratchTarget, activeChase, travel, 1);
    if (retainTable) {
      const snap = copyDelayState(state);
      const output = mode === 2 ? blendDelayOutput(scratchTarget, snap, params ? params.strength : 0) : snap;
      table.push(output);
      lastOutput = output;
    } else if (k === count - 1) {
      const snap = copyDelayState(state);
      lastOutput = mode === 2 ? blendDelayOutput(scratchTarget, snap, params ? params.strength : 0) : snap;
      table[0] = lastOutput;
    }
  }
  // Fractional tail at the exact end frame.
  const frac = endFrame - lastStep;
  const tail = frac > 1e-9
    ? tailForEndFrame(paramsAt, sampleInput, endFrame, state, velocity, travel, frac)
    : lastOutput;
  const lerpState = (a, b, t) => {
    const out = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [0, 0, 0] };
    for (const key of ["position", "rotation", "scale"]) {
      for (let axis = 0; axis < 3; axis += 1) {
        out[key][axis] = a[key][axis] + (b[key][axis] - a[key][axis]) * t;
      }
    }
    return out;
  };
  return {
    // Integer steps read the output table (linearly interpolated for
    // fractional queries), the exact end frame reads the fractional tail.
    sample(stepFrame) {
      if (stepFrame >= endFrame - 1e-9) return tail;
      if (stepFrame <= firstStep) return table[0];
      const k0 = Math.floor(stepFrame) - firstStep;
      const t = stepFrame - Math.floor(stepFrame);
      const a = table[Math.min(table.length - 1, Math.max(0, k0))];
      if (!(t > 1e-9)) return a;
      return lerpState(a, table[Math.min(table.length - 1, k0 + 1)], t);
    },
    checkpoint: {
      firstStep,
      lastStep,
      extendedFrom: firstStep - 1,
      usedEven,
      lo,
      hi,
      travel,
      state: copyDelayState(state),
      velocity: copyDelayVelocity(velocity),
      lastOutput,
    },
  };
}

// Continue a stored chase over the new steps only. Blend and Spring never read
// travel, so growing travel only forces a full replay when an earlier step in
// the window ran in Even mode (mode 0).
function extendDelayStage(checkpoint, prevSample, sampleParams, endFrame, lastStep) {
  const firstStep = Math.max(0, lastStep - DELAY_SIM_WINDOW);
  if (!checkpoint || checkpoint.firstStep !== firstStep) return null;
  if (!(lastStep >= checkpoint.lastStep)) return null;
  const fresh = [];
  for (let f = checkpoint.lastStep + 1; f <= lastStep; f += 1) {
    const own = prevSample(f);
    if (!own) return null;
    fresh.push(own);
  }
  const lo = copyDelayState(checkpoint.lo);
  const hi = copyDelayState(checkpoint.hi);
  const travel = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [0, 0, 0] };
  let travelChanged = false;
  for (const key of ["position", "rotation", "scale"]) {
    for (let axis = 0; axis < 3; axis += 1) {
      for (let k = 0; k < fresh.length; k += 1) {
        const v = fresh[k][key][axis];
        if (v < lo[key][axis]) lo[key][axis] = v;
        if (v > hi[key][axis]) hi[key][axis] = v;
      }
      travel[key][axis] = hi[key][axis] > lo[key][axis] ? hi[key][axis] - lo[key][axis] : 0;
      if (travel[key][axis] !== checkpoint.travel[key][axis]) travelChanged = true;
    }
  }
  if (travelChanged && checkpoint.usedEven !== false) return null;
  const state = copyDelayState(checkpoint.state);
  const velocity = copyDelayVelocity(checkpoint.velocity);
  const outputs = [];
  const chase = { mode: 0, strength: 0, position: false, scale: false, rotation: false };
  const scratchParams = { strength: 0, mode: 0, position: false, scale: false, rotation: false };
  let usedEven = checkpoint.usedEven === true;
  for (let k = 0; k < fresh.length; k += 1) {
    const params = sampleParams(checkpoint.lastStep + 1 + k, scratchParams);
    let activeChase = null;
    let mode = 0;
    if (params) {
      mode = params.mode === 1 || params.mode === 2 ? params.mode : 0;
      if (mode === 0) usedEven = true;
      chase.mode = mode;
      chase.strength = params.strength;
      chase.position = params.position;
      chase.scale = params.scale;
      chase.rotation = params.rotation;
      activeChase = chase;
    }
    chaseToward(state, velocity, fresh[k], fresh[k], activeChase, travel, 1);
    const snap = copyDelayState(state);
    outputs.push(mode === 2 ? blendDelayOutput(fresh[k], snap, params ? params.strength : 0) : snap);
  }
  const frac = endFrame - lastStep;
  const tail = frac > 1e-9
    ? tailForEndFrame(sampleParams, prevSample, endFrame, state, velocity, travel, frac)
    : outputs.length ? outputs[outputs.length - 1] : checkpoint.lastOutput;
  const fromStep = checkpoint.lastStep;
  return {
    checkpoint: {
      firstStep,
      lastStep,
      extendedFrom: fromStep,
      usedEven,
      lo,
      hi,
      travel,
      state,
      velocity,
      lastOutput: outputs.length ? outputs[outputs.length - 1] : checkpoint.lastOutput,
    },
    sample(stepFrame) {
      if (stepFrame >= endFrame - 1e-9) return tail;
      if (Number.isSafeInteger(stepFrame) && stepFrame > fromStep && stepFrame <= lastStep) {
        return outputs[stepFrame - fromStep - 1];
      }
      return null;
    },
  };
}

// Whether stage `stage` may continue from its checkpoint. Its stored head
// was chased against the previous stage's earlier outputs, so the previous
// stage must also have continued this call: a full rerun of an earlier stage
// can change every output it serves (an Even stage repaces on grown travel),
// and then every later stage reruns too. The continued sampler must also
// serve every step the extension queries: its new steps and the end frame.
function prevStageCovers(checks, extended, stage, oldLast, lastStep) {
  if (stage === 0) return true;
  if (extended[stage - 1] !== true) return false;
  const prev = checks ? checks[stage - 1] : null;
  if (!prev) return false;
  return oldLast >= prev.extendedFrom && lastStep <= prev.lastStep;
}

function simulateDelayLetter(layers, delays, frame, index, list, base, aux, selectionLayers = layers) {
  // Steps count on the clip clock, so a cut does not start the chase again.
  const clock = numberValue(aux?.clock, 0);
  const endFrame = numberValue(frame, 0) + clock;
  if (!(endFrame > 0)) {
    // Pre-roll: the letter starts exactly on the target.
    return sampleStageTarget(layers, endFrame - clock, index, list, base, aux, selectionLayers);
  }
  const lastStep = Math.floor(endFrame);
  // Compute the stack fingerprint once per synchronous frame across all letters.
  const partition = aux?.delayFieldPlacement?.trackKey === null
    ? null
    : frameMemoValue(frame, [DELAY_PARTITION_TAG, layers, selectionLayers, list.order, aux],
      () => delayPartitionFor(layers, list, aux, selectionLayers));
  const cache = partition ? delayEntryFor(partition, index, base, aux) : null;
  const checks = cache ? cache.checks || (cache.checks = []) : null;
  // Playback adds a step or two; only a long replay repays the extra pass.
  if (checks && lastStep - (checks[0] ? checks[0].lastStep : -1) > DELAY_HOLD_STEPS) {
    const shared = selectionLayers === layers;
    layers = holdConstantRows(layers);
    selectionLayers = shared ? layers : holdConstantRows(selectionLayers);
    delays = layers.filter(layer => layer && layer.kind === "delay");
  }
  const target = (stepFrame) => sampleStageTarget(layers, stepFrame - clock, index, list, base, aux, selectionLayers);
  const paramsOf = (props, stepFrame) =>
    delayLinkParams(props, stepFrame - clock, index, list, base, plainListsAt(selectionLayers, stepFrame - clock), aux);
  const firstStep = Math.max(0, lastStep - DELAY_SIM_WINDOW);
  // samplers[stage] feeds stage `stage` (samplers[0] is the stage target).
  const samplers = [(stepFrame, out) => readCachedDelayTarget(cache, stepFrame, target, out)];
  const extended = [];
  for (let stage = 0; stage < delays.length; stage += 1) {
    const delay = delays[stage];
    const paramsFor = (stepFrame, out) => readCachedDelayParams(cache, stage, stepFrame, (f) => paramsOf(delay.props, f), out);
    const checkpoint = checks ? checks[stage] : null;
    let staged = null;
    if (checkpoint && checkpoint.firstStep === firstStep && lastStep >= checkpoint.lastStep &&
        prevStageCovers(checks, extended, stage, checkpoint.lastStep, lastStep)) {
      staged = extendDelayStage(checkpoint, samplers[stage], paramsFor, endFrame, lastStep);
    }
    if (staged) {
      samplers[stage + 1] = staged.sample;
      extended[stage] = true;
      if (checks) checks[stage] = staged.checkpoint;
      continue;
    }
    // Full simulation for this stage. Earlier stages that continued
    // incrementally serve only their new steps, so rerun them fully first
    // (the full path rebuilds the whole window exactly like before).
    let from = stage;
    while (from > 0 && extended[from - 1]) from -= 1;
    for (let j = from; j <= stage; j += 1) {
      const resumed = delays[j];
      const resumedParams = (stepFrame, out) => readCachedDelayParams(cache, j, stepFrame, (f) => paramsOf(resumed.props, f), out);
      const full = runDelayLetterStage(
        layers,
        resumed.props,
        samplers[j],
        endFrame,
        lastStep,
        index,
        list,
        base,
        j < delays.length - 1,
        resumedParams,
        aux
      );
      samplers[j + 1] = full.sample;
      extended[j] = false;
      if (checks) checks[j] = full.checkpoint;
    }
  }
  return samplers[delays.length](endFrame);
}

module.exports = { DELAY_BLEND_CATCH, DELAY_EVEN_SPAN, DELAY_SIM_WINDOW, DELAY_SPRING_DAMP, DELAY_SPRING_DAMP_MIN, DELAY_SPRING_STIFF, blankDelayVelocity, blendDelayOutput, chaseToward, chaseStep, copyDelayState, copyDelayVelocity, delayLinkParams, evaluateEffectors, evaluateEffectorsInto, evaluateStack, evaluateStackInto, extendDelayStage, plainListsAt, prevStageCovers, runDelayLetterStage, sampleStageTarget, simulateDelayLetter, tailForEndFrame };
