precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float u_skewStrength;
uniform float u_skewAngle;
uniform vec2 u_resolution;
uniform vec2 u_tileOffset;
uniform float u_mirrorEdges;

void main() {
    if (u_skewStrength == 0.0 && u_tileOffset.x == 0.0 && u_tileOffset.y == 0.0) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    vec2 uv = vUvScaled - 0.5;
    float aspect = u_resolution.x / max(abs(u_resolution.y), 1e-5);
    uv.x *= aspect;

    float angleRad = radians(u_skewAngle);
    vec2 skewDir = vec2(cos(angleRad), sin(angleRad));
    vec2 perpDir = vec2(-skewDir.y, skewDir.x);
    float skewFactor = dot(uv, perpDir) * u_skewStrength;

    vec2 skewedUv = vUvScaled + (skewDir * skewFactor) + u_tileOffset;
    vec2 finalUv;

    if (u_mirrorEdges > 0.5) {
        vec2 m = mod(skewedUv, 2.0);
        finalUv.x = m.x > 1.0 ? 2.0 - m.x : m.x;
        finalUv.y = m.y > 1.0 ? 2.0 - m.y : m.y;
        finalUv = clamp(finalUv, 0.001, 0.999);
    } else {
        finalUv = fract(skewedUv);
    }

    gl_FragColor = texture2D(tDiffuse, finalUv);
}
