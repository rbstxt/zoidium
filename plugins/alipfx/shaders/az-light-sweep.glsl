precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 uvScale;
uniform vec2 resolution;

varying vec2 vUv;
varying vec2 vUvScaled;

uniform vec2  Center;
uniform float Direction;
uniform float Shapes;
uniform float Width;
uniform float Sweep_Intensity;
uniform float Edge_Intensity;
uniform float Edge_Thickness;
uniform vec3  Light_Color;
uniform float Light_Reception;

float saturate(float x) { return clamp(x, 0.0, 1.0); }

float sampleAlpha(vec2 uv01) {
    return texture2D(tDiffuse, uv01 * uvScale).a;
}

float bandFalloff(float d, float halfW, float shapeMode) {
    float t = saturate(1.0 - d / max(halfW, 1e-6));
    if (shapeMode < 0.5) return t;
    if (shapeMode < 1.5) return t * t * (3.0 - 2.0 * t);
    float t2 = t * t;
    float t4 = t2 * t2;
    return t4 * t4;
}

float edgeMask(vec2 uv01, float a0, float thicknessPx, float invMinRes) {
    if (a0 <= 0.0) return 0.0;

    float r1 = invMinRes;
    float r2 = max(thicknessPx * invMinRes, r1);

    float ax1 = sampleAlpha(uv01 + vec2(r1, 0.0));
    float ax2 = sampleAlpha(uv01 - vec2(r1, 0.0));
    float ay1 = sampleAlpha(uv01 + vec2(0.0, r1));
    float ay2 = sampleAlpha(uv01 - vec2(0.0, r1));
    float g1 = (abs(a0 - ax1) + abs(a0 - ax2) + abs(a0 - ay1) + abs(a0 - ay2)) * 0.25;

    float g = g1;
    if (r2 > r1) {
        float bx1 = sampleAlpha(uv01 + vec2(r2, 0.0));
        float bx2 = sampleAlpha(uv01 - vec2(r2, 0.0));
        float by1 = sampleAlpha(uv01 + vec2(0.0, r2));
        float by2 = sampleAlpha(uv01 - vec2(0.0, r2));
        float g2 = (abs(a0 - bx1) + abs(a0 - bx2) + abs(a0 - by1) + abs(a0 - by2)) * 0.25;
        g = max(g1, g2);
    }

    return saturate(g * 6.0) * a0;
}

void main() {
    vec4 base = texture2D(tDiffuse, vUvScaled);
    vec2 safeRes = max(resolution, vec2(1.0));
    vec2 c = vec2(Center.x / safeRes.x, 1.0 - (Center.y / safeRes.y));

    float rad = radians(Direction);
    vec2 nrm = vec2(cos(rad), -sin(rad));
    float ad = abs(dot(vUv - c, nrm));

    float invMinRes = 1.0 / max(min(safeRes.x, safeRes.y), 1.0);
    float halfW = max(Width, 0.0) * invMinRes;

    float sweepMask = bandFalloff(ad, halfW, Shapes);
    float sm2 = sweepMask * sweepMask;
    sweepMask = saturate(sweepMask + sm2 * sm2 * sm2 * 0.25);

    if (sweepMask <= 0.0 && Light_Reception < 1.5) {
        gl_FragColor = base;
        return;
    }

    float edgeSweep = (sweepMask > 0.0 && Edge_Intensity != 0.0)
        ? edgeMask(vUv, base.a, Edge_Thickness, invMinRes) * sweepMask
        : 0.0;

    float lightAmount = (sweepMask * (Sweep_Intensity * 0.01) + edgeSweep * (Edge_Intensity * 0.01)) * base.a;
    vec3 lightRGB = Light_Color * lightAmount;

    vec3 outRGB;
    float outA = base.a;

    if (Light_Reception < 0.5) {
        outRGB = base.rgb + lightRGB;
    } else if (Light_Reception < 1.5) {
        outRGB = 1.0 - (1.0 - base.rgb) * (1.0 - lightRGB);
    } else {
        outRGB = base.rgb * sweepMask + lightRGB;
        outA = base.a * sweepMask;
    }

    gl_FragColor = vec4(clamp(outRGB, 0.0, 1.0), saturate(outA));
}
