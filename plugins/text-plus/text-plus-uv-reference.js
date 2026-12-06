"use strict";

// UV reference frame for Text+ glyph geometry.
//
// CM3 builds one ExtrudeGeometry for a whole 3D Text, so WorldUVGenerator sees
// every glyph at its position in the word. Text+ builds one ExtrudeGeometry per
// glyph at the local origin instead. Two things must follow so a textured Text
// keeps its look inside a Text+ parent:
//
// 1. The native UV coordinates need the glyph's layout offset, because the
//    generator maps caps with raw x/y and side walls with x|y against 1-z.
// 2. Material+ needs the whole-word bounds, because `uv-layout.js` normalizes
//    flags and walls against the text bounds. A per-glyph box would give short
//    letters a different texture scale and reset their offset.
//
// This module owns both. `usableUvGenerator` returns a shifting generator for
// one glyph, and `attachReference` writes the frame Material+ reads.

// WorldUVGenerator picks the wall U axis by comparing the first two wall
// vertices: it uses x when their y values are within 0.01, otherwise y.
const WALL_AXIS_EPSILON = 0.01;

function worldUvGenerator(THREE) {
  return (
    THREE?.ExtrudeGeometry?.WorldUVGenerator ||
    THREE?.WorldUVGenerator ||
    null
  );
}

// Returns a UVGenerator that reproduces whole-word coordinates for a glyph
// built at the local origin. Returns undefined when the runtime exposes no
// WorldUVGenerator, so ExtrudeGeometry keeps its own default.
function usableUvGenerator(THREE, offsetX, offsetY) {
  const base = worldUvGenerator(THREE);
  if (!base) return undefined;
  if (!offsetX && !offsetY) return base;
  return {
    generateTopUV(geometry, vertices, a, b, c) {
      const uvs = base.generateTopUV(geometry, vertices, a, b, c);
      for (const uv of uvs) {
        uv.x += offsetX;
        uv.y += offsetY;
      }
      return uvs;
    },
    generateSideWallUV(geometry, vertices, a, b, c, d) {
      const uvs = base.generateSideWallUV(geometry, vertices, a, b, c, d);
      const alongX =
        Math.abs(vertices[a * 3 + 1] - vertices[b * 3 + 1]) <
        WALL_AXIS_EPSILON;
      const shift = alongX ? offsetX : offsetY;
      for (const uv of uvs) uv.x += shift;
      return uvs;
    },
  };
}

// Writes the whole-word frame that `plugins/material-plus/uv-layout.js` reads
// as `geometry.__zoidiumUvReference`. The glyph mesh keeps its own local
// geometry; the frame only records where the glyph sits in the word and how
// large the word is.
function attachReference(geometry, unit, bounds) {
  if (!geometry || !unit || !bounds || bounds.empty) return false;
  const min = bounds.min;
  const max = bounds.max;
  if (!Array.isArray(min) || !Array.isArray(max)) return false;
  geometry.__zoidiumUvReference = {
    offsetX: unit.x,
    offsetY: unit.y,
    bounds: {
      minX: min[0],
      minY: min[1],
      minZ: min[2],
      maxX: max[0],
      maxY: max[1],
      maxZ: max[2],
    },
  };
  return true;
}

module.exports = {
  WALL_AXIS_EPSILON,
  worldUvGenerator,
  usableUvGenerator,
  attachReference,
};
