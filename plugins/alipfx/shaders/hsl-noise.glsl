precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float Noise;
uniform float Hue;
uniform float Saturation;
uniform float Lightness;
uniform float Grain_Size;
uniform float Noise_Phase;

float rand(vec2 co) {
    return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
}

vec3 rgb2hsl(vec3 color) {
    float maxC = max(max(color.r, color.g), color.b);
    float minC = min(min(color.r, color.g), color.b);
    float l = (maxC + minC) * 0.5;
    float s = 0.0;
    float h = 0.0;
    float d = maxC - minC;
    if (d > 0.0) {
        s = l > 0.5 ? d / (2.0 - maxC - minC) : d / (maxC + minC);
        if (maxC == color.r) h = (color.g - color.b) / d + (color.g < color.b ? 6.0 : 0.0);
        else if (maxC == color.g) h = (color.b - color.r) / d + 2.0;
        else h = (color.r - color.g) / d + 4.0;
        h /= 6.0;
    }
    return vec3(h, s, l);
}

vec3 hsl2rgb(vec3 hsl) {
    vec3 rgb = clamp(abs(mod(hsl.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
    return hsl.z + hsl.y * (rgb - 0.5) * (1.0 - abs(2.0 * hsl.z - 1.0));
}

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);
    if (Hue == 0.0 && Saturation == 0.0 && Lightness == 0.0) {
        gl_FragColor = texel;
        return;
    }

    vec3 hsl = rgb2hsl(texel.rgb);
    vec2 baseCoord = floor(gl_FragCoord.xy / max(Grain_Size, 1.0)) + Noise_Phase;
    bool squared = (Noise == 1.0);

    if (Hue != 0.0) {
        float n_h = rand(baseCoord);
        if (squared) n_h = n_h * n_h * (3.0 - 2.0 * n_h);
        hsl.x = fract(hsl.x + Hue * (n_h - 0.5));
    }
    if (Saturation != 0.0) {
        float n_s = rand(baseCoord + vec2(12.34, 56.78));
        if (squared) n_s = n_s * n_s * (3.0 - 2.0 * n_s);
        hsl.y = clamp(hsl.y + Saturation * (n_s - 0.5), 0.0, 1.0);
    }
    if (Lightness != 0.0) {
        float n_l = rand(baseCoord + vec2(87.65, 43.21));
        if (squared) n_l = n_l * n_l * (3.0 - 2.0 * n_l);
        hsl.z = clamp(hsl.z + Lightness * (n_l - 0.5), 0.0, 1.0);
    }

    gl_FragColor = vec4(hsl2rgb(hsl), texel.a);
}
