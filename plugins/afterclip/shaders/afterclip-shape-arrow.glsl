precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Opacity;
uniform vec2 Scale;
uniform float Rotation;
uniform float Radius;
uniform float Radius2;
uniform float Angle;
uniform float PatternRotation;
uniform float OutSize;
uniform float InSize;
uniform vec2 Position;
uniform vec3 Color;

vec4 sourceOverColor(vec4 backgroundColor, vec3 effectColor, float effectAlpha) {
    float sourceAlpha = clamp(effectAlpha, 0.0, 1.0);
    float invAlpha = 1.0 - sourceAlpha;
    return vec4(effectColor * sourceAlpha + backgroundColor.rgb * invAlpha,
                sourceAlpha + clamp(backgroundColor.a, 0.0, 1.0) * invAlpha);
}

varying vec2 vUvScaled;

const float DEG2RAD = 3.14159265359 / 180.0;

vec2 standardObjectUv(vec2 uv, float aspect) {
    vec2 p = uv * 2.0 - 1.0;
    p -= Position;
    p.x *= aspect;
    float standardRotation = Rotation * DEG2RAD;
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

bool isInQuad(vec2 p, vec2 p0, vec2 p1, vec2 p2, vec2 p3) {
    return isInTriangle(p, p0, p1, p2) || isInTriangle(p, p0, p2, p3);
}

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspect);
    vec2 P1 = vec2(0.5);

    float angleRad = Angle * DEG2RAD;
    float rotationRad = PatternRotation * DEG2RAD;
    float radiusNorm = (Radius * 100.0) / 1920.0;
    float radius2Norm = (Radius2 * 100.0) / 1920.0;

    float normRadius = radiusNorm * OutSize;
    float halfAngle = angleRad * 0.5;
    vec2 P2_out = P1 + vec2(cos(rotationRad + halfAngle), sin(rotationRad + halfAngle) * aspect) * normRadius;
    vec2 P3_out = P1 + vec2(cos(rotationRad - halfAngle), sin(rotationRad - halfAngle) * aspect) * normRadius;
    vec2 rotDir = vec2(cos(rotationRad), sin(rotationRad) * aspect);
    vec2 P4_out = P1 + rotDir * (radius2Norm * OutSize);

    bool inOuter = isInQuad(objectUv, P1, P2_out, P4_out, P3_out);
    if (!inOuter) {
        gl_FragColor = sourceTexel;
        return;
    }

    float halfAngleIn = halfAngle * 1.02;
    float normRadiusIn = radiusNorm * InSize;
    vec2 P2_in = P1 + vec2(cos(rotationRad + halfAngleIn), sin(rotationRad + halfAngleIn) * aspect) * normRadiusIn;
    vec2 P3_in = P1 + vec2(cos(rotationRad - halfAngleIn), sin(rotationRad - halfAngleIn) * aspect) * normRadiusIn;
    vec2 P4_in = P1 + rotDir * (radius2Norm * InSize);

    bool inInner = isInQuad(objectUv, P1, P2_in, P4_in, P3_in);
    gl_FragColor = !inInner ? sourceOverColor(sourceTexel, Color, Opacity) : sourceTexel;
}
