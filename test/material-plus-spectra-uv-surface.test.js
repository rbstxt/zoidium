"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const installSurface = require("../plugins/material-plus/surface-runtime.js");
const legacyPbrUv = require("../plugins/material-plus/legacy-pbr-uv.js");

function spectralTools() {
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const newBuffer = size => new Uint8ClampedArray(size * size * 4);
  const luminanceAt = (buffer, index) => (buffer[index] * 0.3 + buffer[index + 1] * 0.59 + buffer[index + 2] * 0.11) / 255;
  const colorBuffer = (size, color) => {
    const buffer = newBuffer(size);
    const r = Math.round(clamp(color[0], 0, 1) * 255);
    const g = Math.round(clamp(color[1], 0, 1) * 255);
    const b = Math.round(clamp(color[2], 0, 1) * 255);
    for (let index = 0; index < buffer.length; index += 4) {
      buffer[index] = r; buffer[index + 1] = g; buffer[index + 2] = b; buffer[index + 3] = 255;
    }
    buffer.uniform = true;
    return buffer;
  };
  const spectra = require("../plugins/material-plus/graph-spectra.js")({ newBuffer, clamp, luminanceAt, colorBuffer });
  return { ...spectra, clamp, newBuffer, luminanceAt, colorBuffer };
}

function fillPixels(size, colorAt) {
  const buffer = new Uint8ClampedArray(size * size * 4);
  for (let p = 0; p < size * size; p++) {
    const color = colorAt(p);
    buffer[p * 4] = color[0] * 255;
    buffer[p * 4 + 1] = color[1] * 255;
    buffer[p * 4 + 2] = color[2] * 255;
    buffer[p * 4 + 3] = 255;
  }
  return buffer;
}

test("wavelengthColor covers the visible spectrum with clamped intensity", () => {
  const s = spectralTools();
  const red = s.wavelengthColor(650);
  assert.deepEqual(red, [1, 0, 0]);
  const green = s.wavelengthColor(520);
  assert.ok(green[1] > 0.9 && green[0] > 0.1 && green[2] === 0);
  const violet = s.wavelengthColor(400);
  assert.ok(violet[0] > 0.4 && violet[1] === 0 && violet[2] > 0.6);
  assert.deepEqual(s.wavelengthColor(380), [0.3, 0, 0.3]);
  assert.deepEqual(s.wavelengthColor(200), [0, 0, 0]);
  assert.deepEqual(s.wavelengthColor(900), [0, 0, 0]);
  const target = [9, 9, 9];
  assert.equal(s.wavelengthColor(550, target), target);
  assert.ok(target[1] > 0.9 && target[0] > 0.4 && target[2] === 0);
  const uniform = s.uniformPixels(3, [0.2, 0.4, 0.6]);
  assert.equal(uniform.length, 36);
  assert.equal(uniform.uniform, true);
  assert.deepEqual(Array.from(uniform.slice(0, 4)), [51, 102, 153, 255]);
});

test("rgbSpectrumBuffer handles no input, uniform input, pixel input, and per-pixel wavelength fields", () => {
  const s = spectralTools();
  const size = 4;
  const noInput = s.rgbSpectrumBuffer(size, null, { wavelength: 520 });
  const expectedNoInput = s.colorBuffer(size, s.wavelengthColor(520));
  assert.deepEqual(noInput, expectedNoInput);
  assert.equal(noInput.uniform, true);

  const uniformInput = s.colorBuffer(size, [0.5, 0.5, 0.5]);
  uniformInput.uniform = true;
  const uniform = s.rgbSpectrumBuffer(size, uniformInput, { wavelength: 550 });
  assert.equal(uniform.uniform, true);
  const center = s.clamp(380 + s.luminanceAt(uniformInput, 0) * 400 + 550 - 550, 380, 780);
  const expectedUniform = fillPixels(size, () => s.wavelengthColor(center));
  assert.deepEqual(Array.from(uniform), Array.from(expectedUniform));

  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let p = 0; p < size * size; p++) {
    const v = Math.round((p / (size * size - 1)) * 255);
    pixels[p * 4] = v; pixels[p * 4 + 1] = v; pixels[p * 4 + 2] = v; pixels[p * 4 + 3] = 255;
  }
  const nonUniform = s.rgbSpectrumBuffer(size, pixels, { wavelength: 600 });
  const expectedNonUniform = fillPixels(size, p => {
    const index = p * 4;
    return s.wavelengthColor(s.clamp(380 + s.luminanceAt(pixels, index) * 400 + 600 - 550, 380, 780));
  });
  assert.deepEqual(nonUniform, expectedNonUniform);

  const wavelengths = Array.from({ length: size * size }, (_, p) => 420 + p * 15);
  const params = { _pixel: 0, _fields: { wavelength: true } };
  Object.defineProperty(params, "wavelength", { get() { return wavelengths[this._pixel / 4]; } });
  const field = s.rgbSpectrumBuffer(size, null, params);
  assert.deepEqual(field, fillPixels(size, p => s.wavelengthColor(wavelengths[p])));
});

test("gaussianSpectrumBuffer matches spectral integration for cached and linked fields", () => {
  const s = spectralTools();
  const size = 4;
  const gaussian = s.gaussianSpectrumColor(550, 60);
  assert.ok(gaussian[1] > 0.6 && gaussian[0] > 0.1 && gaussian[1] > gaussian[2]);
  const violet = s.gaussianSpectrumColor(420, 30);
  assert.ok(violet[2] > violet[1] && violet[0] > 0.2);
  const noInput = s.gaussianSpectrumBuffer(size, null, { center: 500, width: 40 });
  assert.deepEqual(noInput, s.colorBuffer(size, s.gaussianSpectrumColor(500, 40)));

  const uniformInput = s.colorBuffer(size, [0.25, 0.5, 0.75]);
  const uniform = s.gaussianSpectrumBuffer(size, uniformInput, { center: 550, width: 80 });
  assert.equal(uniform.uniform, true);
  const uniformCenter = s.clamp(380 + s.luminanceAt(uniformInput, 0) * 400 + 550 - 550, 380, 780);
  assert.deepEqual(Array.from(uniform), Array.from(fillPixels(size, () => s.gaussianSpectrumColor(uniformCenter, 80))));

  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let p = 0; p < size * size; p++) {
    pixels[p * 4] = p * 16; pixels[p * 4 + 1] = 255 - p * 10; pixels[p * 4 + 2] = 80 + p * 5; pixels[p * 4 + 3] = 255;
  }
  const staticParams = { center: 540, width: 70 };
  const cached = s.gaussianSpectrumBuffer(size, pixels, staticParams);
  const expected = fillPixels(size, p => {
    const center = s.clamp(380 + s.luminanceAt(pixels, p * 4) * 400 + 540 - 550, 380, 780);
    return s.gaussianSpectrumColor(center, 70);
  });
  assert.deepEqual(cached, expected, "cache shares repeated luminance levels");

  const fieldSize = 65;
  const centers = Array.from({ length: fieldSize * fieldSize }, (_, p) => 380 + (p % 401) * 0.5);
  const widths = Array.from({ length: fieldSize * fieldSize }, (_, p) => 20 + (p % 137) * 0.25);
  const fieldParams = { _pixel: 0, _fields: { center: true, width: true } };
  Object.defineProperty(fieldParams, "center", { get() { return centers[this._pixel / 4]; } });
  Object.defineProperty(fieldParams, "width", { get() { return widths[this._pixel / 4]; } });
  const linked = s.gaussianSpectrumBuffer(fieldSize, null, fieldParams);
  const expectedLinked = fillPixels(fieldSize, p => s.gaussianSpectrumColor(centers[p], widths[p]));
  assert.deepEqual(linked, expectedLinked);
});

test("blackbodyBuffer evaluates clamped Kelvin colors uniformly and per pixel", () => {
  const s = spectralTools();
  assert.deepEqual(s.blackbodyColor(500), s.blackbodyColor(1000));
  assert.deepEqual(s.blackbodyColor(1000), [1, s.clamp((99.4708025861 * Math.log(10) - 161.1195681661) / 255, 0, 1), 0]);
  const hot = s.blackbodyColor(6600);
  assert.ok(Math.abs(hot[0] - 1) < 1e-6 && hot[1] > 0.8 && hot[2] === 1);
  const blue = s.blackbodyColor(40000);
  assert.ok(blue[0] < 0.8 && blue[1] < 0.9 && blue[2] === 1);
  assert.deepEqual(s.blackbodyColor(100000), s.blackbodyColor(40000));

  const size = 4;
  const noInput = s.blackbodyBuffer(size, null, { temperature: 4000 });
  assert.deepEqual(noInput, fillPixels(size, () => s.blackbodyColor(4000)));
  const uniformInput = s.colorBuffer(size, [0.5, 0.5, 0.5]);
  const uniform = s.blackbodyBuffer(size, uniformInput, { temperature: 4000 });
  assert.deepEqual(uniform, fillPixels(size, () => s.blackbodyColor(1000 + s.luminanceAt(uniformInput, 0) * 39000)));

  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let p = 0; p < size * size; p++) {
    const v = p * 16;
    pixels[p * 4] = v; pixels[p * 4 + 1] = v; pixels[p * 4 + 2] = v; pixels[p * 4 + 3] = 255;
  }
  const perPixel = s.blackbodyBuffer(size, pixels, { temperature: 4000 });
  assert.deepEqual(perPixel, fillPixels(size, p => s.blackbodyColor(1000 + s.luminanceAt(pixels, p * 4) * 39000)));

  const temps = Array.from({ length: size * size }, (_, p) => (p % 2 ? 1500 : 20000));
  const params = { _pixel: 0, _fields: { temperature: true } };
  Object.defineProperty(params, "temperature", { get() { return temps[this._pixel / 4]; } });
  assert.deepEqual(s.blackbodyBuffer(size, null, params), fillPixels(size, p => s.blackbodyColor(temps[p])));
});

test("legacy PBR+ UV handling restores native coordinates only for saved legacy materials", () => {
  const calls = [];
  const layout = {
    ensureMaterial(material) { calls.push(["ensure", material]); },
    releaseMaterial(material) { calls.push(["release", material]); },
  };
  const current = { type: "pbrplus", zoidiumUvMode: "current", threeObj: { __zoidiumUvLayout: true } };
  legacyPbrUv.ensureMaterial(current, layout);
  assert.deepEqual(calls.map(call => call[0]), ["ensure"]);
  calls.length = 0;

  const nodes = { type: "nodes", zoidiumUvMode: "legacy", threeObj: {} };
  legacyPbrUv.ensureMaterial(nodes, layout);
  assert.deepEqual(calls.map(call => [call[0], call[1]]), [["ensure", nodes]]);
  calls.length = 0;

  const legacy = { type: "pbrplus", zoidiumUvMode: "legacy", threeObj: { __zoidiumUvLayout: true } };
  legacyPbrUv.ensureMaterial(legacy, layout);
  assert.equal(legacy.threeObj.__zoidiumUvLayout, undefined);
  assert.deepEqual(calls.map(call => [call[0], call[1]]), [["release", legacy]]);
  calls.length = 0;

  const detached = { type: "pbrplus", zoidiumUvMode: "legacy", threeObj: null };
  assert.doesNotThrow(() => legacyPbrUv.ensureMaterial(detached, layout));
  assert.deepEqual(calls.map(call => [call[0], call[1]]), [["release", detached]]);
});

function fakeSurface() {
  const PZ = {
    property: { type: { NUMBER: 0, VECTOR2: 1, VECTOR3: 2, VECTOR4: 3, COLOR: 4, GRADIENT: 5, OPTION: 6, TEXT: 7, ASSET: 8, LIST: 9 } },
    asset: { type: { IMAGE: "image" } },
  };
  const NOOP = () => {};
  class Vec {
    constructor(...values) { this.values = values; this.repeat = { set: NOOP }; this.offset = { set: NOOP }; this.center = { set: NOOP }; }
    set(...values) { this.values = values; return this; }
  }
  const THREE = {
    ClampToEdgeWrapping: 1, RepeatWrapping: 2, MirroredRepeatWrapping: 3,
    LinearFilter: 1006, LinearMipMapLinearFilter: 1008, LinearMipmapLinearFilter: 1008,
    RGBAFormat: 4, Vector2: Vec, Vector3: Vec, Vector4: Vec,
    MeshStandardMaterial: class {}, MeshPhysicalMaterial: class {},
    CanvasTexture: class { constructor(image) { this.image = image; this.repeat = { set: NOOP }; } dispose() {} },
    DataTexture: class { constructor(data) { this.data = data; } dispose() {} },
  };
  const nodes = {
    parse: value => (typeof value === "string" ? JSON.parse(value) : value),
    dependencySignature: () => [],
    prepareImages: async () => {},
    editor: null,
  };
  const document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createImageData: () => ({ data: {} }), putImageData() {} }) }) };
  const definitions = {};
  const properties = { addAll(defs) { Object.assign(definitions, defs); } };
  const makeProperty = definition => {
    if (definition.group) {
      const value = definition.objects ? definition.objects.map(object => object.value) : definition.value;
      return { get: () => value };
    }
    return { get: () => definition.value };
  };
  for (const [key, definition] of Object.entries({})) properties[key] = makeProperty(definition);
  const donor = { properties };
  installSurface.call(donor, PZ, THREE, nodes, document);
  return { donor, PZ, THREE, nodes, definitions };
}

function property(value) { return { get: () => value }; }

test("surface runtime update writes every uniform and honours string options and rate", () => {
  const noop = () => {};
  const { donor, THREE } = fakeSurface();
  const map = new THREE.Vector2(0, 0);
  map.repeat = { value: null, set(x, y) { this.value = [x, y]; } };
  map.offset = { value: null, set(x, y) { this.value = [x, y]; } };
  map.center = { value: null, set(x, y) { this.value = [x, y]; } };
  const normal = { repeat: { set: noop }, offset: { set: noop }, center: { set: noop }, rotation: 0 };
  const bump = { repeat: { set: noop }, offset: { set: noop }, center: { set: noop }, rotation: 0 };
  const color = { rgb: null, setRGB(...rgb) { this.rgb = rgb; } };
  const emissive = { rgb: null, setRGB(...rgb) { this.rgb = rgb; } };
  donor.threeObj = { map, normalMap: normal, bumpMap: bump, color, emissive, opacity: 1, bumpScale: 1, clearCoat: 0, clearCoatRoughness: 0, envMapIntensity: 0 };
  const uniform = () => ({ value: new THREE.Vector3() });
  const pair = () => ({ value: new THREE.Vector2() });
  donor.pzUniforms = {
    uPzColor: uniform(), uPzRampFactor: { value: 1 }, uPzRepeat: pair(), uPzOffset: pair(),
    uPzCenter: pair(), uPzRotation: { value: 0 }, uPzProjRotation: uniform(), uPzProjScale: uniform(),
    uPzProjTranslate: uniform(), uPzFresnelColor: uniform(), uPzFresnelPower: { value: 0 }, uPzFresnelMix: { value: 0 },
    uPzAOIntensity: { value: 0 }, uPzAODistance: { value: 0 }, uPzAOColor: uniform(), uPzCelSteps: { value: 0 },
    uPzCelSmoothness: { value: 0 }, uPzCelSpecularSteps: { value: 0 }, uPzSpecularStrength: { value: 0 },
    uPzSpecularEnabled: { value: 0 }, uPzSpecularOpacity: { value: 0 },
  };
  Object.assign(donor.properties, {
    opacity: property(0.8), bumpStrength: property(0.4), reflReflection: property("1"),
    reflReflectionStrength: property(0.5), reflReflectionOpacity: property(0.6), reflReflectionRoughness: property(0.25),
    reflGlobalReflectionBrightness: property(1.4), color: property([0.1, 0.2, 0.3]), rampFactor: property(0.5),
    repeat: property([2, 3]), offset: property([0.25, 0.5]), center: property([0.5, 0.25]), rotation: property(0.2),
    projRotation: property([0.1, 0.2, 0.3]), projScale: property([2, 3, 4]), projLockAspect: property("1"),
    projTranslate: property([5, 6, 7]), emissive: property([0.2, 0.4, 0.6]),
    fresnelColor: property([0.7, 0.8, 0.9]), fresnelPower: property(3), fresnelMixStrength: property(0.4),
    aoIntensity: property(0.35), aoDistance: property(2.5), aoColor: property([0.2, 0.2, 0.2]),
    celSteps: property(5), celSmoothness: property(0.15), celSpecularSteps: property(7),
    reflSpecularStrength: property(1.2), reflSpecular: property("1"), reflSpecularOpacity: property(0.9),
  });
  donor.parentProject = { sequence: { properties: { rate: { get: () => 60 } } } };
  donor.graphBakeKey = time => "key:" + time;
  const baked = [];
  donor.bakeGraph = time => { baked.push(time); donor.pzBakeKey = donor.graphBakeKey(time); };
  donor.update(30);
  assert.equal(donor.pzTime, 0.5);
  assert.deepEqual(baked, [0.5]);
  donor.update(30);
  assert.deepEqual(baked, [0.5], "unchanged graph key does not rebake");
  donor.update(45);
  assert.deepEqual(baked, [0.5, 0.75]);
  donor.pzBaking = true;
  donor.update(60);
  assert.deepEqual(baked, [0.5, 0.75], "a bake in progress is not restarted");
  donor.pzBaking = false;

  assert.equal(donor.threeObj.opacity, 0.8);
  assert.equal(donor.threeObj.bumpScale, 0.4);
  assert.ok(Math.abs(donor.threeObj.clearCoat - 0.3) < 1e-12);
  assert.equal(donor.threeObj.clearCoatRoughness, 0.25);
  assert.equal(donor.threeObj.envMapIntensity, 1.4);
  assert.deepEqual(donor.threeObj.color.rgb, [1, 1, 1]);
  assert.deepEqual(donor.threeObj.emissive.rgb, [0.2, 0.4, 0.6]);
  assert.deepEqual(donor.pzUniforms.uPzColor.value.values, [0.1, 0.2, 0.3]);
  assert.equal(donor.pzUniforms.uPzRampFactor.value, 0.5);
  assert.deepEqual(map.repeat.value, [2, 3]);
  assert.deepEqual(map.offset.value, [0.25, 0.5]);
  assert.deepEqual(map.center.value, [0.5, 0.25]);
  assert.equal(map.rotation, 0.2);
  assert.deepEqual(donor.pzUniforms.uPzRepeat.value.values, [2, 3]);
  assert.deepEqual(donor.pzUniforms.uPzOffset.value.values, [0.25, 0.5]);
  assert.deepEqual(donor.pzUniforms.uPzCenter.value.values, [0.5, 0.25]);
  assert.equal(donor.pzUniforms.uPzRotation.value, 0.2);
  assert.deepEqual(donor.pzUniforms.uPzProjRotation.value.values, [0.1, 0.2, 0.3]);
  assert.deepEqual(donor.pzUniforms.uPzProjScale.value.values, [2, 2, 2], "locked aspect uses X scale for all axes");
  assert.deepEqual(donor.pzUniforms.uPzProjTranslate.value.values, [5, 6, 7]);
  assert.deepEqual(donor.pzUniforms.uPzFresnelColor.value.values, [0.7, 0.8, 0.9]);
  assert.equal(donor.pzUniforms.uPzFresnelPower.value, 3);
  assert.equal(donor.pzUniforms.uPzFresnelMix.value, 0.4);
  assert.equal(donor.pzUniforms.uPzAOIntensity.value, 0.35);
  assert.equal(donor.pzUniforms.uPzAODistance.value, 2.5);
  assert.deepEqual(donor.pzUniforms.uPzAOColor.value.values, [0.2, 0.2, 0.2]);
  assert.equal(donor.pzUniforms.uPzCelSteps.value, 5);
  assert.equal(donor.pzUniforms.uPzCelSmoothness.value, 0.15);
  assert.equal(donor.pzUniforms.uPzCelSpecularSteps.value, 7);
  assert.equal(donor.pzUniforms.uPzSpecularStrength.value, 1.2);
  assert.equal(donor.pzUniforms.uPzSpecularEnabled.value, 1);
  assert.equal(donor.pzUniforms.uPzSpecularOpacity.value, 0.9);

  donor.properties.projLockAspect = property("0");
  donor.properties.projScale = property([2, 3, 4]);
  donor.pzFresnel = { color: [1, 0, 0], power: 9, mix: 0.1 };
  donor.pzUniforms.uPzFresnelColor.value.values = null;
  donor.update(30);
  assert.deepEqual(donor.pzUniforms.uPzProjScale.value.values, [2, 3, 4]);
  assert.equal(donor.pzUniforms.uPzFresnelPower.value, 3, "a graph Fresnel node wins over channel controls");

  const time = donor.pzTime;
  donor.properties.zoidiumClockOffset = 30; // The clip lost 30 frames at its start.
  donor.update(0);
  assert.equal(donor.pzTime, time);
});

test("surface runtime accepts detached materials and defaults the project rate to 30", () => {
  const { donor, THREE } = fakeSurface();
  donor.threeObj = {
    map: null, normalMap: null, bumpMap: null,
    color: { setRGB() {} }, emissive: { setRGB() {} },
  };
  const vector = () => ({ value: new THREE.Vector3() });
  const pair = () => ({ value: new THREE.Vector2() });
  donor.pzUniforms = {
    uPzColor: vector(), uPzRampFactor: { value: 1 }, uPzRepeat: pair(), uPzOffset: pair(),
    uPzCenter: pair(), uPzRotation: { value: 0 }, uPzProjRotation: vector(), uPzProjScale: vector(),
    uPzProjTranslate: vector(), uPzFresnelColor: vector(), uPzFresnelPower: { value: 0 }, uPzFresnelMix: { value: 0 },
    uPzAOIntensity: { value: 0 }, uPzAODistance: { value: 0 }, uPzAOColor: vector(), uPzCelSteps: { value: 0 },
    uPzCelSmoothness: { value: 0 }, uPzCelSpecularSteps: { value: 0 }, uPzSpecularStrength: { value: 0 },
    uPzSpecularEnabled: { value: 0 }, uPzSpecularOpacity: { value: 0 },
  };
  for (const key of [
    "opacity", "bumpStrength", "reflReflection", "reflReflectionStrength", "reflReflectionOpacity",
    "reflReflectionRoughness", "reflGlobalReflectionBrightness", "color", "rampFactor", "repeat", "offset",
    "center", "rotation", "projRotation", "projScale", "projLockAspect", "projTranslate", "emissive",
    "fresnelColor", "fresnelPower", "fresnelMixStrength", "aoIntensity", "aoDistance", "aoColor",
    "celSteps", "celSmoothness", "celSpecularSteps", "reflSpecularStrength", "reflSpecular", "reflSpecularOpacity",
  ]) donor.properties[key] = property(0);
  donor.properties.color = property([0, 0, 0]);
  donor.properties.emissive = property([0, 0, 0]);
  donor.properties.fresnelColor = property([0, 0, 0]);
  donor.properties.aoColor = property([0, 0, 0]);
  donor.properties.repeat = property([1, 1]);
  donor.properties.offset = property([0, 0]);
  donor.properties.center = property([0, 0]);
  donor.properties.projRotation = property([0, 0, 0]);
  donor.properties.projScale = property([1, 1, 1]);
  donor.properties.projTranslate = property([0, 0, 0]);
  Object.defineProperty(donor, "parentProject", {
    configurable: true,
    get() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
  });
  donor.graphBakeKey = () => "key";
  donor.bakeGraph = () => {};
  assert.doesNotThrow(() => donor.update(15));
  assert.equal(donor.pzTime, 15 / 30);
});
