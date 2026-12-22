precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform vec2 uvScale;
varying vec2 vUvScaled;

uniform float Edge_Thickness;
uniform float Light_Angle;
uniform vec3  Light_Color;
uniform float Light_Intensity;

const vec3 SHADOW_COLOR = vec3(0.0);
const int SAMPLES = 12;

float alphaAt(vec2 uv) {
    return texture2D(tDiffuse, uv).a;
}

void main() {
    vec2 uv = vUvScaled;
    vec4 texel = texture2D(tDiffuse, uv);

    float thicknessPx = max(0.0, Edge_Thickness);
    float intensity = max(0.0, Light_Intensity);
    if (thicknessPx <= 0.0001 || intensity <= 0.0 || texel.a <= 0.0001) {
        gl_FragColor = texel;
        return;
    }

    vec2 px = uvScale / max(resolution, vec2(1.0));
    float rad = radians(Light_Angle + 195.0);
    vec2 lightDir = vec2(cos(rad), sin(rad));

    bool fullyOpaqueLocal = texel.a > 0.999 &&
        alphaAt(uv + vec2(px.x, 0.0)) > 0.999 &&
        alphaAt(uv - vec2(px.x, 0.0)) > 0.999 &&
        alphaAt(uv + vec2(0.0, px.y)) > 0.999 &&
        alphaAt(uv - vec2(0.0, px.y)) > 0.999;

    float bevel;
    float mask;

    if (fullyOpaqueLocal) {
        float dL = uv.x;
        float dR = uvScale.x - uv.x;
        float dB = uv.y;
        float dT = uvScale.y - uv.y;
        float dMin = min(min(dL, dR), min(dB, dT));
        float distPx = dMin / max(px.x, px.y);

        mask = 1.0 - clamp(distPx / thicknessPx, 0.0, 1.0);
        if (mask <= 0.0) {
            gl_FragColor = texel;
            return;
        }

        vec2 n = (dMin == dL) ? vec2(-1.0, 0.0)
               : (dMin == dR) ? vec2( 1.0, 0.0)
               : (dMin == dB) ? vec2( 0.0, -1.0)
               :                vec2( 0.0,  1.0);
        bevel = dot(n, lightDir) * mask;
    } else {
        vec2 stepVec = lightDir * ((thicknessPx / float(SAMPLES)) * px);
        float accum = 0.0;
        const float INV_WSUM = 1.0 / 5.5;
        for (int i = 1; i <= SAMPLES; i++) {
            float fi = float(i);
            float w = 1.0 - fi / float(SAMPLES);
            vec2 off = stepVec * fi;
            accum += (alphaAt(uv + off) - alphaAt(uv - off)) * w;
        }
        bevel = accum * INV_WSUM;
        mask = clamp(abs(bevel) * 2.0, 0.0, 1.0) * smoothstep(0.0, 0.01, texel.a);
    }

    float hi = max(bevel, 0.0) * intensity;
    float sh = max(-bevel, 0.0) * intensity;

    vec3 col = mix(texel.rgb, Light_Color, clamp(mask * hi, 0.0, 1.0));
    col = mix(col, SHADOW_COLOR, clamp(mask * sh, 0.0, 1.0));

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), texel.a);
}
