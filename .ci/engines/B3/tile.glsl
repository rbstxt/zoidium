// The largest motion in a tile, and in b how much the others differ from
// it. Alpha is how badly the tile matches.
uniform sampler2D uField;
uniform vec2 uSize, uTiles;
varying vec2 vUv;
vec3 at(int i) { return texture2D(uField, vUv + (vec2(mod(float(i), 8.0) + 0.5, floor(float(i) / 8.0) + 0.5) / 8.0 - 0.5) / uTiles).rgb; }
void main() {
    vec2 best = vec2(0.0);
    float most = 0.0, spread = 0.0, bad = 0.0;
    for (int i = 0; i < 64; i++) {
        vec3 motion = at(i);
        float far = length(motion.rg * uSize);
        bad += motion.b / 64.0;
        if (far > most) { most = far; best = motion.rg; }
    }
    for (int i = 0; i < 64; i++) spread = max(spread, length((at(i).rg - best) * uSize));
    gl_FragColor = vec4(best, spread, bad);
}
