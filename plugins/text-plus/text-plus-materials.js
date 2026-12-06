"use strict";

const { normalizeObjectData, trackTextPlusInstance, untrackTextPlusInstance } = require("./text-plus-utils.js");
const { createPropertyCategory } = require("./text-plus-properties.js");
const { parseCharacterSelection, propertyValue } = require("./text-plus-controls.js");
const bevelFaces = require("./text-plus-bevel.js");

const TYPE = "zoidium:text-plus/character-material";
const NAME = "Character Material";
let uvLayout = null;

function configure(context) {
  uvLayout = context.getAsset
    ? new Function(context.getAsset("text", "./plugins/material-plus/uv-layout.js"))()()
    : null;
}

function createClass(PZ) {
  class CharacterMaterial extends PZ.object3d.group {
    constructor() {
      super();
      this.type = TYPE;
      this.objects.name = "Text";
      this.characterProperties = createPropertyCategory(PZ, this, "Character", {
        characterNumbers: { name: "Characters", type: PZ.property.type.TEXT, value: "" },
      });
      this.frontMaterials = new PZ.objectSingleton(this, PZ.material);
      this.frontMaterials.name = "Front material";
      this.sideMaterials = new PZ.objectSingleton(this, PZ.material);
      this.sideMaterials.name = "Side material";
      // Append collections to keep native addresses stable across slot edits.
      this.children.push(this.frontMaterials, this.sideMaterials);
      // Append Bevel after the existing children so saved addresses for
      // characterProperties, objects, frontMaterials, and sideMaterials stay unchanged.
      this.bevelProperties = createPropertyCategory(PZ, this, "Bevel", {
        bevelMaterial: {
          name: "Bevel material",
          type: PZ.property.type.OPTION,
          items: bevelFaces.BEVEL_LABELS.join(";"),
          value: bevelFaces.BEVEL_FRONT,
        },
      }, { append: true });
      trackTextPlusInstance(this);
    }

    load(data) {
      const normalized = normalizeObjectData(data, TYPE, NAME, 1);
      super.load(normalized);
      this.characterProperties.load(normalized.characterProperties);
      if (this.bevelProperties) {
        this.bevelProperties.load(normalized.bevelProperties);
      }
      trackTextPlusInstance(this);
      for (const [key, slot] of [["frontMaterial", this.frontMaterials], ["sideMaterial", this.sideMaterials]]) {
        if (!normalized[key]) continue;
        const material = PZ.material.create(normalized[key].type);
        slot.push(material);
        material.loading = material.load(normalized[key]);
      }
    }

    toJSON() {
      return { ...super.toJSON(), type: TYPE, schemaVersion: 1,
        characterProperties: this.characterProperties,
        bevelProperties: this.bevelProperties,
        frontMaterial: this.frontMaterials[0] || null,
        sideMaterial: this.sideMaterials[0] || null };
    }

    async prepare(frame) {
      for (const material of [this.frontMaterials[0], this.sideMaterials[0]]) {
        if (!material) continue;
        await material.loading;
        await material.prepare(frame);
      }
      await super.prepare(frame);
    }

    update(frame) {
      // Materials update first so rebuilt glyphs see current material and UV flags.
      this.frontMaterials[0]?.update(frame);
      this.sideMaterials[0]?.update(frame);
      super.update(frame);
    }

    unload() {
      untrackTextPlusInstance(this);
      this.frontMaterials[0]?.unload();
      this.sideMaterials[0]?.unload();
      super.unload();
    }
  }
  CharacterMaterial.prototype.defaultName = NAME;
  CharacterMaterial.prototype.zoidiumTextPlusObject = true;
  CharacterMaterial.prototype.zoidiumTextPlusMode = "character-material";
  return CharacterMaterial;
}

function resolve(layers, frame, index, count) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (layer.zoidiumTextPlusMode !== "character-material") continue;
    const selection = String(propertyValue(layer.characterProperties?.characterNumbers, frame, ""));
    if (selection.trim() && !parseCharacterSelection(selection, count).includes(index)) continue;
    return layer;
  }
  return null;
}

function syncUvs() {
  uvLayout?.syncCharacterMesh(this, this.__zoidiumSourceGeometry || this.geometry);
}

// Bevel faces follow the Bevel property of the owning Character Material. A
// glyph that leaves the material, or whose selected parent no longer applies,
// gets its original face grouping back so native rendering is untouched.
function applyBevel(entry, owner, frame) {
  const mesh = entry.mesh;
  const geometry = mesh && (mesh.__zoidiumSourceGeometry || mesh.geometry);
  if (!geometry) return;
  if (!owner) {
    bevelFaces.restoreBevelMaterialIndex(geometry);
    return;
  }
  const mode = propertyValue(owner.bevelProperties?.bevelMaterial, frame, 0);
  bevelFaces.setBevelMaterialIndex(geometry, mode);
}

function apply(entry, source, owner, frame) {
  const mesh = entry.mesh;
  if (!mesh) return;
  if (owner) {
    // Keep one array for the glyph's lifetime, including when a slot is replaced.
    const pair = entry.faceMaterials || (entry.faceMaterials = [source, source]);
    pair[0] = owner.frontMaterials[0]?.threeObj || source;
    pair[1] = owner.sideMaterials[0]?.threeObj || source;
    mesh.material = pair;
  }
  // Face grouping changes before the UV sync below so the mask it caches
  // matches the materials the mesh will render with.
  applyBevel(entry, owner, frame);
  // Generated glyphs appear after the native material update. Apply their
  // current layout now, before an effector snapshots them or the first draw.
  // This also restores source UVs when a glyph leaves a material selection.
  mesh.__zoidiumSyncMaterialUvs = syncUvs;
  mesh.__zoidiumSyncMaterialUvs();
}

module.exports = { TYPE, NAME, configure, createClass, resolve, apply, applyBevel };
