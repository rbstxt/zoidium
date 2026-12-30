// The brightness of both frames, half as large as the picture it reads.
uniform sampler2D uCurrent, uOther;
uniform vec2 uTexel;
uniform float uFrames;
varying vec2 vUv;
// Transparent and black must differ, so alpha counts too.
const vec4 LIGHT = vec4(0.3, 0.59, 0.11, 0.5);
vec2 at(vec2 o) {
    vec2 p = vUv + 0.25 * o * uTexel;
    if (uFrames < 0.5) return texture2D(uCurrent, p).rg;
    return vec2(dot(texture2D(uCurrent, p), LIGHT), dot(texture2D(uOther, p), LIGHT));
}
void main() {
    gl_FragColor = vec4(0.25 * (at(vec2(1.0, 1.0)) + at(vec2(-1.0, -1.0)) + at(vec2(1.0, -1.0)) + at(vec2(-1.0, 1.0))), 0.0, 1.0);
}
