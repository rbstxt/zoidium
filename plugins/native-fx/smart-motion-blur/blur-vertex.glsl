uniform sampler2D uBefore, uAfter;
varying vec2 vUv, vKeep;
void main() {
    vUv = uv;
    // After a cut most of the frame has no match. Its motion is noise.
    vec2 match = vec2(0.0);
    for (int y = 0; y < 8; y++)
        for (int x = 0; x < 8; x++) {
            vec2 p = (vec2(x, y) + 0.5) / 8.0;
            match += vec2(texture2D(uBefore, p).b, texture2D(uAfter, p).b);
        }
    vKeep = step(0.5, match / 64.0);
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
