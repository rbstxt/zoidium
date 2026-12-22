precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float wipePercent;
uniform float edgeSoftness;
uniform float frequency;
uniform float relWidth;
uniform float shiftStripes;
uniform vec2 center;
uniform float bulge;
uniform float rotate;
uniform float gradAdd;
uniform float gradAngle;
uniform float radialGrad;
uniform vec4 backgroundColor;

#define PI 3.14159265359

void main() {
    vec2 p = vUvScaled - 0.5 - center;

    float rad = radians(rotate);
    float c = cos(rad);
    float s = sin(rad);
    p = vec2(c * p.x + s * p.y, c * p.y - s * p.x);
    p.x /= max(0.001, relWidth);

    float dist = length(p);
    if (bulge != 0.0) {
        float distExp = bulge >= 0.0 ? (1.0 + bulge) : (1.0 / (1.0 + abs(bulge)));
        dist = pow(max(dist, 1e-6), distExp);
    }

    float rings = 0.5 + 0.5 * cos((dist * frequency * 2.0 * PI) + shiftStripes);
    float rGrad = dist * radialGrad;
    float gRad = radians(gradAngle);
    float lGrad = (p.x * cos(gRad) + p.y * sin(gRad)) * gradAdd;
    float map = rings + rGrad + lGrad;

    float maxDist = length(vec2(0.5) + abs(center));
    float gradMag = (abs(radialGrad) + abs(gradAdd)) * maxDist;

    float startT = -gradMag - edgeSoftness - 0.001;
    float endT = 1.0 + gradMag + edgeSoftness + 0.001;
    float threshold = mix(startT, endT, wipePercent);

    float alphaVal = edgeSoftness > 0.0
        ? smoothstep(threshold - edgeSoftness, threshold, map)
        : step(threshold, map);

    vec4 texFrom = texture2D(tDiffuse, vUvScaled);
    vec4 bgPremul = vec4(backgroundColor.rgb * backgroundColor.a, backgroundColor.a);
    gl_FragColor = mix(bgPremul, texFrom, alphaVal);
}
