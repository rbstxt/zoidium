precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Opacity;
uniform vec2 Scale;
uniform float Rotation;
uniform vec2 Position;
uniform vec2 P1;
uniform vec2 P2;
uniform vec2 P3;
uniform vec3 Color;
uniform float GeometryScale;

vec4 sourceOverColor(vec4 backgroundColor, vec3 effectColor, float effectAlpha) {
    float sourceAlpha = clamp(effectAlpha, 0.0, 1.0);
    float invAlpha = 1.0 - sourceAlpha;
    return vec4(effectColor * sourceAlpha + backgroundColor.rgb * invAlpha,
                sourceAlpha + clamp(backgroundColor.a, 0.0, 1.0) * invAlpha);
}

varying vec2 vUvScaled;

vec2 standardObjectUv(vec2 uv, float aspect) {
    vec2 p = uv * 2.0 - 1.0;
    p -= Position;
    p.x *= aspect;
    float standardRotation = Rotation * 3.14159265359 / 180.0;
    float c = cos(standardRotation);
    float s = sin(standardRotation);
    p = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
    p /= max(abs(Scale), vec2(0.0001));
    p.x /= aspect;
    return p * 0.5 + 0.5;
}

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
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0 || abs(GeometryScale) < 1e-6) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspect);
    vec2 scaledUV = (objectUv - 0.5) / GeometryScale + 0.5;

    vec2 p1Uv = vec2(P1.x / 1920.0 + 0.5, P1.y / 1080.0 + 0.5);
    vec2 p2Uv = vec2(P2.x / 1920.0 + 0.5, P2.y / 1080.0 + 0.5);
    vec2 p3Uv = vec2(P3.x / 1920.0 + 0.5, P3.y / 1080.0 + 0.5);

    if (isInTriangle(scaledUV, p1Uv, p2Uv, p3Uv)) {
        gl_FragColor = sourceOverColor(sourceTexel, Color, Opacity);
    } else {
        gl_FragColor = sourceTexel;
    }
}
