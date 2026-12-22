precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float Chemistry;
uniform float Effect_Strength;
uniform float Exposure;
uniform float Chemical_Contrast;
uniform float Dye_Density;
uniform float Paper_Aging;
uniform float Water_Stains_Fibers;
uniform float Pulp_Clumping;

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    const vec2 K = vec2(127.1, 311.7);
    vec4 d = vec4(
        dot(i, K),
        dot(i + vec2(1.0, 0.0), K),
        dot(i + vec2(0.0, 1.0), K),
        dot(i + vec2(1.0, 1.0), K)
    );
    vec4 h = fract(sin(d) * 43758.5453123);
    return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y);
}

float fbm(vec2 p) {
    float c = cos(0.5);
    float s = sin(0.5);
    mat2 rot = mat2(c, s, -s, c);
    float v = 0.5 * noise(p);
    p = rot * p * 2.0 + 100.0;
    v += 0.25 * noise(p);
    p = rot * p * 2.0 + 100.0;
    v += 0.125 * noise(p);
    p = rot * p * 2.0 + 100.0;
    v += 0.0625 * noise(p);
    return v;
}

float getFibers(vec2 uv) {
    float n1 = noise(uv * 380.0);
    float n2 = noise(uv * vec2(8.0, 480.0) + 42.1);
    return smoothstep(0.78, 0.96, n1 * n2);
}

float getWaterStains(vec2 uv) {
    float n = fbm(uv * 15.0);
    float stains = fbm(uv * 35.0 + n * 2.0);
    return (stains - 0.5) * 0.35;
}

vec3 applyChemistry(float luma, int mode) {
    vec3 shadowColor;
    vec3 midColor;
    vec3 highlightColor;

    if (mode == 0) {
        shadowColor    = vec3(0.02, 0.07, 0.24);
        midColor       = vec3(0.12, 0.36, 0.70);
        highlightColor = vec3(0.93, 0.96, 0.99);
    } else if (mode == 1) {
        shadowColor    = vec3(0.00, 0.10, 0.50);
        midColor       = vec3(0.04, 0.50, 0.98);
        highlightColor = vec3(1.00, 1.00, 1.00);
    } else if (mode == 2) {
        shadowColor    = vec3(0.005, 0.015, 0.12);
        midColor       = vec3(0.03, 0.15, 0.40);
        highlightColor = vec3(0.85, 0.90, 0.95);
    } else {
        shadowColor    = vec3(0.01, 0.10, 0.20);
        midColor       = vec3(0.15, 0.42, 0.50);
        highlightColor = vec3(0.95, 0.88, 0.76);
    }

    if (luma < 0.5) {
        return mix(shadowColor, midColor, luma * 2.0);
    }
    return mix(midColor, highlightColor, (luma - 0.5) * 2.0);
}

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);
    if (Effect_Strength <= 0.0) {
        gl_FragColor = texel;
        return;
    }

    float expFactor = Exposure < 0.5 ? (Exposure * 2.0) : (1.0 + (Exposure - 0.5) * 5.0);
    float luma = dot(texel.rgb * expFactor, vec3(0.299, 0.587, 0.114));
    luma = clamp((luma - 0.5) * (Chemical_Contrast * 2.0) + 0.5, 0.0, 1.0);

    int chemMode = int(floor(Chemistry + 0.5));
    vec3 cyanotypeColor = applyChemistry(luma, chemMode);

    float cyanLuma = dot(cyanotypeColor, vec3(0.299, 0.587, 0.114));
    cyanotypeColor = mix(vec3(cyanLuma), cyanotypeColor, Dye_Density * 2.0);

    if (Paper_Aging != 0.0) {
        float highlightMask = smoothstep(0.25, 1.0, luma);
        cyanotypeColor = mix(cyanotypeColor, cyanotypeColor * vec3(0.97, 0.92, 0.81), Paper_Aging * highlightMask);
    }

    if (Pulp_Clumping != 0.0) {
        cyanotypeColor += (fbm(vUvScaled * 120.0) - 0.5) * (0.15 * Pulp_Clumping);
    }

    if (Water_Stains_Fibers != 0.0) {
        float organicFibers = getFibers(vUvScaled);
        float waterStains = getWaterStains(vUvScaled);
        cyanotypeColor += (organicFibers * 0.30 + waterStains) * Water_Stains_Fibers;
    }
    cyanotypeColor = clamp(cyanotypeColor, 0.0, 1.0);

    gl_FragColor = vec4(mix(texel.rgb, cyanotypeColor, Effect_Strength), texel.a);
}
