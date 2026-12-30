// Collects the votes around a tile for a similar motion. 1: the faster surface
// is in front, 0: it is behind. Without votes the faster one is in front.
uniform sampler2D uVote, uNear;
uniform vec2 uSize, uTiles;
varying vec2 vUv;
void main() {
    vec2 near = texture2D(uNear, vUv).rg, sum = vec2(0.0);
    for (int y = -4; y <= 4; y++)
        for (int x = -4; x <= 4; x++) {
            vec2 o = vec2(x, y), p = vUv + o / uTiles, d = (texture2D(uNear, p).rg - near) * uSize;
            float alike = dot(d, d) / (4.0 + 0.1 * dot(near * uSize, near * uSize));
            sum += texture2D(uVote, p).rg * exp(-alike - 0.08 * dot(o, o));
        }
    gl_FragColor = vec4(near, smoothstep(-0.8, -0.4, (sum.x + 0.002) / (sum.y + 0.01)), texture2D(uNear, vUv).b);
}
