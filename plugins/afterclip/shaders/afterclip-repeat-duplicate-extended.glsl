precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform vec2 Offset;
uniform int RepeatMode;
uniform float Rotation;
uniform vec2 Multiplier;
uniform vec2 Anchor;

varying vec2 vUvScaled;

vec2 wrap(vec2 uv, int mode) {
    if (mode == 0) {
        return clamp(uv, 0.0, 1.0);
    } else if (mode == 1) {
        return fract(uv);
    } else if (mode == 2) {
        vec2 m = mod(uv, 2.0);
        return 1.0 - abs(m - 1.0);
    }
    return uv;
}

void main() {
    float aspect = resolution.x / max(resolution.y, 1.0);
    float rotationRad = Rotation * (3.14159265359 / 180.0);
    vec2 anchorPoint = vec2(0.5) + Anchor;

    vec2 adjustedUv = (vUvScaled - anchorPoint) * Multiplier;
    adjustedUv.x *= aspect;

    float c = cos(rotationRad);
    float s = sin(rotationRad);
    vec2 rotatedUv = vec2(adjustedUv.x * c - adjustedUv.y * s, adjustedUv.x * s + adjustedUv.y * c);
    rotatedUv.x /= aspect;

    vec2 shiftedUv = rotatedUv + anchorPoint - Offset;
    if (RepeatMode == 3) {
        if (shiftedUv.x < 0.0 || shiftedUv.x > 1.0 ||
            shiftedUv.y < 0.0 || shiftedUv.y > 1.0) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
        }
        gl_FragColor = texture2D(tDiffuse, shiftedUv);
        return;
    }

    gl_FragColor = texture2D(tDiffuse, wrap(shiftedUv, RepeatMode));
}
