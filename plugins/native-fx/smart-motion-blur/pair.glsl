uniform sampler2D uCurrent, uOther;
uniform vec2 uScale, uTexel;
varying vec2 vUv;
// Premultiplied luma and alpha, so hidden colors cannot create motion.
vec2 feature(sampler2D image) {
    vec4 sum = vec4(0.0);
    for (int y = 0; y < 2; y++)
        for (int x = 0; x < 2; x++)
            sum += texture2D(image, (vUv + (vec2(x, y) * 0.5 - 0.25) * uTexel) * uScale);
    return vec2(dot(sum.rgb, vec3(0.3, 0.59, 0.11)), sum.a) * 0.25;
}
void main() { gl_FragColor = vec4(feature(uCurrent), feature(uOther)); }
