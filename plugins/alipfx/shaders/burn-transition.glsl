precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;
varying vec2 vUv;

uniform float Progress;
uniform float Edge_Thickness;
uniform float Char_Thickness;
uniform float Noise_Scale;

float noise(in vec2 st) {
    vec2 i = floor(st);
    vec2 f = fract(st);
    float b = dot(i, vec2(12.9898, 78.233));
    vec4 h = fract(sin(b + vec4(0.0, 12.9898, 78.233, 91.2228)) * 43758.5453123);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y);
}

float fbm(in vec2 st) {
    float value = 0.5 * noise(st);
    st *= 2.0;
    value += 0.25 * noise(st);
    st *= 2.0;
    value += 0.125 * noise(st);
    st *= 2.0;
    value += 0.0625 * noise(st);
    return value;
}

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);
    float totalThickness = Edge_Thickness + Char_Thickness;

    if (Progress <= 0.0) {
        gl_FragColor = texel;
        return;
    }

    if (Progress >= 1.0 + totalThickness) {
        gl_FragColor = vec4(0.0);
        return;
    }

    float n = fbm(vUv * Noise_Scale);

    if (n < Progress) {
        gl_FragColor = vec4(0.0);
    } else if (n < Progress + Edge_Thickness) {
        float edgeFactor = (n - Progress) / max(Edge_Thickness, 1e-5);
        vec3 fireColor = mix(vec3(1.0, 0.9, 0.2), vec3(1.0, 0.1, 0.0), edgeFactor);
        gl_FragColor = vec4(fireColor * texel.a, texel.a);
    } else if (n < Progress + totalThickness) {
        float charFactor = (n - (Progress + Edge_Thickness)) / max(Char_Thickness, 1e-5);
        gl_FragColor = vec4(texel.rgb * charFactor, texel.a);
    } else {
        gl_FragColor = texel;
    }
}
