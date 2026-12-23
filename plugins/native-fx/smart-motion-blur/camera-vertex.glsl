// Finds the zoom, turn and shift that maps most of the frame onto the other
// frame. Every point tries one combination, and the depth test keeps the best.
// A second search looks for what the first one left unmatched, for example a
// logo that moves in front of a far background. The last round only reports how
// much of the picture neither of them explains.
attribute vec4 candidate;
uniform sampler2D uPair, uCenter, uFirst;
uniform vec4 uStep;
uniform float uAspect;
uniform int uRound;
varying vec4 vCamera;
const vec2 GRID = vec2(18.0, 10.0);
vec2 turned(vec2 c, float zoom, float angle) {
    vec2 turn = exp(zoom) * vec2(cos(angle), sin(angle));
    return vec2(turn.x * c.x - turn.y * c.y, turn.y * c.x + turn.x * c.y);
}
vec2 place(vec4 camera, vec2 p) {
    return 0.5 + (turned((p - 0.5) * vec2(uAspect, 1.0), camera.x, camera.y) + camera.zw) / vec2(uAspect, 1.0);
}
vec2 back(vec4 camera, vec2 q) {
    return 0.5 + turned((q - 0.5) * vec2(uAspect, 1.0) - camera.zw, -camera.x, -camera.y) / vec2(uAspect, 1.0);
}
void main() {
    vCamera = texture2D(uCenter, vec2(0.5)) + candidate * uStep;
    vec4 first = texture2D(uFirst, vec2(0.5));
    float difference = 0.0, count = 0.0;
    vec4 sum = vec4(0.0), square = vec4(0.0);
    for (int y = 0; y < 10; y++)
        for (int x = 0; x < 18; x++) {
            // Spread the points over the frame that shows less of the scene.
            vec2 grid = (vec2(x, y) + 0.5) / GRID;
            bool closer = vCamera.x > 0.0;
            vec2 p = closer ? back(vCamera, grid) : grid, q = closer ? grid : place(vCamera, grid);
            if (any(greaterThan(abs(vec4(p, q) - 0.5), vec4(0.5)))) continue;
            vec4 value = vec4(texture2D(uPair, p).rg, texture2D(uPair, q).ba);
            vec2 d = value.rg - value.ba, before = value.rg - texture2D(uPair, place(first, p)).ba;
            float rest = dot(d, d), left = dot(before, before), weight = 1.0;
            if (uRound == 1) weight = smoothstep(0.0005, 0.005, left);
            if (uRound == 2) rest = min(rest, left);
            difference += weight * rest;
            sum += weight * value;
            square += weight * value * value;
            count += weight;
        }
    // Compare with how much picture there is, so an empty area is no match.
    // Less overlap is less proof, and a still frame should stay still.
    float cost = 1.0, share = count / (GRID.x * GRID.y);
    if (share > (uRound == 1 ? 0.02 : 0.25)) {
        cost = min(1.0, difference / (dot(square - sum * sum / count, vec4(1.0)) + 0.001 * count)) + 0.1 * (1.0 - share);
    }
    gl_Position = vec4(0.0, 0.0, (cost + 0.01 * dot(vCamera, vCamera)) * 1.6 - 0.95, 1.0);
    if (uRound == 2) vCamera = vec4(cost);
    gl_PointSize = 1.0;
}
