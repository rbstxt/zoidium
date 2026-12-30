// The structure of both frames without slow changes of light: the picture minus
// a blurred one. Red and green hold the slope, blue and alpha the two frames.
uniform sampler2D uPair, uCoarse;
uniform vec2 uTexel;
varying vec2 vUv;
vec2 at(vec2 o) { vec2 p = vUv + o * uTexel; return texture2D(uPair, p).rg - texture2D(uCoarse, p).rg; }
void main() {
    gl_FragColor = vec4(0.5 * (at(vec2(1.0, 0.0)).r - at(vec2(-1.0, 0.0)).r), 0.5 * (at(vec2(0.0, 1.0)).r - at(vec2(0.0, -1.0)).r), at(vec2(0.0)));
}
