// Finds the zoom, turn and shift that maps most of the frame onto the other
// frame. Every point tries one combination, and the depth test keeps the best.
attribute vec4 candidate;
uniform sampler2D uBand, uCenter;
uniform vec4 uStep;
uniform float uAspect;
varying vec4 vCamera;
const vec2 GRID = vec2(18.0, 10.0);
void main() {
    vCamera = texture2D(uCenter, vec2(0.5)) + candidate * uStep;
    float difference = 0.0, count = 0.0;
    vec2 square = vec2(0.0), aspect = vec2(uAspect, 1.0);
    bool inv = vCamera.x > 0.0;
    float zoom = inv ? -vCamera.x : vCamera.x, angle = inv ? -vCamera.y : vCamera.y;
    vec2 turn = exp(zoom) * vec2(cos(angle), sin(angle));
    vec2 gxStep = vec2(turn.x, turn.y * uAspect) / GRID.x;
    vec2 gyStep = vec2(-turn.y / uAspect, turn.x) / GRID.y;
    vec2 shift = inv ? vec2(-turn.x * vCamera.z + turn.y * vCamera.w, -turn.y * vCamera.z - turn.x * vCamera.w) : vCamera.zw;
    vec2 origin = 0.5 + shift / aspect - 0.5 * (GRID.x * gxStep + GRID.y * gyStep);
    for (int y = 0; y < 10; y++) {
        float fy = float(y) + 0.5;
        vec2 row = origin + fy * gyStep;
        for (int x = 0; x < 18; x++) {
            float fx = float(x) + 0.5;
            vec2 g = vec2(fx, fy) / GRID, w = row + fx * gxStep;
            if (any(greaterThan(abs(w - 0.5), vec2(0.5)))) continue;
            vec2 p = inv ? w : g, q = inv ? g : w;
            vec2 value = vec2(texture2D(uBand, p).b, texture2D(uBand, q).a);
            difference += (value.x - value.y) * (value.x - value.y);
            square += value * value;
            count += 1.0;
        }
    }
    // Compare with how much picture there is, so an empty area is no match.
    // Less overlap is less proof, and a still frame should stay still.
    float cost = 1.0, share = count / (GRID.x * GRID.y);
    if (share > 0.25) cost = min(1.0, difference / (square.x + square.y + 0.00002 * count)) + 0.1 * (1.0 - share);
    gl_Position = vec4(0.0, 0.0, (cost + 0.01 * dot(vCamera, vCamera)) * 1.6 - 0.95, 1.0);
    gl_PointSize = 1.0;
}
