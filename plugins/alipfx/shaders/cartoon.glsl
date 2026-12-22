precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
varying vec2 vUvScaled;

uniform float Render;
uniform float Detail_Radius;
uniform float Detail_Threshold;
uniform float Shading_Steps;
uniform float Shading_Smoothness;
uniform float Threshold;
uniform float Width;
uniform float Softness;
uniform float Opacity;
uniform float Edge_Enhancement;
uniform float Edge_Black_Level;
uniform float Edge_Contrast;

float saturate(float x) {
    return clamp(x, 0.0, 1.0);
}

vec3 src(vec2 uv) {
    return texture2D(tDiffuse, uv).rgb;
}

float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
}

vec3 fastSmooth(vec2 uv, vec2 px) {
    vec3 c0 = src(uv);

    float r = max(Detail_Radius, 0.0);
    if (r < 0.5) return c0;

    float rr = max(1.0, r);
    vec2 ox = vec2(rr * px.x, 0.0);
    vec2 oy = vec2(0.0, rr * px.y);
    vec2 od = vec2(rr * 0.70710678 * px.x, rr * 0.70710678 * px.y);

    float sigma = mix(0.015, 0.25, saturate(Detail_Threshold * 0.01));
    float invSig2 = -1.0 / max(sigma * sigma, 1e-5);

    vec3 acc = c0;
    float wsum = 1.0;

    vec3 s, d;
    float w;

    s = src(uv + ox); d = s - c0; w = exp(dot(d, d) * invSig2) * 0.90; acc += s * w; wsum += w;
    s = src(uv - ox); d = s - c0; w = exp(dot(d, d) * invSig2) * 0.90; acc += s * w; wsum += w;
    s = src(uv + oy); d = s - c0; w = exp(dot(d, d) * invSig2) * 0.90; acc += s * w; wsum += w;
    s = src(uv - oy); d = s - c0; w = exp(dot(d, d) * invSig2) * 0.90; acc += s * w; wsum += w;

    s = src(uv + od); d = s - c0; w = exp(dot(d, d) * invSig2) * 0.65; acc += s * w; wsum += w;
    s = src(uv - od); d = s - c0; w = exp(dot(d, d) * invSig2) * 0.65; acc += s * w; wsum += w;
    s = src(uv + vec2(od.x, -od.y)); d = s - c0; w = exp(dot(d, d) * invSig2) * 0.65; acc += s * w; wsum += w;
    s = src(uv + vec2(-od.x, od.y)); d = s - c0; w = exp(dot(d, d) * invSig2) * 0.65; acc += s * w; wsum += w;

    return acc / max(wsum, 1e-5);
}

vec3 cartoonFill(vec3 color) {
    float lum = luma(color);
    float steps = max(1.0, floor(Shading_Steps + 0.5));

    float scaled = lum * steps;
    float baseBand = floor(scaled);
    float fracBand = fract(scaled);

    float lo = baseBand / steps;
    float hi = min(baseBand + 1.0, steps) / steps;

    float bandSoft = mix(0.001, 0.35, saturate(Shading_Smoothness * 0.01));
    float t = smoothstep(0.5 - bandSoft, 0.5 + bandSoft, fracBand);

    float targetLum = mix(lo, hi, t);
    vec3 outCol = color * (targetLum / max(lum, 1e-4));

    float rgbSteps = max(2.0, steps * 0.8);
    vec3 poster = floor(outCol * rgbSteps + 0.5) / rgbSteps;
    outCol = mix(outCol, poster, 0.28);

    return clamp(outCol, 0.0, 1.0);
}

float edgeBase(vec2 uv, vec2 dx, vec2 dy, float gainScale, float thSub, float invThDenom, float contrast) {
    float lc = luma(src(uv));
    float ll = luma(src(uv - dx));
    float lr = luma(src(uv + dx));
    float lt = luma(src(uv + dy));
    float lb = luma(src(uv - dy));

    float g = length(vec2(lr - ll, lt - lb));
    float e = max(g * gainScale - thSub, 0.0) * invThDenom;
    e = pow(max(e, 0.0), contrast);
    e *= mix(0.92, 1.08, saturate(abs(lc - 0.5) * 2.0));
    return saturate(e);
}

float finalEdge(vec2 uv, vec2 px) {
    float edgeDist = max(1.0, 1.0 + Detail_Radius * 0.18 + max(Edge_Enhancement, 0.0) * 0.35);
    vec2 dx = vec2(edgeDist * px.x, 0.0);
    vec2 dy = vec2(0.0, edgeDist * px.y);

    float detailBias = mix(0.85, 1.75, saturate(Detail_Threshold * 0.01));
    float th = max(0.0001, Threshold * detailBias);
    float gainScale = (1.0 + Width * 0.7) * (1.0 + max(Edge_Enhancement, 0.0) * 0.25) / (1.0 + max(-Edge_Enhancement, 0.0) * 0.35);
    float thSub = th * 0.08;
    float invThDenom = 1.0 / (th * 0.55 + 0.06);
    float contrast = max(0.05, 1.0 + Edge_Contrast * 2.5);

    float e0 = edgeBase(uv, dx, dy, gainScale, thSub, invThDenom, contrast);
    float wpx = max(0.0, Width);
    float edge = e0;

    if (wpx > 0.0) {
        vec2 ox = vec2(wpx * px.x, 0.0);
        vec2 oy = vec2(0.0, wpx * px.y);
        float e1 = edgeBase(uv + ox, dx, dy, gainScale, thSub, invThDenom, contrast);
        float e2 = edgeBase(uv - ox, dx, dy, gainScale, thSub, invThDenom, contrast);
        float e3 = edgeBase(uv + oy, dx, dy, gainScale, thSub, invThDenom, contrast);
        float e4 = edgeBase(uv - oy, dx, dy, gainScale, thSub, invThDenom, contrast);

        float eMax = max(e0, max(max(e1, e2), max(e3, e4)));
        float eAvg = (e0 + e1 + e2 + e3 + e4) * 0.2;
        edge = mix(eMax, eAvg, saturate(Softness * 0.01));
    }

    return saturate(edge + Edge_Black_Level * 0.18);
}

void main() {
    vec2 uv = vUvScaled;
    vec2 px = 1.0 / max(resolution, vec2(1.0));
    float mode = floor(Render + 0.5);
    float edgeOpacity = saturate(Opacity * 0.01);

    vec3 outCol;
    if (mode < 0.5) {
        outCol = cartoonFill(fastSmooth(uv, px));
    } else if (mode < 1.5) {
        float edgeMask = edgeOpacity > 0.0 ? finalEdge(uv, px) : 0.0;
        outCol = vec3(1.0 - edgeMask * edgeOpacity);
    } else {
        vec3 fillColor = cartoonFill(fastSmooth(uv, px));
        if (edgeOpacity > 0.0) {
            float edgeMask = finalEdge(uv, px);
            outCol = mix(fillColor, vec3(0.0), edgeMask * edgeOpacity);
        } else {
            outCol = fillColor;
        }
    }

    gl_FragColor = vec4(outCol, 1.0);
}
