precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 uvScale;
uniform vec2 resolution;

varying vec2 vUv;

uniform float Pixel_Size;
uniform float Dither;
uniform float Chroma_Shift;

float bayer2(vec2 a) {
    a = floor(a);
    return fract(a.x * 0.5 + a.y * a.y * 0.75);
}

float bayer4(vec2 a) {
    return bayer2(a * 0.5) * 0.25 + bayer2(a);
}

vec3 tms9918(vec3 c) {
    vec3 best = vec3(0.0);
    float bd = dot(c, c);

    #define CHK(p) { vec3 dd = c - (p); float d = dot(dd, dd); if (d < bd) { bd = d; best = (p); } }
    CHK(vec3(0.239, 0.722, 0.353));
    CHK(vec3(0.490, 0.878, 0.541));
    CHK(vec3(0.329, 0.329, 0.949));
    CHK(vec3(0.522, 0.522, 0.988));
    CHK(vec3(0.831, 0.329, 0.298));
    CHK(vec3(0.329, 0.988, 0.988));
    CHK(vec3(0.988, 0.329, 0.329));
    CHK(vec3(0.988, 0.522, 0.522));
    CHK(vec3(0.831, 0.722, 0.298));
    CHK(vec3(0.831, 0.831, 0.490));
    CHK(vec3(0.169, 0.416, 0.169));
    CHK(vec3(0.769, 0.329, 0.769));
    CHK(vec3(0.800, 0.800, 0.800));
    CHK(vec3(1.000, 1.000, 1.000));
    #undef CHK

    return best;
}

void main() {
    float pSize = max(Pixel_Size, 1.0);
    vec2 safeRes = max(resolution, vec2(1.0));
    vec2 grid = safeRes / pSize;
    vec2 pc = floor(vUv * grid);
    vec2 uv = ((pc + 0.5) / grid) * uvScale;

    vec3 col;
    if (Chroma_Shift == 0.0) {
        col = texture2D(tDiffuse, uv).rgb;
    } else {
        vec2 off = vec2((Chroma_Shift * pSize / safeRes.x) * uvScale.x, 0.0);
        col.r = texture2D(tDiffuse, uv + off).r;
        col.g = texture2D(tDiffuse, uv).g;
        col.b = texture2D(tDiffuse, uv - off).b;
    }

    if (Dither != 0.0) {
        col += (bayer4(pc) - 0.5) * Dither;
    }

    gl_FragColor = vec4(tms9918(col), 1.0);
}
