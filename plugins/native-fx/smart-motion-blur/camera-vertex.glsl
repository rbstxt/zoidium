// Finds the zoom, turn and shift that maps most of the frame onto the other
// frame. Every point tries one combination, and the depth test keeps the best.
attribute vec4 candidate;
uniform sampler2D uBand, uCenter;
uniform vec4 uStep;
uniform float uAspect;
varying vec4 vCamera;
const vec2 GRID = vec2(18.0, 10.0);
vec2 turned(vec2 c, float zoom, float angle) {
    vec2 turn = exp(zoom) * vec2(cos(angle), sin(angle));
    return vec2(turn.x * c.x - turn.y * c.y, turn.y * c.x + turn.x * c.y);
}
void main() {
    vCamera = texture2D(uCenter, vec2(0.5)) + candidate * uStep;
    float difference = 0.0, count = 0.0;
    vec2 square = vec2(0.0), aspect = vec2(uAspect, 1.0);
    for (int y = 0; y < 10; y++)
        for (int x = 0; x < 18; x++) {
            // Spread the points over the frame that shows less of the scene.
            vec2 p = (vec2(x, y) + 0.5) / GRID, q = p, c = (p - 0.5) * aspect;
            if (vCamera.x > 0.0) p = 0.5 + turned(c - vCamera.zw, -vCamera.x, -vCamera.y) / aspect;
            else q = 0.5 + (turned(c, vCamera.x, vCamera.y) + vCamera.zw) / aspect;
            if (any(greaterThan(abs(vec4(p, q) - 0.5), vec4(0.5)))) continue;
            vec2 value = vec2(texture2D(uBand, p).b, texture2D(uBand, q).a);
            difference += (value.x - value.y) * (value.x - value.y);
            square += value * value;
            count += 1.0;
        }
    // Compare with how much picture there is, so an empty area is no match.
    // Less overlap is less proof, and a still frame should stay still.
    float cost = 1.0, share = count / (GRID.x * GRID.y);
    if (share > 0.25) cost = min(1.0, difference / (square.x + square.y + 0.00002 * count)) + 0.1 * (1.0 - share);
    gl_Position = vec4(0.0, 0.0, (cost + 0.01 * dot(vCamera, vCamera)) * 1.6 - 0.95, 1.0);
    gl_PointSize = 1.0;
}
