// The largest motion around a tile whose trail can cross it.
uniform sampler2D uTile;
uniform vec2 uSize, uTiles;
uniform float uReach;
varying vec2 vUv;
void main() {
    vec2 best = vec2(0.0), size = uSize / uTiles;
    float most = 0.0, spread = 0.0;
    for (int y = -2; y <= 2; y++)
        for (int x = -2; x <= 2; x++) {
            vec2 o = vec2(x, y);
            vec3 tile = texture2D(uTile, vUv + o / uTiles).rgb;
            vec2 pixels = tile.rg * uSize, trail = pixels * uReach, there = o * size;
            float far = dot(pixels, pixels);
            vec2 miss = abs(there - trail * clamp(dot(there, trail) / max(dot(trail, trail), 0.0001), -1.0, 1.0));
            if (far > most && max(miss.x, miss.y) <= size.x) { most = far; best = tile.rg; }
        }
    for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
            vec3 tile = texture2D(uTile, vUv + vec2(x, y) / uTiles).rgb;
            spread = max(spread, tile.b + length((tile.rg - best) * uSize));
        }
    gl_FragColor = vec4(best, spread, 1.0);
}
