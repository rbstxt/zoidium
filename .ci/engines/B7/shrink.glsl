uniform sampler2D uImage;
uniform vec2 uScale, uTexel;
varying vec2 vUv;
void main() {
    vec4 sum = vec4(0.0);
    for (int y = 0; y < 4; y++)
        for (int x = 0; x < 4; x++) sum += texture2D(uImage, (vUv + (vec2(x, y) * 0.25 - 0.375) * uTexel) * uScale);
    gl_FragColor = sum / 16.0;
}
