// The brightness of both frames, half as large as the picture it reads.
uniform sampler2D uCurrent, uOther;
uniform vec2 uScale, uTexel;
uniform float uFrames;
varying vec2 vUv;
// Transparent and black must differ, so alpha counts too.
vec2 at(vec2 o) {
    vec2 p = (vUv + 0.25 * o * uTexel) * uScale;
    if (uFrames < 0.5) return texture2D(uCurrent, p).rg;
    const vec4 light = vec4(0.3, 0.59, 0.11, 0.5);
    return vec2(dot(texture2D(uCurrent, p), light), dot(texture2D(uOther, p), light));
}
void main() {
    gl_FragColor = vec4(0.25 * (at(vec2(1.0, 1.0)) + at(vec2(-1.0, -1.0)) + at(vec2(1.0, -1.0)) + at(vec2(-1.0, 1.0))), 0.0, 1.0);
}
