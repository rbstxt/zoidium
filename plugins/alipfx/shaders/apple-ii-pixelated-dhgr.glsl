precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUv;
uniform vec2 uvScale;
uniform vec2 resolution;

uniform float Pixel_Size;

float getBayer(vec2 p) {
    vec2 v = mod(p, 4.0);
    float f = 0.0;
    if (v.y < 1.0) {
        if (v.x < 1.0) f = 0.0; else if (v.x < 2.0) f = 8.0; else if (v.x < 3.0) f = 2.0; else f = 10.0;
    } else if (v.y < 2.0) {
        if (v.x < 1.0) f = 12.0; else if (v.x < 2.0) f = 4.0; else if (v.x < 3.0) f = 14.0; else f = 6.0;
    } else if (v.y < 3.0) {
        if (v.x < 1.0) f = 3.0; else if (v.x < 2.0) f = 11.0; else if (v.x < 3.0) f = 1.0; else f = 9.0;
    } else {
        if (v.x < 1.0) f = 15.0; else if (v.x < 2.0) f = 7.0; else if (v.x < 3.0) f = 13.0; else f = 5.0;
    }
    return f * 0.0625 - 0.5;
}

vec3 quantize(vec3 color) {
    const vec3 W = vec3(0.299, 0.587, 0.114);
    vec3 closest = vec3(0.0);
    float minDist = dot(color * color, W);

    #define CHK(c) { vec3 dd = color - (c); float d = dot(dd * dd, W); if (d < minDist) { minDist = d; closest = (c); } }
    CHK(vec3(0.890, 0.180, 0.380));
    CHK(vec3(0.120, 0.150, 0.600));
    CHK(vec3(0.900, 0.350, 0.900));
    CHK(vec3(0.000, 0.450, 0.150));
    CHK(vec3(0.333, 0.333, 0.333));
    CHK(vec3(0.150, 0.660, 0.950));
    CHK(vec3(0.600, 0.750, 1.000));
    CHK(vec3(0.500, 0.300, 0.000));
    CHK(vec3(1.000, 0.400, 0.000));
    CHK(vec3(0.666, 0.666, 0.666));
    CHK(vec3(1.000, 0.600, 0.600));
    CHK(vec3(0.100, 0.900, 0.100));
    CHK(vec3(1.000, 0.900, 0.000));
    CHK(vec3(0.300, 0.900, 0.700));
    CHK(vec3(1.000, 1.000, 1.000));
    #undef CHK

    return closest;
}

void main() {
    float pixelSize = max(Pixel_Size, 1.0);
    vec2 grid = max(resolution, vec2(1.0)) / pixelSize;
    vec2 cell = floor(vUv * grid);
    vec2 pixelatedUv = cell / grid;

    vec4 texel = texture2D(tDiffuse, pixelatedUv * uvScale);
    vec3 color = (texel.rgb - 0.5) * 1.3 + 0.5 + getBayer(cell) * 0.4;
    vec3 finalColor = quantize(clamp(color, 0.0, 1.0));

    gl_FragColor = vec4(finalColor, texel.a);
}
