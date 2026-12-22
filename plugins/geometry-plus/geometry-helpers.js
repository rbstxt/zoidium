"use strict";

// Geometry+ shared value helpers: finite-number reads with fallbacks. Pure
// and dependency-free; every other Geometry+ file builds on these.

const markGeometryDirty = function () {
  let object = null;
  try {
    object = this?.parentObject || null;
  } catch (_error) {
    object = null;
  }
  if (object) object.geometryNeedsUpdate = true;
};

function numberValue(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function vectorValue(value, fallback) {
  if (!Array.isArray(value)) return fallback.slice();
  return [
    numberValue(value[0], fallback[0]),
    numberValue(value[1], fallback[1]),
    numberValue(value[2], fallback[2]),
  ];
}

function integerValue(value, fallback, minimum, maximum) {
  const result = Math.max(minimum, Math.round(numberValue(value, fallback)));
  return typeof maximum === "number" && Number.isFinite(maximum)
    ? Math.min(result, maximum)
    : result;
}

function readGeometryProperty(property, frame) {
  if (!property.expression) {
    const keyframes = property.keyframes;
    if (keyframes && keyframes.length === 1) return keyframes[0].value;
  }
  return property.get(frame);
}

function writeScanValue(values, index, value, changed) {
  if (index === values.length) {
    values.push(value);
    return true;
  }
  if (!Object.is(values[index], value)) {
    values[index] = value;
    return true;
  }
  return changed;
}

function scanGeometrySignature(object, frame, properties) {
  let values = object._geometrySignatureValues;
  if (!values) values = object._geometrySignatureValues = [];
  let index = 0;
  let changed = false;
  for (const property of properties) {
    const vector = property.objects || property.definition.geometryVector;
    if (property.objects && !property.expression) {
      for (let componentIndex = 0; componentIndex < 3; componentIndex++) {
        const component = readGeometryProperty(property.objects[componentIndex], frame);
        changed = writeScanValue(values, index++, component, changed);
      }
      continue;
    }
    const value = readGeometryProperty(property, frame);
    if (vector) {
      const array = Array.isArray(value);
      for (let componentIndex = 0; componentIndex < 3; componentIndex++) {
        changed = writeScanValue(values, index++, array ? value[componentIndex] : undefined, changed);
      }
    } else if (property.definition.geometryGradient) {
      changed = writeScanValue(values, index++, Array.isArray(value) ? value.length : -1, changed);
      if (!Array.isArray(value)) continue;
      for (const stop of value) {
        const entry = stop && typeof stop === "object" ? stop : {};
        const color = entry.color;
        changed = writeScanValue(values, index++, entry.position, changed);
        changed = writeScanValue(values, index++, color == null ? color : String(color), changed);
      }
    } else {
      changed = writeScanValue(values, index++, value, changed);
    }
  }
  if (values.length !== index) {
    values.length = index;
    changed = true;
  }
  return changed;
}

function setVector3(target, value, fallback) {
  const array = Array.isArray(value);
  target.set(
    numberValue(array ? value[0] : undefined, fallback[0]),
    numberValue(array ? value[1] : undefined, fallback[1]),
    numberValue(array ? value[2] : undefined, fallback[2])
  );
}

function setVector3Property(target, property, frame, fallback) {
  if (property.objects && !property.expression) {
    target.set(
      numberValue(readGeometryProperty(property.objects[0], frame), fallback[0]),
      numberValue(readGeometryProperty(property.objects[1], frame), fallback[1]),
      numberValue(readGeometryProperty(property.objects[2], frame), fallback[2])
    );
    return;
  }
  setVector3(target, property.get(frame), fallback);
}

module.exports = {
  markGeometryDirty,
  numberValue,
  vectorValue,
  integerValue,
  scanGeometrySignature,
  readGeometryProperty,
  setVector3,
  setVector3Property,
};
