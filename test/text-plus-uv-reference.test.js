"use strict";

// Text+ glyph UV preservation.
//
// A 3D Text outside Text+ builds one ExtrudeGeometry for the whole word.
// Text+ builds one geometry per glyph at the local origin. Both the native
// WorldUVGenerator coordinates and the Material+ layout must still match the
// whole-word mesh, including mixed-height letters like "Eturnity".
//
// These tests use the real Three.js r91 build from the resource cache, plus the
// real Material+ layout module, so they exercise the shipped code paths. They
// skip when the cache is absent, like the other native tests.

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const { nativeHost, cache } = require("./expressions-plus-harness.js");
const geometry = require("../plugins/text-plus/text-plus-geometry.js");
const uvReference = require("../plugins/text-plus/text-plus-uv-reference.js");
const { state } = require("../plugins/text-plus/text-plus-utils.js");
const root = path.resolve(__dirname, "..");
const uvSource = fs.readFileSync(
  path.join(root, "plugins/material-plus/uv-layout.js"),
  "utf8"
);
const layout = new Function(uvSource)()();
const uvCore = path.join(cache, "three.r91.min.js");
const nativeTest = (name, run) => test(name, { skip: !fs.existsSync(uvCore) }, run);

// "Eturnity" mixes tall capitals, tall ascenders, and short lowercase forms.
// The glyph data is synthetic (a rectangle per letter) but the extrusion and
// UV generator are the real Three.js code.
const HEIGHTS = { E: 1.7, t: 1.45, u: 1, r: 1, n: 1, i: 1.45, y: 1 };
const WIDTHS = { E: 0.7, t: 0.4, u: 0.6, r: 0.45, n: 0.6, i: 0.2, y: 0.55 };
const WORD = "Eturnity";
const SIZE = 20;

function fontData() {
  const glyphs = {};
  for (const character of WORD) {
    // The outline is narrower than the advance, like a real font's side
    // bearings. Touching outlines would merge two glyph contours in the
    // Material+ outline reconstruction.
    const advance = Math.round(WIDTHS[character] * 1000);
    const width = Math.round(WIDTHS[character] * 700);
    const height = Math.round(HEIGHTS[character] * 1000);
    glyphs[character] = {
      ha: advance,
      o: `m 0 100 l ${width} 100 l ${width} ${height} l 0 ${height}`,
    };
  }
  return {
    resolution: 1000,
    boundingBox: { yMax: 1700, yMin: -300, underlineThickness: 100 },
    glyphs,
  };
}

function rectangleShape(THREE, x, width, height) {
  const shape = new THREE.Shape();
  shape.moveTo(x, 0);
  shape.lineTo(x + width, 0);
  shape.lineTo(x + width, height);
  shape.lineTo(x, height);
  shape.lineTo(x, 0);
  return shape;
}

// Whole-word geometry: one shape per letter, placed at the layout cursor, all
// inside a single ExtrudeGeometry. This is what CM3 builds without Text+.
function buildWholeWord(THREE, propertyValues = {}) {
  const data = fontData();
  state.THREE = THREE;
  const properties = {};
  for (const [name, value] of Object.entries({
    size: [SIZE, 3],
    detail: 5,
    spacing: 0,
    bevel: 0,
    bevelSize: [0.1, 0.5],
    bevelSide: 0,
    bevelProfile: 1,
    bevelTension: 0.5,
    bevelDetail: 3,
    ...propertyValues,
  })) {
    properties[name] = { get: () => value };
  }
  const font = { data };
  const options = geometry.textGeometryOptions({ properties }, font);
  const shapes = geometry.createTextShapes(
    font,
    WORD,
    options.size,
    options.curveSegments,
    0
  );
  return { geometry: new THREE.ExtrudeGeometry(shapes, options), options, font };
}

// Whole-word frame exactly as `buildCharacterRendering` computes it: every
// glyph geometry at the local origin, expanded by its layout offset.
function wholeWordFrame(THREE, options, font, data) {
  const bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
    empty: true,
  };
  let cursorX = 0;
  const units = [];
  for (const character of WORD) {
    const glyph = geometry.createCharacterGeometry(
      character,
      { ...options, font },
      null
    );
    geometry.expandBounds(bounds, geometry.finiteBox(glyph), cursorX, 0);
    units.push({ character, x: cursorX, y: 0 });
    cursorX += (data.glyphs[character].ha / 1000) * SIZE;
    glyph.dispose?.();
  }
  return { bounds, units };
}

function roundingKey(value) {
  return Math.round(value * 1e4) / 1e4;
}

// Buffers hold float32 positions, so a shifted glyph vertex and its whole-word
// twin differ in the last bits. Match positions at 1e-3, well below the glyph
// size and far above that noise.
function positionKey(x, y, z) {
  const step = 1e3;
  return [x, y, z].map((value) => Math.round(value * step) / step).join(",");
}

function faceKey(vertices, face, offsetX = 0, offsetY = 0) {
  return [face.a, face.b, face.c]
    .map((index) => {
      const vertex = vertices[index];
      return positionKey(
        vertex.x + offsetX,
        vertex.y + offsetY,
        vertex.z
      );
    })
    .sort()
    .join("|");
}

function uvFor(geometryObject, faceIndex, vertexIndex) {
  const uv = geometryObject.faceVertexUvs[0][faceIndex][vertexIndex];
  return [roundingKey(uv.x), roundingKey(uv.y)];
}

// Maps each glyph face onto its whole-word counterpart through shifted
// vertex coordinates (the same triangle can start at a different vertex).
function assertGlyphMatchesWholeWord(THREE, glyphGeometry, wholeGeometry, offsetX, offsetY) {
  const wholeFaces = new Map();
  for (let index = 0; index < wholeGeometry.faces.length; index += 1) {
    const face = wholeGeometry.faces[index];
    wholeFaces.set(faceKey(wholeGeometry.vertices, face), index);
  }
  let matched = 0;
  for (let index = 0; index < glyphGeometry.faces.length; index += 1) {
    const face = glyphGeometry.faces[index];
    const key = faceKey(glyphGeometry.vertices, face, offsetX, offsetY);
    const wholeIndex = wholeFaces.get(key);
    assert.ok(
      wholeIndex !== undefined,
      `glyph face ${index} has no whole-word match at offset ${offsetX},${offsetY}`
    );
    matched += 1;
    // Align each glyph vertex with its whole-word twin before comparing UVs.
    const wholeFace = wholeGeometry.faces[wholeIndex];
    const wholeVertices = [wholeFace.a, wholeFace.b, wholeFace.c].map(
      (vertexIndex) => wholeGeometry.vertices[vertexIndex]
    );
    for (const vertexIndex of [face.a, face.b, face.c]) {
      const vertex = glyphGeometry.vertices[vertexIndex];
      const expected = positionKey(
        vertex.x + offsetX,
        vertex.y + offsetY,
        vertex.z
      );
      let twin = -1;
      for (let inside = 0; inside < wholeVertices.length; inside += 1) {
        const candidate = wholeVertices[inside];
        if (positionKey(candidate.x, candidate.y, candidate.z) === expected) {
          twin = inside;
          break;
        }
      }
      assert.notEqual(twin, -1, "glyph vertex has a whole-word twin");
      const localVertex = [face.a, face.b, face.c].indexOf(vertexIndex);
      assert.deepEqual(
        uvFor(glyphGeometry, index, localVertex),
        uvFor(wholeGeometry, wholeIndex, twin),
        `face ${index} vertex ${localVertex} UV matches the whole-word UV`
      );
    }
  }
  assert.equal(matched, glyphGeometry.faces.length);
}

nativeTest("split glyph geometry reproduces whole-word WorldUVGenerator coordinates", () => {
  const { THREE } = nativeHost();
  const { geometry: wholeGeometry, options, font } = buildWholeWord(THREE);
  const frame = wholeWordFrame(THREE, options, font, font.data);
  for (const unit of frame.units) {
    const glyph = geometry.createCharacterGeometry(
      unit.character,
      { ...options, font },
      [unit.x, unit.y]
    );
    // Splitting a glyph must never modify whole-word geometry.
    assertGlyphMatchesWholeWord(THREE, glyph, wholeGeometry, unit.x, unit.y);
    glyph.dispose?.();
  }
  wholeGeometry.dispose?.();
});

nativeTest("split glyph geometry without offsets keeps the historical local UVs", () => {
  const { THREE } = nativeHost();
  const { options, font } = buildWholeWord(THREE);
  const plain = geometry.createCharacterGeometry(
    "t",
    { ...options, font },
    null
  );
  const zero = geometry.createCharacterGeometry(
    "t",
    { ...options, font },
    [0, 0]
  );
  const stripUvs = (target) =>
    target.faceVertexUvs[0].map((face) =>
      face.map((uv) => [roundingKey(uv.x), roundingKey(uv.y)])
    );
  // Cross-realm arrays compare structurally only after a JSON round trip.
  assert.deepEqual(
    JSON.parse(JSON.stringify(stripUvs(plain))),
    JSON.parse(JSON.stringify(stripUvs(zero)))
  );
  // A single-glyph word sits at x=0, so its caps keep the raw shape x/y.
  const capUvs = JSON.parse(
    JSON.stringify(
      plain.faceVertexUvs[0][0].map((uv) => [
        roundingKey(uv.x),
        roundingKey(uv.y),
      ])
    )
  );
  assert.deepEqual(capUvs, [
    [0, 2],
    [0, 29],
    [5.6, 29],
  ]);
  plain.dispose?.();
  zero.dispose?.();
});

nativeTest("Material+ layout matches whole-word UVs for every split glyph", () => {
  const { THREE } = nativeHost();
  const { geometry: wholeGeometry, options, font } = buildWholeWord(THREE);
  const frame = wholeWordFrame(THREE, options, font, font.data);
  const wholeLayout = layout.applyToGeometry(wholeGeometry);
  assert.equal(wholeLayout, true, "the whole word is layout-eligible");

  const wholeFaces = new Map();
  for (let index = 0; index < wholeGeometry.faces.length; index += 1) {
    wholeFaces.set(
      faceKey(wholeGeometry.vertices, wholeGeometry.faces[index]),
      index
    );
  }

  let compared = 0;
  for (const unit of frame.units) {
    const glyph = geometry.createCharacterGeometry(
      unit.character,
      { ...options, font },
      [unit.x, unit.y]
    );
    assert.equal(
      uvReference.attachReference(
        glyph,
        unit,
        { min: frame.bounds.min, max: frame.bounds.max, empty: false }
      ),
      true
    );
    assert.equal(layout.applyToGeometry(glyph), true, `${unit.character} layout`);
    const reference = glyph.__zoidiumUvReference;
    assert.equal(reference.offsetX, unit.x);
    assert.equal(reference.offsetY, unit.y);
    assert.equal(reference.bounds.minX, frame.bounds.min[0]);
    assert.equal(reference.bounds.maxY, frame.bounds.max[1]);

    for (let index = 0; index < glyph.faces.length; index += 1) {
      const face = glyph.faces[index];
      const wholeIndex = wholeFaces.get(
        faceKey(glyph.vertices, face, unit.x, unit.y)
      );
      assert.ok(wholeIndex !== undefined, `${unit.character} face ${index} matches`);
      const wholeFace = wholeGeometry.faces[wholeIndex];
      const wholeVertices = [wholeFace.a, wholeFace.b, wholeFace.c].map(
        (vertexIndex) => wholeGeometry.vertices[vertexIndex]
      );
      for (const vertexIndex of [face.a, face.b, face.c]) {
        const vertex = glyph.vertices[vertexIndex];
        const expected = positionKey(
          vertex.x + unit.x,
          vertex.y + unit.y,
          vertex.z
        );
        let twin = -1;
        for (let inside = 0; inside < wholeVertices.length; inside += 1) {
          const candidate = wholeVertices[inside];
          if (
            positionKey(candidate.x, candidate.y, candidate.z) === expected
          ) {
            twin = inside;
            break;
          }
        }
        assert.notEqual(twin, -1);
        const local = [face.a, face.b, face.c].indexOf(vertexIndex);
        // Float32 rounding in the generated buffers allows a tiny tolerance.
        const left = uvFor(glyph, index, local);
        const right = uvFor(wholeGeometry, wholeIndex, twin);
        assert.ok(
          Math.abs(left[0] - right[0]) < 1e-4 &&
            Math.abs(left[1] - right[1]) < 1e-4,
          `${unit.character} face ${index} vertex ${local}: split ${left} vs whole ${right}`
        );
        compared += 1;
      }
    }
    glyph.dispose?.();
  }
  assert.ok(compared > 0, "compared at least one glyph vertex");
  wholeGeometry.dispose?.();
});

nativeTest("Material+ layout is byte-identical for geometry without a reference frame", () => {
  const { THREE } = nativeHost();
  const { geometry: wholeGeometry } = buildWholeWord(THREE);
  // Legacy Geometry.clone() drops the ExtrudeGeometry type, so build the twin
  // through the same constructor and copy the arrays instead.
  const legacy = new THREE.ExtrudeGeometry([], wholeGeometry.parameters.options);
  legacy.vertices = wholeGeometry.vertices.map((vertex) => vertex.clone());
  legacy.faces = wholeGeometry.faces.map((face) => face.clone());
  legacy.faceVertexUvs = wholeGeometry.faceVertexUvs.map((layer) =>
    layer.map((face) =>
      face.map((uv) => ({ x: uv.x, y: uv.y, set(x, y) { this.x = x; this.y = y; } }))
    )
  );
  assert.equal(layout.applyToGeometry(wholeGeometry), true);
  assert.equal(layout.applyToGeometry(legacy), true);
  const strip = (target) =>
    target.faceVertexUvs[0].map((face) =>
      face.map((uv) => [roundingKey(uv.x), roundingKey(uv.y)])
    );
  assert.deepEqual(strip(legacy), strip(wholeGeometry));
  assert.equal(wholeGeometry.__zoidiumUvReference, undefined);
  wholeGeometry.dispose?.();
  legacy.dispose?.();
});

nativeTest("Text+ builds glyph geometries carrying the whole-word reference frame", () => {
  const { THREE } = nativeHost();
  const data = fontData();
  const textObject = {
    properties: {
      text: { get: () => WORD },
      size: { get: () => [SIZE, 3] },
      detail: { get: () => 5 },
      spacing: { get: () => 0 },
      positionMode: { get: () => 0 },
      scale: { get: () => [1, 1, 1] },
      bevel: { get: () => 1 },
      bevelSize: { get: () => [0.1, 0.2] },
      bevelSide: { get: () => 0 },
      bevelProfile: { get: () => 1 },
      bevelTension: { get: () => 0.5 },
      bevelDetail: { get: () => 1 },
    },
    font: { font3d: { data } },
    threeObj: new THREE.Mesh(new THREE.Geometry(), new THREE.MeshBasicMaterial()),
  };
  const layer = {
    zoidiumTextPlusObject: true,
    zoidiumTextPlusMode: "character-material",
    characterProperties: { characterNumbers: { get: () => "" } },
    frontMaterials: [],
    sideMaterials: [],
  };
  try {
    state.THREE = THREE;
    geometry.syncTextRendering(textObject, 0, [layer]);
    const entries = geometry.getSplitState(textObject).entries;
    assert.equal(entries.length, WORD.length);
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const reference = entry.geometry.__zoidiumUvReference;
      assert.ok(reference, "glyph has a reference frame");
      assert.equal(reference.offsetX, entry.layout.x);
      assert.equal(reference.offsetY, entry.layout.y);
      assert.ok(reference.bounds.maxX > reference.bounds.minX);
      assert.ok(reference.bounds.maxY > reference.bounds.minY);
    }
    // Every glyph shares one frame, so the texture unit cannot vary by letter.
    const first = entries[0].geometry.__zoidiumUvReference.bounds;
    for (const entry of entries) {
      assert.deepEqual(entry.geometry.__zoidiumUvReference.bounds, first);
    }
  } finally {
    geometry.restoreTextRendering(textObject);
  }
});

nativeTest("beveled curved holed glyphs with non-zero Y offset match whole-word native and Material+ UVs", () => {
  const { THREE } = nativeHost();
  const baseOuter = new THREE.Shape();
  baseOuter.absarc(0, 0, 6, 0, Math.PI * 2, false);
  const baseOuterPoints = baseOuter.getPoints(12).slice(0, -1).map((pt) => ({
    x: Math.round(pt.x * 100) / 100,
    y: Math.round(pt.y * 100) / 100,
  }));
  const baseHole = new THREE.Path();
  baseHole.absarc(0, 0, 2.5, 0, Math.PI * 2, true);
  const baseHolePoints = baseHole.getPoints(10).slice(0, -1).map((pt) => ({
    x: Math.round(pt.x * 100) / 100,
    y: Math.round(pt.y * 100) / 100,
  }));
  function donutShape(ox, oy) {
    const outer = new THREE.Shape(baseOuterPoints.map((pt) => new THREE.Vector2(pt.x + ox, pt.y + oy)));
    const hole = new THREE.Path(baseHolePoints.map((pt) => new THREE.Vector2(pt.x + ox, pt.y + oy)));
    outer.holes.push(hole);
    return outer;
  }
  const placements = [
    { x: 0, y: 0 },
    { x: 16, y: 0 },
    { x: 4, y: -18 },
  ];
  const extrudeOptions = {
    amount: 3,
    curveSegments: 6,
    bevelEnabled: true,
    bevelThickness: 0.35,
    bevelSize: 0.25,
    bevelSegments: 2,
  };
  const wholeShapes = placements.map((p) => donutShape(p.x, p.y));
  const wholeNative = new THREE.ExtrudeGeometry(wholeShapes, extrudeOptions);
  const wholeLayout = new THREE.ExtrudeGeometry(wholeShapes, extrudeOptions);
  wholeLayout.computeBoundingBox();
  const bounds = {
    min: [wholeLayout.boundingBox.min.x, wholeLayout.boundingBox.min.y, wholeLayout.boundingBox.min.z],
    max: [wholeLayout.boundingBox.max.x, wholeLayout.boundingBox.max.y, wholeLayout.boundingBox.max.z],
    empty: false,
  };
  assert.equal(layout.applyToGeometry(wholeLayout), true);

  function mapWallFaces(geom) {
    const map = new Map();
    for (let i = 0; i < geom.faces.length; i += 1) {
      if (geom.faces[i].materialIndex === 1) {
        map.set(faceKey(geom.vertices, geom.faces[i], 0, 0), i);
      }
    }
    return map;
  }
  function mapCapVertexUvs(geom) {
    const map = new Map();
    for (let i = 0; i < geom.faces.length; i += 1) {
      const face = geom.faces[i];
      if (face.materialIndex !== 0) continue;
      const indices = [face.a, face.b, face.c];
      for (let local = 0; local < 3; local += 1) {
        const v = geom.vertices[indices[local]];
        map.set(positionKey(v.x, v.y, v.z), uvFor(geom, i, local));
      }
    }
    return map;
  }
  const nativeWalls = mapWallFaces(wholeNative);
  const layoutWalls = mapWallFaces(wholeLayout);
  const nativeCaps = mapCapVertexUvs(wholeNative);
  const layoutCaps = mapCapVertexUvs(wholeLayout);
  let checkedNative = 0;
  let checkedLayout = 0;

  for (const p of placements) {
    const uvGen = uvReference.usableUvGenerator(THREE, p.x, p.y);
    const glyphNative = new THREE.ExtrudeGeometry(donutShape(0, 0), { ...extrudeOptions, UVGenerator: uvGen });
    const glyphLayout = new THREE.ExtrudeGeometry(donutShape(0, 0), { ...extrudeOptions, UVGenerator: uvGen });
    uvReference.attachReference(glyphLayout, p, bounds);
    assert.equal(layout.applyToGeometry(glyphLayout), true);

    for (const [glyph, whole, wallMap, capMap, count] of [
      [glyphNative, wholeNative, nativeWalls, nativeCaps, "native"],
      [glyphLayout, wholeLayout, layoutWalls, layoutCaps, "layout"],
    ]) {
      for (let i = 0; i < glyph.faces.length; i += 1) {
        const face = glyph.faces[i];
        const localIndices = [face.a, face.b, face.c];
        if (face.materialIndex === 0) {
          // Earcut may pick a different cap diagonal after translation; verify
          // every cap vertex UV matches the whole-word cap vertex at (x+ox, y+oy, z).
          for (let local = 0; local < 3; local += 1) {
            const v = glyph.vertices[localIndices[local]];
            const right = capMap.get(positionKey(v.x + p.x, v.y + p.y, v.z));
            assert.ok(right, `${count} cap vertex at (${p.x},${p.y}) exists in whole geometry`);
            const left = uvFor(glyph, i, local);
            assert.ok(
              Math.abs(left[0] - right[0]) < 1e-4 && Math.abs(left[1] - right[1]) < 1e-4,
              `${count} cap (${p.x},${p.y}) face ${i} v${local}: ${left} vs ${right}`
            );
            if (count === "native") checkedNative += 1;
            else checkedLayout += 1;
          }
          continue;
        }
        const wholeIdx = wallMap.get(faceKey(glyph.vertices, face, p.x, p.y));
        assert.ok(wholeIdx !== undefined, `${count} wall/bevel face ${i} at (${p.x},${p.y}) matches whole geometry`);
        const wholeFace = whole.faces[wholeIdx];
        const wholeVerts = [wholeFace.a, wholeFace.b, wholeFace.c].map((vi) => whole.vertices[vi]);
        for (let local = 0; local < 3; local += 1) {
          const v = glyph.vertices[localIndices[local]];
          const expectedKey = positionKey(v.x + p.x, v.y + p.y, v.z);
          const twin = wholeVerts.findIndex((wv) => positionKey(wv.x, wv.y, wv.z) === expectedKey);
          assert.notEqual(twin, -1);
          const left = uvFor(glyph, i, local);
          const right = uvFor(whole, wholeIdx, twin);
          assert.ok(
            Math.abs(left[0] - right[0]) < 1e-4 && Math.abs(left[1] - right[1]) < 1e-4,
            `${count} wall/bevel (${p.x},${p.y}) face ${i} v${local}: ${left} vs ${right}`
          );
          if (count === "native") checkedNative += 1;
          else checkedLayout += 1;
        }
      }
    }
    glyphNative.dispose?.();
    glyphLayout.dispose?.();
  }
  assert.ok(checkedNative > 100 && checkedLayout > 100);
  wholeNative.dispose?.();
  wholeLayout.dispose?.();
});
