uniform sampler2D uImage;
uniform vec2 uScale, uTexel;
varying vec2 vUv;
void main() {
    vec2 o = 0.25 * uTexel;
    gl_FragColor = 0.25 * (texture2D(uImage, (vUv + o) * uScale) + texture2D(uImage, (vUv - o) * uScale) +
        texture2D(uImage, (vUv + vec2(o.x, -o.y)) * uScale) + texture2D(uImage, (vUv + vec2(-o.x, o.y)) * uScale));
}
