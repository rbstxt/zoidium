precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 P1;
uniform vec2 P2;
uniform vec2 P3;
uniform float GeometryScale;

varying vec2 vUvScaled;

bool isInTriangle(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
    vec2 v0 = p2 - p0;
    vec2 v1 = p1 - p0;
    vec2 v2 = p - p0;
    float d00 = dot(v0, v0);
    float d01 = dot(v0, v1);
    float d11 = dot(v1, v1);
    float denom = d00 * d11 - d01 * d01;
    if (abs(denom) < 1e-12) return false;
    float d20 = dot(v2, v0);
    float d21 = dot(v2, v1);
    float invDenom = 1.0 / denom;
    float v = (d11 * d20 - d01 * d21) * invDenom;
    float w = (d00 * d21 - d01 * d20) * invDenom;
    return (v >= 0.0) && (w >= 0.0) && (v + w <= 1.0);
}

void main() {
    if (abs(GeometryScale) < 1e-6) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    vec2 p1Uv = vec2(P1.x / 1920.0 + 0.5, P1.y / 1080.0 + 0.5);
    vec2 p2Uv = vec2(P2.x / 1920.0 + 0.5, P2.y / 1080.0 + 0.5);
    vec2 p3Uv = vec2(P3.x / 1920.0 + 0.5, P3.y / 1080.0 + 0.5);
    vec2 scaledUV = (vUvScaled - 0.5) / GeometryScale + 0.5;

    if (isInTriangle(scaledUV, p1Uv, p2Uv, p3Uv)) {
        gl_FragColor = vec4(0.0);
    } else {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
    }
}
