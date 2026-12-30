"use strict";

// Text+ spatial math: relative object matrices, animated Text scale, and the
// shared Random Scatter field volume evaluated in a parent object's space.

const {
  MAX_ANCESTOR_DEPTH,
  numberValue,
  state,
  vector3,
} = require("./text-plus-utils.js");
const { propertyValue } = require("./text-plus-controls.js");

function getSplitTextScale(textObject, frame) {
  const raw = propertyValue(textObject?.properties?.scale, frame, [1, 1, 1]);
  const scale = vector3(raw, [1, 1, 1]);
  return [
    numberValue(scale[0], 1),
    numberValue(scale[1], 1),
    numberValue(scale[2], 1),
  ];
}

function getMatrixToAncestor(THREE, object, ancestor, target) {
  if (!THREE?.Matrix4 || !object || !ancestor) return null;
  const matrix = target && typeof target.identity === "function"
    ? target.identity()
    : new THREE.Matrix4();
  let current = object;

  for (let depth = 0; current && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    if (current === ancestor) return matrix;
    if (!current.matrix) return null;
    if (current.matrixAutoUpdate !== false) current.updateMatrix?.();
    matrix.premultiply(current.matrix);
    current = current.parent || null;
  }
  return null;
}

let refTransformScratch = null;

function refScratchFor(THREE) {
  if (typeof THREE.Vector3.prototype?.set !== "function" ||
      typeof THREE.Euler.prototype?.set !== "function" ||
      typeof THREE.Matrix4.prototype?.identity !== "function") {
    return null;
  }
  if (!refTransformScratch || refTransformScratch.THREE !== THREE) {
    refTransformScratch = {
      THREE,
      parentMat: new THREE.Matrix4(),
      pivotMat: new THREE.Matrix4(),
      transformMat: new THREE.Matrix4(),
      aroundMat: new THREE.Matrix4(),
      negMat: new THREE.Matrix4(),
      localMat: new THREE.Matrix4(),
      pivot: new THREE.Vector3(),
      position: new THREE.Vector3(),
      scale: new THREE.Vector3(),
      shakeAxis: new THREE.Vector3(),
      rotation: new THREE.Euler(),
      quaternion: new THREE.Quaternion(),
      shakeQuat: new THREE.Quaternion(),
    };
  }
  return refTransformScratch;
}

function includeScatterPoint(bounds, matrix, x, y, z) {
  const e = matrix.elements;
  const px = e[0] * x + e[4] * y + e[8] * z + e[12];
  const py = e[1] * x + e[5] * y + e[9] * z + e[13];
  const pz = e[2] * x + e[6] * y + e[10] * z + e[14];
  bounds.min[0] = Math.min(bounds.min[0], px);
  bounds.min[1] = Math.min(bounds.min[1], py);
  bounds.min[2] = Math.min(bounds.min[2], pz);
  bounds.max[0] = Math.max(bounds.max[0], px);
  bounds.max[1] = Math.max(bounds.max[1], py);
  bounds.max[2] = Math.max(bounds.max[2], pz);
}

function includeScatterEntryBounds(bounds, matrix, textScale, entry) {
  const box = entry.box;
  if (!box) return;
  const layout = entry.layout;
  for (let xi = 0; xi < 2; xi += 1) {
    for (let yi = 0; yi < 2; yi += 1) {
      for (let zi = 0; zi < 2; zi += 1) {
        includeScatterPoint(
          bounds,
          matrix,
          textScale[0] * (layout.x + (xi ? box.max : box.min)[0] + layout.centerOffset[0]),
          textScale[1] * (layout.y + (yi ? box.max : box.min)[1] + layout.centerOffset[1]),
          textScale[2] * ((zi ? box.max : box.min)[2] + layout.centerOffset[2])
        );
      }
    }
  }
}

// One finite Random Scatter field spans every split Text below its parent.
// Bounds are undeformed glyph boxes in that parent's object space.
function collectScatterFieldBounds(layer, frame) {
  if (!layer?.threeObj) return null;
  const bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };
  let found = false;
  const seenLists = new Set();
  function walk(objects, depth) {
    if (!objects || typeof objects.length !== "number" || seenLists.has(objects) || depth > MAX_ANCESTOR_DEPTH) return;
    seenLists.add(objects);
    for (const object of objects) {
      const splitState = state.splitStates.get(object);
      if (splitState) {
        const matrix = getMatrixToAncestor(state.THREE, object.threeObj, layer.threeObj);
        if (matrix) {
          const textScale = object.zoidiumTextScaleMode === "legacy"
            ? [1, 1, 1]
            : getSplitTextScale(object, frame);
          for (const entry of splitState.entries || []) {
            if (entry.box) {
              includeScatterEntryBounds(bounds, matrix, textScale, entry);
              found = true;
            }
          }
        }
      }
      walk(object.objects, depth + 1);
    }
  }
  walk(layer.objects, 0);
  return found ? bounds : null;
}

function prepareRandomScatterFields(layers, frame) {
  return layers.map((layer) => {
    if (layer?.zoidiumTextPlusMode !== "random-scatter") return null;
    const properties = layer.characterProperties || layer.properties || {};
    const fieldType = Math.round(numberValue(propertyValue(properties.field, frame, 0), 0));
    layer._effectorFrame = frame;
    if (!fieldType) {
      layer._fieldBounds = null;
      return null;
    }
    const bounds = collectScatterFieldBounds(layer, frame);
    layer._fieldBounds = bounds;
    if (!bounds) return null;
    const field = ZoidiumPluginApis.fields.fieldForBounds(
      ZoidiumPluginApis.fields.fieldFromProperties(properties, frame, false),
      bounds
    );
    return ZoidiumPluginApis.fields.compileField(field);
  });
}

let scatterMatrixScratch = null;

function sampleScatterField(compiled, entry, layer) {
  if (!compiled) return 1;
  const THREE = state.THREE;
  if (!scatterMatrixScratch || scatterMatrixScratch.THREE !== THREE) {
    scatterMatrixScratch = { THREE, mat: new THREE.Matrix4() };
  }
  const matrix = getMatrixToAncestor(THREE, entry.anchor, layer.threeObj, scatterMatrixScratch.mat);
  if (!matrix) return 1;
  const position = matrix.elements;
  return ZoidiumPluginApis.fields.sampleCompiledField(position[12], position[13], position[14], compiled);
}

module.exports = {
  getMatrixToAncestor,
  getSplitTextScale,
  collectScatterFieldBounds,
  prepareRandomScatterFields,
  refScratchFor,
  sampleScatterField,
};
