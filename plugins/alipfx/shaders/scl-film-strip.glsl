precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
varying vec2 vUvScaled;
varying vec2 vUv;

uniform vec2 Global_Position;

uniform float Base_Scale_X;
uniform float Base_Scale_Y;
uniform float Base_Offset_Paths;
uniform vec3 Base_Color;
uniform float Base_Stroke;
uniform float Base_Stroke_Width;
uniform vec3 Base_Stroke_Color;
uniform float Base_Copies;
uniform vec2 Base_Position;

uniform float Main_Scale_X;
uniform float Main_Scale_Y;
uniform float Main_Roundness;
uniform float Main_Offset_Paths;
uniform float Main_Copies;
uniform vec2 Main_Position;

uniform float Sub_Scale_X;
uniform float Sub_Scale_Y;
uniform float Sub_Roundness;
uniform float Sub_Offset_Paths;
uniform float Sub_Copies;
uniform vec2 Sub_Position;

float getRectSDF(vec2 p, vec2 size, float roundness, float offsetPath) {
    vec2 halfSize = max(size * 0.5, vec2(0.0));
    vec2 d = abs(p) - halfSize + roundness;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - roundness - offsetPath;
}

float getRepeatedSDF(vec2 p, vec2 size, float roundness, float offsetPath, float copies, vec2 posStep) {
    if (copies <= 0.0) return 999999.0;
    float maxIdx = min(ceil(copies), 100.0) - 1.0;
    float c = max(1.0, copies);
    vec2 startOffset = posStep * (c - 1.0) * 0.5;
    float stepLen2 = dot(posStep, posStep);
    if (stepLen2 < 1e-6) {
        return getRectSDF(p + startOffset, size, roundness, offsetPath);
    }

    float centerIdx = clamp(floor(dot(p + startOffset, posStep) / stepLen2 + 0.5), 0.0, maxIdx);
    float minDist = 999999.0;
    for (int k = -1; k <= 1; k++) {
        float idx = centerIdx + float(k);
        if (idx >= 0.0 && idx <= maxIdx) {
            vec2 offset = -startOffset + posStep * idx;
            minDist = min(minDist, getRectSDF(p - offset, size, roundness, offsetPath));
        }
    }
    return minDist;
}

float getSingleStripSDF(vec2 p, float cullMargin) {
    vec2 baseSize = vec2(Base_Scale_X, Base_Scale_Y);
    float baseDist = getRectSDF(p, baseSize, 0.0, Base_Offset_Paths);
    if (baseDist > cullMargin) {
        return baseDist;
    }

    vec2 aeMainPos = vec2(Main_Position.x, -Main_Position.y);
    float mainDist = getRepeatedSDF(p, vec2(Main_Scale_X, Main_Scale_Y), Main_Roundness, Main_Offset_Paths, Main_Copies, aeMainPos);

    float subYOffset = (Base_Scale_Y + Main_Scale_Y) * 0.25;
    vec2 pSub = vec2(p.x, abs(p.y) - subYOffset);
    vec2 aeSubPos = vec2(Sub_Position.x, -Sub_Position.y);
    float subDist = getRepeatedSDF(pSub, vec2(Sub_Scale_X, Sub_Scale_Y), Sub_Roundness, Sub_Offset_Paths, Sub_Copies, aeSubPos);

    return max(baseDist, -min(mainDist, subDist));
}

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);
    if (Base_Copies <= 0.0) {
        gl_FragColor = texel;
        return;
    }

    vec2 p = (vUv - 0.5) * resolution - vec2(Global_Position.x, -Global_Position.y);
    float cullMargin = 1.0 + (Base_Stroke > 0.5 ? Base_Stroke_Width * 0.5 : 0.0);

    float finalStripDist = 999999.0;
    float c = max(1.0, Base_Copies);
    vec2 aeBasePos = vec2(Base_Position.x, -Base_Position.y);
    vec2 startOffset = aeBasePos * (c - 1.0) * 0.5;

    for (int i = 0; i < 20; i++) {
        if (float(i) >= Base_Copies) break;
        vec2 offset = -startOffset + aeBasePos * float(i);
        finalStripDist = min(finalStripDist, getSingleStripSDF(p - offset, cullMargin));
    }

    float filmAlpha = 1.0 - smoothstep(0.0, 1.0, finalStripDist);
    vec4 finalCol = vec4(Base_Color, filmAlpha);

    if (Base_Stroke > 0.5) {
        float strokeDist = abs(finalStripDist) - Base_Stroke_Width * 0.5;
        float strokeAlpha = 1.0 - smoothstep(0.0, 1.0, strokeDist);
        finalCol.rgb = mix(finalCol.rgb, Base_Stroke_Color, strokeAlpha);
        finalCol.a = max(filmAlpha, strokeAlpha);
    }

    vec3 blendedRGB = mix(texel.rgb, finalCol.rgb, finalCol.a);
    float blendedA = texel.a + finalCol.a * (1.0 - texel.a);
    gl_FragColor = vec4(blendedRGB, blendedA);
}
