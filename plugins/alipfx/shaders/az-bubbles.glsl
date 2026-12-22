precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 uvScale;
uniform vec2 resolution;

varying vec2 vUv;
varying vec2 vUvScaled;

// Panzoid custom properties
uniform float Bubble_Amount;
uniform float Bubble_Speed;
uniform float Wobble_Amplitude;
uniform float Wobble_Frequency;
uniform float Bubble_Size;
uniform float Reflection_Type; // 0 = Liquid, 1 = Metal
uniform float Shading_Type;    // 0=None, 1=Lighten, 2=Darken, 3=Fade Inwards, 4=Fade Outwards
uniform float time;

const int MAX_BUBBLES = 180;
const float TAU = 6.28318530717958647692;

float saturate(float x) {
    return clamp(x, 0.0, 1.0);
}

vec2 safeUV(vec2 uv) {
    return clamp(uv, vec2(0.0), vec2(1.0));
}

vec4 sampleScene(vec2 uv) {
    return texture2D(tDiffuse, safeUV(uv) * uvScale);
}

float hash11(float p) {
    return fract(sin(p * 127.1) * 43758.5453123);
}

vec4 blendBubble(vec4 underCol, vec3 bubbleCol, float alpha, float shadingType) {
    vec4 result = underCol;

    if (shadingType < 0.5) {
        // None
        result.rgb = mix(result.rgb, bubbleCol, alpha);
        result.a = max(result.a, alpha);
        return result;
    }

    if (shadingType < 1.5) {
        // Lighten
        vec3 mixedCol = mix(result.rgb, bubbleCol, alpha);
        result.rgb = max(result.rgb, mixedCol);
        result.a = max(result.a, alpha);
        return result;
    }

    if (shadingType < 2.5) {
        // Darken
        vec3 mixedCol = mix(result.rgb, bubbleCol, alpha);
        result.rgb = min(result.rgb, mixedCol);
        result.a = max(result.a, alpha);
        return result;
    }

    // Fade Inwards / Fade Outwards
    result.rgb = mix(result.rgb, bubbleCol, alpha);
    result.a = max(result.a, alpha);
    return result;
}

void main() {
    vec2 uv = vUv;
    vec4 baseCol = sampleScene(uv);
    vec4 outCol = baseCol;

    float aspect = resolution.x / max(resolution.y, 1.0);
    float bubbleCount = clamp(Bubble_Amount, 0.0, float(MAX_BUBBLES));

    float speed = Bubble_Speed * 0.10;
    float wobbleAmpUV = Wobble_Amplitude / max(resolution.x, 1.0);
    float wobbleFreq = max(Wobble_Frequency, 0.0);
    float baseRadiusUV = max(Bubble_Size, 0.1) / max(resolution.y, 1.0);

    vec2 lightDir = normalize(vec2(-0.6, 0.8));
    vec2 darkDir  = normalize(vec2(0.7, -0.5));

    for (int i = 0; i < MAX_BUBBLES; i++) {
        if (float(i) >= bubbleCount) break;

        float fi = float(i) + 1.0;

        // Most bubbles are on another row: reject them before the rest of the work
        float y = fract(fi * (fi * 0.36787944 + 0.75487767) + time * speed);
        if (abs(uv.y - y) > baseRadiusUV * 1.22) continue;

        float r = baseRadiusUV * mix(0.78, 1.22, hash11(fi * 5.127));
        float phase = hash11(fi * 7.411) * TAU;
        float wobble = sin((time * wobbleFreq + y * 0.8) * TAU + phase);
        wobble += 0.5 * sin((time * wobbleFreq * 0.61 + y * 1.3) * TAU + phase * 1.71);
        vec2 center = vec2(hash11(fi * 1.371) + wobble * wobbleAmpUV, y);

        // Position inside the bubble; its normal is vec3(local, nz)
        vec2 local = (uv - center) * vec2(aspect, 1.0) / r;
        float rr = dot(local, local);
        if (rr > 1.0) continue;

        float d = sqrt(rr);
        float nz = sqrt(1.0 - rr);
        vec2 nUV = vec2(local.x / aspect, local.y);

        float interior = 1.0 - smoothstep(0.96, 1.0, d);
        float ringOuter = 1.0 - smoothstep(0.88, 1.0, d);
        float ringInner = 1.0 - smoothstep(0.70, 0.84, d);
        float rim = saturate(ringOuter - ringInner);
        float fresnel = pow(1.0 - nz, 2.2);

        vec2 outward = local / max(d, 1e-5);
        float spec = pow(max(dot(outward, lightDir), 0.0), 18.0) * interior;
        float shadow = pow(max(dot(outward, darkDir), 0.0), 2.5) * interior;

        vec3 bubbleCol;
        float alpha;

        if (Reflection_Type < 0.5) {
            float edgeFactor = smoothstep(0.15, 1.0, d);
            if (Shading_Type >= 3.5) {
                // Liquid + Fade Outwards: a strong lens bulge that returns to normal at the edge
                float shellMask = smoothstep(0.45, 1.0, d);
                vec3 bulge = sampleScene(center + nUV * r * (1.0 - 0.90 * pow(1.0 - rr, 0.55))).rgb;
                vec3 shell = sampleScene(uv + nUV * (r * 0.22 * shellMask * shellMask)).rgb;
                bubbleCol = mix(bulge, shell, 0.18 * shellMask) + spec * 0.05 + rim * 0.02;
                alpha = interior;
            } else if (Shading_Type < 0.5) {
                // Liquid, no shading
                bubbleCol = sampleScene(uv + nUV * (r * (0.22 + 0.95 * pow(edgeFactor, 1.15)))).rgb;
                bubbleCol += rim * 0.015 + spec * 0.02;
                alpha = interior;
            } else {
                // Liquid: clear center, refractive and reflective edge
                vec3 refracted = sampleScene(uv + nUV * (r * (0.08 + 0.55 * edgeFactor * edgeFactor))).rgb;
                vec3 reflected = sampleScene(uv + nUV * (r * (0.18 + 0.55 * fresnel))).rgb;
                bubbleCol = mix(mix(baseCol.rgb, refracted, edgeFactor * 0.85), reflected, fresnel * 0.75);
                bubbleCol += rim * (0.08 + 0.35 * fresnel) + spec * 0.22 - shadow * 0.07;

                if (Shading_Type < 1.5) {
                    // Lighten
                    alpha = saturate(rim * 0.95 + fresnel * 0.32 + interior * 0.18);
                } else if (Shading_Type < 2.5) {
                    // Darken
                    bubbleCol *= 0.75;
                    alpha = saturate(interior * 0.72 + rim * 0.28);
                } else {
                    // Fade Inwards
                    alpha = saturate(rim * 0.85 + smoothstep(0.25, 1.0, d) * 0.25);
                }
            }
        } else {
            vec3 flipped = sampleScene(center + vec2(nUV.x, -nUV.y) * r).rgb;
            float edgeMask = pow(smoothstep(0.35, 1.0, d), 1.6);

            if (Shading_Type >= 3.5) {
                // Metal + Fade Outwards
                bubbleCol = mix(baseCol.rgb, flipped, pow(1.0 - d, 0.85)) + spec * 0.06 - shadow * 0.05;
                alpha = saturate(interior * 0.82);
            } else if (Shading_Type < 0.5) {
                // Metal, no shading
                bubbleCol = mix(baseCol.rgb, flipped, smoothstep(0.08, 0.95, d)) + spec * 0.01 - shadow * 0.015;
                alpha = interior * 0.95;
            } else {
                bubbleCol = mix(baseCol.rgb, flipped, edgeMask) * (0.94 - 0.08 * (1.0 - nz));
                bubbleCol += spec * 0.22 + rim * 0.06 - shadow * 0.10;

                if (Shading_Type < 1.5) {
                    // Lighten
                    alpha = saturate(rim * 0.55 + edgeMask * 0.42 + spec * 0.12);
                } else if (Shading_Type < 2.5) {
                    // Darken
                    bubbleCol *= 0.72;
                    alpha = saturate(interior * 0.58 + edgeMask * 0.30 + rim * 0.12);
                } else {
                    // Fade Inwards
                    alpha = saturate(edgeMask * 0.62 + rim * 0.30);
                }
            }
        }
        outCol = blendBubble(outCol, bubbleCol, alpha, Shading_Type);
    }

    gl_FragColor = outCol;
}
