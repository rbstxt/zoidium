precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 uvScale;
uniform vec2 resolution;
uniform float time;

uniform float Scanline_Intensity;
uniform float Scanline_Width;
uniform float Dot_Mask;
uniform float CRT_Gamma;
uniform float Monitor_Gamma;

uniform float Halation;
uniform float Halation_Threshold;
uniform float Bloom_Threshold;
uniform float Bloom_Intensity;
uniform float Bloom_Radius;

uniform float Red_Offset_X;
uniform float Red_Offset_Y;
uniform float Green_Offset_X;
uniform float Green_Offset_Y;
uniform float Blue_Offset_X;
uniform float Blue_Offset_Y;

uniform float Color_Bleed;
uniform float Noise;
uniform float Jitter;
uniform float Hum_Bar_Strength;
uniform float Hum_Bar_Speed;
uniform float Hum_Bar_Count;

uniform float Corner_Size;
uniform float Barrel;
uniform float Pincushion;
uniform float H_Keystone;
uniform float V_Keystone;

uniform float Expand_Beyond_Layer;
uniform float Exposure;
uniform float Vignette;
uniform float Mix;

varying vec2 vUv;
varying vec2 vUvScaled;

float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

float hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

vec2 applyGeometry(vec2 uv) {
    if (H_Keystone == 0.0 && V_Keystone == 0.0 && Barrel == 0.0 && Pincushion == 0.0) {
        return uv;
    }
    vec2 centered = uv - 0.5;
    if (H_Keystone != 0.0) centered.x *= 1.0 + H_Keystone * 0.01 * centered.y;
    if (V_Keystone != 0.0) centered.y *= 1.0 + V_Keystone * 0.01 * centered.x;
    if (Barrel != 0.0) centered *= 1.0 + Barrel * 0.01 * dot(centered, centered);
    if (Pincushion != 0.0) centered /= 1.0 + Pincushion * 0.01 * dot(centered, centered);
    return centered + 0.5;
}

float cornerMask(vec2 uv) {
    if (Corner_Size <= 0.0) return 1.0;
    vec2 centered = abs(uv - 0.5);
    vec2 dist = max(centered + Corner_Size - 0.5, 0.0);
    return 1.0 - smoothstep(0.0, Corner_Size, length(dist));
}

vec4 sampleChromatic(vec2 uv) {
    if (Red_Offset_X == 0.0 && Red_Offset_Y == 0.0 &&
        Green_Offset_X == 0.0 && Green_Offset_Y == 0.0 &&
        Blue_Offset_X == 0.0 && Blue_Offset_Y == 0.0) {
        return texture2D(tDiffuse, uv);
    }
    vec4 center = texture2D(tDiffuse, uv);
    float r = (Red_Offset_X == 0.0 && Red_Offset_Y == 0.0)
        ? center.r : texture2D(tDiffuse, uv + vec2(Red_Offset_X, Red_Offset_Y) * 0.001).r;
    float g = (Green_Offset_X == 0.0 && Green_Offset_Y == 0.0)
        ? center.g : texture2D(tDiffuse, uv + vec2(Green_Offset_X, Green_Offset_Y) * 0.001).g;
    float b = (Blue_Offset_X == 0.0 && Blue_Offset_Y == 0.0)
        ? center.b : texture2D(tDiffuse, uv + vec2(Blue_Offset_X, Blue_Offset_Y) * 0.001).b;
    return vec4(r, g, b, center.a);
}

vec4 applyColorBleed(vec4 color, vec2 uv) {
    if (Color_Bleed <= 0.0) return color;
    float bleed = Color_Bleed * 0.0015;
    vec4 blurred = vec4(0.0);
    float total = 0.0;
    for (int i = -6; i <= 6; i++) {
        float fi = float(i);
        float weight = exp(-abs(fi) * 0.5);
        blurred += texture2D(tDiffuse, uv + vec2(fi * bleed, 0.0)) * weight;
        total += weight;
    }
    return mix(color, blurred / total, Color_Bleed * 0.01);
}

vec4 applyBloom(vec4 color, vec2 uv) {
    if (Bloom_Intensity <= 0.0) return color;
    float radius = Bloom_Radius * 0.002;
    float thresh = Bloom_Threshold * 0.01;
    vec4 bloom = vec4(0.0);
    const vec3 LUMA = vec3(0.299, 0.587, 0.114);
    for (int x = -3; x <= 3; x++) {
        for (int y = -3; y <= 3; y++) {
            vec4 s = texture2D(tDiffuse, uv + vec2(float(x), float(y)) * radius);
            float bright = dot(s.rgb, LUMA);
            if (bright > thresh) {
                bloom += s * (bright - thresh);
            }
        }
    }
    return color + bloom * (Bloom_Intensity * (0.05 / 49.0));
}

vec4 applyHalation(vec4 color, vec2 uv) {
    if (Halation <= 0.0) return color;
    float thresh = Halation_Threshold * 0.01;
    const vec3 LUMA = vec3(0.299, 0.587, 0.114);
    bool hit = false;
    for (int x = -5; x <= 5; x++) {
        for (int y = -5; y <= 5; y++) {
            vec4 s = texture2D(tDiffuse, uv + vec2(float(x), float(y)) * 0.003);
            if (dot(s.rgb, LUMA) > thresh) {
                hit = true;
                break;
            }
        }
        if (hit) break;
    }
    if (hit) {
        color.rgb += vec3(1.0, 0.35, 0.15) * (Halation * 0.015);
    }
    return color;
}

vec2 applyJitter(vec2 uv) {
    if (Jitter <= 0.0) return uv;
    float pixelY = uv.y * resolution.y;
    float frameTime = floor(time * 60.0);
    float fine   = hash(vec2(floor(pixelY), frameTime)) * 2.0 - 1.0;
    float medium = hash(vec2(floor(pixelY * 0.25), frameTime * 0.7)) * 2.0 - 1.0;
    float coarse = hash(vec2(floor(pixelY * 0.0625), frameTime * 1.3)) * 2.0 - 1.0;
    float displacement = fine * 0.5 + medium * 0.3 + coarse * 0.2;
    return uv + vec2(displacement * (Jitter * 0.001), 0.0);
}

void main() {
    float mixAmt = Mix * 0.01;
    if (mixAmt <= 0.0) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    vec2 uv = applyJitter(vUvScaled);
    vec2 distortedUV = applyGeometry(uv);
    bool outOfBounds = distortedUV.x < 0.0 || distortedUV.x > 1.0 ||
                       distortedUV.y < 0.0 || distortedUV.y > 1.0;

    vec4 color;
    if (outOfBounds && Expand_Beyond_Layer < 0.5) {
        color = vec4(0.0);
    } else {
        color = sampleChromatic(distortedUV);
        color = applyColorBleed(color, distortedUV);
        color = applyBloom(color, distortedUV);
        color = applyHalation(color, distortedUV);

        if (CRT_Gamma > 0.0 && CRT_Gamma != 1.0) {
            color.rgb = pow(max(color.rgb, 0.0), vec3(CRT_Gamma));
        }
        if (Monitor_Gamma > 0.0 && Monitor_Gamma != 1.0) {
            color.rgb = pow(max(color.rgb, 0.0), vec3(1.0 / Monitor_Gamma));
        }

        if (Scanline_Intensity > 0.0) {
            float freq = resolution.y / max(Scanline_Width, 0.1);
            float scanline = sin(distortedUV.y * freq * 3.14159);
            color.rgb *= 1.0 - (scanline * 0.5 + 0.5) * (Scanline_Intensity * 0.01);
        }

        if (Dot_Mask > 0.0) {
            float triad = mod(distortedUV.x * resolution.x, 3.0);
            vec3 mask = triad < 1.0 ? vec3(1.0, 0.5, 0.5)
                      : triad < 2.0 ? vec3(0.5, 1.0, 0.5)
                      : vec3(0.5, 0.5, 1.0);
            color.rgb = mix(color.rgb, color.rgb * mask, Dot_Mask * 0.01);
        }

        if (Noise > 0.0) {
            float n = hash(vec3(distortedUV * resolution, fract(time * 30.0))) * 2.0 - 1.0;
            color.rgb += n * (Noise * 0.008);
        }

        if (Hum_Bar_Strength > 0.0) {
            float barPattern = sin((distortedUV.y + time * Hum_Bar_Speed) * Hum_Bar_Count * 6.28318) * 0.5 + 0.5;
            color.rgb *= 1.0 - barPattern * (Hum_Bar_Strength * 0.01);
        }

        if (Vignette > 0.0) {
            float dist = length(distortedUV - 0.5) * 1.4142;
            float vig = mix(1.0, 1.0 - smoothstep(0.3, 0.85, dist), Vignette * 0.01);
            color.rgb *= vig;
        }

        if (Exposure != 0.0) {
            color.rgb *= pow(2.0, Exposure * 0.1);
        }

        color.rgb *= cornerMask(distortedUV);
    }

    if (mixAmt != 1.0) {
        vec4 original = texture2D(tDiffuse, vUvScaled);
        color = mix(original, color, mixAmt);
    }

    gl_FragColor = color;
}
