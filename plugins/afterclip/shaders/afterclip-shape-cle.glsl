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
uniform float InDir;
uniform float OutDir;
uniform float Repeat;
uniform float Wide;

vec4 sourceOverColor(vec4 backgroundColor, vec3 effectColor, float effectAlpha) {
    float sourceAlpha = clamp(effectAlpha, 0.0, 1.0);
    float invAlpha = 1.0 - sourceAlpha;
    return vec4(effectColor * sourceAlpha + backgroundColor.rgb * invAlpha,
                sourceAlpha + clamp(backgroundColor.a, 0.0, 1.0) * invAlpha);
}

varying vec2 vUvScaled;

const float DEG2RAD = 3.14159265359 / 180.0;
const float PI = 3.14159265359;
const float TWO_PI = 6.28318530718;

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
    if (Opacity <= 0.0 || Repeat <= 0.0 || Width <= 0.0) {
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

    vec2 baseVec = p2Corrected - p1Corrected;
    float radius = length(baseVec) * 0.5;
    float w = Width * 0.01;
    float wCheck = Stroke == 2 ? w * 1.5 : w;
    float wSq = w * w;

    // Every rotated circle passes through p1Corrected with diameter 2*radius.
    vec2 fromP1 = uvCorrected - p1Corrected;
    float maxReach = 2.0 * radius + wCheck;
    if (dot(fromP1, fromP1) > maxReach * maxReach) {
        gl_FragColor = sourceTexel;
        return;
    }

    vec2 baseDir = p1Corrected - p2Corrected;
    float baseAngle = atan(baseDir.y, baseDir.x);

    float wideRad = Wide * DEG2RAD;
    float cosStep = cos(wideRad);
    float sinStep = sin(wideRad);
    mat2 stepRot = mat2(cosStep, sinStep, -sinStep, cosStep);
    vec2 halfVec = baseVec * 0.5;
    float inDirRad = InDir * DEG2RAD;
    float outDirRad = OutDir * DEG2RAD;
    bool normalRange = InDir <= OutDir;

    bool draw = false;
    for (int i = 0; i < 360; i++) {
        if (float(i) >= Repeat) break;

        vec2 rotatedCenter = p1Corrected + halfVec;
        vec2 toPixelRotated = uvCorrected - rotatedCenter;
        float distRotated = length(toPixelRotated);

        if (abs(distRotated - radius) < wCheck) {
            float rotatedBaseAngle = baseAngle + float(i) * wideRad;
            float pixelAngleRotated = atan(toPixelRotated.y, toPixelRotated.x);
            float relativeAngleDeg = mod(rotatedBaseAngle - pixelAngleRotated, TWO_PI) / DEG2RAD;
            bool inAngleRange = normalRange
                ? (relativeAngleDeg >= InDir && relativeAngleDeg <= OutDir)
                : (relativeAngleDeg >= InDir || relativeAngleDeg <= OutDir);
            if (inAngleRange) {
                draw = true;
                break;
            }
        }

        if (Stroke == 1 && abs(distRotated - radius) < w * 2.0) {
            float rotatedBaseAngle = baseAngle + float(i) * wideRad;
            float startRad = rotatedBaseAngle - inDirRad;
            vec2 dStart = uvCorrected - (rotatedCenter + radius * vec2(cos(startRad), sin(startRad)));
            if (dot(dStart, dStart) < wSq) {
                draw = true;
                break;
            }
            float endRad = rotatedBaseAngle - outDirRad;
            vec2 dEnd = uvCorrected - (rotatedCenter + radius * vec2(cos(endRad), sin(endRad)));
            if (dot(dEnd, dEnd) < wSq) {
                draw = true;
                break;
            }
        }

        halfVec = stepRot * halfVec;
    }

    gl_FragColor = draw ? sourceOverColor(sourceTexel, Color, Opacity) : sourceTexel;
}
