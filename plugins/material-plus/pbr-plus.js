"use strict";

const PBR_MATERIAL_ID = "pbrplus";
const PBR_MATERIAL_NAME = "PBR+ Material";

const state = {
  active: false,
  PZ: null,
  THREE: null,
  plugin: null,
  previousFactory: undefined,
  hadPreviousFactory: false,
  factory: null,
};

const environmentWarnings = new WeakMap();
function warnEnvironment(source, message, error) {
  let messages = environmentWarnings.get(source);
  if (!messages) environmentWarnings.set(source, messages = new Set());
  if (messages.has(message)) return;
  messages.add(message);
  console.warn("[Zoidium] PBR+: " + message, error);
}

const WRAP_VALUES = Object.freeze([
  "ClampToEdgeWrapping",
  "RepeatWrapping",
  "MirroredRepeatWrapping",
]);

function readNumber(property, frame, fallback) {
  return ZoidiumPluginApis.props.readNumberCoerced(property, frame, fallback);
}

function readColorComponents(property, frame, fallbackR, fallbackG, fallbackB, target, method) {
  try {
    const value = property?.get?.(frame);
    if (Array.isArray(value) && value.length >= 3) {
      target[method](Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0);
      return;
    }
  } catch (_error) {
    // Use the caller's fallback when a color property is unavailable.
  }
  target[method](fallbackR, fallbackG, fallbackB);
}

function readVector2Into(property, frame, fallbackX, fallbackY, out) {
  try {
    const value = property?.get?.(frame);
    if (Array.isArray(value) && value.length >= 2) {
      const x = Number(value[0]);
      const y = Number(value[1]);
      out[0] = Number.isFinite(x) ? x : fallbackX;
      out[1] = Number.isFinite(y) ? y : fallbackY;
      return out;
    }
  } catch (_error) {
    // Use the fallback below when a vector property is unavailable.
  }
  out[0] = fallbackX;
  out[1] = fallbackY;
  return out;
}

const uvScratchRepeat = [1, 1];
const uvScratchOffset = [0, 0];
const uvScratchCenter = [0, 0];

function getOptionValue(property, fallback) {
  const value = Number(property?.value);
  return Number.isFinite(value) ? value : fallback;
}

function getWrapConstant(THREE, index) {
  const name = WRAP_VALUES[index] || WRAP_VALUES[1];
  return THREE[name] ?? THREE.RepeatWrapping;
}

function textureSlots(material) {
  return material._zoidiumTextureSlotList || Object.values(material._zoidiumTextureSlots || {});
}

function projectAssetsOf(material) {
  // Detached materials (clip deleted) throw when reading parentProject.
  try {
    return material?.parentProject?.assets || null;
  } catch (_error) {
    return null;
  }
}

function disposeTextureSlot(material, slot, skipRecompile) {
  const oldAsset = slot.asset;
  const oldTexture = slot.texture;
  slot.asset = null;
  slot.image = null;
  slot.texture = null;
  slot.value = null;

  if (
    material.threeObj &&
    material.threeObj[slot.materialProperty] === oldTexture
  ) {
    material.threeObj[slot.materialProperty] = null;
    if (!skipRecompile && oldTexture) material.threeObj.needsUpdate = true;
  }

  if (oldAsset) projectAssetsOf(material)?.unload?.(oldAsset);
  oldTexture?.dispose?.();
}

function applyTextureSettings(material, updateWrapping, frame, onlySlot) {
  const slots = onlySlot ? null : textureSlots(material);
  if (!onlySlot) {
    let anyLoaded = false;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].texture) { anyLoaded = true; break; }
    }
    if (!anyLoaded) return;
  } else if (!onlySlot.texture) {
    return;
  }
  const wrapConstant = updateWrapping ? getWrapConstant(state.THREE, getOptionValue(material.properties.wrap, 1)) : 0;
  const currentFrame = Number.isFinite(Number(frame)) ? Number(frame) : 0;
  const repeat = readVector2Into(material.properties.repeat, currentFrame, 1, 1, uvScratchRepeat);
  const offset = readVector2Into(material.properties.offset, currentFrame, 0, 0, uvScratchOffset);
  const center = readVector2Into(material.properties.center, currentFrame, 0, 0, uvScratchCenter);
  const rotation = readNumber(material.properties.rotation, currentFrame, 0);

  const count = onlySlot ? 1 : slots.length;
  for (let i = 0; i < count; i++) {
    const texture = (onlySlot || slots[i]).texture;
    if (!texture) continue;
    if (updateWrapping && (texture.wrapS !== wrapConstant || texture.wrapT !== wrapConstant)) {
      texture.wrapS = wrapConstant;
      texture.wrapT = wrapConstant;
      texture.needsUpdate = true;
    }
    texture.repeat.set(repeat[0], repeat[1]);
    texture.offset.set(offset[0], offset[1]);
    texture.center.set(center[0], center[1]);
    texture.rotation = rotation;
  }
}

function loadTextureSlot(material, slot, value) {
  slot.generation += 1;
  const generation = slot.generation;
  const hadTexture = Boolean(material.threeObj?.[slot.materialProperty]);
  disposeTextureSlot(material, slot, Boolean(value));

  const assets = projectAssetsOf(material);
  if (!value || !assets || !material.threeObj) {
    if (hadTexture && material.threeObj) material.threeObj.needsUpdate = true;
    return;
  }

  let asset = null;
  try {
    asset = assets.load(value);
    const image = new state.PZ.asset.image(asset);
    const texture = image.getTexture(true);
    slot.asset = asset;
    slot.image = image;
    slot.texture = texture;
    slot.value = value;
    material.threeObj[slot.materialProperty] = texture;
    const wrapConstant = getWrapConstant(state.THREE, getOptionValue(material.properties.wrap, 1));
    texture.wrapS = wrapConstant;
    texture.wrapT = wrapConstant;
    texture.needsUpdate = true;
    applyTextureSettings(material, false, 0, slot);
    if (!hadTexture) material.threeObj.needsUpdate = true;

    const loading = image.loading;
    if (loading && typeof loading.then === "function") {
      Promise.resolve(loading).then(() => {
        if (slot.generation !== generation || slot.texture !== texture) return;
        texture.needsUpdate = true;
      }).catch((error) => {
        if (slot.generation !== generation || slot.texture !== texture) return;
        console.warn("[Zoidium] Material+: could not decode a PBR texture", error);
      });
    }
  } catch (error) {
    if (asset) {
      try {
        assets.unload(asset);
      } catch (unloadError) {
        console.warn("[Zoidium] PBR+: could not clean up a failed texture load", unloadError);
      }
    }
    material.threeObj[slot.materialProperty] = null;
    material.threeObj.needsUpdate = true;
    console.warn("[Zoidium] Material+: could not load a PBR texture", error);
  }
}

function loadAllTextureSlots(material) {
  for (const slot of textureSlots(material)) {
    const property = material.properties[slot.propertyName];
    loadTextureSlot(material, slot, property?.value || null);
  }
}

function releaseEnvironmentMap(material) {
  if (material._zoidiumEnvironmentSource?.releaseTexture) {
    try {
      material._zoidiumEnvironmentSource.releaseTexture();
    } catch (error) {
      warnEnvironment(material._zoidiumEnvironmentSource, "could not release an environment map", error);
    }
  }
  material._zoidiumEnvironmentSource = null;
  material._zoidiumEnvironmentLayer = null;
  if (material.threeObj?.envMap) {
    material.threeObj.envMap = null;
    material.threeObj.needsUpdate = true;
  }
}

function syncEnvironmentMap(material) {
  if (!material.threeObj) return;

  const custom = material.pzEnvironment?.texture;
  if (custom) {
    if (material._zoidiumEnvironmentSource) releaseEnvironmentMap(material);
    if (material.threeObj.envMap !== custom) {
      material.threeObj.envMap = custom;
      material.threeObj.needsUpdate = true;
    }
    return;
  }
  const enabled = (getOptionValue(material.properties.reflection, 0) === 1 || getOptionValue(material.properties.reflReflection, 0) === 1);
  const layer = material.parentLayer;
  const source = layer?.envMap;

  if (!enabled || !source?.getTexture) {
    if (material._zoidiumEnvironmentSource || material.threeObj.envMap) {
      releaseEnvironmentMap(material);
    }
    return;
  }

  if (
    material._zoidiumEnvironmentSource === source &&
    material._zoidiumEnvironmentLayer === layer
  ) {
    return;
  }

  releaseEnvironmentMap(material);
  try {
    material.threeObj.envMap = source.getTexture();
    material._zoidiumEnvironmentSource = source;
    material._zoidiumEnvironmentLayer = layer;
    material.threeObj.needsUpdate = true;
  } catch (error) {
    warnEnvironment(source, "could not load an environment map", error);
    releaseEnvironmentMap(material);
  }
}

function applyRenderSettings(material) {
  if (!material.threeObj) return;

  const transparent = getOptionValue(material.properties.transparent, 0) === 1;
  const blendingIndex = getOptionValue(material.properties.blending, 1);
  const sideIndex = getOptionValue(material.properties.side, 0);
  const alphaTest = Math.max(0, Math.min(1, getOptionValue(material.properties.alphaTest, 0)));

  const blendingValues = [
    state.THREE.NoBlending,
    state.THREE.NormalBlending,
    state.THREE.AdditiveBlending,
    state.THREE.SubtractiveBlending,
    state.THREE.MultiplyBlending,
  ];
  const sideValues = [
    state.THREE.FrontSide,
    state.THREE.BackSide,
    state.THREE.DoubleSide,
  ];

  const nextBlending = blendingValues[blendingIndex] ?? state.THREE.NormalBlending;
  const nextSide = sideValues[sideIndex] ?? state.THREE.FrontSide;
  const needsUpdate =
    material.threeObj.transparent !== transparent ||
    material.threeObj.blending !== nextBlending ||
    material.threeObj.side !== nextSide ||
    material.threeObj.alphaTest !== alphaTest;

  material.threeObj.transparent = transparent;
  material.threeObj.blending = nextBlending;
  material.threeObj.side = nextSide;
  material.threeObj.alphaTest = alphaTest;
  if (needsUpdate) material.threeObj.needsUpdate = true;
}

function trackMaterial(material, plugin) {
  plugin = plugin || {};
  state.PZ.zoidium?.trackPluginMaterial?.(
    material,
    {
      id: plugin.id || "material-plus",
      name: plugin.name || "Material+",
      version: String(plugin.version || "1"),
      author: plugin.author || "Zoidium",
      material: PBR_MATERIAL_ID,
      materialName: PBR_MATERIAL_NAME,
      compatibility: "incompatible",
    },
    false
  );
}

function createTextureProperty(name, slotName) {
  return {
    name,
    type: state.PZ.property.type.ASSET,
    assetType: state.PZ.asset.type.IMAGE,
    accept: "image/*",
    value: null,
    changed: function () {
      const material = this.parentObject;
      if (material?._zoidiumLoading) return;
      loadTextureSlot(material, material._zoidiumTextureSlots[slotName], this.value);
      if (slotName === "normalMap") material.refreshBindings?.();
    },
  };
}

function createMaterialFactory(plugin) {
  const propertyDefinitions = {
    color: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Color.R", type: state.PZ.property.type.NUMBER, value: 1, min: 0, max: 1 },
        { dynamic: true, name: "Color.G", type: state.PZ.property.type.NUMBER, value: 1, min: 0, max: 1 },
        { dynamic: true, name: "Color.B", type: state.PZ.property.type.NUMBER, value: 1, min: 0, max: 1 },
      ],
      name: "Color",
      type: state.PZ.property.type.COLOR,
    },
    texture: createTextureProperty("Texture (Base color)", "baseColor"),
    emissive: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Emissive.R", type: state.PZ.property.type.NUMBER, value: 0, min: 0, max: 1 },
        { dynamic: true, name: "Emissive.G", type: state.PZ.property.type.NUMBER, value: 0, min: 0, max: 1 },
        { dynamic: true, name: "Emissive.B", type: state.PZ.property.type.NUMBER, value: 0, min: 0, max: 1 },
      ],
      name: "Emissive",
      type: state.PZ.property.type.COLOR,
    },
    emissiveIntensity: {
      dynamic: true,
      name: "Emissive intensity",
      type: state.PZ.property.type.NUMBER,
      value: 1,
      min: 0,
      step: 0.01,
      decimals: 3,
    },
    emissiveMap: createTextureProperty("Emissive map", "emissiveMap"),
    roughness: {
      dynamic: true,
      name: "Roughness",
      type: state.PZ.property.type.NUMBER,
      value: 0.5,
      min: 0,
      max: 1,
      step: 0.01,
    },
    roughnessMap: createTextureProperty("Roughness map", "roughnessMap"),
    metalness: {
      dynamic: true,
      name: "Metalness",
      type: state.PZ.property.type.NUMBER,
      value: 0,
      min: 0,
      max: 1,
      step: 0.01,
    },
    metalnessMap: createTextureProperty("Metalness map", "metalnessMap"),
    normalMap: createTextureProperty("Normal map", "normalMap"),
    normalScale: {
      dynamic: true,
      name: "Normal scale",
      type: state.PZ.property.type.NUMBER,
      value: 1,
      min: 0,
      step: 0.01,
      decimals: 3,
    },
    alphaMap: createTextureProperty("Alpha map", "alphaMap"),
    alphaTest: {
      name: "Alpha threshold",
      type: state.PZ.property.type.NUMBER,
      value: 0,
      min: 0,
      max: 1,
      step: 0.01,
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        applyRenderSettings(material);
      },
    },
    reflection: {
      name: "Reflection",
      type: state.PZ.property.type.OPTION,
      value: 0,
      items: "off;on",
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        syncEnvironmentMap(material);
      },
    },
    reflectionIntensity: {
      dynamic: true,
      name: "Reflection intensity",
      type: state.PZ.property.type.NUMBER,
      value: 1,
      min: 0,
      step: 0.01,
      decimals: 3,
    },
    transparent: {
      name: "Transparency",
      type: state.PZ.property.type.OPTION,
      value: 0,
      items: "off;on",
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        applyRenderSettings(material);
      },
    },
    opacity: {
      dynamic: true,
      name: "Opacity",
      type: state.PZ.property.type.NUMBER,
      value: 1,
      min: 0,
      max: 1,
      step: 0.01,
    },
    blending: {
      name: "Blending",
      type: state.PZ.property.type.OPTION,
      value: 1,
      items: "none;normal;additive;subtractive;multiply",
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        applyRenderSettings(material);
      },
    },
    side: {
      name: "Render side",
      type: state.PZ.property.type.OPTION,
      value: 0,
      items: "front;back;both",
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        applyRenderSettings(material);
      },
    },
    wrap: {
      name: "Wrap",
      type: state.PZ.property.type.OPTION,
      value: 1,
      items: "none;tile;reflect",
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        applyTextureSettings(material, true);
      },
    },
    repeat: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Repeat.U", type: state.PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 1 },
        { dynamic: true, name: "Repeat.V", type: state.PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 1 },
      ],
      name: "Repeat",
      type: state.PZ.property.type.VECTOR2,
      step: 0.1,
      decimals: 3,
      linkRatio: true,
    },
    offset: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Offset.U", type: state.PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 0 },
        { dynamic: true, name: "Offset.V", type: state.PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 0 },
      ],
      name: "Offset",
      type: state.PZ.property.type.VECTOR2,
      step: 0.1,
      decimals: 3,
    },
    center: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Center.U", type: state.PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 0 },
        { dynamic: true, name: "Center.V", type: state.PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 0 },
      ],
      name: "Center",
      type: state.PZ.property.type.VECTOR2,
      step: 0.1,
      decimals: 3,
    },
    rotation: {
      dynamic: true,
      name: "Rotation",
      type: state.PZ.property.type.NUMBER,
      value: 0,
      step: 0.5,
      scaleFactor: Math.PI / 180,
    },
  };

  return function () {
    const material = this;
    material.defaultName = PBR_MATERIAL_NAME;
    material.zoidiumUvMode = "current";
    material._zoidiumLoading = true;
    material._zoidiumTextureSlots = {
      baseColor: { propertyName: "texture", materialProperty: "map", asset: null, image: null, texture: null, value: null, generation: 0 },
      emissiveMap: { propertyName: "emissiveMap", materialProperty: "emissiveMap", asset: null, image: null, texture: null, value: null, generation: 0 },
      roughnessMap: { propertyName: "roughnessMap", materialProperty: "roughnessMap", asset: null, image: null, texture: null, value: null, generation: 0 },
      metalnessMap: { propertyName: "metalnessMap", materialProperty: "metalnessMap", asset: null, image: null, texture: null, value: null, generation: 0 },
      normalMap: { propertyName: "normalMap", materialProperty: "normalMap", asset: null, image: null, texture: null, value: null, generation: 0 },
      alphaMap: { propertyName: "alphaMap", materialProperty: "alphaMap", asset: null, image: null, texture: null, value: null, generation: 0 },
    };
    material._zoidiumTextureSlotList = Object.values(material._zoidiumTextureSlots);
    material.properties.addAll(propertyDefinitions);
    const surfaceApi = state.window?.ZoidiumMaterialPlus;
    surfaceApi?.install(material, false);
    if (surfaceApi) material.initReflection = () => syncEnvironmentMap(material);
    material._zoidiumLoading = false;

    material.load = function (data) {
      material.zoidiumUvMode = data?.zoidiumUvMode === "legacy" ? "legacy" : "current";
      material._zoidiumLoading = true;
      material.threeObj = new (state.window?.ZoidiumMaterialPlus && state.THREE.MeshPhysicalMaterial ? state.THREE.MeshPhysicalMaterial : state.THREE.MeshStandardMaterial)({
        color: 0xffffff,
        roughness: 0.5,
        metalness: 0,
        transparent: false,
        premultipliedAlpha: false,
      });
      material._surfaceInit?.();
      try {
        material.properties.load(data && data.properties);
      } finally {
        material._zoidiumLoading = false;
      }
      material.syncRamp?.();
      material.updateBumpMap?.();
      loadAllTextureSlots(material);
      applyRenderSettings(material);
      material.pzLoadEnvironment?.();
      syncEnvironmentMap(material);
      material.update(0);
      trackMaterial(material, plugin);
    };

    material.update = function (frame) {
      const threeObj = material.threeObj;
      if (!threeObj) return;

      material._surfaceUpdate?.(frame, false, true);
      const props = material.properties;
      const roughness = Math.max(0, Math.min(1, readNumber(props.roughness, frame, 0.5)));
      const metalness = Math.max(0, Math.min(1, readNumber(props.metalness, frame, 0)));
      const emissiveIntensity = Math.max(0, readNumber(props.emissiveIntensity, frame, 1));
      const normalScale = Math.max(0, readNumber(props.normalScale, frame, 1));
      const reflectionIntensity = Math.max(0, readNumber(props.reflectionIntensity, frame, 1));
      const opacity = Math.max(0, Math.min(1, readNumber(props.opacity, frame, 1)));

      if (material.pzUniforms) {
        readColorComponents(props.color, frame, 1, 1, 1, material.pzUniforms.uPzColor.value, "set");
        threeObj.color.setRGB(1, 1, 1);
      } else {
        readColorComponents(props.color, frame, 1, 1, 1, threeObj.color, "setRGB");
      }
      readColorComponents(props.emissive, frame, 0, 0, 0, threeObj.emissive, "setRGB");
      threeObj.emissiveIntensity = emissiveIntensity;
      threeObj.roughness = roughness;
      threeObj.metalness = metalness;
      threeObj.normalScale.set(normalScale, normalScale);
      threeObj.envMapIntensity = reflectionIntensity * readNumber(props.reflGlobalReflectionBrightness, frame, 1);
      threeObj.opacity = opacity;

      applyTextureSettings(material, false, frame);
      syncEnvironmentMap(material);
      material.pzUpdateSurfaceControls?.(frame);
    };

    material.prepare = async function (frame) {
      await material._surfacePrepare?.(frame);
      await Promise.all(
        textureSlots(material)
          .map((slot) => slot.image?.loading)
          .filter((loading) => loading && typeof loading.then === "function")
      );
    };

    material.toJSON = function () {
      return { type: material.type, properties: material.properties, zoidiumUvMode: material.zoidiumUvMode };
    };

    material.unload = function () {
      state.PZ.zoidium?.untrackPluginMaterial?.(material);
      material._surfaceDispose?.();
      releaseEnvironmentMap(material);
      for (const slot of textureSlots(material)) {
        slot.generation += 1;
        disposeTextureSlot(material, slot);
      }
      material.threeObj?.dispose?.();
      material.threeObj = null;
    };
  };
}

function activate(context) {
  if (state.active) return;

  const PZ = context.PZ || context.window?.PZ;
  const THREE = context.window?.THREE || (typeof globalThis !== "undefined" ? globalThis.THREE : null);
  if (!PZ?.material?.fnList || !PZ?.asset?.image || !THREE?.MeshStandardMaterial) {
    throw new Error("Material+ PBR+ Material requires the CM3 material, image, and Three.js APIs.");
  }

  state.active = true;
  state.PZ = PZ;
  state.window = context.window;
  context.lifecycle?.onDispose(deactivate);
  state.THREE = THREE;
  state.plugin = context.plugin || {};
  state.hadPreviousFactory = Object.prototype.hasOwnProperty.call(
    PZ.material.fnList,
    PBR_MATERIAL_ID
  );
  state.previousFactory = PZ.material.fnList[PBR_MATERIAL_ID];
  state.factory = Promise.resolve(createMaterialFactory(state.plugin));
  state.factory._zoidiumMaterialMode = "native";
  PZ.material.fnList[PBR_MATERIAL_ID] = state.factory;
}

function deactivate() {
  if (!state.active) return;
  if (state.PZ?.material?.fnList?.[PBR_MATERIAL_ID] === state.factory) {
    if (state.hadPreviousFactory) {
      state.PZ.material.fnList[PBR_MATERIAL_ID] = state.previousFactory;
    } else {
      delete state.PZ.material.fnList[PBR_MATERIAL_ID];
    }
  }
  state.active = false;
  state.PZ = null;
  state.THREE = null;
  state.plugin = null;
  state.previousFactory = undefined;
  state.hadPreviousFactory = false;
  state.factory = null;
}

module.exports = { activate, deactivate };
