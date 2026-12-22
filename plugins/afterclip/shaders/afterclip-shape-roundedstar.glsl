precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform vec2 Scale;
uniform float Rotation;
uniform vec3 Color;
uniform float Opacity;
uniform float Size;
uniform vec2 Position;
uniform vec2 EllipseScale;
uniform float PatternRotation;
uniform int N;

varying vec2 vUvScaled;

#define PI 3.14159265359

vec2 standardObjectUv(vec2 uv, float aspect) {
    vec2 p = uv * 2.0 - 1.0;
    p -= Position;
    p.x *= aspect;
    float standardRotation = Rotation * PI / 180.0;
    float c = cos(standardRotation);
    float s = sin(standardRotation);
    p = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
    p /= max(abs(Scale), vec2(0.0001));
    p.x /= aspect;
    return p * 0.5 + 0.5;
}

vec4 blendColors(vec4 baseColor, vec4 overlayColor) {
    float sourceAlpha = clamp(overlayColor.a, 0.0, 1.0);
    float invAlpha = 1.0 - sourceAlpha;
    return vec4(overlayColor.rgb * sourceAlpha + baseColor.rgb * invAlpha,
                sourceAlpha + clamp(baseColor.a, 0.0, 1.0) * invAlpha);
}

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0 || N <= 0 || Size == 0.0) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspect);
    vec2 currentPos = objectUv - vec2(0.5);
    currentPos.x *= aspect;

    vec2 halfAxes = abs(Size * 0.5 * EllipseScale);
    if (halfAxes.x <= 1e-6 || halfAxes.y <= 1e-6) {
        gl_FragColor = sourceTexel;
        return;
    }
    float maxAxis = max(halfAxes.x, halfAxes.y);
    if (dot(currentPos, currentPos) >= maxAxis * maxAxis) {
        gl_FragColor = sourceTexel;
        return;
    }

    vec2 invAxes = 1.0 / (Size * 0.5 * EllipseScale);
    float addRad = -PatternRotation * PI / 180.0;
    float ca = cos(addRad);
    float sa = sin(addRad);
    vec2 rotatedPos = vec2(currentPos.x * ca - currentPos.y * sa, currentPos.x * sa + currentPos.y * ca);

    float stepRad = -2.0 * PI / float(N);
    float cs = cos(stepRad);
    float ss = sin(stepRad);
    mat2 stepRot = mat2(cs, ss, -ss, cs);

    vec4 finalColor = sourceTexel;
    vec4 shapeColor = vec4(Color, Opacity);
    bool opaque = Opacity >= 1.0;

    for (int i = 0; i < 100; ++i) {
        if (i >= N) break;
        if (rotatedPos.x < 0.0) {
            vec2 d = rotatedPos * invAxes;
            if (dot(d, d) < 1.0) {
                finalColor = blendColors(finalColor, shapeColor);
                if (opaque) break;
            }
        }
        rotatedPos = stepRot * rotatedPos;
    }

    gl_FragColor = finalColor;
}
