"use strict";

// Geometry+ mesh object base: the shared dirty-flag helper, PZ-bound
// property factories, flat/smooth shading, and the GeometryObject class
// (transform properties, material ownership, geometry refresh) that every
// Geometry+ shape extends.

const { integerValue, markGeometryDirty, scanGeometrySignature, setVector3Property } = require("./geometry-helpers.js");

function numericProperty(PZ, definition) {
  return PZ.property.create({
    ...definition,
    dynamic: true,
    changed: markGeometryDirty,
    geometryInput: true,
  });
}

function optionProperty(PZ, definition) {
  return PZ.property.create({
    ...definition,
    dynamic: true,
    changed: markGeometryDirty,
    geometryInput: true,
  });
}

function shadingProperty(PZ) {
  return optionProperty(PZ, {
    name: "Shading",
    type: PZ.property.type.OPTION,
    items: "flat;smooth",
    value: 0,
  });
}

function applyShading(geometry, shading, needsFaceNormals) {
  if (!geometry) return geometry;
  if (integerValue(shading, 0, 0) === 0) {
    if (typeof geometry.computeFlatVertexNormals === "function") {
      geometry.computeFlatVertexNormals();
    } else {
      geometry.computeFaceNormals();
    }
  } else {
    if (needsFaceNormals) geometry.computeFaceNormals();
    geometry.computeVertexNormals();
  }
  return geometry;
}

const POSITION_FALLBACK = [0, 0, 0];
const SCALE_FALLBACK = [1, 1, 1];

function createMeshObjectBase(PZ, THREE) {
  const shapeDefinitions = PZ.object3d.shape.propertyDefinitions;

  return class GeometryObject extends PZ.object3d {
    constructor() {
      super();
      this.threeObj = new THREE.Mesh(new THREE.Geometry(), new THREE.Material());
      this.threeObj.material.visible = false;
      this.threeObj.castShadow = true;
      this.threeObj.receiveShadow = true;
      this.geometryNeedsUpdate = true;
      this.materials = new PZ.objectSingleton(this, PZ.material);
      this.properties.addAll({
        position: PZ.property.create(shapeDefinitions.position),
        rotation: PZ.property.create(shapeDefinitions.rotation),
        scale: PZ.property.create(shapeDefinitions.scale),
        eulerOrder: PZ.property.create(shapeDefinitions.eulerOrder),
      });
      this.children.push(this.materials);
    }

    get material() {
      return this.materials[0];
    }

    load(data) {
      this.properties.load(data && data.properties);
      if (data && data.material) {
        const material = PZ.material.create(data.material.type);
        this.materials.push(material);
        material.loading = material.load(data.material);
      }
      if (!this.material) {
        const material = PZ.material.create("singlecolor");
        this.materials.push(material);
        material.loading = material.load();
      }
      this.geometryNeedsUpdate = true;
      this.parentChanged();
    }

    toJSON() {
      return {
        type: this.type,
        schemaVersion: 1,
        properties: this.properties,
        material: this.material,
      };
    }

    unload() {
      let failure = null;
      try {
        if (this.threeObj && this.threeObj.geometry) {
          try {
            this.threeObj.geometry.dispose();
          } finally {
            this.threeObj.geometry = null;
          }
        }
      } catch (error) {
        failure = error;
      }
      // The released mesh must be rebuildable: a later update (for example
      // after an undo restores the layer) has to generate geometry again.
      this.geometryNeedsUpdate = true;
      if (this.material) {
        try {
          this.material.unload();
        } catch (error) {
          if (!failure) failure = error;
        }
      }
      if (failure) throw failure;
    }

    update(frame) {
      const currentFrame = Number.isFinite(Number(frame)) ? Number(frame) : 0;
      const geometryChanged = this.updateGeometrySignature(currentFrame);
      if (this.geometryNeedsUpdate || !this.threeObj.geometry || geometryChanged) {
        this.updateGeometry(this.generateGeometry(currentFrame));
        this.geometryNeedsUpdate = false;
      }
      setVector3Property(this.threeObj.position, this.properties.position, currentFrame, POSITION_FALLBACK);
      setVector3Property(this.threeObj.rotation, this.properties.rotation, currentFrame, POSITION_FALLBACK);
      setVector3Property(this.threeObj.scale, this.properties.scale, currentFrame, SCALE_FALLBACK);
      const order = this.properties.eulerOrder.get(currentFrame);
      this.threeObj.rotation.order = typeof order === "string" ? order : "XYZ";
      if (this.material) this.material.update(currentFrame);
    }

    async prepare(frame) {
      if (!this.material) return;
      await this.material.loading;
      await this.material.prepare(frame);
    }

    updateGeometry(geometry) {
      if (!this.threeObj) return;
      if (this.threeObj.geometry) this.threeObj.geometry.dispose();
      this.threeObj.geometry = geometry || new THREE.Geometry();
      this.threeObj.geometry.buffersNeedUpdate = true;
    }

    updateGeometrySignature(frame) {
      if (!this._geometryInputProperties) {
        this._geometryInputProperties = [];
        for (const key of Object.keys(this.properties)) {
          const property = this.properties[key];
          if (property && property.definition && property.definition.geometryInput) {
            this._geometryInputProperties.push(property);
          }
        }
      }
      return scanGeometrySignature(this, frame, this._geometryInputProperties);
    }

    generateGeometry() {
      return new THREE.Geometry();
    }
  };
}
module.exports = {
  numericProperty,
  optionProperty,
  shadingProperty,
  applyShading,
  createMeshObjectBase,
};
