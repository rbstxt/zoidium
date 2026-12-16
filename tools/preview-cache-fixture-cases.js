"use strict";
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
  // A trail. Every frame reads the output at the frame before, so a cached
  // frame must match the one that a seek draws from the start of the clip.
  add("shader-plus", "feedback", project([box()], [{ type: 1, properties: { fragShader:
    "precision highp float;\nuniform sampler2D tDiffuse;\nuniform sampler2D Previous;\nvarying vec2 vUvScaled;\nvoid main(){gl_FragColor=max(texture2D(tDiffuse,vUvScaled),texture2D(Previous,vUvScaled)-0.01);}" },
  customProperties: [{ type: require("../plugins/shader-plus/kinds.js").KINDS.feedback.create(), properties: { name: "Previous" }, value: "0" }] }]));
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
    // Built-ins of the expression realm are frozen, so this write has no effect and reads as 0.
    ["array-prototype-counter", "Array.prototype.counter = (Array.prototype.counter || 0) + 1; Array.prototype.counter || 0"],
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
module.exports = { fixtures };
