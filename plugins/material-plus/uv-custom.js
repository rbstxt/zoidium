"use strict";

// UV Custom Material mirrors CM3's native Custom Material, but lays out the
// UVs of 3D Text and extruded geometry with the shared Material+ layout
// (uv-layout.js) so a texture keeps one texel density on every face. CM3's
// native Custom Material is left completely untouched, so existing projects
// keep their original look.

const UV_CUSTOM_MATERIAL_ID = "uvcustom";
const UV_CUSTOM_MATERIAL_NAME = "UV Custom Material";

const uvCustomState = {
  active: false,
  PZ: null,
  THREE: null,
  plugin: null,
  previousFactory: undefined,
  hadPreviousFactory: false,
  factory: null,
  layout: null,
};

const UV_LAYOUT_SOURCE = "./plugins/material-plus/uv-layout.js";

// Materials that still hold a normalized geometry, so deactivate() can restore.
// CM3 never unloads a replaced project: the list must not keep it in memory.
const activeMaterials = new WeakSet(), materialRefs = new Set();
const collectedMaterials = new FinalizationRegistry((ref) => materialRefs.delete(ref));

function uvTrackActive(material) {
  if (activeMaterials.has(material)) return;
  const ref = new WeakRef(material);
  activeMaterials.add(material);
  materialRefs.add(ref);
  collectedMaterials.register(material, ref);
}

function uvReadNumber(property, frame, fallback) {
  try {
    const value = property?.get?.(frame);
    return Number.isFinite(Number(value)) ? Number(value) : fallback;
  } catch (_error) {
    // Host dynamic properties can be unavailable before native load.
    return fallback;
  }
}

function uvSetColor(property, frame, fallbackR, fallbackG, fallbackB, target) {
  try {
    const value = property?.get?.(frame);
    if (Array.isArray(value) && value.length >= 3) {
      target.setRGB(Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0);
      return;
    }
  } catch (_error) {
    // Use the supplied fallback below.
  }
  target.setRGB(fallbackR, fallbackG, fallbackB);
}

function uvReadVector2Into(property, frame, fallbackX, fallbackY, out) {
  try {
    const value = property?.get?.(frame);
    if (Array.isArray(value) && value.length >= 2) {
      out[0] = Number(value[0]) || 0;
      out[1] = Number(value[1]) || 0;
      return out;
    }
  } catch (_error) {
    // Use the supplied fallback below.
  }
  out[0] = fallbackX;
  out[1] = fallbackY;
  return out;
}

const uvScratchRepeat = [1, 1];
const uvScratchOffset = [0, 0];
const uvScratchCenter = [0, 0];

function uvOptionValue(property, fallback) {
  const value = Number(property?.value);
  return Number.isFinite(value) ? value : fallback;
}

/* ------------------------------------------------------------- material API */

function uvProjectAssets(material) {
  // Detached materials (clip deleted) throw when reading parentProject.
  try {
    return material?.parentProject?.assets || null;
  } catch (_error) {
    return null;
  }
}

function uvApplyRenderSettings(material) {
  const threeObj = material.threeObj;
  if (!threeObj) return;
  const THREE = stateThree();
  const transparent = uvOptionValue(material.properties.transparent, 0) === 1;
  const blending = [
    THREE.NoBlending,
    THREE.NormalBlending,
    THREE.AdditiveBlending,
    THREE.SubtractiveBlending,
    THREE.MultiplyBlending,
  ][uvOptionValue(material.properties.blending, 1)] ?? THREE.NormalBlending;
  const sideIndex = uvOptionValue(material.properties.side, 0);
  const side = [THREE.FrontSide ?? 0, THREE.BackSide ?? 1, THREE.DoubleSide ?? 2][sideIndex] ?? (THREE.FrontSide ?? 0);
  const changed = threeObj.transparent !== transparent || threeObj.blending !== blending || threeObj.side !== side;
  threeObj.transparent = transparent;
  threeObj.blending = blending;
  threeObj.side = side;
  if (changed) threeObj.needsUpdate = true;
}

function stateThree() {
  return uvCustomState.THREE;
}

function uvWrapValues() {
  const THREE = stateThree();
  return [THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, THREE.MirroredRepeatWrapping];
}

function uvDisposeTexture(material, key, property, skipRecompile) {
  const asset = material[key];
  material[key] = null;
  if (material.threeObj && material.threeObj[property]) {
    material.threeObj[property].dispose?.();
    material.threeObj[property] = null;
    if (!skipRecompile) material.threeObj.needsUpdate = true;
  }
  if (asset) uvProjectAssets(material)?.unload?.(asset);
}

function uvLoadTexture(material, key, property, value) {
  const hadTexture = Boolean(material.threeObj?.[property]);
  uvDisposeTexture(material, key, property, true);
  const assets = uvProjectAssets(material);
  if (!value || !assets || !material.threeObj) {
    if (hadTexture && material.threeObj) material.threeObj.needsUpdate = true;
    return;
  }
  material[key] = new uvCustomState.PZ.asset.image(assets.load(value));
  const texture = material[key].getTexture(true);
  const wrap = uvWrapValues()[uvOptionValue(material.properties.wrap, 1)];
  texture.wrapS = wrap;
  texture.wrapT = wrap;
  material.threeObj[property] = texture;
  if (!hadTexture) material.threeObj.needsUpdate = true;
}

function uvApplyTextureSettings(material, frame) {
  const map = material.threeObj?.map;
  const normalMap = material.threeObj?.normalMap;
  if (!map && !normalMap) return;
  const repeat = uvReadVector2Into(material.properties.repeat, frame, 1, 1, uvScratchRepeat);
  const offset = uvReadVector2Into(material.properties.offset, frame, 0, 0, uvScratchOffset);
  const center = uvReadVector2Into(material.properties.center, frame, 0, 0, uvScratchCenter);
  const rotation = uvReadNumber(material.properties.rotation, frame, 0);
  if (map) {
    map.repeat.set(repeat[0], repeat[1]);
    map.offset.set(offset[0], offset[1]);
    map.center.set(center[0], center[1]);
    map.rotation = rotation;
  }
  if (normalMap) {
    normalMap.repeat.set(repeat[0], repeat[1]);
    normalMap.offset.set(offset[0], offset[1]);
    normalMap.center.set(center[0], center[1]);
    normalMap.rotation = rotation;
  }
}

function uvSyncReflection(material) {
  if (!material.threeObj) return;
  const enabled = uvOptionValue(material.properties.reflection, 0) === 1;
  const envMap = enabled ? material.parentLayer?.envMap || null : null;
  if (material._zoidiumEnvironmentSource === envMap && (envMap ? material.threeObj.envMap : !material.threeObj.envMap)) {
    return;
  }
  if (material._zoidiumEnvironmentSource) {
    material._zoidiumEnvironmentSource.releaseTexture?.();
    material._zoidiumEnvironmentSource = null;
  }
  if (envMap) {
    material.threeObj.envMap = envMap.getTexture();
    material._zoidiumEnvironmentSource = envMap;
    material.threeObj.needsUpdate = true;
  } else if (material.threeObj.envMap) {
    material.threeObj.envMap = null;
    material.threeObj.needsUpdate = true;
  }
}

function uvTrackMaterial(material, plugin) {
  uvCustomState.PZ.zoidium?.trackPluginMaterial?.(
    material,
    {
      id: plugin.id || "material-plus",
      name: plugin.name || "Material+",
      version: String(plugin.version || "1"),
      author: plugin.author || "Zoidium",
      material: UV_CUSTOM_MATERIAL_ID,
      materialName: UV_CUSTOM_MATERIAL_NAME,
      compatibility: "incompatible",
    },
    false
  );
}

function createMaterialFactory(plugin) {
  const PZ = uvCustomState.PZ;
  const propertyDefinitions = {
    color: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Color.R", type: PZ.property.type.NUMBER, value: 1, min: 0, max: 1 },
        { dynamic: true, name: "Color.G", type: PZ.property.type.NUMBER, value: 1, min: 0, max: 1 },
        { dynamic: true, name: "Color.B", type: PZ.property.type.NUMBER, value: 1, min: 0, max: 1 },
      ],
      name: "Color",
      type: PZ.property.type.COLOR,
    },
    emissive: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Emissive.R", type: PZ.property.type.NUMBER, value: 0, min: 0, max: 1 },
        { dynamic: true, name: "Emissive.G", type: PZ.property.type.NUMBER, value: 0, min: 0, max: 1 },
        { dynamic: true, name: "Emissive.B", type: PZ.property.type.NUMBER, value: 0, min: 0, max: 1 },
      ],
      name: "Emissive",
      type: PZ.property.type.COLOR,
    },
    roughness: {
      name: "Roughness",
      type: PZ.property.type.NUMBER,
      value: 0.5,
      min: 0,
      max: 1,
      step: 0.01,
    },
    metalness: {
      name: "Metalness",
      type: PZ.property.type.NUMBER,
      value: 0.5,
      min: 0,
      max: 1,
      step: 0.01,
    },
    texture: {
      name: "Texture",
      type: PZ.property.type.ASSET,
      assetType: PZ.asset.type.IMAGE,
      accept: "image/*",
      value: null,
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        uvLoadTexture(material, "texture", "map", this.value);
      },
    },
    transparent: {
      name: "Transparency",
      type: PZ.property.type.OPTION,
      value: 0,
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        uvApplyRenderSettings(material);
      },
      items: "off;on",
    },
    opacity: {
      dynamic: true,
      name: "Opacity",
      type: PZ.property.type.NUMBER,
      value: 1,
      min: 0,
      max: 1,
      step: 0.01,
    },
    blending: {
      name: "Blending",
      type: PZ.property.type.OPTION,
      value: 1,
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        uvApplyRenderSettings(material);
      },
      items: "none;normal;additive;subtractive;multiply",
    },
    side: {
      name: "Render side",
      type: PZ.property.type.OPTION,
      value: 0,
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        uvApplyRenderSettings(material);
      },
      items: "front;back;both",
    },
    normalMap: {
      name: "Normal map",
      type: PZ.property.type.ASSET,
      assetType: PZ.asset.type.IMAGE,
      accept: "image/*",
      value: null,
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        uvLoadTexture(material, "normalMap", "normalMap", this.value);
      },
    },
    normalScale: {
      name: "Normal scale",
      type: PZ.property.type.NUMBER,
      value: 1,
      min: 0,
      step: 0.01,
      decimals: 3,
    },
    wrap: {
      name: "Wrap",
      type: PZ.property.type.OPTION,
      value: 1,
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading || !material?.threeObj) return;
        const wrap = uvWrapValues()[uvOptionValue(this, 1)];
        const map = material.threeObj.map;
        const normalMap = material.threeObj.normalMap;
        if (map && (map.wrapS !== wrap || map.wrapT !== wrap)) {
          map.wrapS = map.wrapT = wrap;
          map.needsUpdate = true;
        }
        if (normalMap && (normalMap.wrapS !== wrap || normalMap.wrapT !== wrap)) {
          normalMap.wrapS = normalMap.wrapT = wrap;
          normalMap.needsUpdate = true;
        }
      },
      items: "none;tile;reflect",
    },
    repeat: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Repeat.U", type: PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 1 },
        { dynamic: true, name: "Repeat.V", type: PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 1 },
      ],
      name: "Repeat",
      type: PZ.property.type.VECTOR2,
      step: 0.1,
      decimals: 3,
      linkRatio: true,
    },
    offset: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Offset.U", type: PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 0 },
        { dynamic: true, name: "Offset.V", type: PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 0 },
      ],
      name: "Offset",
      type: PZ.property.type.VECTOR2,
      step: 0.1,
      decimals: 3,
    },
    center: {
      dynamic: true,
      group: true,
      objects: [
        { dynamic: true, name: "Center.U", type: PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 0 },
        { dynamic: true, name: "Center.V", type: PZ.property.type.NUMBER, step: 0.1, decimals: 3, value: 0 },
      ],
      name: "Center",
      type: PZ.property.type.VECTOR2,
      step: 0.1,
      decimals: 3,
    },
    rotation: {
      dynamic: true,
      name: "Rotation",
      type: PZ.property.type.NUMBER,
      value: 0,
      step: 0.5,
      scaleFactor: Math.PI / 180,
    },
    reflection: {
      name: "Reflection",
      type: PZ.property.type.OPTION,
      value: 0,
      changed: function () {
        const material = this.parentObject;
        if (material?._zoidiumLoading) return;
        uvSyncReflection(material);
      },
      items: "off;on",
    },
  };

  return function () {
    const material = this;
    material.defaultName = UV_CUSTOM_MATERIAL_NAME;
    material.texture = null;
    material.normalMap = null;
    material._zoidiumLoading = true;
    material.properties.addAll(propertyDefinitions);
    material._zoidiumLoading = false;

    material.load = function (data) {
      const THREE = stateThree();
      material._zoidiumLoading = true;
      material.threeObj = new THREE.MeshStandardMaterial({ color: 0xffffff });
      material.threeObj.premultipliedAlpha = true;
      try {
        material.properties.load(data && data.properties);
      } finally {
        material._zoidiumLoading = false;
      }
      uvLoadTexture(material, "texture", "map", material.properties.texture.value);
      uvLoadTexture(material, "normalMap", "normalMap", material.properties.normalMap.value);
      uvApplyRenderSettings(material);
      uvSyncReflection(material);
      uvCustomState.layout.ensureMaterial(material);
      uvTrackActive(material);
      uvTrackMaterial(material, plugin);
    };

    material.update = function (frame) {
      const threeObj = material.threeObj;
      if (!threeObj) return;

      const props = material.properties;
      uvSetColor(props.color, frame, 1, 1, 1, threeObj.color);
      uvSetColor(props.emissive, frame, 0, 0, 0, threeObj.emissive);
      threeObj.roughness = Math.max(0, uvReadNumber(props.roughness, frame, 0.5));
      threeObj.metalness = Math.max(0, uvReadNumber(props.metalness, frame, 0.5));
      const normalScale = Math.max(0, uvReadNumber(props.normalScale, frame, 1));
      threeObj.normalScale?.set?.(normalScale, normalScale);
      threeObj.opacity = Math.max(0, Math.min(1, uvReadNumber(props.opacity, frame, 1)));

      uvApplyTextureSettings(material, frame);
      uvCustomState.layout.ensureMaterial(material);
      if (
        material._zoidiumReflectionLayer !== material.parentLayer ||
        material._zoidiumReflectionSource !== material.parentLayer?.envMap
      ) {
        material._zoidiumReflectionLayer = material.parentLayer;
        material._zoidiumReflectionSource = material.parentLayer?.envMap;
        uvSyncReflection(material);
      }
    };

    material.prepare = async function () {
      if (material.texture) await material.texture.loading;
      if (material.normalMap) await material.normalMap.loading;
    };

    material.toJSON = function () {
      return { type: material.type, properties: material.properties };
    };

    material.unload = function () {
      uvCustomState.PZ.zoidium?.untrackPluginMaterial?.(material);
      activeMaterials.delete(material);
      uvCustomState.layout.releaseMaterial(material);
      uvDisposeTexture(material, "texture", "map", true);
      uvDisposeTexture(material, "normalMap", "normalMap", true);
      if (material._zoidiumEnvironmentSource) {
        material._zoidiumEnvironmentSource.releaseTexture?.();
        material._zoidiumEnvironmentSource = null;
      }
      if (material.threeObj) material.threeObj.envMap = null;
      material.threeObj?.dispose?.();
      material.threeObj = null;
    };
  };
}

function activate(context) {
  if (uvCustomState.active) return;

  const PZ = context.PZ || context.window?.PZ;
  const THREE =
    context.window?.THREE || (typeof globalThis !== "undefined" ? globalThis.THREE : null);
  if (!PZ?.material?.fnList || !PZ?.asset?.image || !THREE?.MeshStandardMaterial) {
    throw new Error("Material+ UV Custom Material requires the CM3 material and Three.js APIs.");
  }

  uvCustomState.layout = new Function(context.getAsset("text", UV_LAYOUT_SOURCE))()();
  uvCustomState.active = true;
  uvCustomState.PZ = PZ;
  uvCustomState.THREE = THREE;
  uvCustomState.plugin = context.plugin || {};
  // Register cleanup before mutating the host so a failed or disabled
  // plugin always restores the previous material factory.
  context.lifecycle?.onDispose?.(deactivate);
  uvCustomState.hadPreviousFactory = Object.prototype.hasOwnProperty.call(
    PZ.material.fnList,
    UV_CUSTOM_MATERIAL_ID
  );
  uvCustomState.previousFactory = PZ.material.fnList[UV_CUSTOM_MATERIAL_ID];
  uvCustomState.factory = Promise.resolve(createMaterialFactory(uvCustomState.plugin));
  uvCustomState.factory._zoidiumMaterialMode = "native";
  PZ.material.fnList[UV_CUSTOM_MATERIAL_ID] = uvCustomState.factory;
}

function deactivate() {
  if (!uvCustomState.active) return;
  for (const ref of materialRefs) {
    const material = ref.deref();
    if (material && activeMaterials.has(material)) uvCustomState.layout.releaseMaterial(material);
  }
  if (uvCustomState.PZ?.material?.fnList?.[UV_CUSTOM_MATERIAL_ID] === uvCustomState.factory) {
    if (uvCustomState.hadPreviousFactory) {
      uvCustomState.PZ.material.fnList[UV_CUSTOM_MATERIAL_ID] = uvCustomState.previousFactory;
    } else {
      delete uvCustomState.PZ.material.fnList[UV_CUSTOM_MATERIAL_ID];
    }
  }
  uvCustomState.active = false;
  uvCustomState.PZ = null;
  uvCustomState.THREE = null;
  uvCustomState.plugin = null;
  uvCustomState.previousFactory = undefined;
  uvCustomState.hadPreviousFactory = false;
  uvCustomState.factory = null;
  uvCustomState.layout = null;
}

module.exports = {
  UV_CUSTOM_MATERIAL_ID,
  UV_CUSTOM_MATERIAL_NAME,
  activate,
  deactivate,
};
