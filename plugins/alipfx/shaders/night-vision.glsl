precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;
varying vec2 vUv;

uniform vec2 resolution;
uniform vec2 uvScale;
uniform float time;

uniform float Phosphor;
uniform float Gain;
uniform float Bloom;
uniform float Sensor_Noise;
uniform float Scope_Overlay;

float rand(vec2 co) {
    return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
}

vec3 getMappedColor(float lum) {
    vec3 colorShadow, colorMid, colorHigh;

    if (Phosphor < 0.5) {
        colorShadow = vec3(0.0, 0.15, 0.0);
        colorMid    = vec3(0.1, 0.8, 0.2);
        colorHigh   = vec3(0.85, 1.0, 0.85);
    } else if (Phosphor < 1.5) {
        colorShadow = vec3(0.02, 0.05, 0.08);
        colorMid    = vec3(0.35, 0.45, 0.55);
        colorHigh   = vec3(0.95, 0.98, 1.0);
    } else if (Phosphor < 2.5) {
        colorShadow = vec3(0.2, 0.05, 0.0);
        colorMid    = vec3(0.8, 0.45, 0.05);
        colorHigh   = vec3(1.0, 0.9, 0.6);
    } else {
        colorShadow = vec3(0.0, 0.05, 0.2);
        colorMid    = vec3(0.1, 0.4, 0.8);
        colorHigh   = vec3(0.8, 0.9, 1.0);
    }

    if (lum < 0.5) {
        return mix(colorShadow, colorMid, lum * 2.0);
    }
    return mix(colorMid, colorHigh, (lum - 0.5) * 2.0);
}

float getLuminance(vec2 uv) {
    const vec3 LUMA = vec3(0.299, 0.587, 0.114);
    vec3 tap = texture2D(tDiffuse, uv).rgb;

    if (Bloom > 0.0) {
        float centerLum = dot(tap, LUMA);
        vec3 bloom = tap * smoothstep(0.4, 1.0, centerLum);
        float blurSize = 4.0 / max(resolution.x, 1.0);
        for (int i = -2; i <= 2; i++) {
            for (int j = -2; j <= 2; j++) {
                if (i == 0 && j == 0) continue;
                vec3 bTap = texture2D(tDiffuse, uv + vec2(float(i), float(j)) * blurSize).rgb;
                float tapLum = dot(bTap, LUMA);
                bloom += bTap * smoothstep(0.4, 1.0, tapLum);
            }
        }
        tap += bloom * (Bloom * 0.12);
    }

    float lum = max(dot(tap, LUMA), 0.0);
    lum = pow(lum, 1.0 - (Gain * 0.6));
    lum *= (1.0 + Gain * 2.5);
    return clamp(lum, 0.0, 1.0);
}

void main() {
    vec2 centeredUv = vUv - 0.5;
    vec2 aspectUv = vec2(centeredUv.x * (resolution.x / max(resolution.y, 1.0)), centeredUv.y);
    float distSq = dot(aspectUv, aspectUv);

    if (Scope_Overlay > 0.5 && distSq > 0.425 * 0.425) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    float warpFactor = Scope_Overlay > 0.5 ? (1.0 - 0.85 * distSq) : 1.0;
    vec2 warpedUv = 0.5 + centeredUv * warpFactor;
    vec2 centerScaled = 0.5 * uvScale;
    vec2 warpedUvScaled = centerScaled + (vUvScaled - centerScaled) * warpFactor;

    float lum = getLuminance(warpedUvScaled);
    vec3 finalColor = getMappedColor(lum);

    vec2 centerDist = warpedUv - 0.5;
    finalColor *= 1.0 - dot(centerDist, centerDist) * 1.5;

    if (Sensor_Noise > 0.0) {
        float n = rand(vUv * (time * 10.0 + 1.0));
        finalColor += (n - 0.5) * (Sensor_Noise * (1.0 - lum * 0.6) * 0.4);
    }

    if (Scope_Overlay > 0.5) {
        float dist = sqrt(distSq);
        const float edgeCA = 0.005;
        finalColor.r *= 1.0 - smoothstep(0.40, 0.42, dist - edgeCA);
        finalColor.g *= 1.0 - smoothstep(0.40, 0.42, dist);
        finalColor.b *= 1.0 - smoothstep(0.40, 0.42, dist + edgeCA);

        if (dist <= 0.40) {
            const float lineThickness = 0.0015;
            float crossX = 1.0 - smoothstep(0.0, lineThickness, abs(aspectUv.x));
            float crossY = 1.0 - smoothstep(0.0, lineThickness, abs(aspectUv.y));
            float crosshair = max(crossX, crossY);
            if (crosshair > 0.0) {
                finalColor += crosshair * 0.2 * getMappedColor(0.5);
            }
        }
    }

    gl_FragColor = vec4(clamp(finalColor, 0.0, 1.0), 1.0);
}
