// The structure of both frames without slow changes of light: the picture minus
// a blurred one. Red and green hold the slope, blue and alpha the two frames.
uniform sampler2D uPair, uOther, uCoarse;
uniform vec2 uTexel;
uniform float uFrames;
varying vec2 vUv;
const vec4 LIGHT = vec4(0.3, 0.59, 0.11, 0.5);
float curAt(vec2 p) {
    return (uFrames > 0.5 ? dot(texture2D(uPair, p), LIGHT) : texture2D(uPair, p).r) - texture2D(uCoarse, p).r;
}
void main() {
    vec2 c = (uFrames > 0.5
        ? vec2(dot(texture2D(uPair, vUv), LIGHT), dot(texture2D(uOther, vUv), LIGHT))
        : texture2D(uPair, vUv).rg) - texture2D(uCoarse, vUv).rg;
    vec2 dx = vec2(uTexel.x, 0.0), dy = vec2(0.0, uTexel.y);
    gl_FragColor = vec4(0.5 * (curAt(vUv + dx) - curAt(vUv - dx)), 0.5 * (curAt(vUv + dy) - curAt(vUv - dy)), c);
}
