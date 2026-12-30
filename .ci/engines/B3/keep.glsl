// After a cut nothing leads to the other frame, so nothing moves.
uniform sampler2D uTile;
uniform vec2 uCut;
void main() {
    float bad = 0.0;
    for (int i = 0; i < 256; i++) bad += texture2D(uTile, (vec2(mod(float(i), 16.0), floor(float(i) / 16.0)) + 0.5) / 16.0).a / 256.0;
    gl_FragColor = vec4(1.0 - smoothstep(uCut.x, uCut.y, bad), bad, 0.0, 1.0);
}
