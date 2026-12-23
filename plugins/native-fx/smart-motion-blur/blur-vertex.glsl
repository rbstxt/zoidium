uniform sampler2D uBefore, uAfter, uFitBefore, uFitAfter;
varying vec2 vUv, vKeep;
// Motion that leaves the frame has nothing to match.
vec2 matchAt(sampler2D field, vec2 p) {
    vec2 match = texture2D(field, p).ba;
    return match.y > 0.0 ? match : vec2(0.0);
}
void main() {
    vUv = uv;
    // After a cut neither the whole picture nor its parts match the other frame.
    // Fast motion leaves parts without a match, but the whole still fits.
    vec4 match = vec4(0.0);
    for (int y = 0; y < 8; y++)
        for (int x = 0; x < 8; x++) {
            vec2 p = (vec2(x, y) + 0.5) / 8.0;
            match += vec4(matchAt(uBefore, p), matchAt(uAfter, p));
        }
    vec2 parts = match.xz / max(match.yw, 0.0001);
    vec2 whole = vec2(texture2D(uFitBefore, vec2(0.5)).r, texture2D(uFitAfter, vec2(0.5)).r);
    vKeep = 1.0 - smoothstep(0.1, 0.13, whole) * smoothstep(0.4, 0.55, parts);
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
