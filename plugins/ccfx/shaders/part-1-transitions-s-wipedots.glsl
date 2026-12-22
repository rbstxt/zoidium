precision highp float;
precision highp int;

uniform sampler2D tDiffuse;

uniform float wipePercent;
uniform float dots;
uniform float invert;

uniform float edgeSoftness;
uniform float angle;
uniform float frequency;
uniform float relWidth;
uniform float relWidPreRot;
uniform vec2 shift;

uniform float gradAdd;
uniform float gradAngle;

uniform float borderWidth;
uniform vec3 borderColor;
uniform float borderOpacity;
uniform float borderSoftness;
uniform float borderShift;

varying vec2 vUvScaled;

vec2 rotate(vec2 v, float a) {
    float rad = radians(a);
    float s = sin(rad);
    float c = cos(rad);
    return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}

void main() {
    vec2 uv = vUvScaled - 0.5;

    float gradientOffset = 0.0;
    if (gradAdd > 0.0) {
        vec2 gradUV = rotate(uv, gradAngle);
        gradientOffset = (gradUV.x + 0.5) * gradAdd;
    }

    uv.x /= max(0.001, relWidPreRot);
    uv = rotate(uv, angle);
    uv.x /= max(0.001, relWidth);

    vec2 cellUV = fract(uv * frequency + shift) - 0.5;
    float dist = length(cellUV);

    float safeRange = 1.0 + gradAdd + edgeSoftness + borderWidth;
    float localProgress = wipePercent * safeRange - gradientOffset;
    float currentRadius = (dots > 0.5 ? (1.0 - localProgress) : localProgress) * 0.8;

    float mainStep = edgeSoftness > 0.0
        ? smoothstep(currentRadius - edgeSoftness, currentRadius, dist)
        : step(currentRadius, dist);

    float alphaMask = dots > 0.5 ? mainStep : (1.0 - mainStep);
    if (invert > 0.5) alphaMask = 1.0 - alphaMask;

    float finalBorderMask = 0.0;
    if (borderWidth > 0.0) {
        float distFromBorder = abs(dist - (currentRadius + borderShift));
        float halfWidth = borderWidth * 0.5;
        finalBorderMask = 1.0 - (borderSoftness > 0.0
            ? smoothstep(halfWidth, halfWidth + borderSoftness, distFromBorder)
            : step(halfWidth, distFromBorder));
    }

    vec4 texFrom = texture2D(tDiffuse, vUvScaled);
    vec4 baseColor = texFrom * (1.0 - clamp(alphaMask, 0.0, 1.0));
    gl_FragColor = mix(baseColor, vec4(borderColor, 1.0), finalBorderMask * borderOpacity);
}
