"use strict";

// Exact affine transforms for the field-space walk. Matrices are
// column-major like THREE.Matrix4 and reproduce its Euler rotation for every
// rotation order plus its T * R * S local composition, so a letter's
// undeformed position through the real hierarchy (Groups, non-uniform scale,
// native rotation order) matches the rendered glyph and the guide matrix.

function numberOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// One elementary rotation, row-major 3x3.
function axisRotation(axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (axis === 0) return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 1) return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

function multiply3(a, b) {
  const out = new Array(9);
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      out[row * 3 + column] =
        a[row * 3] * b[column] +
        a[row * 3 + 1] * b[3 + column] +
        a[row * 3 + 2] * b[6 + column];
    }
  }
  return out;
}

// Euler angles (radians) as R = RA * RB * RC for rotation order "ABC", the
// composition THREE.Matrix4.makeRotationFromEuler builds for every order.
// Unknown orders fall back to XYZ.
const EULER_AXIS = { X: 0, Y: 1, Z: 2 };

function rotationMatrix(angle, order) {
  const values = [
    numberOr(angle?.[0], 0),
    numberOr(angle?.[1], 0),
    numberOr(angle?.[2], 0),
  ];
  const name = typeof order === "string" && /^[XYZ]{3}$/.test(order) ? order : "XYZ";
  let basis = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (const letter of name) {
    basis = multiply3(basis, axisRotation(EULER_AXIS[letter], values[EULER_AXIS[letter]]));
  }
  return basis;
}

// Port of THREE.Matrix4.makeRotationFromEuler: writes a column-major 4x4.
function rotationFromEuler(out, angle, order) {
  const m = rotationMatrix(angle, order);
  out[0] = m[0]; out[1] = m[3]; out[2] = m[6]; out[3] = 0;
  out[4] = m[1]; out[5] = m[4]; out[6] = m[7]; out[7] = 0;
  out[8] = m[2]; out[9] = m[5]; out[10] = m[8]; out[11] = 0;
  out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
  return out;
}

// T * R * S, the local matrix THREE.Object3D.updateMatrix builds.
function composeMatrix(out, position, angle, order, scale) {
  rotationFromEuler(out, angle, order);
  const sx = numberOr(scale?.[0], 1);
  const sy = numberOr(scale?.[1], 1);
  const sz = numberOr(scale?.[2], 1);
  out[0] *= sx; out[1] *= sx; out[2] *= sx;
  out[4] *= sy; out[5] *= sy; out[6] *= sy;
  out[8] *= sz; out[9] *= sz; out[10] *= sz;
  out[12] = numberOr(position?.[0], 0);
  out[13] = numberOr(position?.[1], 0);
  out[14] = numberOr(position?.[2], 0);
  out[15] = 1;
  return out;
}

function identityMatrix() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

// out = a * b (parent * child), column-major.
function multiplyMatrices(out, a, b) {
  for (let column = 0; column < 4; column += 1) {
    const at = column * 4;
    const b0 = b[at];
    const b1 = b[at + 1];
    const b2 = b[at + 2];
    const b3 = b[at + 3];
    for (let row = 0; row < 4; row += 1) {
      out[at + row] =
        a[row] * b0 + a[4 + row] * b1 + a[8 + row] * b2 + a[12 + row] * b3;
    }
  }
  return out;
}

function transformPoint(matrix, point) {
  const x = numberOr(point?.[0], 0);
  const y = numberOr(point?.[1], 0);
  const z = numberOr(point?.[2], 0);
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
  ];
}

module.exports = {
  axisRotation,
  composeMatrix,
  identityMatrix,
  multiplyMatrices,
  rotationFromEuler,
  rotationMatrix,
  transformPoint,
};
