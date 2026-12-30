uniform sampler2D uImage;
uniform vec2 uScale;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(uImage, vUv * uScale); }
