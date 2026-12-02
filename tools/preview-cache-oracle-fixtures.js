"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { root } = require("./preview-cache-approvals");
const copy = value => JSON.parse(JSON.stringify(value));
const scalar = (value, end) => ({ animated: end !== undefined, keyframes: [
  { frame: 0, value, tween: 1 }, ...(end === undefined ? [] : [{ frame: 48, value: end, tween: 1 }]),
] });
const vector = (value, end) => ({ objects: value.map((v, i) => scalar(v, end?.[i])) });
function box() {
  return { type: 0, objectType: 1, properties: { geometryProperties: { box_size: [24, 16, 10] },
    position: vector([-15, 0, 0], [15, 6, 0]), rotation: vector([12, 20, 0], [12, 80, 25]) },
  material: { type: "singlecolor", properties: { color: vector([0.8, 0.25, 0.12]) } } };
}
function project(objects = [box()], effects = [], adjustment = false) {
  const clip = object => ({ start: 0, length: 60, properties: {}, object });
  const tracks = [{ type: 0, clips: [clip({ type: 4, properties: { background: [0.03, 0.06, 0.11] },
    effects: adjustment ? [] : effects, objects: [{ type: 6, objectType: 1 }, ...objects] })] }];
  if (adjustment) tracks.push({ type: 0, clips: [clip({ type: 1, effects })] });
  return { assets: {}, media: [], sequence: { properties: { resolution: [1280, 720], rate: 30 },
    length: 60, videoTracks: tracks, audioTracks: [], clipLinks: { links: {}, seed: 0 } } };
}
function fixtures() {
  const result = [];
  const add = (plugin, name, data, extra = {}) => result.push({ plugin, name, data, ...extra });
  const manifest = folder => JSON.parse(fs.readFileSync(path.join(root, "plugins", folder, "manifest.json"), "utf8"));
  const native = manifest("native-fx");
  for (const effect of native.nativeEffects) {
    const properties = { enabled: scalar(1) };
    const overrides = { timeoffset: { offset: 3 }, posterizetime: { rate: 12 },
      timeremap: { speed: 50 },
      echo: { echoes: 3, delay: 2 }, timedifference: { offset: 0.1 }, ccwidetime: { forwardSteps: 2, backwardSteps: 2 },
      smartmotionblur: { amount: 0.5 }, cardwipe: { transition: 35 }, ccpageturn: { foldPosition: 0.4 } };
    for (const [key, value] of Object.entries(overrides[effect.id] || {})) properties[key] = scalar(value);
    add(native.id, effect.id, project([box()], [{ type: effect.id, properties }], true), {
      liveOnly: ["timeoffset", "posterizetime"].includes(effect.id),
    });
  }
  // Time Remap must run its remap, freeze and frame-mix paths in the oracle,
  // not only the identity defaults the manifest entry generates.
  const timeRemapProperties = settings => Object.fromEntries(
    Object.entries({ enabled: 1, ...settings }).map(([key, value]) => [key, scalar(value)]));
  add(native.id, "timeremap-mix", project([box()], [{ type: "timeremap",
    properties: timeRemapProperties({ speed: 50, blend: 1 }) }], true));
  add(native.id, "timeremap-remap-freeze", project([box()], [{ type: "timeremap",
    properties: timeRemapProperties({ mode: 1, remap: 1, sourceTime: 0.4 }) }], true));
  for (const mode of [1, 2]) {
    add(native.id, "smartmotionblur-mode-" + mode, project([box()], [{ type: "smartmotionblur",
      properties: { reconstruction: scalar(mode), amount: scalar(0.5), quality: scalar(0) } }], true));
  }
  const ccfx = manifest("ccfx");
  const shaderData = effect => {
    const data = JSON.parse(fs.readFileSync(path.join(root, effect.preset.split("?")[0]), "utf8"));
    const shader = fs.readFileSync(path.join(root, effect.shader.split("?")[0]), "utf8");
    for (const property of data.customProperties || []) {
      if (property.properties?.name === "wipePercent") Object.assign(property, scalar(0.25, 0.75));
      if (effect.id.includes("-transitions-")) {
        const settings = { borderWidth: 0.04, borderSoftness: 0.01, gradAdd: 0.2, edgeSoftness: 0.02 };
        if (Object.hasOwn(settings, property.properties?.name)) Object.assign(property, scalar(settings[property.properties.name]));
      }
    }
    data.properties.fragShader = shader + "\n// @zoidium-plugin " + JSON.stringify({
      id: ccfx.id, name: ccfx.name, author: ccfx.author, version: ccfx.version, effect: effect.id,
    });
    return data;
  };
  for (const effect of ccfx.effects) add(ccfx.id, effect.id, project([box()], [shaderData(effect)]));
  const sampleDefinition = require("../plugins/shader-plus/kinds.js").KINDS.timeSample.create();
  const sampleShader = "precision highp float;\nuniform sampler2D Past;\nvarying vec2 vUvScaled;\nvoid main(){gl_FragColor=texture2D(Past,vUvScaled);}";
  for (const adjustment of [false, true]) {
    const data = project([box()], [{ type: 1, properties: { fragShader: sampleShader }, customProperties: [
      { type: copy(sampleDefinition), properties: { name: "Past" }, ...scalar(-2, 2) },
    ] }], adjustment);
    add("shader-plus", adjustment ? "time-sample-adjustment" : "time-sample", data);
  }
  for (const kind of ["slider", "gradient", "curve", "palette", "text", "timeSample"]) {
    const definition = require("../plugins/shader-plus/kinds.js").KINDS[kind].create();
    const texture = ["gradient", "curve", "text", "timeSample"].includes(kind);
    const source = "precision highp float;\nuniform sampler2D tDiffuse;\nuniform " + (texture ? "sampler2D" : kind === "palette" ? "vec4" : "float") +
      " Input" + (kind === "palette" ? "[16]" : "") + ";\nvarying vec2 vUvScaled;\nvoid main(){gl_FragColor=" +
      (texture ? kind === "text" ? "texture2D(tDiffuse,vUvScaled)*texture2D(Input,vUvScaled).a" : "texture2D(Input,vUvScaled)" : kind === "palette" ? "texture2D(tDiffuse,vUvScaled)*Input[0]" : "texture2D(tDiffuse,vUvScaled)*Input") + ";}";
    add("shader-plus", kind === "timeSample" ? "zero-offset" : "legacy-" + kind,
      project([box()], [{ type: 1, properties: { fragShader: source }, customProperties: [
        { type: copy(definition), properties: { name: "Input" }, ...(definition.dynamic ? scalar(definition.value) : { value: definition.value }) },
      ] }]));
  }
  const { effectorEntryDefs } = require("../plugins/expresstext-plus/expresstext-properties");
  const propertyTypes = { NUMBER: 0, VECTOR3: 2, OPTION: 6, TEXT: 7 };
  const expressEntries = effectorEntryDefs({ property: { type: propertyTypes } });
  const expressSection = (name, values) => {
    const type = copy(expressEntries.find(entry => entry.name === name).type);
    return { type, objects: type.objects.map(definition => copy(values[definition.effectorKey] || {})) };
  };
  for (const folder of ["text-plus", "scene-plus", "trapcode-suite", "optical-flares", "expresstext-plus"]) {
    const m = manifest(folder);
    const entries = m.objectTypes.flatMap(group => group.list || []);
    for (const entry of entries) {
      const data = { ...copy(entry.data || {}), type: entry.type };
      if (folder === "text-plus") {
        data.objects = [{ type: 1, properties: { text: "CACHE", detail: 2 },
          material: { type: "singlecolor", properties: { color: vector([0.2, 0.65, 1]) } } }];
        data.characterProperties = { ...(data.characterProperties || {}), shakeAmplitude: scalar(0.25),
          charRotation: vector([0, 0, 0], [0, 0, 0.4]), delayPerCharacter: scalar(2),
          lastPosition: vector([0, 2, 0], [0, 6, 0]), amount: scalar(0, 1) };
        if (String(data.type).endsWith("character-material")) {
          data.frontMaterial = { type: "singlecolor", properties: { color: vector([0.1, 0.8, 0.3]) } };
          data.sideMaterial = { type: "singlecolor", properties: { color: vector([0.8, 0.1, 0.6]) } };
        }
      }
      if (folder === "scene-plus") {
        data.objects = [box()];
        data.properties = { ...data.properties, angle: scalar(0.2, 1.1), amount: scalar(2, 8),
          offsetPosition: vector([0, 0, 0], [3, 5, 0]) };
      }
      if (folder === "optical-flares") data.properties = { position: vector([-8, 0, 0], [8, 4, 0]) };
      if (folder === "expresstext-plus") {
        data.objects = [{ type: 1, properties: { text: "CACHE", detail: 2 },
          material: { type: "singlecolor", properties: { color: vector([0.2, 0.65, 1]) } } }];
        data.customProperties = [
          expressSection("Plain", { plainPosition: { objects: [scalar(0), { animated: true, keyframes: [
            { frame: 0, value: 0, tween: 1 }, { frame: 7, value: 0, tween: 1 },
            { frame: 8, value: 6, tween: 1 },
          ] }, scalar(0)] } }),
          expressSection("Delay", { delayStrength: scalar(100), delayMode: scalar(0) }),
        ];
      }
      const objects = [data];
      if (folder === "trapcode-suite" && String(data.type).includes("light")) {
        data.properties = { ...data.properties, position: vector([0, 0, 30]), target: vector([0, 0, 0]),
          intensity: scalar(8), width: scalar(60), height: scalar(60) };
        const subject = box(); subject.material.type = "custom"; objects.push(subject);
      }
      add(m.id, entry.name, project(objects));
    }
  }
  for (const type of [7, 8, 9]) add("effector-plus", "legacy-type-" + type,
    project([{ type, objects: [box()], properties: { angle: scalar(0.2, 1.1), amount: scalar(2, 8) }, repeaterProperties: {} }]));
  const camera = { type: "zoidium:camera-plus/camera", properties: {
    position: vector([-8, 0, 80], [8, 4, 80]), rotation: vector([0, 0, 0]),
  } };
  add("camera-plus", "scene-camera-animation", project([camera, box()]), { cameraCheck: "scene" });
  const sharedCamera = project();
  sharedCamera.sequence.videoTracks[0].track3d = true;
  sharedCamera.sequence.videoTracks.push({ type: 0, clips: [{ start: 0, length: 60,
    properties: {}, object: { type: 9, objects: [copy(camera)], effects: [] } }] });
  add("camera-plus", "shared-camera-animation", sharedCamera, { cameraCheck: "shared" });

  const source = project();
  source.sequence.videoTracks[0].clips[0].object.objects[1].material.properties.color = vector([0.1, 0.8, 0.3]);
  source.sequence.videoTracks[0].clips[0].object.objects[1].properties.position = vector([-35, 12, 0], [-5, 18, 0]);
  source.sequence.videoTracks[0]._zoidiumLayerInputId = "oracle-source";
  source.sequence.videoTracks.push({ type: 0, _zoidiumLayerInputId: "oracle-consumer", clips: [{
    start: 0, length: 60, properties: {}, object: { type: 4, properties: { background: [0.2, 0.05, 0.1] },
      objects: [{ type: 6, objectType: 1 }, box()], effects: [{ type: "layerinput",
      properties: { source: "track:id:oracle-source", opacity: scalar(0.7) } }] },
  }] });
  add("layer-input", "animated-source", source, { sourceEdit: true });
  const nested = copy(source);
  nested.media.push({ properties: { name: "Oracle nested" }, assets: [], data: [copy(nested.sequence.videoTracks[0])],
    comp: { id: "oracle-nested", clipLinks: null } });
  nested.sequence.videoTracks[0].clips[0].object = { type: 2, compId: "oracle-nested", offset: 0,
    properties: {}, effects: [], objects: [] };
  add("layer-input", "nested-source", nested, { nestedEdit: true });
  const displacement = copy(source);
  displacement.sequence.videoTracks[0].clips[0].object.properties.background = [1, 1, 1];
  const detail = displacement.sequence.videoTracks[1].clips[0].object.objects;
  for (let i = 0; i < 8; i++) {
    const stripe = box();
    stripe.properties.geometryProperties.box_size = [3, 36, 10];
    stripe.properties.position = vector([-35 + i * 10, 0, 0]);
    detail.push(stripe);
  }
  displacement.sequence.videoTracks[1].clips[0].object.effects = [{ type: "layerinputdisplacement",
    properties: { source: "track:id:oracle-source", amount: scalar(0.7), wrap: 1 } }];
  add("layer-input", "displacement-track", displacement, { sourceEdit: true });
  const timeDisplacement = copy(source);
  timeDisplacement.sequence.videoTracks[1].clips[0].object.effects = [{ type: "timedisplacement",
    properties: { source: "track:id:oracle-source", maxTime: scalar(0.5), resolution: scalar(4) } }];
  add("layer-input", "time-displacement-track", timeDisplacement, { sourceEdit: true });
  const material = copy(source);
  const consumerScene = material.sequence.videoTracks[1].clips[0].object;
  consumerScene.effects = [];
  consumerScene.objects[1].material = { type: "layersource", properties: { source: "track:id:oracle-source" } };
  add("layer-input", "material-track", material, { sourceEdit: "material" });
  for (const [name, base, kind] of [
    ["effect-image", source, "effect"], ["displacement-image", displacement, "effect"],
    ["time-displacement-image", timeDisplacement, "effect"], ["material-image", material, "material"],
  ]) {
    const data = copy(base);
    for (const id of ["oracle-image-a", "oracle-image-b"]) {
      data.assets[id] = { sha256: id, source: 1, filename: id + ".png" };
    }
    const scene = data.sequence.videoTracks[1].clips[0].object;
    const consumer = kind === "material" ? scene.objects[1].material : scene.effects[0];
    consumer.properties.source = "image";
    consumer.properties.sourceImage = "oracle-image-a";
    add("layer-input", name, data, { imageEdit: kind });
  }
  for (const mode of ["source", "masks", "effects-masks"]) {
    const shader = copy(source);
    shader.sequence.videoTracks[1].clips[0].object.effects = [{ type: 1,
      properties: { fragShader: "precision highp float; uniform sampler2D Input; varying vec2 vUvScaled; void main(){gl_FragColor=texture2D(Input,vUvScaled);}" },
      customProperties: [{ type: { custom: true, type: 9, value: "", items: [],
        _zoidiumLayerSource: true, _zoidiumShaderLayerSource: true, _zoidiumLayerInputMode: mode },
      properties: { name: "Input" }, value: "track:id:oracle-source" }] }];
    add("layer-input", "shader-" + mode, shader, { sourceEdit: "shader", sourceMode: mode });
    if (mode === "source") {
      const modeEdit = copy(shader);
      modeEdit.sequence.videoTracks[0].clips[0].object.effects = [{ type: "radialblurspin",
        properties: { enabled: scalar(1), amount: scalar(1) } }];
      add("layer-input", "shader-source-mode-edit", modeEdit, { sourceModeEdit: true });
    }
  }

  const expr = project();
  expr.sequence.videoTracks[0].clips[0].object.objects[1].properties.position.objects[0] = {
    ...scalar(0), expression: "seedRandom(42); value + random() * 10 + time * fps",
  };
  add("expressions-plus", "seeded-time-fps", expr);
  const expressionAt = data => data.sequence.videoTracks[0].clips[0].object.objects[1].properties.position.objects;
  for (const [name, source] of [
    ["mutable-realm", "Math.counter = (Math.counter || 0) + 1; Math.counter"],
    ["array-prototype-counter", "Array.prototype.counter = (Array.prototype.counter || 0) + 1; Array.prototype.counter"],
    ["methods-counter", "methods.counter = (methods.counter || 0) + 1; methods.counter"],
    ["retargeted-push", "[].push.call(methods.x, 1); methods.x.length"],
  ]) {
    const data = copy(expr);
    expressionAt(data)[0].expression = source;
    add("expressions-plus", name, data, { rejectExpression: true });
  }
  const mixed = copy(expr);
  expressionAt(mixed)[1].expression = "methods.counter = (methods.counter || 0) + 1; methods.counter";
  add("expressions-plus", "mixed-stateful", mixed, { rejectExpression: true });
  add("expressions-plus", "stateful-edit", copy(expr), { expressionEdit: true });
  for (const [name, source] of [
    ["cross-property", 'thisComp.layer(1).object(2).property("rotation").value[1] + value'],
    ["sampling-loop", 'thisProperty.valueAtTime(time - thisComp.frameDuration) + loopOut(value)'],
    ["wiggle-local", 'let a = [1, 2]; a.push(3); function sum(x) { return x[0] + x[2]; } value + wiggle(1, 2) + sum(a)'],
  ]) {
    const data = copy(expr);
    expressionAt(data)[0].expression = source;
    add("expressions-plus", name, data);
  }
  const crossLayer = copy(expr);
  crossLayer.sequence.videoTracks[0].clips[0].object.properties.name = "Source";
  crossLayer.sequence.videoTracks.push(copy(crossLayer.sequence.videoTracks[0]));
  crossLayer.sequence.videoTracks[1].clips[0].object.properties.name = "Consumer";
  crossLayer.sequence.videoTracks[1].clips[0].object.objects[1].properties.position.objects[0].expression =
    'thisComp.layer(1).object(2).property("Position").value[0] + 5';
  add("expressions-plus", "cross-layer", crossLayer);
  const combined = copy(source);
  combined.sequence.videoTracks[0].clips[0].object.objects.unshift(copy(camera));
  combined.sequence.videoTracks[0].clips[0].object.objects[2].properties.position.objects[0].expression = "value + time * fps";
  combined.sequence.videoTracks[1].clips[0].object.effects.push({ type: 1,
    properties: { fragShader: sampleShader },
    customProperties: [{ type: copy(sampleDefinition), properties: { name: "Past" }, ...scalar(0) }] });
  for (const id of ["oracle-video", "oracle-video-2"]) {
    combined.assets[id] = { sha256: id, source: 1, filename: id + ".webm" };
    combined.sequence.videoTracks.push({ type: 0, clips: [{ start: 0, length: 60,
      properties: { media: id }, object: { type: 0, properties: {}, effects: [{ type: "linearcolorkey", properties: {} }] } }] });
  }
  add("expressions-plus", "combined-two-keyed-videos", combined, { syntheticVideo: true, combined: true });
  for (const fixture of result) {
    fixture.requiredPlugin = fixture.plugin === "effector-plus" ? "repeater" : fixture.plugin;
    if (fixture.name === "time-displacement-image") fixture.requiredPlugin = "native-fx";
    if (fixture.plugin === "ccfx-shader-pack" || fixture.name === "legacy-slider") fixture.requiredPlugin = null;
    fixture.prefetch = !fixture.liveOnly && !fixture.rejectExpression && (fixture.name === result.find(item => item.plugin === fixture.plugin)?.name ||
      /echo|smartmotionblur|timedisplacement|ccwidetime|timedifference|Shake|Delay|Particular|Form|Plexus/.test(fixture.name));
  }
  add(native.id, "unrelated-bundle-error", project(), {
    bundleFailure: "gif-support", prefetch: true, requirePrefetch: true,
  });
  const video = project();
  video.assets["oracle-video"] = { sha256: "oracle-video", source: 1, filename: "oracle-video.webm" };
  video.sequence.length = 360;
  video.sequence.videoTracks.push({ type: 0, clips: [{ start: 300, length: 30,
    properties: { media: "oracle-video" }, object: { type: 0, properties: {}, effects: [] } }] });
  add(native.id, "video-outside-prefetch-window", video, {
    syntheticVideo: true, prefetch: true, requirePrefetch: true,
  });
  const addRenderFixture = (plugin, name, data, extra) => add(plugin, name, data, { requiredPlugin: plugin, ...extra });
  require("./preview-cache-render-fixtures")({ add: addRenderFixture, box, camera, copy, manifest, project, scalar, vector });
  return result;
}

// Runs in the actual staged CM3 editor. No copied renderer or pixel emulation.
async function compareFixture(fixture) {
  const editor = globalThis.CM, cache = globalThis.ZoidiumFrameCache;
  const temporal = globalThis.PZ.zoidium.temporal;
  cache.debug.assertKeys = true;
  const mismatches = cache.debug.keyMismatches;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let videoBlob = null, pluginError = null;
  const imageBlobs = {};
  if (fixture.imageEdit || fixture.syntheticImage) {
    const canvas = document.createElement("canvas");
    canvas.width = 64; canvas.height = 64;
    const context = canvas.getContext("2d");
    for (const [id, inverse] of [["oracle-image-a", false], ["oracle-image-b", true]]) {
      for (let y = 0; y < 64; y += 8) for (let x = 0; x < 64; x += 8) {
        context.fillStyle = ((x + y) / 8 % 2 === 0) !== inverse ? "#ffffff" : "#101020";
        context.fillRect(x, y, 8, 8);
      }
      if (fixture.opaqueImage && inverse) {
        context.fillStyle = "#ffffff"; context.fillRect(0, 0, 64, 64);
      }
      if (fixture.data.assets[id]) imageBlobs[id] = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    }
  }
  if (fixture.bundleFailure) {
    const manager = globalThis.ZoidiumPluginManagerInternals;
    const state = manager.pluginStates.get(fixture.bundleFailure);
    if (!state || state.activationStarted !== false) throw new Error("Failure fixture must start before activation");
    await manager.enablePlugin(state, false);
    pluginError = PZ.zoidium.getDebugPlugins().find(plugin => plugin.id === fixture.bundleFailure);
    if (!pluginError?.lastError || pluginError.activationStarted || pluginError.phase !== "error") {
      throw new Error("Fixture did not produce a bundle failure before activation");
    }
  }
  if (fixture.syntheticVideo) {
    // Generated locally from a canvas. No user media or external fixture files.
    const canvas = document.createElement("canvas");
    canvas.width = 16; canvas.height = 16;
    const context = canvas.getContext("2d");
    context.fillStyle = "#e04020"; context.fillRect(0, 0, 16, 16);
    const stream = canvas.captureStream(10), chunks = [];
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
    recorder.ondataavailable = event => chunks.push(event.data);
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start(); await pause(150); recorder.stop(); await stopped;
    for (const track of stream.getTracks()) track.stop();
    videoBlob = new Blob(chunks, { type: "video/webm" });
    if (!videoBlob.size) throw new Error("Synthetic video recording is empty");
  }
  let materialSubject;
  async function resources(object, seen = new Set()) {
    if (!object || typeof object !== "object" || seen.has(object)) return;
    seen.add(object);
    await object.loading; await object.loadShaders;
    if (object.font) { await object.font.loading; await object.font.loading3d; }
    if (object.image) await object.image.loading;
    if (object.texture) await object.texture.loading;
    for (const child of object.children || []) {
      for (const item of Array.isArray(child) ? child : [child]) await resources(item, seen);
    }
  }
  async function load({ data: source = fixture.data, waitForResources = true, requiredPlugin = fixture.requiredPlugin } = {}) {
    const project = new globalThis.PZ.project();
    const data = JSON.parse(JSON.stringify(source));
    if (videoBlob) for (const id of ["oracle-video", "oracle-video-2"]) if (data.assets[id]) data.assets[id].file = videoBlob;
    for (const [id, blob] of Object.entries(imageBlobs)) if (data.assets[id]) data.assets[id].file = blob;
    if (fixture.fontBytes) data.assets["oracle-font"].file = new Blob([
      Uint8Array.from(atob(fixture.fontBytes), character => character.charCodeAt(0)),
    ], { type: "font/ttf" });
    project.load(data);
    editor.project = project;
    await project._zoidiumPluginActivationPending;
    if (waitForResources) await resources(editor.project.sequence);
    if (fixture.materialType) {
      materialSubject = project.sequence.videoTracks[0].clips[0].object.objects.find(object =>
        object.material?.type === fixture.materialType);
      if (!materialSubject?.material?.threeObj) throw new Error("Material fixture did not load its material");
      if (fixture.textMaterial && !materialSubject.font) throw new Error("Text fixture did not load its font");
      if (fixture.environment) await materialSubject.material.pzEnvironment?.loading;
    }
    if (fixture.imageEdit) {
      const scene = project.sequence.videoTracks[1].clips[0].object;
      const consumer = fixture.imageEdit === "material" ? scene.objects[1].material : scene.effects[0];
      await consumer._zoidiumSourceImage?.loading;
    }
    await document.fonts.ready;
    cache.debug.prefetchDisabled = !fixture.combined;
    cache.clear();
    const viewport = editor.mainViewport;
    if (!viewport.__zoidiumPlayerPlusPaused) throw new Error("Pause drawing must stay enabled");
    const requirements = JSON.parse(JSON.stringify(editor.project)).plugins || [];
    if (requiredPlugin && !requirements.some(item => item.id === requiredPlugin)) {
      throw new Error("Fixture does not require its plugin: " + JSON.stringify(requirements));
    }
    if (fixture.crossingBezier) {
      const property = project.sequence.videoTracks[0].clips[0].object.objects[1].properties.position.objects[0];
      if (PZ.tween.correctCurve(...property.keyframes) !== 1) throw new Error("Easing+ crossing handles were not preserved");
    }
    if (fixture.reseedCheck) {
      const { time, lifetime } = project.sequence.videoTracks[0].clips[0].object.objects[1].properties;
      if (time.get(11) >= lifetime.get() || time.get(37) <= lifetime.get() * 2 || time.get(48) <= time.get(37)) {
        throw new Error("The particle sample frames do not cross two lifetimes");
      }
    }
    if (pluginError && requirements.some(item => item.id === pluginError.id)) throw new Error("Failed plugin is required");
    if (fixture.syntheticVideo && !fixture.combined && !project.sequence.videoSchedules.some(schedule =>
      schedule.items.some(item => item.media && item.start === 300))) throw new Error("Video schedule is missing");
  }
  function pixels(pendingImage = false) {
    const renderer = editor.mainViewport.renderer, gl = renderer.context;
    if (pendingImage) {
      const error = gl.getError();
      if (error !== gl.NO_ERROR && error !== gl.INVALID_VALUE) throw new Error("Incomplete image draw failed: " + error);
    }
    renderer.setRenderTarget(null);
    const bytes = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw new Error("WebGL readback failed: " + error);
    return bytes;
  }
  function equal(a, b, label) {
    if (a.length !== b.length) throw new Error(label + ": size differs");
    let count = 0, first = -1, max = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) {
      count++; if (first < 0) first = i; max = Math.max(max, Math.abs(a[i] - b[i]));
    }
    if (count) throw new Error(label + ": " + count + " unequal bytes, first " + first + ", max " + max);
  }
  function viewportDraw(frame, pendingImage = false) {
    const viewport = editor.mainViewport;
    editor.playback.currentFrame = frame;
    viewport.__zoidiumPlayerPlusRenderOnce = true;
    viewport.lastFrame = NaN;
    try { viewport._render(); }
    finally { viewport.__zoidiumPlayerPlusRenderOnce = false; }
    return viewport.lastFrame === frame ? pixels(pendingImage) : null;
  }
  function allowIdlePrefetch() {
    const viewport = editor.mainViewport;
    const paused = viewport.__zoidiumPlayerPlusPaused;
    const disabled = cache.debug.prefetchDisabled;
    // Allow the idle worker without restarting Player+'s animation loop.
    viewport.__zoidiumPlayerPlusPaused = false;
    cache.debug.prefetchDisabled = false;
    return () => {
      cache.debug.prefetchDisabled = disabled;
      viewport.__zoidiumPlayerPlusPaused = paused;
    };
  }
  function validationDeferred(viewport) {
    // Player+'s paused status takes precedence in the public usage message.
    return viewport.__zoidiumOutputFrames?.reason === globalThis.ZoidiumOutputFrameValidation.DEFERRED_REASON;
  }
  async function draw(frame, capture, prepare = true) {
    const viewport = editor.mainViewport;
    editor.playback.currentFrame = frame;
    cache.debug.disabled = !capture;
    if (prepare) await editor.project.sequence.prepare(frame, { sequence: editor.project.sequence });
    if (fixture.nodeGraph && !materialSubject.material.pzGraphTextures?.color) throw new Error("Node graph did not bake its color map");
    if (fixture.environment && !materialSubject.material.pzEnvironment?.texture) throw new Error("Environment image did not load");

    for (let attempt = 0; attempt < 250; attempt++) {
      const hits = cache.debug.hits;
      // Read synchronously while the default framebuffer is still preserved.
      const bytes = viewportDraw(frame);
      if (capture && cache.debug.hits > hits) return bytes || pixels();
      const runtime = temporal.frameSamplerRuntimes?.get(viewport.compositor);
      if (!capture && bytes && !runtime?.previewPending) return bytes;
      const controller = viewport.__zoidiumOutputFrames;
      if (capture && validationDeferred(viewport)) await pause(1550);
      else {
        // Wait for preparation without driving another viewport draw each tick.
        for (let wait = 0; wait < 1000; wait++) {
          const pending = temporal.frameSamplerRuntimes?.get(viewport.compositor)?.previewPending ||
            controller?.settling || controller?.readying;
          if (!pending) break;
          await pause(8);
        }
        await pause(8);
      }

    }
    throw new Error("Frame " + frame + " did not complete: " + cache.usage().reason);
  }
  async function replay(frame) {
    const viewport = editor.mainViewport, stores = cache.debug.stores;
    editor.playback.currentFrame = frame;
    for (let attempt = 0; attempt < 3; attempt++) {
      const hits = cache.debug.hits;
      viewport.__zoidiumPlayerPlusRenderOnce = true;
      viewport._render();
      // A live recapture would no longer test the original retained pixels.
      if (cache.debug.stores !== stores) throw new Error("Replay unexpectedly recaptured frame " + frame);
      if (cache.debug.hits === hits + 1) return pixels();
      if (!validationDeferred(viewport)) break;
      await pause(1550);
    }
    throw new Error("Expected cache hit at " + frame + ": " + cache.usage().reason + " " + JSON.stringify({
      entries: cache.usage().entries, validation: viewport.__zoidiumOutputFrames?.reason,
      skipped: cache.debug.videoSkipped, error: cache.debug.videoError, resets: cache.debug.resets,
    }));
  }
  const blockReason = "An expression may keep values between frames, so this project is not cached";
  async function assertRejected(reason = blockReason, references = null) {
    cache.debug.disabled = false;
    const hits = cache.debug.hits, stores = cache.debug.stores;
    for (const frame of [11, 37, 11]) {
      editor.playback.currentFrame = frame;
      await editor.project.sequence.prepare(frame, { sequence: editor.project.sequence });
      let bytes = viewportDraw(frame);
      if (validationDeferred(editor.mainViewport)) {
        await pause(1550);
        bytes = viewportDraw(frame);
      }
      if (!bytes) throw new Error("Rejected frame did not draw live");
      if (references) equal(references.get(frame), bytes, "live rejection at " + frame);
      if (!cache.usage().reason?.split("; ").includes(reason)) throw new Error("Unexpected rejection: " + cache.usage().reason);
    }
    if (cache.debug.hits !== hits || cache.debug.stores !== stores) {
      throw new Error("Rejected frames did not remain live");
    }
  }
  async function checkPixelControls(references) {
    const controls = fixture.pixelControls || [];
    for (const { label, path, value, frame, requiredPlugin } of controls) {
      const data = JSON.parse(JSON.stringify(fixture.data));
      const parent = path.slice(0, -1).reduce((item, key) => item[key], data);
      parent[path.at(-1)] = value;
      await load({ data, requiredPlugin });
      const sample = await draw(frame, false);
      if (sample.every((byte, i) => byte === references.get(frame)[i])) throw new Error(label + " did not change pixels at " + frame);
    }
    return controls.length;
  }
  async function checkDeferredImage() {
    const { id, url } = fixture.deferredImage;
    const originalFetch = globalThis.fetch;
    let release, requested = 0;
    const pending = new Promise(resolve => { release = resolve; });
    let restorePrefetch;
    globalThis.fetch = async function (input, ...args) {
      if (input !== url) return originalFetch.call(this, input, ...args);
      requested++;
      await pending;
      return originalFetch.call(this, input, ...args);
    };
    try {
      await load({ waitForResources: false });
      const asset = editor.project.assets.list[id];
      const hits = cache.debug.hits, stores = cache.debug.stores, prefetched = cache.debug.prefetched;
      cache.debug.disabled = false;
      restorePrefetch = allowIdlePrefetch();
      let incomplete, image;
      for (let attempt = 0; attempt < 50; attempt++) {
        incomplete = viewportDraw(0, true) || incomplete;
        image = asset?.data.get(PZ.asset.image);
        if (requested && incomplete && image?.image?.tagName === "IMG" && !image.image.naturalWidth) break;
        await pause(8);
      }
      if (!requested || !incomplete || !image?.loading || image.image.naturalWidth) {
        throw new Error("The normal viewport draw did not exercise a pending image");
      }
      // Give an incorrect capture and its idle prefetch time to complete.
      for (let attempt = 0; attempt < 3; attempt++) {
        await pause(380);
        viewportDraw(0, true);
      }
      if (cache.debug.stores !== stores || cache.debug.hits !== hits || cache.debug.prefetched !== prefetched ||
          cache.debug.entries || cache.debug.pendingFrames) throw new Error("Incomplete image was cached");
      release();
      await image.loading;
      if (!image.image.naturalWidth || image.zoidiumDecodeError) throw new Error("Deferred image failed to load");
      restorePrefetch();
      const complete = await draw(0, false);
      if (complete.every((byte, i) => byte === incomplete[i])) throw new Error("Completing the deferred image did not change pixels");
      return complete;
    } finally {
      release();
      globalThis.fetch = originalFetch;
      restorePrefetch?.();
    }
  }
  async function checkOpenComposition(main) {
    const choice = fixture.openComposition;
    const switchTo = id => {
      const result = PZ.precomp.openComp(editor, id);
      if (!result.ok) throw new Error("Could not switch timeline: " + result.message);
    };
    const data = JSON.parse(JSON.stringify(fixture.data));
    const comp = data.media.find(media => media.comp.id === choice);
    data.sequence.videoTracks = comp.data;
    await load({ data });
    const open = new Map();
    for (const frame of [0, 1, 11, 37]) open.set(frame, await draw(frame, false));

    await load();
    equal(main.get(0), await draw(0, true), "retained Main before opening composition");
    const viewport = editor.mainViewport;
    const restorePrefetch = allowIdlePrefetch();
    try {
      // The retained Main draw schedules the idle worker before the switch.
      viewportDraw(0);
      const hits = cache.debug.hits, stores = cache.debug.stores, prefetched = cache.debug.prefetched;
      switchTo(choice);
      if (!PZ.precomp.isEditing(editor.project)) throw new Error("The composition did not stay open");
      equal(open.get(0), await draw(0, false), "cold open composition");
      if (open.get(0).every((byte, i) => byte === main.get(0)[i])) throw new Error("Main and the open composition draw the same pixels");
      await assertRejected("A Precomp+ composition is open, so this timeline is not cached", open);
      equal(open.get(0), viewportDraw(0), "open composition prefetch seed");
      await pause(1650);
      equal(open.get(1), viewportDraw(1), "open composition after idle prefetch");
      if (cache.debug.stores !== stores || cache.debug.prefetched !== prefetched || cache.debug.hits !== hits ||
          cache.debug.entries || viewport.__zoidiumOutputFrames.snapshot) throw new Error("Open composition produced cached frames");
    } finally { restorePrefetch(); }
    switchTo("main");
    if (PZ.precomp.isEditing(editor.project)) throw new Error("Main did not reopen");
    equal(main.get(0), await draw(0, true), "retained Main after closing composition");
  }
  function assertExpressions() {
    let count = 0;
    editor.project.forEachItemOfType(PZ.property.dynamic, property => {
      if (!property.expression) return;
      property.get(11);
      const error = globalThis.ZoidiumExpressions.engine.error(property);
      if (error) throw new Error("Expression failed: " + error);
      count++;
    });
    if (!count) throw new Error("Fixture has no evaluated expressions");
  }
  if (fixture.rejectExpression) {
    await load();
    if (fixture.name === "retargeted-push") PZ.expression.methods.x = [];
    await assertRejected();
    assertExpressions();
    if (cache.usage().entries !== 0) throw new Error("Rejected project retained frames");
    return { rejected: true, reason: blockReason, liveDraws: 3 };
  }
  if (fixture.deferredGraph) {
    await load();
    const project = editor.project, frame = 11;
    const layer = project.sequence.videoTracks[0].clips[0].object;
    await project.media[0].loading;
    const scene = layer.nestedTracks()[0].clips[0].object;
    await resources(scene);
    const material = scene.objects.find(object => object.material?.type === "pbrplus")?.material;
    const saved = JSON.parse(JSON.stringify(project)).media[0].data[0].clips[0].object;
    if (saved.objects.find(object => object.material?.type === "pbrplus")?.material.properties.useNodeGraph?.value !== 1 ||
        material?.properties.useNodeGraph.get() !== 1 || PZ.precomp.isEditing(project)) {
      throw new Error("The closed composition must preserve and load the wrapped option");
    }
    await material.prepare(0);
    const previousBake = material.pzBakeKey;
    const post = Worker.prototype.postMessage;
    let heldResponse;
    Worker.prototype.postMessage = function (job, ...args) {
      if (job.graph && job.time === frame / 30) {
        const receive = this.onmessage;
        this.onmessage = event => { heldResponse = () => receive.call(this, event); };
      }
      return post.call(this, job, ...args);
    };
    cache.debug.disabled = false;
    const restorePrefetch = allowIdlePrefetch();
    const { hits, stores, prefetched } = cache.debug;
    try {
      let incomplete;
      for (let attempt = 0; attempt < 100 && (!heldResponse || !incomplete); attempt++) {
        incomplete = viewportDraw(frame) || incomplete;
        if (!heldResponse || !incomplete) await pause(16);
      }
      if (!heldResponse || !incomplete || material.pzBakeKey !== previousBake) {
        throw new Error("The viewport did not draw with the preceding graph bake");
      }
      // Keep the response pending across full revision validation and idle prefetch.
      for (let attempt = 0; attempt < 4; attempt++) {
        await pause(400);
        incomplete = viewportDraw(frame) || incomplete;
      }
      if (!cache.usage().reason?.split("; ").includes(fixture.rejectReason)) {
        throw new Error("Unexpected graph rejection: " + cache.usage().reason);
      }
      Worker.prototype.postMessage = post;
      heldResponse();
      heldResponse = null;
      await material.prepare(frame);
      const complete = await draw(frame, false, false);
      if (material.pzBakeKey === previousBake || complete.every((byte, i) => byte === incomplete[i])) {
        throw new Error("The released graph bake did not change the live frame");
      }
      await assertRejected(fixture.rejectReason);
      if (cache.debug.stores !== stores || cache.debug.hits !== hits || cache.debug.prefetched !== prefetched ||
          cache.debug.entries || cache.debug.pendingFrames) throw new Error("A delayed graph frame was cached");
      return { rejected: true, reason: fixture.rejectReason, delayedWorker: true };
    } finally {
      heldResponse?.();
      Worker.prototype.postMessage = post;
      restorePrefetch();
    }
  }
  if (fixture.environment) {
    await load();
    // The loaded map can still produce different pixels across seeks. The
    // contract here is a visible live draw and a rejection on every attempt.
    const sample = await draw(11, false);
    if (!sample.some((byte, i) => byte !== sample[i % 4])) throw new Error("Environment fixture has no visible content");
    await assertRejected(fixture.rejectReason);
    if (cache.usage().entries !== 0) throw new Error("Rejected project retained frames");
    fixture.environment = false; // The control removes the environment image.
    const pixelControls = await checkPixelControls(new Map([[11, sample]]));
    return { rejected: true, reason: fixture.rejectReason, liveDraws: 3, pixelControls };
  }
  const frames = fixture.full ? [11] : fixture.combined ? [11, 12] : fixture.reseedCheck ? [0, 1, 11, 37, 48] :
    fixture.plugin === "expresstext-plus" ? [0, 1, 8, 11, 37] :
    fixture.prefetch ? [0, 1, 11, 37] : [0, 11, 37];
  const references = new Map();
  for (const frame of frames) { await load(); references.set(frame, await draw(frame, false)); }
  const checks = [], deferred = fixture.deferredImage && !fixture.full;
  if (deferred) {
    equal(references.get(0), await checkDeferredImage(), "loaded deferred image vs cold draw");
    checks.push("incomplete-image-rejected");
  } else await load();
  if (fixture.openComposition) {
    await checkOpenComposition(references);
    checks.push("open-composition-stays-live", "main-retention-restored");
  }
  let warmPasses = 0;
  do {
    // Resource completion can invalidate entries captured earlier in this pass.
    // Retain the whole window before asserting replay hits. Every capture is
    // read back only after the actual cache display path reports a hit.
    for (const frame of [...frames].reverse()) {
      const live = await draw(frame, !fixture.liveOnly, !deferred);
      equal(references.get(frame), live, "fresh vs seek " + frame);
      checks.push("fresh-seek-" + frame);
    }
    warmPasses++;
  } while (!fixture.liveOnly && cache.debug.entries < frames.length && warmPasses < 4);
  if (!fixture.liveOnly && cache.debug.entries < frames.length) throw new Error("Cache window did not settle");
  if (fixture.combined) cache.debug.prefetchDisabled = true;
  const order = fixture.full ? [11] : fixture.combined ? [11, 12, 11] :
    fixture.reseedCheck ? [48, 11, 37, 1, 48, 0] : [11, 37, 0, 37, 11, 0];
  for (const frame of order) {
    let bytes;
    if (fixture.liveOnly) bytes = await draw(frame, false);
    else bytes = await replay(frame);
    equal(references.get(frame), bytes, "cached vs fresh " + frame);
    checks.push("replay-" + frame);
  }
  // Fresh live draws after other seeks also have to match the cold references.
  for (const frame of frames) {
    equal(references.get(frame), await draw(frame, false), "history vs fresh " + frame);
    checks.push("history-" + frame);
  }
  if (fixture.maskCheck && !fixture.full) {
    const scene = editor.project.sequence.videoTracks[0].clips[0].object;
    scene.zoidiumMasks = [];
    cache.touch("oracle-mask-control");
    const unmasked = await draw(1, false);
    const subjectPixels = bytes => {
      let count = 0;
      for (let i = 0; i < bytes.length; i += 4) if (bytes[i] > bytes[i + 1] * 2 && bytes[i] > 90) count++;
      return count;
    };
    const masked = subjectPixels(references.get(1));
    if (!masked || masked >= subjectPixels(unmasked)) throw new Error("Shape+ mask did not cut the subject at the prefetch frame");
    checks.push("mask-cuts-subject-at-prefetch-frame");
    await load();
  }
  if (fixture.rejectReason) {
    await assertRejected(fixture.rejectReason);
    checks.push("live-only-rejection");
  }
  if (fixture.expressionEdit) {
    const property = editor.project.sequence.videoTracks[0].clips[0].object.objects[1].properties.position.objects[0];
    if (!cache.usage().entries) throw new Error("Edit requires retained frames");
    property.expression = new PZ.expression("Math.counter = (Math.counter || 0) + 1; Math.counter");
    // A UI expression edit arrives with an input event; without it the silent
    // write can leave the cache "hot" or trip its assert depending on timing.
    document.dispatchEvent(new Event("input", { bubbles: true }));
    await assertRejected();
    checks.push("stateful-edit-rejected");
  }
  if (fixture.plugin === "expressions-plus") {
    assertExpressions();
  }
  if (fixture.combined) {
    const requirements = JSON.parse(JSON.stringify(editor.project)).plugins || [];
    for (const id of ["camera-plus", "layer-input", "expressions-plus", "shader-plus", "native-fx"]) {
      if (!requirements.some(item => item.id === id)) throw new Error("Combined project is missing " + id);
    }
    const videos = editor.project.sequence.videoSchedules.filter(schedule => schedule.items.some(item => item.media));
    if (videos.length !== 2) throw new Error("Combined project needs two video schedules: " + videos.length);
    checks.push("combined-requirements-and-videos");
  }
  if (fixture.cameraCheck) {
    const tracks = editor.project.sequence.videoTracks;
    const scene = tracks[0].clips[0].object;
    const camera = fixture.cameraCheck === "scene" ? scene.objects[1] : tracks[1].clips[0].object.objects[0];
    if (scene.pass.camera !== camera.threeObj) throw new Error("Fixture did not select Camera+");
    checks.push("camera-selected");
  }
  if (fixture.sourceModeEdit && !fixture.full) {
    const effect = editor.project.sequence.videoTracks[1].clips[0].object.effects[0];
    const property = effect.customProperties[0];
    await pause(1600);
    const original = await draw(11, true);
    await replay(11);
    PZ.layerInput.setSourceMode(effect, "effects-masks", { sourceProperty: property });
    const edited = await draw(11, false);
    let changed = false;
    try { equal(original, edited, "source mode control"); } catch (_error) { changed = true; }
    if (!changed) throw new Error("Source mode did not change pixels");
    equal(edited, await draw(11, true), "source mode vs cached");
    equal(edited, await replay(11), "source mode replay");
    checks.push("source-mode-invalidation");
  }
  if (fixture.sourceEdit && !fixture.full) {
    const tracks = editor.project.sequence.videoTracks;
    const scene = tracks.find(track => track._zoidiumLayerInputId === "oracle-consumer").clips[0].object;
    const effect = fixture.sourceEdit === "material" ? scene.objects[1].material : scene.effects[0];
    const sourceProperty = fixture.sourceEdit === "shader" ? effect.customProperties[0] : undefined;
    if (fixture.sourceMode && PZ.layerInput.getSourceMode(effect, sourceProperty) !== fixture.sourceMode) throw new Error("Shader source mode was not restored");
    if (PZ.layerInput.getSourceToken(effect, sourceProperty) !== "track:id:oracle-source") throw new Error("Layer source was not resolved");
    const before = await draw(11, false);
    const toggle = fixture.sourceEdit === "material" ? effect.properties.opacity : effect.properties.enabled;
    toggle.set(0, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const withoutSource = await draw(11, false);
    let contributed = false;
    try { equal(before, withoutSource, "source contribution control"); } catch (_error) { contributed = true; }
    if (!contributed) throw new Error("Layer source did not change pixels");
    toggle.set(1, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const sourceBox = tracks.find(track => track._zoidiumLayerInputId === "oracle-source").clips[0].object.objects[1];
    async function checkEdit(label, edit) {
      const original = await draw(11, true);
      await replay(11);
      edit();
      document.dispatchEvent(new Event("input", { bubbles: true }));
      const edited = await draw(11, false);
      let changed = false;
      try { equal(original, edited, label + " control"); } catch (_error) { changed = true; }
      if (!changed) throw new Error(label + " did not change pixels");
      equal(edited, await draw(11, true), label + " vs cached");
      equal(edited, await replay(11), label + " replay");
      const data = fixture.data;
      try {
        fixture.data = JSON.parse(JSON.stringify(editor.project));
        await load();
        equal(edited, await draw(11, false), label + " vs fresh project");
      } finally { fixture.data = data; }
      checks.push(label + "-invalidation");
    }
    await checkEdit("source-property", () => sourceBox.material.properties.color.set([0.8, 0.1, 0.9], 11));
    const currentSource = editor.project.sequence.videoTracks.find(track => track._zoidiumLayerInputId === "oracle-source");
    const position = currentSource.clips[0].object.objects[1].properties.position.objects[0];
    await checkEdit("source-keyframe", () => {
      const keys = JSON.stringify(position.keyframes);
      position.set(40, 11);
      if (JSON.stringify(position.keyframes) === keys) throw new Error("Source keyframes did not change");
    });
    await load();
  }
  if (fixture.imageEdit && !fixture.full) {
    const scene = editor.project.sequence.videoTracks[1].clips[0].object;
    const consumer = fixture.imageEdit === "material" ? scene.objects[1].material : scene.effects[0];
    if (consumer.properties.source.get() !== "image") throw new Error("Image source was not restored");
    const before = await draw(11, false);
    const toggle = fixture.imageEdit === "material" ? consumer.properties.opacity : consumer.properties.enabled;
    toggle.set(0, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const disabled = await draw(11, false);
    let changed = false;
    try { equal(before, disabled, "image contribution"); } catch (_error) { changed = true; }
    if (!changed) throw new Error("Image source did not change pixels");
    toggle.set(1, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const retained = await draw(11, true);
    await replay(11);
    consumer.properties.sourceImage.set("oracle-image-b");
    await consumer._zoidiumSourceImage?.loading;
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const edited = await draw(11, false);
    changed = false;
    try { equal(retained, edited, "image swap"); } catch (_error) { changed = true; }
    if (!changed) throw new Error("Image swap did not change pixels");
    equal(edited, await draw(11, true), "image swap vs cached");
    equal(edited, await replay(11), "image swap replay");
    const data = fixture.data;
    try {
      fixture.data = JSON.parse(JSON.stringify(editor.project));
      await load();
      equal(edited, await draw(11, false), "image swap vs fresh project");
    } finally { fixture.data = data; }
    checks.push("image-swap-invalidation");
    await load();
  }
  if (fixture.nestedEdit && !fixture.full) {
    const scene = editor.project.sequence.videoTracks[1].clips[0].object;
    const effect = scene.effects[0];
    if (PZ.layerInput.getSourceToken(effect) !== "track:id:oracle-source") throw new Error("Nested source was not resolved");
    const before = await draw(11, false);
    effect.properties.enabled.set(0, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    const disabled = await draw(11, false);
    let changed = false;
    try { equal(before, disabled, "nested contribution"); } catch (_error) { changed = true; }
    if (!changed) throw new Error("Nested source did not change pixels");
    effect.properties.enabled.set(1, 11);
    document.dispatchEvent(new Event("input", { bubbles: true }));
    for (const kind of ["property", "keyframe"]) {
      const retained = await draw(11, true);
      await replay(11);
      const opened = PZ.precomp.openComp(editor, "oracle-nested");
      if (!opened.ok) throw new Error("Could not open nested composition: " + opened.message);
      await resources(editor.project.sequence);
      const box = editor.project.sequence.videoTracks[0].clips[0].object.objects[1];
      if (kind === "property") box.material.properties.color.set([0.8, 0.1, 0.9], 11);
      else {
        const position = box.properties.position.objects[0], keys = JSON.stringify(position.keyframes);
        position.set(40, 11);
        if (JSON.stringify(position.keyframes) === keys) throw new Error("Nested keyframes did not change");
      }
      const closed = PZ.precomp.openComp(editor, "main");
      if (!closed.ok) throw new Error("Could not return to main: " + closed.message);
      document.dispatchEvent(new Event("input", { bubbles: true }));
      const edited = await draw(11, false);
      changed = false;
      try { equal(retained, edited, "nested edit"); } catch (_error) { changed = true; }
      if (!changed) throw new Error("Nested " + kind + " edit did not change pixels");
      equal(edited, await draw(11, true), "nested " + kind + " vs cached");
      equal(edited, await replay(11), "nested " + kind + " replay");
      const data = fixture.data;
      try {
        fixture.data = JSON.parse(JSON.stringify(editor.project));
        await load();
        equal(edited, await draw(11, false), "nested " + kind + " vs fresh project");
      } finally { fixture.data = data; }
      checks.push("nested-" + kind + "-invalidation");
    }
    await load();
  }
  let prefetch = "not selected", prefetchFrame = null, privateVideos = 0;
  if (fixture.prefetch && !fixture.full) {
    cache.clear();
    await draw(0, true, !deferred);
    const before = cache.debug.prefetched;
    const viewport = editor.mainViewport;
    const restorePrefetch = allowIdlePrefetch();
    try {
      viewport._render();
      for (let attempt = 0; attempt < 400 && cache.debug.prefetched === before; attempt++) {
        if (viewport.__zoidiumOutputFrames.unsupported) break;
        await pause(8);
      }
      if (fixture.syntheticVideo && cache.debug.prefetched > before) {
        // Pausing the viewport again can release the idle worker's snapshot.
        const schedules = viewport.__zoidiumOutputFrames.snapshot?.project.sequence.videoSchedules || [];
        const videos = schedules.filter(schedule => schedule.items.some(item => item.media));
        privateVideos = videos.length;
        if (!privateVideos) throw new Error("Private snapshot did not include the video schedule");
        if (videos.some(schedule => schedule.currentItem || schedule.el?.getAttribute("src") ||
            schedule.__zoidiumVideoExportState)) throw new Error("Private video decoder started outside its window");
      }
    } finally { restorePrefetch(); }
    // Let any in-flight capture finish before a seek invalidates its graph.
    while (viewport.__zoidiumOutputFrames.prefetching) await pause(8);
    if (cache.debug.prefetched > before) {
      const range = cache.ranges(viewport).find(([, end]) => end > 1);
      if (!range) throw new Error("Idle prefetch retained no frame beyond its seed");
      const frame = Math.max(range[0], 1);
      const cached = await replay(frame);
      if (!references.has(frame)) { await load(); references.set(frame, await draw(frame, false)); }
      equal(references.get(frame), cached, "private prefetch vs fresh " + frame);
      checks.push("prefetch-" + frame); prefetch = "matched"; prefetchFrame = frame;
    } else prefetch = viewport.__zoidiumOutputFrames.unsupported ? "serialization gate" : "not produced";
    if (fixture.requirePrefetch && prefetch !== "matched") throw new Error("Required prefetch comparison: " + prefetch);
  }
  const entries = cache.debug.entries;
  const pixelControls = fixture.full ? 0 : await checkPixelControls(references);
  const referenceDigests = [];
  for (const [frame, bytes] of references) referenceDigests.push([frame,
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("")]);
  if (fixture.animatedOutput && !fixture.full && new Set(referenceDigests.map(([, digest]) => digest)).size < 2) {
    throw new Error("Fixture output does not change across frames");
  }
  if (cache.debug.keyMismatches !== mismatches) {
    throw new Error("Project key changed without invalidation: " + JSON.stringify(cache.debug.lastMismatch));
  }
  if (fixture.liveOnly && cache.debug.entries !== 0) throw new Error("Live-only fixture unexpectedly retained frames");
  const colorsOf = bytes => {
    const values = new Set();
    for (let i = 0; i < bytes.length; i += 4) values.add(bytes.slice(i, i + 4).join(","));
    return values.size;
  };
  // Transition endpoints may be fully transparent or a solid fill. Require
  // visible detail somewhere in the fixture, while comparing every sampled frame.
  const sample = [...references.values()].sort((a, b) => colorsOf(b) - colorsOf(a))[0];
  const corrupted = sample.slice(); corrupted[0] ^= 1;
  let detected = false;
  try { equal(sample, corrupted, "oracle control"); } catch (_error) { detected = true; }
  if (!detected) throw new Error("Byte mismatch control failed");
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", sample)), b => b.toString(16).padStart(2, "0")).join("");
  const colors = colorsOf(sample);
  if (colors < 2) throw new Error("Fixture has no visible content");
  return { checks: checks.length, warmPasses, prefetch, prefetchFrame, privateVideos, pixelControls, rejection: fixture.rejectReason,
    pluginError: pluginError && { id: pluginError.id, phase: pluginError.phase, activationStarted: pluginError.activationStarted },
    referenceDigests, bytes: sample.length, colors, digest,
    entries, liveOnly: !!fixture.liveOnly };
}
module.exports = { fixtures, compareFixture };
