"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { root } = require("./preview-cache-approvals");

module.exports = function renderFixtures({ add, box, camera, copy, manifest, project, scalar, vector }) {
  const sceneOf = data => data.sequence.videoTracks[0].clips[0].object;
  const prefetch = { prefetch: true, requirePrefetch: true, animatedOutput: true };
  const image = "oracle-image-a";
  const addImage = data => { data.assets[image] = { sha256: image, source: 1, filename: image + ".png" }; };
  const keyLight = { type: 3, objectType: 3, properties: { position: vector([20, 40, 60]), intensity: scalar(1.5) } };
  function materialProject(type, properties, subject = box(), objects = [], options = {}) {
    subject.material = { type, properties };
    const data = project([...objects, copy(keyLight), subject]);
    if (options.syntheticImage) addImage(data);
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
      { ...prefetch, syntheticImage: true, materialType: type });
  }
  const text = { type: 1, properties: { text: "AV", font: "oracle-font", detail: 2,
    position: vector([-16, -5, 0]), rotation: vector([0, 0, 0], [0, 35, 0]) } };
  const fontFile = "test/fixtures/shape-text/RobotoFlex-subset.ttf";
  const fontBytes = fs.readFileSync(path.join(root, fontFile)).toString("base64");
  const addFont = data => { data.assets["oracle-font"] = { sha256: "oracle-font", source: 1, filename: "RobotoFlex.ttf" }; };
  for (const type of ["pbrplus", "uvcustom"]) {
    const data = materialProject(type, maps, copy(text), [copy(camera)], { syntheticImage: true });
    addFont(data);
    add("material-plus", "render-extruded-text-camera-" + type, data, { ...prefetch, syntheticImage: true, fontBytes,
      materialType: type, cameraCheck: "scene", textMaterial: true });
  }

  const colorGraph = (type, params) => ({
    nodes: [{ id: "source", type, params }, { id: "output", type: "output", params: {} }],
    links: [{ from: "source", fromPort: "out", to: "output", toPort: "color" }],
  });
  const procedural = colorGraph("noise", { seed: 7, scale: 3, contrast: 1.4, speedX: 1.25 });
  const imageGraph = colorGraph("texture", { asset: image });
  for (const [name, type, graph, syntheticImage] of [
    ["node-procedural", "nodes", procedural, false],
    ["node-image", "nodes", imageGraph, true],
    ["pbr-node", "pbrplus", procedural, false],
  ]) {
    const properties = { graph: JSON.stringify(graph), useNodeGraph: 1, bakeResolution: 1 };
    add("material-plus", "render-" + name, materialProject(type, properties, undefined, [], { syntheticImage }), {
      liveOnly: true, rejectReason: "Material+ node graphs bake asynchronously, so this project is not cached",
      syntheticImage, animatedOutput: true, materialType: type, nodeGraph: true,
    });
  }
  add("material-plus", "render-pbr-environment", materialProject("pbrplus", { environment: image }, undefined, [],
    { syntheticImage: true }), { liveOnly: true, syntheticImage: true, animatedOutput: true, materialType: "pbrplus", environment: true,
    rejectReason: "Material+ environment images load asynchronously, so this project is not cached" });

  const shape = project();
  shape.sequence.videoTracks[0].clips[0].object = {
    type: "zoidium:shape-plus/shape-layer", schemaVersion: 1, renderVersion: 1, effects: [],
    properties: { position: vector([-40, 0, 0], [40, 0, 0]) },
    contents: require("../plugins/shape-plus/model.js").defaults(),
  };
  add("shape-plus", "render-vector-shape", shape, prefetch);
  const masked = project();
  const mask = require("../plugins/shape-plus/mask-model.js").createMask("oracle-mask", "Oracle mask", [0, 0]);
  mask.vertexIds = ["v1", "v2", "v3", "v4"];
  mask.properties.closed = 1;
  mask.properties.path = scalar([60, 65, 0, 0, 0, 0, 665, 65, 0, 0, 0, 0,
    665, 655, 0, 0, 0, 0, 60, 655, 0, 0, 0, 0]);
  sceneOf(masked).zoidiumMasks = [mask];
  add("shape-plus", "render-scene-mask", masked, { ...prefetch, requiredPlugin: null, maskCheck: true });
  const shapeText = copy(shape);
  addFont(shapeText);
  sceneOf(shapeText).contents[0].contents[0] = { id: "text", kind: "text", properties: { sourceText: "AV", font: "oracle-font" } };
  add("shape-plus", "render-vector-text", shapeText, { liveOnly: true, fontBytes, animatedOutput: true,
    rejectReason: "Shape+ text fonts load asynchronously, so this project is not cached" });

  for (const kind of ["rounded-box", "polyhedron", "cone", "capsule", "tube", "gear", "helix", "spline"]) {
    const subject = box();
    subject.type = "zoidium:geometry-plus/" + kind;
    subject.schemaVersion = 1;
    add("geometry-plus", "render-" + kind, project([subject]), prefetch);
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
    texture: sprite, number: 32, rate: 24, lifetime: 1.8, pspread: [30, 20, 8], ivel: [10, 5, 0], time: scalar(0.1, 1.6),
  } }]);
  particles.assets[sprite] = { source: 3, url: sprite, filename: "diamond.png" };
  add("particles-plus", "render-seeded-sprite", particles, prefetch);

  const precomp = project();
  precomp.media.push({ properties: { name: "Oracle nested" }, assets: [], data: [copy(precomp.sequence.videoTracks[0])],
    comp: { id: "oracle-render-precomp", clipLinks: null } });
  precomp.sequence.videoTracks[0].clips[0].object = {
    type: 2, compId: "oracle-render-precomp", offset: 2, properties: {}, effects: [], objects: [],
  };
  add("precomp-plus", "render-nested-clip-offset", precomp, prefetch);

};
