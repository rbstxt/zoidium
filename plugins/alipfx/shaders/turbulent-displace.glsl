precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform vec2 uvScale;
varying vec2 vUv;
varying vec2 vUvScaled;

uniform int Displacement;
uniform float Amount;
uniform float Size;
uniform vec2 Offset;
uniform float Complexity;
uniform float Evolution;
uniform int Cycle_Evolution;
uniform float Cycle_in_Revolutions;
uniform float Random_Seed;
uniform int Pinning;
uniform int Resize_Layer;
uniform int Antialiasing_for_Best_Quality;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                       -0.577350269189626, 0.024390243902439);
    vec2 i  = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0))
                   + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy),
                            dot(x12.zw, x12.zw)), 0.0);
    m = m * m;
    m = m * m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    vec3 g;
    g.x  = a0.x  * x0.x  + h.x  * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
}

float fractalNoise(vec2 uv, float complexity, vec2 evoOffset) {
    float value = 0.0;
    float amplitude = 0.5;
    float frequency = 1.0;
    uv += evoOffset;

    for (int i = 0; i < 8; i++) {
        if (float(i) >= complexity) break;
        value += amplitude * snoise(uv * frequency);
        frequency *= 2.0;
        amplitude *= 0.5;
    }

    float frac = fract(complexity);
    if (frac > 0.0 && complexity > 0.0 && complexity < 8.0) {
        value += frac * amplitude * snoise(uv * frequency);
    }
    return value;
}

vec2 getPinningMask(vec2 uv, int pinMode) {
    if (pinMode == 0) return vec2(1.0);
    vec2 mask = vec2(1.0);
    float leftDist = uv.x;
    float rightDist = 1.0 - uv.x;
    float bottomDist = uv.y;
    float topDist = 1.0 - uv.y;

    const float smth = 0.05;
    const float lckSmth = 0.01;
    const float falloff = 0.05;

    if (pinMode == 1) {
        mask.x = smoothstep(0.0, smth, min(leftDist, rightDist));
        mask.y = smoothstep(0.0, smth, min(bottomDist, topDist));
    } else if (pinMode == 2) {
        mask.x = smoothstep(0.0, smth, min(leftDist, rightDist));
    } else if (pinMode == 3) {
        mask.y = smoothstep(0.0, smth, min(bottomDist, topDist));
    } else if (pinMode == 4) {
        mask.x = smoothstep(0.0, smth, leftDist);
    } else if (pinMode == 5) {
        mask.x = smoothstep(0.0, smth, rightDist);
    } else if (pinMode == 6) {
        mask.y = smoothstep(0.0, smth, topDist);
    } else if (pinMode == 7) {
        mask.y = smoothstep(0.0, smth, bottomDist);
    } else if (pinMode == 8) {
        float hx = min(leftDist, rightDist);
        float vy = min(bottomDist, topDist);
        mask.x = smoothstep(0.0, lckSmth, hx) * smoothstep(0.0, falloff, hx);
        mask.y = smoothstep(0.0, lckSmth, vy) * smoothstep(0.0, falloff, vy);
    } else if (pinMode == 9) {
        float hx = min(leftDist, rightDist);
        mask.x = smoothstep(0.0, lckSmth, hx) * smoothstep(0.0, falloff, hx);
    } else if (pinMode == 10) {
        float vy = min(bottomDist, topDist);
        mask.y = smoothstep(0.0, lckSmth, vy) * smoothstep(0.0, falloff, vy);
    } else if (pinMode == 11) {
        mask.x = smoothstep(0.0, lckSmth, leftDist) * smoothstep(0.0, falloff, leftDist);
    } else if (pinMode == 12) {
        mask.x = smoothstep(0.0, lckSmth, rightDist) * smoothstep(0.0, falloff, rightDist);
    } else if (pinMode == 13) {
        mask.y = smoothstep(0.0, lckSmth, topDist) * smoothstep(0.0, falloff, topDist);
    } else if (pinMode == 14) {
        mask.y = smoothstep(0.0, lckSmth, bottomDist) * smoothstep(0.0, falloff, bottomDist);
    }
    return mask;
}

void main() {
    if (Amount == 0.0 && Antialiasing_for_Best_Quality == 0) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    vec2 uv = vUv;
    vec2 safeRes = max(resolution, vec2(1.0));
    float minRes = min(safeRes.x, safeRes.y);
    vec2 aspectUV = uv * (safeRes / minRes);
    vec2 scaledUV = aspectUV * (100.0 / max(Size, 0.001)) - (Offset / minRes);

    float evolvedValue = Evolution;
    if (Cycle_Evolution == 1 && Cycle_in_Revolutions > 0.0) {
        evolvedValue = mod(evolvedValue, Cycle_in_Revolutions * 360.0);
    }

    vec2 pinMask = getPinningMask(uv, Pinning);
    vec2 amountUV = (Amount * pinMask) / safeRes;
    vec2 displacement = vec2(0.0);

    if (Amount != 0.0 && (pinMask.x > 0.0 || pinMask.y > 0.0)) {
        float evoRad = evolvedValue * (0.017453292519943295 * 0.1);
        vec2 evoShift = vec2(cos(evoRad), sin(evoRad)) * (evolvedValue * 0.005);
        vec2 evoOffset = vec2(Random_Seed * 100.0) + evoShift;

        if (Displacement == 0 || Displacement == 3 || Displacement == 8) {
            float n1 = fractalNoise(scaledUV, Complexity, evoOffset);
            float comp = (Displacement == 3) ? max(1.0, Complexity * 0.5) : Complexity;
            float n2 = fractalNoise(scaledUV + vec2(100.0, 50.0), comp, evoOffset + vec2(10000.0));
            displacement = vec2(n1, n2) * amountUV * 2.0;
        } else if (Displacement == 1 || Displacement == 4 || Displacement == 2 || Displacement == 5) {
            float comp = (Displacement == 4 || Displacement == 5) ? max(1.0, Complexity * 0.5) : Complexity;
            const vec2 eps = vec2(0.02, 0.0);
            float nX1 = fractalNoise(scaledUV - eps.xy, comp, evoOffset);
            float nX2 = fractalNoise(scaledUV + eps.xy, comp, evoOffset);
            float nY1 = fractalNoise(scaledUV - eps.yx, comp, evoOffset);
            float nY2 = fractalNoise(scaledUV + eps.yx, comp, evoOffset);
            vec2 grad = vec2(nX2 - nX1, nY2 - nY1) * 25.0;
            displacement = (Displacement == 1 || Displacement == 4)
                ? grad * amountUV * 0.35
                : vec2(grad.y, -grad.x) * amountUV * 0.35;
        } else if (Displacement == 6) {
            float n1 = fractalNoise(scaledUV, Complexity, evoOffset);
            displacement = vec2(0.0, n1 * amountUV.y * 2.0);
        } else if (Displacement == 7) {
            float n1 = fractalNoise(scaledUV, Complexity, evoOffset);
            displacement = vec2(n1 * amountUV.x * 2.0, 0.0);
        }
    }

    vec2 displacedUV = uv + displacement;
    if (Resize_Layer == 0) {
        displacedUV = clamp(displacedUV, 0.0, 1.0);
    }

    vec2 finalBufferUV = displacedUV * uvScale;
    vec4 color;
    if (Antialiasing_for_Best_Quality == 1) {
        vec2 texelSize = uvScale / safeRes;
        color = texture2D(tDiffuse, finalBufferUV);
        color += texture2D(tDiffuse, finalBufferUV + vec2(texelSize.x, 0.0));
        color += texture2D(tDiffuse, finalBufferUV + vec2(-texelSize.x, 0.0));
        color += texture2D(tDiffuse, finalBufferUV + vec2(0.0, texelSize.y));
        color += texture2D(tDiffuse, finalBufferUV + vec2(0.0, -texelSize.y));
        color *= 0.2;
    } else {
        color = texture2D(tDiffuse, finalBufferUV);
    }

    gl_FragColor = color;
}
