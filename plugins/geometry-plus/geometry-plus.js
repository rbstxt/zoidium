"use strict";

// Geometry+ plugin entry: spline object class, registrations, and the
// test-only math handles. The implementation lives in the sibling files,
// loaded through the shared bundle loader in the shipped bundle and through
// local files in Node (tests).

function loadGeometryPlusParts(context) {
  if (
    context &&
    context.apis &&
    context.apis.modules &&
    typeof context.apis.modules.createRequire === "function" &&
    typeof context.getAsset === "function"
  ) {
    const bundleRequire = context.apis.modules.createRequire(
      context.getAsset,
      { root: "./plugins/geometry-plus/" }
    );
    return {
      helpers: bundleRequire("./geometry-helpers.js"),
      viewport: bundleRequire("./spline-viewport.js"),
      splineMath: bundleRequire("./spline-math.js"),
      tube: bundleRequire("./tube-geometry.js"),
      base: bundleRequire("./mesh-object-base.js"),
      primitives: bundleRequire("./primitive-shapes.js"),
    };
  }
  return {
    helpers: require("./geometry-helpers.js"),
    viewport: require("./spline-viewport.js"),
    splineMath: require("./spline-math.js"),
    tube: require("./tube-geometry.js"),
    base: require("./mesh-object-base.js"),
    primitives: require("./primitive-shapes.js"),
  };
}

let parts = null;
// The sibling files need no host context under plain Node require, but the
// bundle loader does; when neither is available yet, stay unbound and let
// ensureGeometryPlusParts(context) bind later at activation.
try {
  if (typeof require === "function") parts = loadGeometryPlusParts(null);
} catch (error) {
  parts = null;
}

function ensureGeometryPlusParts(context) {
  if (!parts) parts = loadGeometryPlusParts(context);
  return parts;
}

// Test-only handles for the pure spline/tube math defined inside activate().
// activate() populates this object; characterization tests activate the plugin
// with stub hosts first and then pin numbers through plugin._test.
const geometryTestExports = {};

module.exports = {
  _test: geometryTestExports,
  activate(context) {
    ensureGeometryPlusParts(context);
    const { PZ, window, object3d } = context;
    const THREE = window && window.THREE;
    if (!PZ || !THREE || !object3d) {
      throw new Error("Geometry+ requires the Zoidium 3D object registry.");
    }

    const unregister = [];
    const {
      markGeometryDirty,
      numberValue,
      vectorValue,
      integerValue,
    } = parts.helpers;
    const numericProperty = (definition) =>
      parts.base.numericProperty(PZ, definition);
    const optionProperty = (definition) =>
      parts.base.optionProperty(PZ, definition);
    const shadingProperty = () => parts.base.shadingProperty(PZ);
    const inputProperty = (definition) =>
      PZ.property.create({
        changed: markGeometryDirty,
        geometryInput: true,
        ...definition,
      });
    const { applyShading } = parts.base;
    const createMeshObjectBase = () =>
      parts.base.createMeshObjectBase(PZ, THREE);
    const {
      SPLINE_MAX_POINTS,
      SPLINE_DEFAULT_POINTS,
      SPLINE_DEFAULT_POINT_POSITIONS,
      prepareThicknessGradient,
      samplePreparedThicknessGradient,
      createSplineSampler,
    } = parts.splineMath;
    const createLatheProfileGeometry = (...args) =>
      parts.tube.createLatheProfileGeometry(THREE, ...args);
    const createHollowCylinderGeometry = (...args) =>
      parts.tube.createHollowCylinderGeometry(THREE, ...args);
    const createHelixGeometry = (...args) =>
      parts.tube.createHelixGeometry(THREE, ...args);
    const createSplineTubeGeometry = (...args) =>
      parts.tube.createSplineTubeGeometry(THREE, ...args);
    Object.assign(geometryTestExports, parts.splineMath, {
      numberValue,
      vectorValue,
      integerValue,
      createLatheProfileGeometry,
      createHollowCylinderGeometry,
      createHelixGeometry,
      createSplineTubeGeometry,
    });

    function splinePointDefinition(index) {
      const position = SPLINE_DEFAULT_POINT_POSITIONS[index - 1] || [0, 0, 0];
      return {
        name: "Point " + index,
        dynamic: true,
        group: true,
        type: PZ.property.type.VECTOR3,
        geometryInput: true,
        objects: [
          { dynamic: true, name: "X", type: PZ.property.type.NUMBER, value: position[0], step: 1 },
          { dynamic: true, name: "Y", type: PZ.property.type.NUMBER, value: position[1], step: 1 },
          { dynamic: true, name: "Z", type: PZ.property.type.NUMBER, value: position[2], step: 1 },
        ],
      };
    }

    const GeometryObject = createMeshObjectBase();
    const {
      RoundedBoxObject,
      PolyhedronObject,
      ConeObject,
      CapsuleObject,
      TubeObject,
      GearObject,
      HelixObject,
    } = parts.primitives.createPrimitiveClasses({
      PZ,
      THREE,
      GeometryObject,
      numberValue,
      vectorValue,
      integerValue,
      numericProperty,
      optionProperty,
      shadingProperty,
      applyShading,
      markGeometryDirty,
      createLatheProfileGeometry,
      createHollowCylinderGeometry,
      createHelixGeometry,
    });
    class SplineObject extends GeometryObject {
      constructor() {
        super();
        this.defaultName = "Spline";
        this.properties.addAll({
          points: inputProperty({
            name: "Points",
            zoidiumControl: "geometry-plus.spline-pen",
            type: PZ.property.type.NUMBER,
            value: SPLINE_DEFAULT_POINTS,
            min: 2,
            max: SPLINE_MAX_POINTS,
            step: 1,
            decimals: 0,
            changed: function () {
              const object = this.parentObject;
              if (object) {
                object.syncSplinePoints(integerValue(this.value, SPLINE_DEFAULT_POINTS, 2));
              }
            },
          }),
          interpolation: inputProperty({
            name: "Interpolation",
            type: PZ.property.type.LIST,
            value: "Cubic",
            items: [
              { name: "Linear", value: "Linear" },
              { name: "Cubic", value: "Cubic" },
              { name: "Akima", value: "Akima" },
              { name: "B-Spline", value: "B-Spline" },
              { name: "Bezier", value: "Bezier" },
            ],
          }),
          handles: inputProperty({
            name: "Bezier handles", visible: false, type: PZ.property.type.CURVE, value: [],
          }),
          closed: numericProperty({
            name: "Closed",
            type: PZ.property.type.OPTION,
            items: "off;on",
            value: 0,
          }),
          start: numericProperty({
            name: "Start",
            type: PZ.property.type.NUMBER,
            value: 0,
            min: 0,
            max: 1,
            step: 0.01,
            decimals: 2,
          }),
          end: numericProperty({
            name: "End",
            type: PZ.property.type.NUMBER,
            value: 1,
            min: 0,
            max: 1,
            step: 0.01,
            decimals: 2,
          }),
          thickness: numericProperty({
            name: "Thickness",
            type: PZ.property.type.NUMBER,
            value: 2,
            min: 0,
            step: 0.5,
            decimals: 2,
          }),
          thicknessMap: inputProperty({
            name: "Thickness map",
            type: PZ.property.type.GRADIENT,
            value: [{ position: 0, color: "rgba(255,255,255,1.0)" }],
            geometryGradient: true,
          }),
          gradientSpace: inputProperty({
            name: "Gradient space",
            type: PZ.property.type.LIST,
            value: "Curve",
            items: [
              { name: "Curve", value: "Curve" },
              { name: "Trimmed", value: "Trimmed" },
            ],
          }),
          tension: numericProperty({
            name: "Tension",
            type: PZ.property.type.NUMBER,
            value: 1,
            min: 0,
            max: 2,
            step: 0.05,
            decimals: 2,
          }),
          pathSegments: numericProperty({
            name: "Path segments",
            type: PZ.property.type.NUMBER,
            value: 16,
            min: 1,
            max: 256,
            step: 1,
            decimals: 0,
          }),
          radialSegments: numericProperty({
            name: "Radial segments",
            type: PZ.property.type.NUMBER,
            value: 8,
            min: 3,
            max: 32,
            step: 1,
            decimals: 0,
          }),
          caps: inputProperty({
            name: "Caps",
            type: PZ.property.type.LIST,
            value: "Both",
            items: [
              { name: "None", value: "None" },
              { name: "Both", value: "Both" },
              { name: "Start", value: "Start" },
              { name: "End", value: "End" },
            ],
          }),
          capStyle: inputProperty({
            name: "Cap style",
            type: PZ.property.type.LIST,
            value: "Flat",
            items: [
              { name: "Flat", value: "Flat" },
              { name: "Round", value: "Round" },
            ],
          }),
          shading: shadingProperty(),
        });
        this._inactiveSplinePoints = {};
        this.syncSplinePoints(SPLINE_DEFAULT_POINTS);
        this.properties.name.set("Spline");
      }

      load(data) {
        const serialized = data && data.properties;
        const entry = serialized && serialized.points;
        let desired = SPLINE_DEFAULT_POINTS;
        if (typeof entry === "number" && Number.isFinite(entry)) {
          // Static properties serialize as bare values ("points": 5).
          desired = entry;
        } else if (entry && typeof entry === "object") {
          const raw = Object.prototype.hasOwnProperty.call(entry, "value")
            ? entry.value
            : entry.keyframes && entry.keyframes[0]
              ? entry.keyframes[0].value
              : undefined;
          if (Number.isFinite(Number(raw))) desired = Number(raw);
        }
        this.syncSplinePoints(Math.min(SPLINE_MAX_POINTS, Math.max(2, Math.round(desired))));
        this._inactiveSplinePoints = {};
        this.resetSplinePointKeyframes();
        super.load(data);
      }

      resetSplinePointKeyframes() {
        for (let index = 1; index <= SPLINE_MAX_POINTS; index++) {
          const property = this.properties["point" + index];
          if (!property || !property.objects) continue;
          for (const component of property.objects) {
            if (component.keyframes && component.keyframes.length) {
              component.keyframes.splice(0, component.keyframes.length);
            }
          }
        }
      }

      syncSplinePoints(count) {
        const target = Math.min(
          SPLINE_MAX_POINTS,
          Math.max(2, integerValue(count, SPLINE_DEFAULT_POINTS, 2))
        );
        for (let index = 1; index <= SPLINE_MAX_POINTS; index++) {
          const key = "point" + index;
          const exists = Boolean(this.properties[key]);
          const wanted = index <= target;
          if (wanted && !exists) {
            const cached = this._inactiveSplinePoints[key];
            const property = cached || PZ.property.create(splinePointDefinition(index));
            if (cached) delete this._inactiveSplinePoints[key];
            else property.load();
            this.properties.add(key, property);
          } else if (!wanted && exists) {
            this._inactiveSplinePoints[key] = this.properties[key];
            this.properties.remove(key);
          }
        }
        this.geometryNeedsUpdate = true;
        this._geometryInputProperties = null;
      }

      activePointCount() {
        return Math.min(
          SPLINE_MAX_POINTS,
          Math.max(2, integerValue(this.properties.points.value, SPLINE_DEFAULT_POINTS, 2))
        );
      }

      // The curve at a frame as u (0-1) => point, or null. The tube and other
      // objects in the scene, such as letters on a path, share it.
      zoidiumSplineAt(frame) {
        const count = this.activePointCount();
        const points = [];
        for (let index = 1; index <= count; index++) {
          const entry = this.properties["point" + index];
          if (!entry) break;
          points.push(vectorValue(entry.get(frame), [0, 0, 0]));
        }
        if (points.length < 2) return null;
        const interpolation = String(this.properties.interpolation.value || "Cubic");
        const closed = integerValue(this.properties.closed.get(frame), 0, 0) === 1;
        const tension = Math.min(2, Math.max(0, numberValue(this.properties.tension.get(frame), 1)));
        const handles = interpolation === "Bezier" ? this.properties.handles.value : undefined;
        const key = JSON.stringify([points, interpolation, closed, tension, handles]);
        if (this._zoidiumSplineSamplerKey !== key) {
          this._zoidiumSplineSamplerKey = key;
          this._zoidiumSplineSampler = createSplineSampler(
            points.map((point) => point.slice()),
            interpolation,
            closed,
            tension,
            handles
          );
        }
        return this._zoidiumSplineSampler;
      }

      generateGeometry(frame) {
        const count = this.activePointCount();
        const points = [];
        for (let index = 1; index <= count; index++) {
          const entry = this.properties["point" + index];
          if (!entry) break;
          points.push(vectorValue(entry.get(frame), [0, 0, 0]));
        }
        if (points.length < 2) return new THREE.Geometry();

        const interpolation = String(this.properties.interpolation.value || "Cubic");
        const closed = integerValue(this.properties.closed.get(frame), 0, 0) === 1;
        let start = Math.min(1, Math.max(0, numberValue(this.properties.start.get(frame), 0)));
        let end = Math.min(1, Math.max(0, numberValue(this.properties.end.get(frame), 1)));
        if (end < start) {
          const swap = start;
          start = end;
          end = swap;
        }
        if (end - start < 1e-4) return new THREE.Geometry();

        const pathSegments = integerValue(
          this.properties.pathSegments.get(frame),
          16,
          1,
          256
        );
        const radialSegments = integerValue(
          this.properties.radialSegments.get(frame),
          8,
          3,
          32
        );
        const thickness = Math.max(0, numberValue(this.properties.thickness.get(frame), 2));
        const tubeRadius = Math.max(thickness / 2, 1e-4);
        const untrimmed = start === 0 && end === 1;
        const caps = closed && untrimmed ? "None" : String(this.properties.caps.value || "Both");
        const capStyle = String(this.properties.capStyle.value || "Flat");
        const thicknessMap = this.properties.thicknessMap.value;
        const gradientSpace = String(this.properties.gradientSpace.value || "Curve");
        const spans = closed
          ? points.length
          : interpolation === "B-Spline" && points.length >= 3
            ? points.length - Math.min(3, points.length - 1)
            : points.length - 1;

        const totalSegments = Math.max(1, Math.round(spans * pathSegments));
        const sampleSpline = this.zoidiumSplineAt(frame);
        const thicknessGradient = prepareThicknessGradient(thicknessMap);
        const centerline = new Array(totalSegments + 1);
        const radii = new Array(totalSegments + 1);
        for (let k = 0; k <= totalSegments; k++) {
          const amount = start + ((end - start) * k) / totalSegments;
          centerline[k] = sampleSpline(amount);
          const gradientPosition =
            gradientSpace === "Trimmed"
              ? (amount - start) / Math.max(end - start, 1e-9)
              : amount;
          radii[k] =
            tubeRadius * samplePreparedThicknessGradient(thicknessGradient, gradientPosition);
        }
        const geometry = createSplineTubeGeometry(
          centerline,
          radii,
          radialSegments,
          caps,
          capStyle
        );
        return applyShading(geometry, this.properties.shading.get(frame), true);
      }
    }

    this._zoidiumUnregister = unregister;
    try {
      unregister.push(
        object3d.registerClass({
          type: "zoidium:geometry-plus/rounded-box",
          schemaVersion: 1,
          name: "Rounded Box",
          factory: () => new RoundedBoxObject(),
        })
      );
      unregister.push(
        object3d.registerClass({
          type: "zoidium:geometry-plus/polyhedron",
          schemaVersion: 1,
          name: "Polyhedron",
          factory: () => new PolyhedronObject(),
        })
      );
      unregister.push(
        object3d.registerClass({
          type: "zoidium:geometry-plus/cone",
          schemaVersion: 1,
          name: "Cone",
          factory: () => new ConeObject(),
        })
      );
      unregister.push(
        object3d.registerClass({
          type: "zoidium:geometry-plus/capsule",
          schemaVersion: 1,
          name: "Capsule",
          factory: () => new CapsuleObject(),
        })
      );
      unregister.push(
        object3d.registerClass({
          type: "zoidium:geometry-plus/tube",
          schemaVersion: 1,
          name: "Tube",
          factory: () => new TubeObject(),
        })
      );
      unregister.push(
        object3d.registerClass({
          type: "zoidium:geometry-plus/gear",
          schemaVersion: 1,
          name: "Gear",
          factory: () => new GearObject(),
        })
      );
      unregister.push(
        object3d.registerClass({
          type: "zoidium:geometry-plus/helix",
          schemaVersion: 1,
          name: "Helix",
          factory: () => new HelixObject(),
        })
      );
      unregister.push(
        object3d.registerClass({
          type: "zoidium:geometry-plus/spline",
          schemaVersion: 1,
          name: "Spline",
          factory: () => new SplineObject(),
        })
      );
      if (window.CM?.mainViewport) {
        unregister.unshift(parts.viewport.install(context, splinePointDefinition, SPLINE_MAX_POINTS));
      }
    } catch (error) {
      this.deactivate();
      throw error;
    }
  },

  deactivate() {
    for (const unregister of this._zoidiumUnregister || []) {
      try {
        unregister();
      } catch (error) {
        console.error("Geometry+ could not unregister a 3D object class", error);
      }
    }
    this._zoidiumUnregister = [];
  },
};
