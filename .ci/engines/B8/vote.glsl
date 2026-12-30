// Which surface is in front where two motions meet? Both can lead to the same
// place in the other frame. The one whose picture is there covers the other.
// Red counts for the faster surface, green counts the votes.
uniform sampler2D uCurrent, uOther, uField, uNear;
uniform vec2 uSize, uScale, uTiles;
uniform float uFrames;
varying vec2 vUv;
bool inside(vec2 p) { return all(lessThan(abs(p - 0.5), vec2(0.5))); }
void main() {
    vec2 near = texture2D(uNear, vUv).rg, sum = vec2(0.0);
    for (int y = 0; y < 8; y++)
        for (int x = 0; x < 8; x++) {
            vec2 p = vUv + ((vec2(x, y) + 0.5) / 8.0 - 0.5) / uTiles, own = texture2D(uField, p).rg;
            if (length((own - near) * uSize) < 1.0) continue;
            vec2 q = p + own * uFrames, z = q - near * uFrames;
            if (!inside(q) || !inside(z) || length((texture2D(uField, z).rg - near) * uSize) > 1.0) continue;
            vec4 there = texture2D(uOther, q * uScale), a = texture2D(uCurrent, p * uScale) - there, b = texture2D(uCurrent, z * uScale) - there;
            float own2 = dot(a, a), near2 = dot(b, b);
            sum += vec2((own2 - near2) / (own2 + near2 + 0.002), 1.0) * smoothstep(0.0, 0.02, abs(own2 - near2));
        }
    gl_FragColor = vec4(sum / 64.0, 0.0, 1.0);
}
