precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
varying vec2 vUvScaled;

uniform int Type;
uniform float Amount;
uniform float Angle_Offset;
uniform float Ridge_Smoothness;
uniform float Revolutions;
uniform int Property;
uniform float Map_Softness;

vec3 rgb2hsv(vec3 c) {
    vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    float e = 1.0e-10;
    return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

float getMapValue(vec4 texel) {
    if (Property == 0) return texel.r;
    if (Property == 1) return texel.g;
    if (Property == 2) return texel.b;
    if (Property == 3) return texel.a;
    if (Property == 4) return dot(texel.rgb, vec3(0.2126, 0.7152, 0.0722));
    if (Property == 5) {
        float mx = max(texel.r, max(texel.g, texel.b));
        float mn = min(texel.r, min(texel.g, texel.b));
        return (mx + mn) * 0.5;
    }
    if (Property == 6) return rgb2hsv(texel.rgb).x;
    if (Property == 7) return rgb2hsv(texel.rgb).y;
    return 0.0;
}

void sampleMapWithBlur(vec2 uv, vec4 centerTexel, vec2 px, out float smoothVal, out vec2 grad) {
    float scale = max(0.0, Map_Softness);
    float s4 = getMapValue(centerTexel);
    if (scale <= 0.0) {
        smoothVal = s4;
        grad = vec2(0.0);
        return;
    }

    vec2 stepUV = px * scale;
    float s0 = getMapValue(texture2D(tDiffuse, uv + vec2(-stepUV.x, -stepUV.y)));
    float s1 = getMapValue(texture2D(tDiffuse, uv + vec2(0.0, -stepUV.y)));
    float s2 = getMapValue(texture2D(tDiffuse, uv + vec2(stepUV.x, -stepUV.y)));
    float s3 = getMapValue(texture2D(tDiffuse, uv + vec2(-stepUV.x, 0.0)));
    float s5 = getMapValue(texture2D(tDiffuse, uv + vec2(stepUV.x, 0.0)));
    float s6 = getMapValue(texture2D(tDiffuse, uv + vec2(-stepUV.x, stepUV.y)));
    float s7 = getMapValue(texture2D(tDiffuse, uv + vec2(0.0, stepUV.y)));
    float s8 = getMapValue(texture2D(tDiffuse, uv + vec2(stepUV.x, stepUV.y)));

    smoothVal = ((s0 + s2 + s6 + s8) + 2.0 * (s1 + s3 + s5 + s7) + 4.0 * s4) * 0.0625;

    float gx = (s2 - s0) + 2.0 * (s5 - s3) + (s8 - s6);
    float gy = (s6 - s0) + 2.0 * (s7 - s1) + (s8 - s2);
    grad = vec2(gx, gy) * 0.125;
    if (Ridge_Smoothness > 0.0) {
        grad *= Ridge_Smoothness;
    }
}

vec4 directionalBlur(vec2 uv, vec2 dir, float lenPixels, vec2 px, bool symmetric, bool fading) {
    vec2 maxOffset = dir * (lenPixels * px);
    const int MAX_SAMPLES = 32;
    int samples = int(clamp(ceil(lenPixels * 0.35), 8.0, float(MAX_SAMPLES)));
    float invDenom = 1.0 / float(samples - 1);
    vec4 accum = vec4(0.0);

    if (symmetric) {
        vec2 startUv = uv - maxOffset;
        vec2 stepUv = maxOffset * (2.0 * invDenom);
        for (int i = 0; i < MAX_SAMPLES; i++) {
            if (i >= samples) break;
            accum += texture2D(tDiffuse, startUv + stepUv * float(i));
        }
        return accum / float(samples);
    } else if (fading) {
        vec2 stepUv = maxOffset * invDenom;
        float totalWeight = 0.0;
        for (int i = 0; i < MAX_SAMPLES; i++) {
            if (i >= samples) break;
            float t = float(i) * invDenom;
            float w = 1.0 - t * t * (3.0 - 2.0 * t);
            accum += texture2D(tDiffuse, uv + stepUv * float(i)) * w;
            totalWeight += w;
        }
        return totalWeight > 0.0 ? accum / totalWeight : texture2D(tDiffuse, uv);
    }

    return texture2D(tDiffuse, uv);
}

void main() {
    vec4 result = texture2D(tDiffuse, vUvScaled);
    if (Amount <= 0.5 && Type != 0 && Type != 2) {
        gl_FragColor = result;
        return;
    }
    if (Amount <= 0.0) {
        gl_FragColor = result;
        return;
    }

    vec2 px = 1.0 / max(resolution, vec2(1.0));
    float mapVal;
    vec2 grad;
    sampleMapWithBlur(vUvScaled, result, px, mapVal, grad);

    vec2 dir = vec2(0.0);
    float len = 0.0;
    bool symmetric = false;
    bool fading = false;

    if (Type == 0) {
        float gradLen = length(grad);
        if (gradLen > 0.0) {
            dir = grad / gradLen;
            len = Amount * gradLen;
        }
        symmetric = true;
    } else if (Type == 1) {
        float gradLen = length(grad);
        if (gradLen > 0.0) {
            dir = grad / gradLen;
            len = Amount;
        }
        symmetric = true;
    } else if (Type == 2) {
        float gradLen = length(grad);
        if (gradLen > 0.0) {
            dir = vec2(-grad.y, grad.x) / gradLen;
            len = Amount * gradLen;
        }
        symmetric = true;
    } else if (Type == 3) {
        float angle = mapVal * 6.2831853 * Revolutions + radians(Angle_Offset);
        dir = vec2(cos(angle), sin(angle));
        len = Amount;
        symmetric = true;
    } else if (Type == 4) {
        float angle = mapVal * 6.2831853 * Revolutions + radians(Angle_Offset);
        dir = vec2(cos(angle), sin(angle));
        len = Amount;
        fading = true;
    }

    if (len > 0.5) {
        result = directionalBlur(vUvScaled, dir, len, px, symmetric, fading);
    }

    gl_FragColor = result;
}
