// Zoidium shared falloff fields.
//
// Pure field math, property definitions, serialized property readers, and
// wireframe guide geometry shared by Scene+ and Text+. Load order: after
// random/props/color and before zoidium/plugin-apis.js (see postInitScripts
// in zoidium/runtime-config.js). plugin-apis.js exposes this table as
// ZoidiumPluginApis.fields.
(function initializeFields(global) {
  "use strict";

  var TINY = 1e-9;
  var ROTATION_PLANES = [
    [1, 2],
    [2, 0],
    [0, 1],
  ];

  function apis() {
    return global.ZoidiumPluginApis || {};
  }

  function finiteOr(value, fallback) {
    return apis().props.finiteOr(value, fallback);
  }

  function numberValue(value, fallback) {
    return apis().props.numberValue(value, fallback);
  }

  function clampUnit(value) {
    return apis().color.clampUnit(value);
  }

  function clampIndex(value, maximum) {
    var number = Math.round(finiteOr(value, 0));
    return number < 0 ? 0 : number > maximum ? maximum : number;
  }

  function vectorValue(value, fallback) {
    if (!Array.isArray(value)) return fallback.slice();
    return [
      numberValue(value[0], fallback[0]),
      numberValue(value[1], fallback[1]),
      numberValue(value[2], fallback[2]),
    ];
  }

  // XYZ Euler rotation; inverse applies the reversed operations.
  function rotateXYZ(point, degrees, inverse) {
    var out = point.slice();
    var axes = inverse ? [2, 1, 0] : [0, 1, 2];
    for (var axisIndex = 0; axisIndex < axes.length; axisIndex++) {
      var axis = axes[axisIndex];
      var plane = ROTATION_PLANES[axis];
      var a = plane[0], b = plane[1];
      var angle = finiteOr(degrees[axis], 0) * Math.PI / 180 * (inverse ? -1 : 1);
      var c = Math.cos(angle), s = Math.sin(angle), x = out[a], y = out[b];
      out[a] = c * x - s * y; out[b] = s * x + c * y;
    }
    return out;
  }

  function hash01(seed, index, channel) {
    return apis().random.effectorHash01(seed, index, channel);
  }

  function valueNoise(x, y, z, seed) {
    var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    var smooth = function (t) { return t * t * (3 - 2 * t); };
    var tx = smooth(x - ix), ty = smooth(y - iy), tz = smooth(z - iz);
    var value = 0;
    for (var a = 0; a < 2; a++) for (var b = 0; b < 2; b++) for (var c = 0; c < 2; c++) {
      var index = Math.imul(ix + a, 73856093) ^ Math.imul(iy + b, 19349663) ^ Math.imul(iz + c, 83492791);
      value += hash01(seed, index, 91) * (a ? tx : 1 - tx) * (b ? ty : 1 - ty) * (c ? tz : 1 - tz);
    }
    return value;
  }

  // Bounds come from pristine input positions in effector space, never moved vertices.
  function prepareField(field, positions, matrix) {
    if (field && field.prepared) return field;
    if (!field) return null;
    if (!field.type) return field;
    var rotation = field.rotation || [0, 0, 0];
    var position = field.position || [0, 0, 0];
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    var direction = rotateXYZ([1, 0, 0], rotation);
    var low = Infinity, high = -Infinity;
    for (var i = 0; i < positions.length; i += 3) {
      var x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (matrix) {
        var px = x, py = y, pz = z;
        x = matrix[0] * px + matrix[4] * py + matrix[8] * pz + matrix[12];
        y = matrix[1] * px + matrix[5] * py + matrix[9] * pz + matrix[13];
        z = matrix[2] * px + matrix[6] * py + matrix[10] * pz + matrix[14];
      }
      min[0] = Math.min(min[0], x); max[0] = Math.max(max[0], x);
      min[1] = Math.min(min[1], y); max[1] = Math.max(max[1], y);
      min[2] = Math.min(min[2], z); max[2] = Math.max(max[2], z);
      var projected = x * direction[0] + y * direction[1] + z * direction[2];
      low = Math.min(low, projected); high = Math.max(high, projected);
    }
    var extent = max.map(function (v, i) { return Math.max(v - min[i], TINY); });
    var rawScale = field.scale || [100, 100, 100];
    var scale = rawScale.map(function (v, i) { return Math.max(Math.abs(v) * extent[i] / 100, TINY); });
    var result = Object.assign({}, field, { rotation: rotation, position: position, worldScale: scale, low: low, high: high });
    return result;
  }

  function compileField(field) {
    if (!field) return { constant: true, weight: 1 };
    var type = clampIndex(field.type, 5);
    if (!type) return { constant: true, weight: field.invert ? 0 : 1 };
    var rotation = field.rotation || [0, 0, 0];
    var rx = finiteOr(rotation[0], 0), ry = finiteOr(rotation[1], 0), rz = finiteOr(rotation[2], 0);
    var hasRot = Boolean(rx || ry || rz);
    var falloffRaw = finiteOr(field.falloff, 100);
    var sweepRaw = finiteOr(field.sweep, 100);
    var legacy = (field.legacy || field.falloff === undefined) && !hasRot &&
      sweepRaw === 100 && falloffRaw === 100 && !field.curve && !field.invert;
    var p = field.position || [0, 0, 0];
    var scale = (legacy ? field.scale : field.worldScale || field.scale) || [100, 100, 100];
    var sx = Math.max(Math.abs(scale[0]), TINY);
    var sy = Math.max(Math.abs(scale[1]), TINY);
    var sz = Math.max(Math.abs(scale[2]), TINY);
    var falloff = clampUnit(falloffRaw / 100);
    var sweep = clampUnit(sweepRaw / 100);
    var low = finiteOr(field.low, -sx / 2), high = finiteOr(field.high, sx / 2);
    var width = Math.max((high - low) * falloff, TINY);
    var plane = low - width + (high - low + width) * sweep;
    var toRad = -Math.PI / 180;
    return {
      constant: false, type: type, legacy: legacy && type <= 3, hasRot: hasRot,
      px: p[0], py: p[1], pz: p[2], sx: sx, sy: sy, sz: sz,
      hsx: sx * 0.5, hsy: sy * 0.5, hsz: sz * 0.5,
      cz: hasRot ? Math.cos(rz * toRad) : 1, szr: hasRot ? Math.sin(rz * toRad) : 0,
      cy: hasRot ? Math.cos(ry * toRad) : 1, syr: hasRot ? Math.sin(ry * toRad) : 0,
      cx: hasRot ? Math.cos(rx * toRad) : 1, sxr: hasRot ? Math.sin(rx * toRad) : 0,
      falloff: falloff, sweep: sweep, width: width, plane: plane,
      ns: Math.max(Math.abs(finiteOr(field.noiseScale, 100)) / 100, TINY),
      evolution: finiteOr(field.evolution, 0), seed: field.seed || 1,
      curve: clampIndex(field.curve, 3), invert: Boolean(field.invert),
    };
  }

  function sampleCompiledField(x, y, z, f) {
    if (f.constant) return f.weight;
    if (f.legacy) {
      var legacyWeight = 1;
      if (f.type === 1) legacyWeight = 1 - (x > f.px ? x - f.px : 0) / f.sx;
      else if (f.type === 2) {
        var legacyDistance = Math.max(Math.abs(x - f.px) / f.hsx, Math.abs(y - f.py) / f.hsy, Math.abs(z - f.pz) / f.hsz);
        legacyWeight = legacyDistance <= 1 ? 1 : 2 - legacyDistance;
      } else {
        var ldx = x - f.px, ldy = y - f.py, ldz = z - f.pz;
        legacyWeight = 1 - Math.sqrt(ldx * ldx + ldy * ldy + ldz * ldz) / f.sx;
      }
      return legacyWeight <= 0 || !(legacyWeight === legacyWeight) ? 0 : legacyWeight >= 1 ? 1 : legacyWeight;
    }
    var qx = x - f.px, qy = y - f.py, qz = z - f.pz;
    if (f.hasRot) {
      var x1 = f.cz * qx - f.szr * qy; qy = f.szr * qx + f.cz * qy; qx = x1;
      var z2 = f.cy * qz - f.syr * qx; qx = f.syr * qz + f.cy * qx; qz = z2;
      var y3 = f.cx * qy - f.sxr * qz; qz = f.sxr * qy + f.cx * qz; qy = y3;
    }
    var weight = 1;
    if (f.type === 1) {
      if (f.sweep === 0) weight = 0;
      else if (f.sweep === 1) weight = 1;
      else if (f.falloff) {
        weight = (f.plane + f.width - qx) / f.width;
        weight = weight <= 0 ? 0 : weight >= 1 ? 1 : weight;
      } else weight = qx <= f.plane ? 1 : 0;
    } else if (f.type <= 4) {
      var dx = qx / f.hsx, dy = qy / f.hsy, dz = qz / f.hsz;
      var distance = f.type === 2 ? Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) :
        f.type === 3 ? Math.sqrt(dx * dx + dy * dy + dz * dz) : Math.max(Math.sqrt(dx * dx + dz * dz), Math.abs(dy));
      if (f.falloff) {
        weight = (1 - distance) / f.falloff;
        weight = weight <= 0 ? 0 : weight >= 1 ? 1 : weight;
      } else weight = distance <= 1 ? 1 : 0;
    } else {
      weight = valueNoise(qx / f.sx / f.ns + f.evolution, qy / f.sy / f.ns + f.evolution * 0.73, qz / f.sz / f.ns + f.evolution * 0.37, f.seed);
      if (f.falloff) {
        weight = (weight - 0.5) / f.falloff + 0.5;
        weight = weight <= 0 ? 0 : weight >= 1 ? 1 : weight;
      } else weight = weight >= 0.5 ? 1 : 0;
    }
    if (f.curve === 1) weight = weight * weight * (3 - 2 * weight);
    else if (f.curve === 2) weight *= weight;
    else if (f.curve === 3) weight = 1 - (1 - weight) * (1 - weight);
    return f.invert ? 1 - weight : weight;
  }

  function evaluateField(x, y, z, field) {
    return sampleCompiledField(x, y, z, compileField(field));
  }

  function fieldForBounds(field, bounds) {
    if (!field || !bounds || field.prepared) return field;
    var corners = [];
    for (var x = 0; x < 2; x++) for (var y = 0; y < 2; y++) for (var z = 0; z < 2; z++)
      corners.push((x ? bounds.max : bounds.min)[0], (y ? bounds.max : bounds.min)[1], (z ? bounds.max : bounds.min)[2]);
    var prepared = prepareField(field, corners);
    return Object.assign({}, prepared, { prepared: true });
  }

  // General 4x4 inverse (cofactor expansion). Returns null when singular.
  function invertMatrix(m) {
    var inv = new Float64Array(16);
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    var determinant = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    if (!Number.isFinite(determinant) || Math.abs(determinant) < TINY) return null;
    var scale = 1 / determinant;
    for (var index = 0; index < 16; index++) inv[index] *= scale;
    return inv;
  }

  function propertyValue(property, frame, fallback) {
    if (!property) return fallback;
    try {
      var value = typeof property.get === "function" ? property.get(frame) : property.value;
      return value === undefined ? fallback : value;
    } catch (_error) {
      // Host dynamic properties can be unavailable before native load.
      return fallback;
    }
  }

  function numberPropertyValue(property, frame, fallback) {
    return numberValue(propertyValue(property, frame, fallback), fallback);
  }

  function optionPropertyValue(property, frame, fallback) {
    return Math.round(numberPropertyValue(property, frame, fallback));
  }

  function fieldFromProperties(properties, frame, legacy) {
    return {
      legacy: legacy === true,
      rotation: vectorValue(propertyValue(properties.fieldRotation, frame, [0, 0, 0]), [0, 0, 0]),
      falloff: numberPropertyValue(properties.fieldFalloff, frame, 100),
      curve: optionPropertyValue(properties.fieldCurve, frame, 0),
      invert: optionPropertyValue(properties.fieldInvert, frame, 0) === 1,
      sweep: numberPropertyValue(properties.fieldSweep, frame, 100),
      noiseScale: numberPropertyValue(properties.fieldNoiseScale, frame, 100),
      evolution: numberPropertyValue(properties.fieldNoiseEvolution, frame, 0),
      seed: numberPropertyValue(properties.seed, frame, 1),
      type: optionPropertyValue(properties.field, frame, 0),
      position: vectorValue(propertyValue(properties.fieldPosition, frame, [0, 0, 0]), [0, 0, 0]),
      scale: vectorValue(propertyValue(properties.fieldScale, frame, [100, 100, 100]), [100, 100, 100]),
    };
  }

  function vectorDefinition(PZ, definition) {
    var axisDefinition = function (index, fallbackName) {
      var axis = {
        dynamic: true,
        name: definition.axisNames && definition.axisNames[index] || fallbackName,
        type: PZ.property.type.NUMBER,
        value: definition.value[index],
        step: definition.step || 1,
        decimals: definition.decimals == null ? 2 : definition.decimals,
      };
      if (definition.min) axis.min = definition.min[index];
      if (definition.max) axis.max = definition.max[index];
      if (definition.scaleFactor) axis.scaleFactor = definition.scaleFactor;
      return axis;
    };
    var result = {
      dynamic: true,
      group: true,
      name: definition.name,
      type: PZ.property.type.VECTOR3,
      objects: [axisDefinition(0, "X"), axisDefinition(1, "Y"), axisDefinition(2, "Z")],
    };
    if (definition.scaleFactor) result.scaleFactor = definition.scaleFactor;
    if (definition.linkRatio) result.linkRatio = true;
    return result;
  }

  function fieldProperties(PZ, options) {
    var zeroLabel = options && typeof options.zeroLabel === "string" ? options.zeroLabel : "infinite";
    var number = function (name, value, min, max) {
      return { dynamic: true, name: name, type: PZ.property.type.NUMBER, value: value, min: min, max: max, step: 1, decimals: 1 };
    };
    var option = function (name, value, items) {
      return { dynamic: true, name: name, type: PZ.property.type.OPTION, value: value, items: items };
    };
    var vector = function (name, value, min) {
      return vectorDefinition(PZ, { name: name, value: value, min: min === undefined ? undefined : [min, min, min], step: 1, decimals: 1 });
    };
    return {
      field: option("Field", 0, [zeroLabel, "linear", "box", "sphere", "cylinder", "noise"].join(";")),
      fieldPosition: vector("Field position", [0, 0, 0]),
      fieldRotation: vector("Field rotation", [0, 0, 0]),
      fieldScale: vector("Field scale", [100, 100, 100], 0.01),
      fieldFalloff: number("Falloff", 100, 0, 100),
      fieldCurve: option("Falloff curve", 0, "linear;smooth;ease in;ease out"),
      fieldInvert: option("Invert field", 0, "off;on"),
      fieldSweep: number("Sweep", 100, 0, 100),
      fieldNoiseScale: number("Noise scale", 100, 0.01, 10000),
      fieldNoiseEvolution: number("Noise evolution", 0),
    };
  }

  function fieldGuidePoints(field) {
    var points = [], type = field && field.type;
    if (!type || type === 5) return points;
    var legacy = (field.legacy || field.falloff === undefined) &&
      (field.rotation || [0, 0, 0]).every(function (v) { return !v; }) && (field.sweep == null ? 100 : field.sweep) === 100 &&
      (field.falloff == null ? 100 : field.falloff) === 100 && !field.curve && !field.invert;
    var scale = legacy ? field.scale : field.worldScale || field.scale;
    var radii = legacy && type === 3 ? [0, 1, 2].map(function () { return Math.max(Math.abs(scale[0]), 0.001); }) :
      scale.map(function (v) { return Math.max(Math.abs(v), 0.001) / 2; });
    var line = function (a, b) {
      for (var pi = 0; pi < 2; pi++) {
        var p = pi ? b : a;
        var q = rotateXYZ(p, field.rotation || [0, 0, 0]);
        points.push.apply(points, q.map(function (v, i) { return v + field.position[i]; }));
      }
    };
    var falloff = Math.max(0, Math.min(1, (field.falloff == null ? 100 : field.falloff) / 100));
    var extents = legacy && type === 2 ? [1, 2] : falloff > 0 && falloff < 1 ? [1, 1 - falloff] : [1];
    for (var extentIndex = 0; extentIndex < extents.length; extentIndex++) {
      var ratio = extents[extentIndex];
      var r = radii.map(function (v) { return v * ratio; });
      if (type === 1) {
        var width = legacy ? Math.abs(scale[0]) : Math.max((field.high - field.low) * falloff, 0.001);
        var plane = legacy ? 0 : field.low - width + (field.high - field.low + width) * field.sweep / 100;
        for (var xi = 0; xi < 2; xi++) {
          var x = xi ? plane + width : plane;
          var planeCorners = [[x, -r[1], -r[2]], [x, r[1], -r[2]], [x, r[1], r[2]], [x, -r[1], r[2]]];
          for (var i = 0; i < 4; i++) line(planeCorners[i], planeCorners[(i + 1) % 4]);
        }
        break;
      }
      if (type === 2) {
        var corners = Array.from({ length: 8 }, function (_, i) {
          return r.map(function (v, a) { return i & (1 << a) ? v : -v; });
        });
        for (var ci = 0; ci < 8; ci++) for (var axis = 0; axis < 3; axis++) if (!(ci & (1 << axis))) line(corners[ci], corners[ci | (1 << axis)]);
      } else {
        var circle = function (a, b, fixedAxis, fixedValue) {
          for (var i = 0; i < 48; i++) {
            var p = [0, 0, 0], q = [0, 0, 0];
            p[a] = r[a] * Math.cos(i * Math.PI / 24); p[b] = r[b] * Math.sin(i * Math.PI / 24);
            q[a] = r[a] * Math.cos((i + 1) * Math.PI / 24); q[b] = r[b] * Math.sin((i + 1) * Math.PI / 24);
            if (fixedAxis !== undefined) p[fixedAxis] = q[fixedAxis] = fixedValue;
            line(p, q);
          }
        };
        if (type === 3) { circle(0, 1); circle(1, 2); circle(2, 0); }
        if (type === 4) {
          circle(0, 2, 1, -r[1]); circle(0, 2, 1, r[1]);
          for (var axis2 of [0, 2]) for (var sign of [-1, 1]) {
            var p2 = [0, -r[1], 0], q2 = [0, r[1], 0]; p2[axis2] = q2[axis2] = sign * r[axis2]; line(p2, q2);
          }
        }
      }
    }
    return points;
  }

  global.ZoidiumSharedFields = {
    rotateXYZ: rotateXYZ,
    valueNoise: valueNoise,
    prepareField: prepareField,
    compileField: compileField,
    sampleCompiledField: sampleCompiledField,
    evaluateField: evaluateField,
    fieldForBounds: fieldForBounds,
    invertMatrix: invertMatrix,
    fieldFromProperties: fieldFromProperties,
    fieldProperties: fieldProperties,
    fieldGuidePoints: fieldGuidePoints,
  };
  // Serialize this initializer. The worker receives the same implementation
  // after its random/props/color dependencies without fetching overlay files.
  Object.defineProperty(global.ZoidiumSharedFields, "workerSource", {
    value: function () {
      return "(" + Function.prototype.toString.call(initializeFields) + ")(globalThis);\n" +
        "globalThis.ZoidiumPluginApis = globalThis.ZoidiumPluginApis || {};\n" +
        "globalThis.ZoidiumPluginApis.fields = globalThis.ZoidiumSharedFields;\n";
    },
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
