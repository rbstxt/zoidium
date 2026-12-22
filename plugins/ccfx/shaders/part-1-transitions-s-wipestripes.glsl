precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform sampler2D tTo;

uniform float wipePercent;
uniform float edgeSoftness;
uniform float angle;
uniform float frequency;
uniform float shiftStripes;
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
    return vec2(c * v.x + s * v.y, c * v.y - s * v.x);
}

void main() {
    vec2 uv = vUvScaled - 0.5;
    vec2 stripeUV = rotate(uv, angle);
    float pattern = fract(stripeUV.x * frequency + shiftStripes);

    float gradientVal = 0.0;
    if (gradAdd != 0.0) {
        gradientVal = rotate(uv, gradAngle).x + 0.5;
    }

    float combinedMask = pattern + (gradientVal * gradAdd);
    float totalRange = 1.0 + abs(gradAdd);
    float currentThreshold = wipePercent * (totalRange + edgeSoftness + borderWidth);

    float mixVal = edgeSoftness > 0.0
        ? smoothstep(currentThreshold - edgeSoftness, currentThreshold, combinedMask)
        : step(currentThreshold, combinedMask);
    float finalMix = 1.0 - mixVal;

    float borderMask = 0.0;
    if (borderWidth > 0.0) {
        float dist = abs(combinedMask - (currentThreshold + borderShift));
        borderMask = 1.0 - (borderSoftness > 0.0
            ? smoothstep(borderWidth, borderWidth + borderSoftness, dist)
            : step(borderWidth, dist));
    }

    vec4 texFrom = texture2D(tDiffuse, vUvScaled);
    vec4 texTo = texture2D(tTo, vUvScaled);
    vec4 baseColor = mix(texFrom, texTo, finalMix);
    gl_FragColor = mix(baseColor, vec4(borderColor, 1.0), borderMask * borderOpacity);
}
