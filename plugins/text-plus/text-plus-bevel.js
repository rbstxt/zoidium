"use strict";

// Bevel face assignment for Text+ glyph geometry.
//
// Three.js r91 ExtrudeGeometry puts every bevel ring in the side group
// (`materialIndex = 1`). A beveled glyph therefore shows the Side material as a
// rim around the Front cap. Character Material offers a `Bevel` property so a
// stalk can use the Front material instead:
//
//   0 "Front" (default) - bevel rings render with the cap, walls keep the side
//   1 "Side"            - legacy grouping, bevel rings render with the walls
//
// A bevel face either spans outside the extrusion body (below z = 0 or above
// z = height when bevelThickness > 0) or is a flat side-group chamfer ring
// (materialIndex === 1 with zero z span when bevelThickness === 0). The
// original indices are kept so a glyph that leaves Character Material, or
// switches modes, restores exactly.

const Z_EPSILON = 1e-6;

const BEVEL_FRONT = 0;
const BEVEL_SIDE = 1;
const BEVEL_LABELS = ["Front", "Side"];

function normalizeBevelMode(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && Math.round(numeric) === BEVEL_SIDE
    ? BEVEL_SIDE
    : BEVEL_FRONT;
}

// Extrusion height for a live glyph. Text+ and CM3 TextGeometry both keep the
// construction options under `parameters.options` or `parameters.parameters`.
// Returns null when unreadable so explicit height = 0 stays distinguishable.
function extrusionHeight(geometry, vertices) {
  const parameters = geometry && geometry.parameters;
  const pools = parameters
    ? [parameters.options, parameters.parameters, parameters]
    : [];
  for (const pool of pools) {
    if (!pool || typeof pool !== "object") continue;
    for (const key of ["height", "amount", "depth"]) {
      const value = Number(pool[key]);
      if (Number.isFinite(value) && value >= 0) return value;
    }
    const thickness = Number(pool.bevelThickness);
    if (Number.isFinite(thickness) && thickness > 0 && pool.bevelEnabled) {
      const span = zSpan(vertices);
      if (span >= 2 * thickness - Z_EPSILON) return Math.max(0, span - 2 * thickness);
    }
  }
  return null;
}

function zSpan(vertices) {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const vertex of vertices || []) {
    if (!vertex || !Number.isFinite(vertex.z)) continue;
    if (vertex.z < minZ) minZ = vertex.z;
    if (vertex.z > maxZ) maxZ = vertex.z;
  }
  return maxZ > minZ ? maxZ - minZ : 0;
}

// A bevel face is either a sloped side face outside [0, height] or a flat
// chamfer face in the side group (bevelThickness === 0). Caps are flat in z
// with materialIndex === 0, so they stay on the front slot.
function isBevelFace(indices, vertices, height, materialIndex) {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const index of indices) {
    const vertex = vertices[index];
    if (!vertex) continue;
    if (vertex.z < minZ) minZ = vertex.z;
    if (vertex.z > maxZ) maxZ = vertex.z;
  }
  if (!(maxZ - minZ > Z_EPSILON)) return materialIndex === BEVEL_SIDE;
  return minZ < -Z_EPSILON || maxZ > height + Z_EPSILON;
}

// r91 builds render groups from face material indices, and effectors cache a
// converted buffer keyed on the UV revision. Both must follow a face move.
function markGroupingChanged(geometry) {
  geometry.groupsNeedUpdate = true;
  geometry.__zoidiumUvRevision = (geometry.__zoidiumUvRevision || 0) + 1;
  geometry.__zoidiumBevelMaterialRevision =
    (geometry.__zoidiumBevelMaterialRevision || 0) + 1;
}

// Applies one bevel mode to a glyph geometry and reports whether the geometry
// changed. The mask is built once per geometry (glyphs are rebuilt, not
// mutated), so steady frames cost a mode comparison. Geometries without bevel
// faces are marked too, so plain text is not rescanned every frame.
function setBevelMaterialIndex(geometry, mode) {
  if (!geometry || !Array.isArray(geometry.faces)) return false;
  const bevel = normalizeBevelMode(mode);
  const cached = geometry.__zoidiumBevelMask;
  if (cached) {
    if (geometry.__zoidiumBevelMode === bevel) return false;
    if (!hasBevelFaces(cached)) return false;
  }
  const vertices = geometry.vertices || [];
  const height = extrusionHeight(geometry, vertices);
  if (height === null) return false;
  const faces = geometry.faces;
  const mask = cached || new Uint8Array(faces.length * 2);
  if (!cached) {
    for (let index = 0; index < faces.length; index += 1) {
      const face = faces[index];
      if (!face) continue;
      if (!isBevelFace([face.a, face.b, face.c], vertices, height, face.materialIndex)) continue;
      mask[index * 2] = 1;
      mask[index * 2 + 1] = Number.isFinite(face.materialIndex)
        ? face.materialIndex
        : 1;
    }
    geometry.__zoidiumBevelMask = mask;
    geometry.__zoidiumBevelMode = null;
  }
  if (!hasBevelFaces(mask)) return false;
  for (let index = 0; index < faces.length; index += 1) {
    if (!mask[index * 2]) continue;
    faces[index].materialIndex = bevel === BEVEL_SIDE ? 1 : BEVEL_FRONT;
  }
  geometry.__zoidiumBevelMode = bevel;
  markGroupingChanged(geometry);
  return true;
}

function hasBevelFaces(mask) {
  for (let index = 0; index < mask.length; index += 2) {
    if (mask[index]) return true;
  }
  return false;
}

// Puts every bevel face back on its original material index, then drops the
// mask. Safe to call repeatedly and on geometry that never had a bevel.
function restoreBevelMaterialIndex(geometry) {
  if (!geometry || !Array.isArray(geometry.faces)) return false;
  const mask = geometry.__zoidiumBevelMask;
  if (!mask) return false;
  const faces = geometry.faces;
  for (let index = 0; index < faces.length; index += 1) {
    if (!mask[index * 2] || !faces[index]) continue;
    faces[index].materialIndex = mask[index * 2 + 1];
  }
  delete geometry.__zoidiumBevelMask;
  delete geometry.__zoidiumBevelMode;
  markGroupingChanged(geometry);
  return true;
}

module.exports = {
  BEVEL_FRONT,
  BEVEL_SIDE,
  BEVEL_LABELS,
  normalizeBevelMode,
  extrusionHeight,
  isBevelFace,
  setBevelMaterialIndex,
  restoreBevelMaterialIndex,
};
