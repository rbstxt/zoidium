"use strict";

// Object-level checks for the Optical Flares 3D object. CM3 classes are stubbed
// just enough to load optflares-math.js and optflares.js the way the runtime
// evaluates them. The stubs are inline so this file stays self-contained.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const projectRoot = path.resolve(__dirname, "..");
const flaresDir = path.join(projectRoot, "plugins", "optical-flares");

const { buildEnv } = require("./optical-flares-fixture.js");

// Minimal three.js-convention camera matrices (column-major).
function perspective(fovYDegrees, aspect, near, far) {
  const top = near * Math.tan((fovYDegrees * Math.PI) / 360);
  const right = top * aspect;
  return [
    near / right, 0, 0, 0,
    0, near / top, 0, 0,
    0, 0, -(far + near) / (far - near), -1,
    0, 0, (-2 * far * near) / (far - near), 0,
  ];
}

function viewMatrix(position, yawDegrees) {
  const yaw = (yawDegrees * Math.PI) / 180;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Camera rotation Ry(yaw); the view rotation is its transpose.
  const v = [[c, 0, -s], [0, 1, 0], [s, 0, c]];
  const t = [
    -(v[0][0] * position[0] + v[0][1] * position[1] + v[0][2] * position[2]),
    -(v[1][0] * position[0] + v[1][1] * position[1] + v[1][2] * position[2]),
    -(v[2][0] * position[0] + v[2][1] * position[1] + v[2][2] * position[2]),
  ];
  return [
    v[0][0], v[1][0], v[2][0], 0,
    v[0][1], v[1][1], v[2][1], 0,
    v[0][2], v[1][2], v[2][2], 0,
    t[0], t[1], t[2], 1,
  ];
}

const PROJ = perspective(50, 16 / 9, 0.1, 5000);

function camera(position, yawDegrees) {
  return {
    matrixWorldInverse: { elements: viewMatrix(position, yawDegrees) },
    projectionMatrix: { elements: PROJ },
  };
}

function placeFlare(flare, world) {
  const e = flare.threeObj.matrixWorld.elements;
  e[12] = world[0];
  e[13] = world[1];
  e[14] = world[2];
}

function createFlare(PZ, data) {
  const flare = new PZ.object3d.optflares();
  flare.type = 13;
  flare.load(data || { objectType: 0 });
  return flare;
}

function uniformSnapshot(flare) {
  const u = flare.material.uniforms;
  return JSON.stringify({
    source: [u.uSource.value.x, u.uSource.value.y],
    depth: u.uDepth.value,
    brightness: u.uBrightness.value,
    scale: u.uScale.value,
    count: u.uElementCount.value,
  });
}

test("the flare sources define the object class, presets and element catalogue", () => {
  const { PZ } = buildEnv();
  assert.equal(typeof PZ.object3d.optflares, "function");
  assert.equal(typeof PZ.object3d.optflares.element, "function");
  assert.equal(PZ.opticalflares.PRESETS.length, 5);
  assert.equal(PZ.opticalflares.ELEMENT_TYPES.length, 12);
  assert.equal(typeof PZ.opticalflares.openWindow, "function");
});

test("presets load their stacks and keep the saved element types", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 1 });
  assert.equal(flare.stack.length, 6);
  assert.deepEqual(Array.from(flare.stack, (element) => element.type), [0, 3, 3, 3, 1, 9]);
  assert.equal(flare.stack[1].properties.globalParams.aspectRatio.get(), 9);
});

test("serialization round-trips exactly, so saved projects keep their look", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  const saved = JSON.parse(JSON.stringify(flare));
  const reloaded = new PZ.object3d.optflares();
  reloaded.type = 13;
  reloaded.load(saved);
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded)), saved);
  assert.equal(reloaded.stack.length, flare.stack.length);
});

test("projects saved with the old 2D, preview and fade fields still load", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 2 });
  const legacy = JSON.parse(JSON.stringify(flare));
  legacy.properties.positioning.sourceType = 0;
  legacy.properties.positioning.previewBg = "asset-id";
  legacy.properties.positioning.foreground.fade = 30;
  legacy.properties.flareSetup.scaleOffset = 1;
  legacy.properties.positioning.customLayers.layer1 = null;
  legacy.properties.flareSetup.centerPosition = [640, 360];
  const loaded = new PZ.object3d.optflares();
  loaded.type = 13;
  loaded.load(legacy);
  assert.equal(loaded.stack.length, flare.stack.length);
  assert.equal(loaded.properties.positioning.sourceType.get(), 0);
  assert.equal(loaded.properties.positioning.foreground.fade.get(), 30, "the saved fade value loads");
  assert.equal(loaded.properties.flareSetup.scaleOffset.get(), 1, "the saved scale offset loads");
  assert.deepEqual(loaded.properties.flareSetup.centerPosition.get(), [640, 360]);
});

test("foreground fade defaults to full occlusion and solo defaults to off", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  assert.equal(flare.properties.positioning.foreground.fade.get(), 100);
  assert.equal(flare.properties.flareSetup.scaleOffset.get(), 0, "scale offset off by default");
  for (const element of flare.stack) {
    assert.equal(element.properties.element.solo.get(), 0, "new elements are not soloed");
  }
});

test("solo shows only the soloed elements, as a pure function of data and time", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 1 });
  placeFlare(flare, [0, 0, -10]);
  const visibleAt = () => {
    flare.update(0);
    flare.quad.onBeforeRender({}, null, camera([0, 0, 0], 0));
    const used = flare._dataD.slice(0, flare.stack.length * 4);
    return Array.from(used.filter((_, i) => i % 4 === 3));
  };
  assert.ok(visibleAt().every((v) => v === 1), "no solo: every element renders");

  flare.stack[2].properties.element.solo.set(1);
  const gated = visibleAt();
  assert.equal(gated[2], 1, "the soloed element renders");
  assert.ok(gated.filter((_, i) => i !== 2).every((v) => v === 0), "other elements are muted");
  assert.equal(flare.quad.visible, true);

  flare.stack[2].properties.element.enabled.set(0);
  visibleAt();
  assert.equal(flare.quad.visible, false, "a disabled solo keeps nothing visible");

  // Same inputs always give the same uniforms.
  flare.stack[2].properties.element.enabled.set(1);
  flare.update(0);
  flare.quad.onBeforeRender({}, null, camera([0, 0, 0], 0));
  const first = uniformSnapshot(flare);
  flare.update(50);
  flare.quad.onBeforeRender({}, null, camera([3, 0, 1], -20));
  flare.update(0);
  flare.quad.onBeforeRender({}, null, camera([0, 0, 0], 0));
  assert.equal(uniformSnapshot(flare), first);
});

test("either scale offset switch enables distance scaling", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  placeFlare(flare, [0, 0, -10]);
  const element = flare.stack[0];
  element.properties.element.distance.set(100);
  element.properties.globalParams.scale.set(100);
  const sizeAt = () => {
    flare.update(0);
    flare.quad.onBeforeRender({}, null, camera([0, 0, 0], 0));
    return flare._dataA[0];
  };
  assert.equal(sizeAt(), 1, "no offset: full size");
  flare.properties.global.scaleOffset.set(1);
  assert.equal(sizeAt(), 0.5, "global switch scales with distance");
  flare.properties.global.scaleOffset.set(0);
  flare.properties.flareSetup.scaleOffset.set(1);
  assert.equal(sizeAt(), 0.5, "flare switch scales with distance too");
  flare.properties.flareSetup.scaleOffset.set(0);
  assert.equal(sizeAt(), 1, "both off again: full size");
});

test("the render hook projects the source through the camera drawing the pass", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  placeFlare(flare, [0, 0, -10]);
  flare.update(0);
  const layerRenderer = {};
  const u = () => flare.material.uniforms;

  flare.quad.onBeforeRender(layerRenderer, null, camera([0, 0, 0], 0));
  assert.ok(Math.abs(u().uSource.value.x) < 1e-9, "centred for a camera at the origin");
  assert.ok(u().uBrightness.value > 0);

  flare.quad.onBeforeRender(layerRenderer, null, camera([1, 0, 0], 0));
  assert.ok(u().uSource.value.x < 0, "moving the camera right moves the flare left");

  flare.quad.onBeforeRender(layerRenderer, null, camera([0, 0, 0], 180));
  assert.equal(u().uBrightness.value, 0, "a source behind the camera is hidden");
  assert.equal(u().uElementCount.value, 0, "the hidden pass does not shade its elements");
  assert.equal(flare.quad.visible, true, "another camera of the same frame can still see it");

  flare.quad.onBeforeRender(layerRenderer, null, camera([0, 0, 0], 0));
  assert.ok(u().uBrightness.value > 0);
  assert.equal(u().uElementCount.value, flare._frame.elementCount, "a visible source restores the stack");
  assert.equal(flare.quad.visible, true);
});

test("the render hook can be saved and restored without chaining itself", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  placeFlare(flare, [0, 0, -10]);
  flare.update(0);
  let calls = 0;
  const projection = flare.quad.onBeforeRender;
  flare.quad.onBeforeRender = function () { calls += 1; };
  flare.quad.onBeforeRender = projection;
  flare.quad.onBeforeRender({}, null, camera([0, 0, 0], 0));
  assert.equal(calls, 0, "the temporary velocity callback is removed");
  assert.ok(flare.material.uniforms.uBrightness.value > 0, "the flare still updates");
});

test("occlusion enables the depth test only for 3D sources", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  placeFlare(flare, [0, 0, -10]);
  flare.properties.positioning.foreground.occlude.set(1);
  flare.update(0);
  flare.quad.onBeforeRender({}, null, camera([0, 0, 0], 0));
  assert.equal(flare.material.depthTest, true, "3D source with occlusion");
  assert.ok(flare.material.uniforms.uDepth.value > -1 && flare.material.uniforms.uDepth.value < 1);

  flare.properties.positioning.sourceType.set(0);
  flare.update(0);
  flare.quad.onBeforeRender({}, null, camera([0, 0, 0], 0));
  assert.equal(flare.material.depthTest, false, "screen-space source has no depth");
});

test("the same time and scene state always produce the same uniforms", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 3 });
  placeFlare(flare, [2, 1, -12]);
  const render = () => {
    flare.update(7.5);
    flare.quad.onBeforeRender({}, null, camera([0.5, 0, 0], 5));
    return uniformSnapshot(flare);
  };
  const first = render();
  flare.update(100);
  flare.quad.onBeforeRender({}, null, camera([3, 0, 1], -20));
  assert.equal(render(), first);
});

test("live flares are tracked for isInUse and released on unload", () => {
  const { PZ } = buildEnv();
  const before = PZ.opticalflares.liveCount();
  const flare = createFlare(PZ, { objectType: 0 });
  assert.equal(PZ.opticalflares.isInUse(), true);
  assert.equal(PZ.opticalflares.liveCount(), before + 1);
  const material = flare.material;
  const quadGeometry = flare.quad.geometry;
  flare.unload();
  assert.equal(flare.isLive(), false);
  assert.equal(PZ.opticalflares.liveCount(), before);
  assert.equal(material.disposed, true, "material disposed");
  assert.equal(quadGeometry.disposed, true, "geometry disposed");
  assert.equal(flare.material, null);
  assert.equal(flare.threeObj.children.length, 0, "disposed quad detached");
});

test("the live flare registry does not retain an abandoned project", async () => {
  const { PZ } = buildEnv();
  const counts = [];
  let previous = 0;
  for (const n of [5, 10, 20]) {
    for (let i = previous; i < n; i++) createFlare(PZ);
    previous = n;
    await new Promise(resolve => setImmediate(resolve));
    counts.push(require("node:v8").queryObjects(PZ.object3d.optflares));
  }
  assert.deepEqual(counts, [0, 0, 0]);
  assert.equal(PZ.opticalflares.liveCount(), 0);
});

test("custom image textures are disposed on replacement and unload", () => {
  const { PZ, THREE } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  const assets = { load: value => ({ value }), unload() {} };
  flare.tryGetParentOfType = () => ({ assets });
  PZ.asset.image = class {
    constructor(asset) { this.asset = asset; }
    getTexture() { return new THREE.DataTexture(); }
  };
  const property = { get: () => "first" };
  flare.updateCustomTexture(property, "uCustom1", 0);
  const first = flare.material.uniforms.uCustom1.value;
  property.get = () => "second";
  flare.updateCustomTexture(property, "uCustom1", 0);
  assert.equal(first.disposed, true);
  const second = flare.material.uniforms.uCustom1.value;
  const white = flare._whiteTexture;
  flare.releaseCustomTextures();
  assert.equal(second.disposed, true);
  assert.equal(white.disposed, false, "shared fallback remains live");
  flare.unload();
  assert.equal(white.disposed, true);
});


test("render callbacks read established world matrices without a root update", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  placeFlare(flare, [0, 0, -10]);
  flare.threeObj.updateWorldMatrix = undefined;
  let updated = false;
  flare.threeObj.parent = { parent: null, updateMatrixWorld(force) { updated = force; } };
  flare.update(0);
  flare.quad.onBeforeRender({}, null, camera([0, 0, 0], 0));
  assert.equal(updated, false);
  assert.ok(flare.material.uniforms.uBrightness.value > 0);
});

test("element identity always reads a concrete frame and loading replaces default keys", () => {
  const { PZ } = buildEnv();
  const element = new PZ.object3d.optflares.element();
  const prop = element.properties.element.elementType;
  prop.get = (frame) => { assert.equal(frame, 0); return 3; };
  assert.equal(element.toJSON().type, 3);
  prop.keyframes = [{ frame: 0, value: 0 }];
  const load = prop.load;
  prop.load = function (data) {
    assert.equal(this.keyframes.length, 0, "old default keys removed before CM3 load appends saved keys");
    load.call(this, data);
  };
  element.load({ properties: { element: { elementType: 3 } } });
});

test("a new flare starts off-axis for the default CM3 camera, spread across the frame", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  const world = flare.properties.position.get();
  const view = viewMatrix([0, 0, 80], 0);
  const proj = perspective(60, 16 / 9, 0.1, 5000);
  const ndc = PZ.opticalflares.math.projectPoint(world, view, proj);
  // About 62% of the way from the centre to the upper-left corner.
  assert.ok(Math.abs(ndc.x + 0.62) < 0.02, "left of centre, about 62% of the way: " + ndc.x);
  assert.ok(Math.abs(ndc.y - 0.62) < 0.02, "above centre, about 62% of the way: " + ndc.y);
  assert.equal(flare.properties.flareSetup.brightness.get(), 70, "new flares start at 70% brightness");
  assert.equal(flare.properties.flareSetup.scale.get(), 75, "new flares start at 75% scale");
  assert.equal(flare.properties.positioning.sourceType.get(), 1, "the source stays Object 3D");
});

test("saved positions load unchanged, including the origin", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  const saved = JSON.parse(JSON.stringify(flare));
  saved.properties.position = [0, 0, 0];
  const loaded = new PZ.object3d.optflares();
  loaded.type = 13;
  loaded.load(saved);
  assert.deepEqual(loaded.properties.position.get(), [0, 0, 0]);
});

test("a saved empty stack stays empty; only a missing stack gets the default preset", () => {
  const { PZ } = buildEnv();
  const fresh = createFlare(PZ, { objectType: 0 });
  assert.equal(fresh.stack.length, 15, "a new object starts from the default preset");

  const saved = JSON.parse(JSON.stringify(fresh));
  saved.stack = [];
  const empty = new PZ.object3d.optflares();
  empty.type = 13;
  empty.load(saved);
  assert.equal(empty.stack.length, 0, "the saved empty stack is respected");
  empty.update(0);
  assert.equal(empty.material.uniforms.uElementCount.value, 0, "renders no elements");
  assert.deepEqual(JSON.parse(JSON.stringify(empty)).stack, [], "saves an empty stack again");

  const withoutField = JSON.parse(JSON.stringify(fresh));
  delete withoutField.stack;
  const defaults = new PZ.object3d.optflares();
  defaults.type = 13;
  defaults.load(withoutField);
  assert.equal(defaults.stack.length, 15, "a missing stack field still gets the preset");
});

test("the non-glow elements fade out when the source and centre coincide", () => {
  const { PZ } = buildEnv();
  const source = fs.readFileSync(path.join(flaresDir, "optflares-shaders.js"), "utf8");
  assert.ok(source.includes("float axisFade = smoothstep(0.0, 0.02, axisLen);"), "shader fades by axis length");
  assert.ok(source.includes('"c *= (etype == 0) ? 1.0 : axisFade;"'), "the glow keeps full intensity");
  assert.ok(PZ.opticalflares.math.axisFade(0) === 0);
});

function visibilityFlags(flare) {
  flare.update(0);
  const used = flare._dataD.slice(0, flare.stack.length * 4);
  return Array.from(used.filter((_, i) => i % 4 === 3));
}

test("zero opacity and zero size fold into the visibility flag the shader skips on", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 1 });
  assert.ok(visibilityFlags(flare).every((v) => v === 1), "all six anamorphic elements start visible");

  flare.stack[1].properties.element.opacity.set(0);
  assert.equal(visibilityFlags(flare)[1], 0, "zero opacity hides the element");
  assert.equal(flare.material.uniforms.uElementCount.value, 6, "middle elements keep the loop bound");

  flare.stack[2].properties.globalParams.scale.set(0);
  assert.equal(visibilityFlags(flare)[2], 0, "zero size hides the element");

  flare.stack[1].properties.element.opacity.set(100);
  flare.stack[2].properties.globalParams.scale.set(100);
  assert.ok(visibilityFlags(flare).every((v) => v === 1), "restoring values restores visibility");
});

test("ring elements and Ring-textured elements keep executing at zero opacity", () => {
  const { PZ } = buildEnv();
  // Sci-Fi Plasma stack[1] is the ring element (type 8).
  const flare = createFlare(PZ, { objectType: 4 });
  assert.equal(flare.stack[1].type, 8);
  flare.stack[1].properties.element.opacity.set(0);
  assert.equal(visibilityFlags(flare)[1], 1, "a zero-opacity ring still executes, preserving its pixels");

  flare.stack[0].properties.lensTexture.textureImage.set(3);
  flare.stack[0].properties.element.opacity.set(0);
  assert.equal(visibilityFlags(flare)[0], 1, "a zero-opacity Ring-textured element still executes");
  assert.equal(flare.quad.visible, true, "the quad still draws while a NaN-capable element is visible");
});

test("the element loop bound ends at the last visible element", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 1 });
  flare.update(0);
  assert.equal(flare.material.uniforms.uElementCount.value, 6, "all visible: the full stack runs");

  flare.stack[5].properties.element.enabled.set(0);
  flare.stack[4].properties.element.enabled.set(0);
  flare.update(0);
  assert.equal(flare.material.uniforms.uElementCount.value, 4, "trailing disabled elements leave the loop");
  assert.deepEqual(visibilityFlags(flare).slice(0, 4), [1, 1, 1, 1], "leading elements are untouched");

  flare.stack[5].properties.element.enabled.set(1);
  flare.update(0);
  assert.equal(flare.material.uniforms.uElementCount.value, 6, "reenabling restores the bound");
});

test("zero brightness or zero flare scale hides the whole quad for the frame", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 1 });
  flare.update(0);
  assert.equal(flare.quad.visible, true);

  flare.properties.flareSetup.brightness.set(0);
  flare.update(0);
  assert.equal(flare.quad.visible, false, "zero brightness draws nothing");
  flare.properties.flareSetup.brightness.set(70);
  flare.update(0);
  assert.equal(flare.quad.visible, true);

  flare.properties.flareSetup.scale.set(0);
  flare.update(0);
  assert.equal(flare.quad.visible, false, "zero scale draws nothing");
  flare.properties.flareSetup.scale.set(75);
  flare.update(0);
  assert.equal(flare.quad.visible, true);
});

test("the occlusion under-quad follows the same zero skip", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 1 });
  flare.properties.positioning.foreground.occlude.set(1);
  flare.properties.positioning.foreground.fade.set(50);
  flare.update(0);
  assert.equal(flare.underQuad.visible, true, "occlusion with fade shows the under-quad");

  flare.properties.flareSetup.brightness.set(0);
  flare.update(0);
  assert.equal(flare.quad.visible, false);
  assert.equal(flare.underQuad.visible, false, "zero brightness hides both quads");
});

test("a visible ring forbids the whole-quad zero skip", () => {
  const { PZ } = buildEnv();
  const flare = createFlare(PZ, { objectType: 4 });
  flare.properties.flareSetup.brightness.set(0);
  flare.update(0);
  assert.equal(flare.quad.visible, true, "a visible ring keeps the quad drawing to preserve its pixels");

  flare.stack[1].properties.element.enabled.set(0);
  flare.update(0);
  assert.equal(flare.quad.visible, false, "once the ring is hidden the skip applies");
});

test("blend mode changes apply as draw state without recompiling the program", () => {
  const { PZ, THREE } = buildEnv();
  const flare = createFlare(PZ, { objectType: 0 });
  assert.equal(flare.material.needsUpdate, undefined, "creating the material never flags a recompile");
  assert.equal(flare._appliedBlend, 0);

  flare.properties.global.blendMode.set(1);
  flare.update(0);
  assert.equal(flare.material.blendDst, THREE.OneMinusSrcColorFactor, "screen blending applies");
  assert.equal(flare.material.needsUpdate, undefined, "no recompile on blend change");
  assert.equal(flare.underMaterial.blendDst, THREE.OneMinusSrcColorFactor, "the under-quad follows");

  flare.properties.global.blendMode.set(2);
  flare.update(0);
  assert.equal(flare.material.blending, THREE.NormalBlending, "normal blending applies");
  assert.equal(flare.material.needsUpdate, undefined, "no recompile on blend change");

  flare.properties.global.blendMode.set(0);
  flare.update(0);
  assert.equal(flare.material.blendDst, THREE.OneFactor, "additive blending restores");
  assert.equal(flare.material.needsUpdate, undefined, "no recompile on blend change");
});

test("reloading a flare restores additive blending on the occlusion underlay", () => {
  const { PZ, THREE } = buildEnv();
  const flare = createFlare(PZ);
  flare.update(0);
  flare.unload();
  flare.load({ objectType: 0 });
  flare.update(0);
  assert.equal(flare.underMaterial.blending, THREE.CustomBlending);
  assert.equal(flare.underMaterial.blendSrc, THREE.OneFactor);
  assert.equal(flare.underMaterial.blendDst, THREE.OneFactor);
});
