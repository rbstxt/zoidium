"use strict";
let cleanup = null;
// Materials with loaded textures and their per-material teardown, so disabling
// the plugin can release every live material (A16). CM3 never unloads a project
// that another one replaces, so the list must not keep its materials alive.
const clears = new WeakMap(), liveMaterials = new Set();
const collected = new FinalizationRegistry(ref => liveMaterials.delete(ref));
function track(material, clear) {
  if (!clears.has(material)) {
    const ref = new WeakRef(material);
    liveMaterials.add(ref);
    collected.register(material, ref);
  }
  clears.set(material, clear);
}
function activate(context) {
  if (cleanup) return;
  const PZ = context.PZ || context.window.PZ;
  const THREE = context.window.THREE;
  const uvLayout = new Function(context.getAsset("text", "./plugins/material-plus/uv-layout.js"))()();
  const previous = PZ.material.fnList.imageplus;
  function projectAssetsOf(material) {
    // Detached materials (clip deleted) throw when reading parentProject.
    try {
      return material?.parentProject?.assets || null;
    } catch (_error) {
      return null;
    }
  }
  const sides = [THREE.FrontSide, THREE.BackSide, THREE.DoubleSide];
  const wraps = [THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, THREE.MirroredRepeatWrapping];
  const factory = Promise.resolve(function () {
    const material = this;
    let asset = null;
    let image = null;
    let generation = 0;
    function clear(skipRecompile) {
      generation++;
      const assets = projectAssetsOf(material);
      if (asset && assets) assets.unload(asset);
      asset = image = null;
      const hadMap = Boolean(material.threeObj?.map);
      material.threeObj?.map?.dispose();
      if (material.threeObj) {
        material.threeObj.map = null;
        if (!skipRecompile && hadMap) material.threeObj.needsUpdate = true;
      }
    }
    function loadImage() {
      const hadMap = Boolean(material.threeObj?.map);
      clear(true);
      const key = material.properties.texture.get();
      const assets = projectAssetsOf(material);
      if (!key || !material.threeObj || !assets) {
        if (hadMap && material.threeObj) material.threeObj.needsUpdate = true;
        return;
      }
      asset = assets.load(key);
      image = new PZ.asset.image(asset);
      material.threeObj.map = image.getTexture(true);
      if (!hadMap) material.threeObj.needsUpdate = true;
    }
    const type = PZ.property.type;
    const vector = (name, value) => ({ name, type: type.VECTOR2, group: true, dynamic: true, objects: ["U", "V"].map(axis => ({ name: name + "." + axis, type: type.NUMBER, dynamic: true, value, step: 0.1, decimals: 3 })) });
    material.defaultName = "Image+ Material";
    material.properties.addAll({
      texture: { name: "Image", type: type.ASSET, assetType: PZ.asset.type.IMAGE, accept: "image/*", value: null, changed() { if (!material._loading) loadImage(); } },
      transparent: { name: "Transparency", type: type.OPTION, items: "off;on", value: 0, changed() { if (material.threeObj) { const next = Number(this.value) === 1; if (material.threeObj.transparent !== next) { material.threeObj.transparent = next; material.threeObj.needsUpdate = true; } } } },
      opacity: { name: "Opacity", type: type.NUMBER, dynamic: true, value: 1, min: 0, max: 1, step: 0.01 },
      wrap: { name: "Wrap", type: type.OPTION, items: "none;tile;reflect", value: 1 },
      repeat: vector("Repeat", 1), offset: vector("Offset", 0), center: vector("Center", 0),
      rotation: { name: "Rotation", type: type.NUMBER, dynamic: true, value: 0, scaleFactor: Math.PI / 180, step: 0.5 },
      side: { name: "Render side", type: type.OPTION, items: "front;back;both", value: 0 },
    });
    material.load = function (data) {
      this.threeObj = new THREE.MeshBasicMaterial({ color: 0xffffff });
      this._loading = true;
      try { this.properties.load(data?.properties); } finally { this._loading = false; }
      loadImage();
      this.update(0);
      track(this, clear);
      PZ.zoidium?.trackPluginMaterial?.(this, { ...context.plugin, material: "imageplus", materialName: "Image+ Material", compatibility: "incompatible" }, false);
    };
    material.update = function (frame) {
      const p = this.properties, t = this.threeObj;
      if (!t) return;
      uvLayout.ensureMaterial(this);
      t.opacity = Math.max(0, Math.min(1, p.opacity.get(frame)));
      const transparent = Number(p.transparent.get()) === 1;
      const side = sides[p.side.get()];
      if (t.transparent !== transparent || t.side !== side) t.needsUpdate = true;
      t.transparent = transparent; t.side = side;
      const map = t.map;
      if (map) {
        const wrap = wraps[p.wrap.get()];
        if (map.wrapS !== wrap || map.wrapT !== wrap) {
          map.wrapS = map.wrapT = wrap;
          map.needsUpdate = true;
        }
        const repeat = p.repeat.get(frame);
        const offset = p.offset.get(frame);
        const center = p.center.get(frame);
        map.repeat.set(repeat[0], repeat[1]);
        map.offset.set(offset[0], offset[1]);
        map.center.set(center[0], center[1]);
        map.rotation = p.rotation.get(frame);
      }
    };
    material.prepare = async function () { const version = generation; await image?.loading; if (version === generation && this.threeObj?.map) this.threeObj.map.needsUpdate = true; };
    material.toJSON = function () { return { type: this.type, properties: this.properties }; };
    material.unload = function () { clears.delete(this); uvLayout.releaseMaterial(this); clear(); this.threeObj?.dispose(); PZ.zoidium?.untrackPluginMaterial?.(this); };
  });
  factory._zoidiumMaterialMode = "native";
  cleanup = () => {
    for (const ref of liveMaterials) {
      const live = ref.deref(), clearLive = live && clears.get(live);
      if (!clearLive) continue;
      clears.delete(live);
      try { uvLayout.releaseMaterial(live); } catch (error) {
        console.warn("[Zoidium] Image+: could not release a live material", error);
      }
      try { clearLive(); } catch (error) {
        console.warn("[Zoidium] Image+: could not dispose a live material texture", error);
      }
    }
    liveMaterials.clear();
    if (PZ.material.fnList.imageplus === factory) { if (previous) PZ.material.fnList.imageplus = previous; else delete PZ.material.fnList.imageplus; } cleanup = null; };
  context.lifecycle.onDispose(cleanup);
  PZ.material.fnList.imageplus = factory;
}
module.exports = { activate };
