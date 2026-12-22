precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform vec2 uvScale;

varying vec2 vUv;
varying vec2 vUvScaled;

uniform float Transition_Dir;
uniform float Auto_Trans;
uniform float Wipe_Percent;

uniform float Cells;
uniform float Edge_Softness;
uniform float Frequency;
uniform float Rel_Width;
uniform float Seed;
uniform vec2  Shift_XY;

uniform float Grad_Add;
uniform float Grad_Angle;

uniform float Border_Width;
uniform vec3  Border_Color;
uniform float Border_Opacity;
uniform float Border_Shift;
uniform float Border_Softness;

uniform float time;

float saturate(float x) { return clamp(x, 0.0, 1.0); }

float hash12(vec2 p, float seedOff) {
    vec3 p3 = fract(vec3(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + seedOff);
    return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p, float seedOff) {
    float n = hash12(p, seedOff);
    return vec2(n, hash12(p + 17.17, seedOff));
}

void voronoi(in vec2 x, out float d1, out float d2) {
    vec2 n = floor(x);
    vec2 f = fract(x);

    float best1 = 1e9;
    float best2 = 1e9;
    float seedOff = 33.33 + Seed * 0.01;

    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = hash22(n + g, seedOff);
            vec2 r = g + o - f;
            float d = dot(r, r);

            if (d < best1) {
                best2 = best1;
                best1 = d;
            } else if (d < best2) {
                best2 = d;
            }
        }
    }

    d1 = sqrt(best1);
    d2 = sqrt(best2);
}

void main() {
    vec4 fg = texture2D(tDiffuse, vUvScaled);

    float p = Auto_Trans >= 0.5 ? saturate(time) : saturate(Wipe_Percent * 0.01);
    float dir = step(0.5, Transition_Dir);

    const float eps = 1e-5;
    if (p <= eps) {
        gl_FragColor = dir > 0.5 ? vec4(0.0) : fg;
        return;
    }
    if (p >= 1.0 - eps) {
        gl_FragColor = dir > 0.5 ? fg : vec4(0.0);
        return;
    }

    float maxOffset = 0.5 * abs(Grad_Add);
    float p_mapped = mix(-maxOffset, 1.0 + maxOffset, p);
    float prog = p_mapped;
    if (Grad_Add != 0.0) {
        float ang = radians(Grad_Angle);
        prog += Grad_Add * dot(vUv - 0.5, vec2(cos(ang), sin(ang)));
    }

    vec2 safeRes = max(resolution, vec2(1.0));
    vec2 uvPat = vUv + Shift_XY / safeRes;
    uvPat.x *= max(Rel_Width, 1e-4);

    float freq = max(Frequency, 1e-4);
    float d1, d2;
    voronoi(uvPat * freq, d1, d2);

    float borderDist = 0.5 * (d2 - d1);
    float centerFactor = saturate(borderDist / (borderDist + d1 + 1e-6));
    float shape = Cells >= 0.5 ? (1.0 - centerFactor) : centerFactor;

    float minRes = max(1.0, min(safeRes.x, safeRes.y));
    float soft = (Edge_Softness * freq) / minRes;
    float wipeSoft = max(soft, 1e-6);
    float m = smoothstep(shape - wipeSoft, shape + wipeSoft, prog);

    float wipeAlpha = mix(1.0 - m, m, dir);
    vec4 outCol = fg * wipeAlpha;

    if (Border_Opacity > 0.0 && Border_Width > 0.0) {
        float onePx = freq / minRes;
        float lifeSoft = max(wipeSoft, onePx);
        float mLife = smoothstep(shape - lifeSoft, shape + lifeSoft, prog);

        float bw = (Border_Width * freq) / minRes;
        float bs = (Border_Softness * freq) / minRes;
        float bshift = (Border_Shift * freq) / minRes;
        float edgeD = abs((prog - shape) - bshift);

        float inner = max(bw - bs, 0.0);
        float outer = bw + bs;
        float borderMask = outer > inner
            ? (1.0 - smoothstep(inner, outer, edgeD))
            : (1.0 - step(inner, edgeD));

        float active = 1.0 - smoothstep(0.5 + lifeSoft * 3.0, 0.5 + lifeSoft * 6.0, abs(mLife - 0.5));
        float bA = saturate(Border_Opacity) * borderMask * active;
        outCol.rgb = Border_Color * bA + outCol.rgb * (1.0 - bA);
        outCol.a = bA + outCol.a * (1.0 - bA);
    }

    gl_FragColor = outCol;
}
