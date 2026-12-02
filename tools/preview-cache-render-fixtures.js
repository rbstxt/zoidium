"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { root } = require("./preview-cache-approvals");

module.exports = function renderFixtures({ add, box, camera, copy, manifest, project, scalar, vector }) {
  const sceneOf = data => data.sequence.videoTracks[0].clips[0].object;
  const prefetch = { prefetch: true, requirePrefetch: true, animatedOutput: true };
  const image = "oracle-image-a";
  const alternate = "oracle-image-b";
  const addImage = data => { data.assets[image] = { sha256: image, source: 1, filename: image + ".png" }; };
  const addAlternate = data => { data.assets[alternate] = { sha256: alternate, source: 1, filename: alternate + ".png" }; };
  const atFrame = (first, next, last) => ({ animated: true, keyframes: [
    { frame: 0, value: first, tween: 1 }, { frame: 1, value: next, tween: 1 }, { frame: 48, value: last, tween: 1 },
  ] });
  const layerPath = ["sequence", "videoTracks", 0, "clips", 0, "object"];
  const control = (label, path, value, frame = 1) => ({ label, path: [...layerPath, ...path], value, frame });
  const imageControl = (index, property, value = alternate) =>
    control(property, ["objects", index, "material", "properties", property], value);
  const keyLight = { type: 3, objectType: 3, properties: { position: vector([20, 40, 60]), intensity: scalar(1.5) } };
  function materialProject(type, properties, subject = box(), objects = [], options = {}) {
    subject.material = { type, properties };
    const data = project([...objects, copy(keyLight), subject]);
    if (options.syntheticImage) { addImage(data); addAlternate(data); }
    return data;
  }
  const maps = { texture: image, repeat: vector([1, 1], [3, 2]) };
  for (const [name, type, properties] of [
    ["pbr-image", "pbrplus", maps],
    ["uv-custom", "uvcustom", maps],
    ["image-plus", "imageplus", { ...maps, transparent: 1, opacity: scalar(0.35, 1) }],
    ["matcap", "matcap", { matcap: image }],
    ["color-ramp", "pbrplus", { ...maps, rampEnabled: 1, rampFactor: scalar(0.5, 1),
      ramp: [{ position: 0, color: "rgba(32,60,220,1)" }, { position: 1, color: "rgba(255,20,150,1)" }] }],
  ]) {
    add("material-plus", "render-" + name, materialProject(type, properties, undefined, [], { syntheticImage: true }),
      { ...prefetch, syntheticImage: true, materialType: type,
        pixelControls: [imageControl(2, type === "matcap" ? "matcap" : "texture")] });
  }
  for (const [name, property, settings] of [
    ["emissive-map", "emissiveMap", { emissive: vector([1, 0.6, 0.3]), emissiveIntensity: scalar(1) }],
    ["roughness-map", "roughnessMap", { roughness: scalar(0.9) }],
    ["metalness-map", "metalnessMap", { metalness: scalar(0.9) }],
    ["normal-map", "normalMap", {}],
    ["alpha-map", "alphaMap", { transparent: 1 }],
  ]) {
    add("material-plus", "render-pbr-" + name, materialProject("pbrplus", { ...settings, [property]: image },
      undefined, [], { syntheticImage: true }), { ...prefetch, syntheticImage: true, materialType: "pbrplus",
      pixelControls: [imageControl(2, property)] });
  }
  add("material-plus", "render-uv-normal-map", materialProject("uvcustom", { normalMap: image }, undefined, [],
    { syntheticImage: true }), { ...prefetch, syntheticImage: true, materialType: "uvcustom",
    pixelControls: [imageControl(2, "normalMap")] });
  const text = { type: 1, properties: { text: "AV", font: "oracle-font", detail: 2,
    position: vector([-16, -5, 0]), rotation: vector([0, 0, 0], [0, 35, 0]) } };
  const fontFile = "test/fixtures/shape-text/RobotoFlex-subset.ttf";
  const fontBytes = fs.readFileSync(path.join(root, fontFile)).toString("base64");
  const addFont = data => { data.assets["oracle-font"] = { sha256: "oracle-font", source: 1, filename: "RobotoFlex.ttf" }; };
  for (const type of ["pbrplus", "uvcustom"]) {
    const data = materialProject(type, { ...maps, roughness: scalar(0.9) }, copy(text), [copy(camera)], { syntheticImage: true });
    sceneOf(data).objects[2].properties = { position: vector([0, 0, 70]), intensity: scalar(1) };
    addFont(data);
    const options = { ...prefetch, syntheticImage: true, fontBytes, materialType: type, cameraCheck: "scene",
      textMaterial: true, pixelControls: [imageControl(3, "texture", "")] };
    add("material-plus", "render-extruded-text-camera-" + type, data, options);
    if (type === "pbrplus") {
      const legacy = copy(data);
      sceneOf(legacy).objects[3].material.zoidiumUvMode = "legacy";
      add("material-plus", "render-extruded-text-legacy-uv", legacy, { ...options, pixelControls: [
        ...options.pixelControls, control("legacy UV layout", ["objects", 3, "material", "zoidiumUvMode"], "current"),
      ] });
    }
  }

  const colorGraph = (type, params) => ({
    nodes: [{ id: "source", type, params }, { id: "output", type: "output", params: {} }],
    links: [{ from: "source", fromPort: "out", to: "output", toPort: "color" }],
  });
  const procedural = colorGraph("noise", { seed: 7, scale: 3, contrast: 1.4, speedX: 1.25 });
  const imageGraph = colorGraph("texture", { asset: image });
  const graphRejection = "Material+ node graphs bake asynchronously, so this project is not cached";
  for (const [name, type, graph, syntheticImage] of [
    ["node-procedural", "nodes", procedural, false],
    ["node-image", "nodes", imageGraph, true],
    ["pbr-node", "pbrplus", procedural, false],
  ]) {
    const properties = { graph: JSON.stringify(graph), useNodeGraph: 1, bakeResolution: 1 };
    add("material-plus", "render-" + name, materialProject(type, properties, undefined, [], { syntheticImage }), {
      liveOnly: true, rejectReason: graphRejection,
      syntheticImage, animatedOutput: true, materialType: type, nodeGraph: true,
      pixelControls: syntheticImage ? [control("graph image", ["objects", 2, "material", "properties", "graph"],
        JSON.stringify(colorGraph("texture", { asset: alternate })), 11)] : [],
    });
  }
  const wrappedGraph = materialProject("pbrplus", { graph: JSON.stringify(procedural), useNodeGraph: { value: 1 }, bakeResolution: 0 });
  wrappedGraph.media.push({ comp: { id: "oracle-wrapped-graph" }, assets: [],
    properties: { name: "Wrapped PBR+ graph" }, data: [copy(wrappedGraph.sequence.videoTracks[0])] });
  wrappedGraph.sequence.videoTracks[0].clips[0].object = {
    type: 2, compId: "oracle-wrapped-graph", offset: 0, properties: {}, effects: [], objects: [],
  };
  add("material-plus", "render-wrapped-graph-in-closed-composition", wrappedGraph,
    { liveOnly: true, deferredGraph: true, rejectReason: graphRejection });
  add("material-plus", "render-pbr-environment", materialProject("pbrplus",
    { environment: image, metalness: scalar(1), roughness: scalar(0.3) }, undefined, [], { syntheticImage: true }),
    { liveOnly: true, syntheticImage: true, materialType: "pbrplus", environment: true,
      pixelControls: [control("environment image", ["objects", 2, "material", "properties", "environment"], "", 11)],
      rejectReason: "Material+ environment images can render differently across seeks, so this project is not cached" });
  add("material-plus", "render-pbr-scene-reflection", materialProject("pbrplus", { reflection: 1 }),
    { liveOnly: true, materialType: "pbrplus", rejectReason: "Material+ scene reflections are not verified for preview caching" });

  const shape = project();
  shape.sequence.videoTracks[0].clips[0].object = {
    type: "zoidium:shape-plus/shape-layer", schemaVersion: 1, renderVersion: 1, effects: [],
    properties: {},
    contents: require("../plugins/shape-plus/model.js").defaults(),
  };
  const [rectangle, fill] = sceneOf(shape).contents[0].contents;
  rectangle.properties.size = { objects: [atFrame(300, 580, 420), scalar(220)] };
  fill.properties.color = { objects: [atFrame(1, 0.1, 0.25), atFrame(0.1, 0.8, 0.4), scalar(0.15)] };
  add("shape-plus", "render-vector-shape", shape, { ...prefetch, pixelControls: [
    control("keyframed path size", ["contents", 0, "contents", 0, "properties", "size"], vector([300, 220])),
    control("keyframed fill color", ["contents", 0, "contents", 1, "properties", "color"], vector([1, 0.1, 0.15])),
  ] });
  const maskSubject = box();
  maskSubject.properties.position = vector([0, 0, 0]);
  const masked = project([maskSubject]);
  const mask = require("../plugins/shape-plus/mask-model.js").createMask("oracle-mask", "Oracle mask", [0, 0]);
  mask.vertexIds = ["v1", "v2", "v3", "v4"];
  mask.properties.closed = 1;
  const maskPath = right => [0, 0, 0, 0, 0, 0, right, 0, 0, 0, 0, 0,
    right, 720, 0, 0, 0, 0, 0, 720, 0, 0, 0, 0];
  mask.properties.path = atFrame(maskPath(1280), maskPath(640), maskPath(725));
  sceneOf(masked).zoidiumMasks = [mask];
  add("shape-plus", "render-scene-mask", masked, { ...prefetch, requiredPlugin: null, maskCheck: true });
  const shapeText = copy(shape);
  addFont(shapeText);
  sceneOf(shapeText).properties.position = vector([-40, 0, 0], [40, 0, 0]);
  sceneOf(shapeText).contents[0].contents[0] = { id: "text", kind: "text", properties: { sourceText: "AV", font: "oracle-font" } };
  add("shape-plus", "render-vector-text", shapeText, { liveOnly: true, fontBytes, animatedOutput: true,
    rejectReason: "Shape+ text fonts load asynchronously, so this project is not cached" });

  for (const kind of ["rounded-box", "polyhedron", "cone", "capsule", "tube", "gear", "helix", "spline"]) {
    const subject = box();
    subject.type = "zoidium:geometry-plus/" + kind;
    subject.schemaVersion = 1;
    const options = { ...prefetch };
    if (kind === "spline") {
      subject.properties.position = vector([0, 0, 0]);
      subject.properties.rotation = vector([0, 0, 0]);
      Object.assign(subject.properties, { points: 2, interpolation: "Linear", thickness: scalar(5),
        point1: vector([-30, -8, 0]), point2: { objects: [scalar(35), atFrame(-8, 35, 15), scalar(0)] },
        end: atFrame(1, 0.65, 0.82) });
      options.pixelControls = [
        control("keyframed spline point", ["objects", 1, "properties", "point2"], vector([35, -8, 0])),
        control("keyframed spline trim", ["objects", 1, "properties", "end"], scalar(1)),
      ];
    }
    add("geometry-plus", "render-" + kind, project([subject]), options);
  }

  for (const [index, light] of manifest("light-plus").objectTypes[0].list.entries()) {
    const source = { type: light.type, ...copy(light.data) };
    source.properties = { ...source.properties, position: vector([0, 40, 60], [30, 20, 45]),
      intensity: scalar(0.5, 1.75) };
    const subject = box();
    subject.material = { type: "custom" };
    add("light-plus", "render-native-light-" + (index + 1), project([source, subject]), {
      ...prefetch, requiredPlugin: null,
    });
  }

  const eased = project();
  const x = sceneOf(eased).objects[1].properties.position.objects[0];
  Object.assign(x.keyframes[0], { controlPoints: [[0, 0], [40, 18]] });
  Object.assign(x.keyframes[1], { tween: 257, controlPoints: [[-42, -3], [0, 0]] });
  add("easing-plus", "render-crossing-bezier", eased, {
    ...prefetch, requiredPlugin: null, crossingBezier: true,
  });

  const sprite = "data:image/png;base64," + fs.readFileSync(path.join(root, "plugins/particles-plus/sprites/diamond.png")).toString("base64");
  const particles = project([{ type: 4, _zoidiumParticlesPlusSprite: "diamond", properties: {
    texture: sprite, number: 32, rate: 24, lifetime: 1.8, pspread: [30, 20, 8], ivel: [10, 5, 0],
    time: atFrame(0.4, 0.65, 4.8),
  } }]);
  particles.assets[sprite] = { source: 3, url: sprite, filename: "diamond.png" };
  addAlternate(particles);
  add("particles-plus", "render-seeded-sprite", particles, { ...prefetch, syntheticImage: true, opaqueImage: true,
    reseedCheck: true, pixelControls: [
      { ...control("diamond sprite", ["objects", 1, "properties", "texture"], alternate), requiredPlugin: null },
    ] });
  add("particles-plus", "render-deferred-sprite", particles, { ...prefetch, deferredImage: { id: sprite, url: sprite } });

  const precomp = project();
  precomp.media.push({ properties: { name: "Oracle nested" }, assets: [], data: [copy(precomp.sequence.videoTracks[0])],
    comp: { id: "oracle-render-precomp", clipLinks: null } });
  precomp.sequence.videoTracks[0].clips[0].object = {
    type: 2, compId: "oracle-render-precomp", offset: 2, properties: {}, effects: [], objects: [],
  };
  add("precomp-plus", "render-nested-clip-offset", precomp, prefetch);
  const deferred = copy(precomp);
  const deferredId = sprite;
  const nested = deferred.media[0].data[0].clips[0].object;
  nested.objects[1].material = { type: "texture", properties: { texture: deferredId } };
  deferred.assets[deferredId] = { source: 3, url: deferredId, filename: "oracle-deferred.png" };
  deferred.media[0].assets.push(deferredId);
  add("precomp-plus", "render-deferred-composition-image", deferred, { ...prefetch,
    deferredImage: { id: deferredId, url: deferredId } });

  const open = project();
  const blue = copy(open.sequence.videoTracks[0]);
  blue.clips[0].object.objects[1].material.properties.color = vector([0.12, 0.35, 0.95]);
  open.media.push({ properties: { name: "Oracle open composition" }, assets: [], data: [blue],
    comp: { id: "oracle-open-precomp", clipLinks: null } });
  add("precomp-plus", "render-open-composition", open, { ...prefetch, openComposition: "oracle-open-precomp" });

};
