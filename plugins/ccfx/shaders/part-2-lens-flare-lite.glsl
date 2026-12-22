precision highp float;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float uMode;
uniform vec2 uResolution;
uniform vec2 uFlarePosition;
uniform float uFlareBrightness;
uniform vec3 uFlareColor;

uniform float uAnamorphicStretch;
uniform float uAnamorphicHeight;
uniform float uAnamorphicBrightness;
uniform float uGhostDispersal;

uniform float uTime;

uniform float uScale;
uniform float uDistortion;

vec3 genAnamorphicShape(vec2 uv, float stretch, float thickness, float brightness) {
    vec2 scaledUv = vec2(uv.x / max(stretch, 1.0), uv.y * max(thickness, 1.0));
    float streak = smoothstep(0.5, 0.0, length(scaledUv));
    return vec3(streak * streak * streak * brightness);
}

vec3 lensflaresMode0(vec2 uv, vec2 pos, float dispersal) {
    vec2 mainVec = uv - pos;
    vec2 uvd = uv * length(uv);
    float ang = atan(mainVec.y, mainVec.x);
    float mainLen = length(mainVec);
    float dist = pow(max(mainLen, 1e-6), 0.1);

    float f0 = 1.0 / (mainLen * 25.0 + 1.0);
    f0 *= f0;
    f0 += f0 * (sin((ang + 1.0 / 18.0) * 12.0) * 0.1 + dist * 0.1 + 0.8);

    vec2 dp = dispersal * pos;
    vec2 a0 = uvd + 0.8 * dp;
    vec2 a1 = uvd + 0.85 * dp;
    vec2 a2 = uvd + 0.9 * dp;
    vec3 f2 = (1.0 / (1.0 + 32.0 * vec3(dot(a0, a0), dot(a1, a1), dot(a2, a2)))) * vec3(0.25, 0.23, 0.21);

    vec2 uvx5 = mix(uv, uvd, -0.5);
    vec2 b0 = uvx5 + 0.4 * dp;
    vec2 b1 = uvx5 + 0.45 * dp;
    vec2 b2 = uvx5 + 0.5 * dp;
    vec3 d4 = max(vec3(dot(b0, b0), dot(b1, b1), dot(b2, b2)), vec3(1e-12));
    vec3 f4 = max(vec3(0.01) - pow(d4, vec3(1.2)), vec3(0.0)) * vec3(6.0, 5.0, 3.0);

    vec2 uvx4 = mix(uv, uvd, -0.4);
    vec2 c0 = uvx4 + 0.2 * dp;
    vec2 c1 = uvx4 + 0.4 * dp;
    vec2 c2 = uvx4 + 0.6 * dp;
    vec3 d5 = max(vec3(dot(c0, c0), dot(c1, c1), dot(c2, c2)), vec3(1e-12));
    vec3 f5 = max(vec3(0.01) - pow(d5, vec3(2.75)), vec3(0.0)) * 2.0;

    vec2 e0 = uvx5 - 0.3 * dp;
    vec2 e1 = uvx5 - 0.325 * dp;
    vec2 e2 = uvx5 - 0.35 * dp;
    vec3 d6 = max(vec3(dot(e0, e0), dot(e1, e1), dot(e2, e2)), vec3(1e-12));
    vec3 f6 = max(vec3(0.01) - pow(d6, vec3(0.8)), vec3(0.0)) * vec3(6.0, 3.0, 5.0);

    return vec3(f0) + f2 + f4 + f5 + f6;
}

float rnd_float(float w) {
    return fract(sin(w) * 1000.0);
}

float regShape(vec2 p) {
    float a = atan(p.x, p.y) + 0.2;
    const float b = 6.28319 / 6.0;
    return smoothstep(0.5, 0.51, cos(floor(0.5 + a / b) * b - a) * length(p));
}

vec3 circleMode1(vec2 p, float size, float dist, vec2 mouse) {
    vec2 mDist = mouse * dist;
    float l = length(p + mDist * 4.0) + size * 0.5;
    vec2 v0 = p + mDist;
    float c = max(0.01 - pow(max(dot(v0, v0), 1e-12), size * 0.7), 0.0) * 50.0;
    float c1 = max(0.001 - pow(max(l - 0.3, 0.0), 0.025) + sin(l * 30.0), 0.0) * 3.0;
    float c2 = 0.002 / max(length(p - mDist * 0.5 + 0.09), 1e-5);
    float s = max(0.01 - regShape(p * 5.0 + mDist * 5.0 + 0.9), 0.0) * 5.0;
    vec3 col = cos(vec3(3.52, 1.92, 1.6) + dist * 4.0) * 0.5 + 0.5;
    return (c + c1 + c2 + s) * col - 0.01;
}

#define ORB_FLARE_COUNT 6.0

vec2 GetDistOffset(vec2 uv, vec2 pxoffset) {
    float len = length(uv);
    if (len < 1e-6) return pxoffset;
    vec3 prep = vec3(uv.y / len, -uv.x / len, 0.0);
    float angle = len * 2.221 * uDistortion;
    float ca = cos(angle);
    float sa = sin(angle);
    vec3 oldoffset = vec3(pxoffset, 0.0);
    vec3 rotated = oldoffset * ca + cross(prep, oldoffset) * sa + prep * dot(prep, oldoffset) * (1.0 - ca);
    return rotated.xy;
}

float glareMode2(vec2 uv, vec2 pos, float safeScale) {
    vec2 main = uv - pos;
    float mainLen = length(main);
    float ang = atan(main.y, main.x);
    float dist = pow(max(mainLen, 1e-6), 0.1);
    float f0 = 1.0 / (mainLen * (16.0 / safeScale) + 1.0);
    return f0 + f0 * (sin(ang * 8.0) * 0.2 + dist * 0.1 + 0.9);
}

vec3 flareMode2Calc(vec2 uv, vec2 distPos, float dist, float size) {
    float invSize2 = 0.5 / max(abs(size), 1e-5);
    vec2 vr = uv + (dist - 0.05) * distPos;
    vec2 vg = uv + dist * distPos;
    vec2 vb = uv + (dist + 0.05) * distPos;
    vec3 d2 = max(vec3(dot(vr, vr), dot(vg, vg), dot(vb, vb)), vec3(1e-12));
    return max(vec3(0.01) - pow(d2, vec3(1.2)) * invSize2, vec3(0.0)) * 6.0;
}

vec3 orbMode2(vec2 uv, vec2 distPos, float dist, float size) {
    vec3 c = vec3(0.0);
    for (float i = 0.0; i < ORB_FLARE_COUNT; i += 1.0) {
        float j = i + 1.0;
        float offset = j / (j + 1.0);
        float colOffset = j / (ORB_FLARE_COUNT * 2.0);
        c += flareMode2Calc(uv, distPos, dist + offset, size / (j + 0.1)) * vec3(1.0 - colOffset, 1.0, 0.5 + colOffset);
    }
    c += flareMode2Calc(uv, distPos, dist + 0.5, 4.0 * size) * 4.0;
    return c * 0.25;
}

vec3 ringMode2(vec2 uvd, vec2 pos, float dist) {
    vec2 vr = uvd + (dist - 0.05) * pos;
    vec2 vg = uvd + dist * pos;
    vec2 vb = uvd + (dist + 0.05) * pos;
    return (1.0 / (1.0 + 32.0 * vec3(dot(vr, vr), dot(vg, vg), dot(vb, vb)))) * vec3(0.25, 0.23, 0.21);
}

void main() {
    vec4 original = texture2D(tDiffuse, vUvScaled);
    if (uFlareBrightness <= 0.0) {
        gl_FragColor = original;
        return;
    }

    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 uv = vUvScaled - 0.5;
    uv.x *= aspect;

    vec2 mouse = uFlarePosition - 0.5;
    mouse.x *= aspect;

    vec3 flareResult = vec3(0.0);

    if (uMode < 0.5) {
        vec3 flare = lensflaresMode0(uv * 1.5, mouse * 1.5, uGhostDispersal);
        vec3 anflare = genAnamorphicShape(
            uv - mouse,
            2.0 * uAnamorphicStretch,
            uAnamorphicHeight,
            uAnamorphicBrightness
        );
        flareResult = pow(max(flare + anflare, vec3(0.0)), vec3(1.0 / 2.2));
    } else if (uMode < 1.5) {
        flareResult = vec3(-0.052 * sin(uTime * 2.5) + 0.2);

        for (float i = 0.0; i < 10.0; i += 1.0) {
            float r = rnd_float(i * 2000.0);
            flareResult += circleMode1(uv, r * r + 1.41, rnd_float(i * 20.0) * 3.0 - 0.3, mouse);
        }

        vec2 delta = uv - mouse;
        float d = max(length(delta), 1e-5);
        float a = atan(delta.y, delta.x);
        float d5 = d * 5.0;
        float d5_2 = d5 * d5;
        flareResult += (0.005 / (d5_2 * d5_2 * d5)) * abs(sin(a * 5.0 + cos(a * 9.0)));
        flareResult += 0.1 / pow(d * 10.0, 0.05) + abs(sin(a * 3.0 + cos(a * 9.0))) * 0.125 * abs(sin(a * 9.0));
        flareResult += (1.6 / sqrt(d * 4.0)) * vec3(0.2, 0.21, 0.3);

        flareResult *= exp(1.0 - d) * 0.2;
    } else {
        float safeScale = max(abs(uScale), 1e-4);
        vec2 distPos = GetDistOffset(uv, mouse);
        vec2 uvd = uv * length(uv);
        flareResult = vec3(glareMode2(uv, mouse, safeScale));
        flareResult += flareMode2Calc(uv, distPos, -3.0, 3.0 * safeScale);
        flareResult += flareMode2Calc(uv, distPos, -1.0, safeScale) * 3.0;
        flareResult += flareMode2Calc(uv, distPos, 0.5, 0.8 * safeScale);
        flareResult += flareMode2Calc(uv, distPos, -0.4, 0.8 * safeScale);
        flareResult += orbMode2(uv, distPos, 0.0, 0.5 * safeScale);
        flareResult += (ringMode2(uvd, mouse, -1.0) + ringMode2(uvd, mouse, 1.0)) * (0.5 * uScale);
    }

    flareResult *= uFlareColor * uFlareBrightness;
    gl_FragColor = vec4(original.rgb + flareResult, original.a);
}
