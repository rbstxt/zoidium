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
uniform float Width;
uniform vec3 Color;
uniform int Stroke;
uniform float PatternRotation;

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

vec2 rotate(vec2 p, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0 || Width <= 0.0) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    float invAspect = 1.0 / aspect;
    vec2 objectUv = standardObjectUv(vUvScaled, aspect);

    vec2 p1 = vec2(P1.x / 1920.0, P1.y / 1080.0);
    vec2 p2 = vec2(P2.x / 1920.0, P2.y / 1080.0);
    vec2 uv = objectUv - 0.5;

    float rad = PatternRotation * DEG2RAD;
    vec2 p1Corrected = rotate(vec2(p1.x, p1.y * invAspect), rad);
    vec2 p2Corrected = rotate(vec2(p2.x, p2.y * invAspect), rad);
    vec2 uvCorrected = vec2(uv.x, uv.y * invAspect);

    vec2 dir = p2Corrected - p1Corrected;
    float len = length(dir);
    float w = Width * 0.01;
    bool draw = false;

    if (len < 1e-6) {
        vec2 d = uvCorrected - p1Corrected;
        draw = Stroke == 1 ? (dot(d, d) < w * w) : false;
    } else {
        vec2 dirNorm = dir / len;
        vec2 toPoint = uvCorrected - p1Corrected;
        float projDist = dot(toPoint, dirNorm);
        vec2 perp = toPoint - projDist * dirNorm;

        if (Stroke == 0) {
            draw = projDist >= 0.0 && projDist <= len && dot(perp, perp) < w * w;
        } else if (Stroke == 1) {
            float tClamped = clamp(projDist / len, 0.0, 1.0);
            vec2 d = toPoint - tClamped * dir;
            draw = dot(d, d) < w * w;
        } else if (Stroke == 2) {
            draw = projDist >= -w && projDist <= len + w && dot(perp, perp) < w * w;
        }
    }

    gl_FragColor = draw ? sourceOverColor(sourceTexel, Color, Opacity) : sourceTexel;
}
