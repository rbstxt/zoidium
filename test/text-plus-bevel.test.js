"use strict";

// Text+ Character Material bevel grouping.
//
// Three.js r91 ExtrudeGeometry puts every bevel ring in the side group, so a
// beveled glyph shows the Side material as a rim around its Front cap.
// Character Material's `Bevel material` option moves bevel faces to the Front
// slot by default and keeps the legacy grouping available as "Side".
//
// The tests use the real Three.js r91 build for beveled extrusion, plus the
// Material+ layout module for the UV mask interplay.

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const { nativeHost, cache } = require("./expressions-plus-harness.js");
const bevelFaces = require("../plugins/text-plus/text-plus-bevel.js");
const materials = require("../plugins/text-plus/text-plus-materials.js");
const root = path.resolve(__dirname, "..");
const uvSource = fs.readFileSync(
  path.join(root, "plugins/material-plus/uv-layout.js"),
  "utf8"
);
const layout = new Function(uvSource)()();
const uvCore = path.join(cache, "three.r91.min.js");
const nativeTest = (name, run) => test(name, { skip: !fs.existsSync(uvCore) }, run);

materials.configure({ getAsset: () => uvSource });

const FRONT = bevelFaces.BEVEL_FRONT;
const SIDE = bevelFaces.BEVEL_SIDE;

// A square glyph extruded with a real bevel. `height` is the extrusion amount.
function beveledGlyph(THREE, { height = 3, bevel = true } = {}) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(6, 0);
  shape.lineTo(6, 10);
  shape.lineTo(0, 10);
  shape.lineTo(0, 0);
  return new THREE.ExtrudeGeometry([shape], {
    size: 20,
    height,
    amount: height,
    curveSegments: 2,
    bevelEnabled: bevel,
    bevelThickness: 0.2,
    bevelSize: 0.3,
    bevelSegments: 3,
    bevelRound: true,
    bevelProfile: 0.5,
    material: 0,
    extrudeMaterial: 1,
  });
}

function classify(vertices, face, height) {
  const indices = [face.a, face.b, face.c];
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const index of indices) {
    const z = vertices[index].z;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (maxZ - minZ <= 1e-6) return "cap";
  if (minZ < -1e-6 || maxZ > height + 1e-6) return "bevel";
  return "wall";
}

function counts(geometry, height) {
  const result = { cap: 0, wall: 0, bevel: 0 };
  for (const face of geometry.faces) {
    result[classify(geometry.vertices, face, height)] += 1;
  }
  return result;
}

function materialIndices(geometry, height) {
  const result = { cap: new Set(), wall: new Set(), bevel: new Set() };
  for (const face of geometry.faces) {
    result[classify(geometry.vertices, face, height)].add(
      Number.isFinite(face.materialIndex) ? face.materialIndex : 0
    );
  }
  return {
    cap: [...result.cap].sort(),
    wall: [...result.wall].sort(),
    bevel: [...result.bevel].sort(),
  };
}

nativeTest("native grouping starts every bevel face on the side slot", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  const shape = counts(glyph, 3);
  assert.ok(shape.bevel > 0, "the glyph has bevel faces");
  const indices = materialIndices(glyph, 3);
  assert.deepEqual(indices.cap, [0]);
  assert.deepEqual(indices.wall, [1]);
  assert.deepEqual(indices.bevel, [1], "legacy ExtrudeGeometry bevel group");
  glyph.dispose?.();
});

nativeTest("Character Material moves bevel faces to the front slot by default", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  const before = counts(glyph, 3);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, FRONT), true);
  const indices = materialIndices(glyph, 3);
  assert.deepEqual(indices.cap, [0]);
  assert.deepEqual(indices.bevel, [0], "bevel follows the front cap");
  assert.deepEqual(indices.wall, [1], "walls keep the side slot");
  assert.deepEqual(counts(glyph, 3), before, "face classification is unchanged");
  // The face count split still satisfies the existing native test contract:
  // both material groups are present and non-empty.
  assert.ok(glyph.faces.some((face) => face.materialIndex === 0));
  assert.ok(glyph.faces.some((face) => face.materialIndex === 1));
  glyph.dispose?.();
});

nativeTest("Bevel material Side keeps the legacy bevel grouping", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, FRONT), true);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, SIDE), true);
  const indices = materialIndices(glyph, 3);
  assert.deepEqual(indices.cap, [0]);
  assert.deepEqual(indices.wall, [1]);
  assert.deepEqual(indices.bevel, [1]);
  glyph.dispose?.();
});

nativeTest("repeated bevel modes are stable and count one revision per change", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, FRONT), true);
  const revision = glyph.__zoidiumBevelMaterialRevision;
  for (let frame = 0; frame < 8; frame += 1) {
    assert.equal(bevelFaces.setBevelMaterialIndex(glyph, FRONT), false);
  }
  assert.equal(glyph.__zoidiumBevelMaterialRevision, revision);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, SIDE), true);
  assert.notEqual(glyph.__zoidiumBevelMaterialRevision, revision);
  glyph.dispose?.();
});

nativeTest("removing Character Material restores the original bevel indices", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  const original = glyph.faces.map((face) => face.materialIndex);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, FRONT), true);
  assert.equal(bevelFaces.restoreBevelMaterialIndex(glyph), true);
  assert.deepEqual(
    glyph.faces.map((face) => face.materialIndex),
    original
  );
  assert.equal(glyph.__zoidiumBevelMask, undefined);
  assert.equal(glyph.__zoidiumBevelMode, undefined);
  assert.deepEqual(materialIndices(glyph, 3).bevel, [1]);
  // A second restore is a no-op and does not throw.
  assert.equal(bevelFaces.restoreBevelMaterialIndex(glyph), false);
  glyph.dispose?.();
});

nativeTest("a glyph without bevel keeps its faces untouched", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE, { bevel: false });
  const original = glyph.faces.map((face) => face.materialIndex);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, FRONT), false);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, SIDE), false);
  assert.deepEqual(
    glyph.faces.map((face) => face.materialIndex),
    original
  );
  glyph.dispose?.();
});

nativeTest("zero-depth glyphs and missing face data are left alone", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE, { height: 0 });
  const original = glyph.faces.map((face) => face.materialIndex);
  assert.equal(bevelFaces.setBevelMaterialIndex(glyph, FRONT), false);
  assert.deepEqual(
    glyph.faces.map((face) => face.materialIndex),
    original
  );
  glyph.dispose?.();
  assert.equal(bevelFaces.setBevelMaterialIndex(null, FRONT), false);
  assert.equal(bevelFaces.setBevelMaterialIndex({}, FRONT), false);
  assert.equal(bevelFaces.restoreBevelMaterialIndex({}), false);
});

test("bevel mode parsing defaults unknown values to Front", () => {
  assert.equal(bevelFaces.normalizeBevelMode(0), FRONT);
  assert.equal(bevelFaces.normalizeBevelMode(1), SIDE);
  assert.equal(bevelFaces.normalizeBevelMode("1"), SIDE);
  assert.equal(bevelFaces.normalizeBevelMode(undefined), FRONT);
  assert.equal(bevelFaces.normalizeBevelMode(null), FRONT);
  assert.equal(bevelFaces.normalizeBevelMode("side"), FRONT);
  assert.equal(bevelFaces.normalizeBevelMode(7), FRONT);
  assert.deepEqual(bevelFaces.BEVEL_LABELS, ["Front", "Side"]);
});

// A Character Material owner as the renderer builds it, with a Bevel value.
function characterOwner({ characters = "", bevelMode = 0 } = {}) {
  return {
    zoidiumTextPlusObject: true,
    zoidiumTextPlusMode: "character-material",
    characterProperties: { characterNumbers: { get: () => characters } },
    bevelProperties: { bevelMaterial: { get: () => bevelMode } },
    frontMaterials: [],
    sideMaterials: [],
  };
}

nativeTest("apply drives the bevel grouping from the owning Character Material", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  const entry = { mesh: { geometry: glyph, material: {} } };
  const owner = characterOwner({ bevelMode: FRONT });
  materials.apply(entry, {}, owner, 0);
  assert.deepEqual(materialIndices(glyph, 3).bevel, [0]);
  owner.bevelProperties.bevelMaterial = { get: () => SIDE };
  materials.apply(entry, {}, owner, 1);
  assert.deepEqual(materialIndices(glyph, 3).bevel, [1]);
  // Leaving the material restores the native grouping.
  materials.apply(entry, {}, null, 2);
  assert.equal(glyph.__zoidiumBevelMask, undefined);
  assert.deepEqual(materialIndices(glyph, 3).bevel, [1]);
  glyph.dispose?.();
});

nativeTest("an inner Character Material overrides the outer bevel mode", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  const entry = { mesh: { geometry: glyph, material: {} } };
  const outer = characterOwner({ bevelMode: FRONT });
  const inner = characterOwner({ characters: "1", bevelMode: SIDE });
  const selected = materials.resolve([outer, inner], 0, 0, 2);
  const unselected = materials.resolve([outer, inner], 0, 1, 2);
  assert.equal(selected, inner);
  assert.equal(unselected, outer);
  materials.apply(entry, {}, selected, 0);
  assert.deepEqual(materialIndices(glyph, 3).bevel, [1]);
  materials.apply(entry, {}, unselected, 0);
  assert.deepEqual(materialIndices(glyph, 3).bevel, [0]);
  glyph.dispose?.();
});

nativeTest("the Material+ face mask follows a bevel mode change", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  // Material+ only on the Front slot: faces on slot 0 use the layout UVs,
  // faces on slot 1 keep native UVs.
  const front = { __zoidiumUvLayout: true };
  const side = {};
  const mesh = { geometry: glyph, material: [front, side] };
  const entry = { mesh };
  const owner = characterOwner({ bevelMode: FRONT });
  owner.frontMaterials = [{ threeObj: front }];
  owner.sideMaterials = [{ threeObj: side }];
  materials.apply(entry, side, owner, 0);
  assert.equal(glyph.__zoidiumUvFaceMask, 1, "only slot 0 uses the layout");
  assert.equal(glyph.__zoidiumUvFaceGrouping, glyph.__zoidiumBevelMaterialRevision);
  const bevelSample = glyph.faces.findIndex(
    (face, index) => glyph.vertices[face.a] && classify(glyph.vertices, face, 3) === "bevel"
  );
  assert.ok(bevelSample >= 0);
  // Front bevel faces now carry layout UVs, matching the cap material.
  assert.equal(glyph.faces[bevelSample].materialIndex, 0);

  owner.bevelProperties.bevelMaterial = { get: () => SIDE };
  materials.apply(entry, side, owner, 1);
  assert.equal(
    glyph.faces[bevelSample].materialIndex,
    1,
    "bevel moved to the side slot"
  );
  assert.equal(
    glyph.__zoidiumUvFaceGrouping,
    glyph.__zoidiumBevelMaterialRevision,
    "the mask cache key tracks the new grouping"
  );
  glyph.dispose?.();
});

nativeTest("Material+ slots inside Character Material leave the source faces valid", () => {
  const { THREE } = nativeHost();
  const glyph = beveledGlyph(THREE);
  const frontLayout = { __zoidiumUvLayout: true };
  const sideLayout = { __zoidiumUvLayout: true };
  const mesh = { geometry: glyph, material: [frontLayout, sideLayout] };
  const entry = { mesh };
  const owner = characterOwner({ bevelMode: FRONT });
  owner.frontMaterials = [{ threeObj: frontLayout }];
  owner.sideMaterials = [{ threeObj: sideLayout }];
  materials.apply(entry, sideLayout, owner, 0);
  // Both slots use the layout, so every face takes layout UVs and the bevel
  // move does not leave a native-UV island on the rim.
  assert.equal(glyph.__zoidiumUvFaceMask, 3);
  const indices = materialIndices(glyph, 3);
  assert.deepEqual(indices.cap, [0]);
  assert.deepEqual(indices.bevel, [0]);
  assert.deepEqual(indices.wall, [1]);
  glyph.dispose?.();
});

test("saved Character Material data without bevel values loads as Front", async () => {
  const { PZ } = nativeHost();
  const saved = {
    type: materials.TYPE,
    schemaVersion: 1,
    properties: { name: "Character Material" },
    characterProperties: { characterNumbers: "1" },
    objects: [],
    frontMaterial: null,
    sideMaterial: null,
  };
  const parent = Object.create(PZ.object3d.group.prototype);
  assert.ok(parent);
  // The class factory needs the full host; the load path only depends on the
  // property list and the two singleton slots, so drive it through the class.
  const CharacterMaterial = materials.createClass(PZ);
  const object = new CharacterMaterial();
  object.load(JSON.parse(JSON.stringify(saved)));
  assert.equal(object.bevelProperties.bevelMaterial.get(), FRONT);
  const json = object.toJSON();
  assert.deepEqual(JSON.parse(JSON.stringify(json.bevelProperties)), {
    bevelMaterial: FRONT,
  });
  assert.equal(json.frontMaterial, null);
  assert.equal(json.sideMaterial, null);
});
