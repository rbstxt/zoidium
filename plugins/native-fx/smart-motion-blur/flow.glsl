// One flow step at one pyramid level. The field holds the displacement to the
// other frame as a fraction of the frame, in b how badly both frames match and
// in a how much picture there is to match.
uniform sampler2D uPair, uFlow, uFirst, uSecond;
uniform vec2 uTexel;
uniform float uReach, uSmoothing, uLimit;
varying vec2 vUv;
vec2 current(vec2 p) { return texture2D(uPair, p).rg; }
vec2 other(vec2 p) { return texture2D(uPair, p).ba; }
bool outside(vec2 p) { return any(greaterThan(abs(p - 0.5), vec2(0.5))); }
vec2 cameraMotion(vec4 camera) {
    float aspect = uTexel.y / uTexel.x;
    vec2 c = (vUv - 0.5) * vec2(aspect, 1.0), turn = exp(camera.x) * vec2(cos(camera.y), sin(camera.y));
    return (vec2(turn.x * c.x - turn.y * c.y, turn.y * c.x + turn.x * c.y) + camera.zw - c) / vec2(aspect, 1.0);
}
float cost(vec2 motion) {
    // Where the other frame has no picture, only a good match beats the motion
    // of the surroundings.
    if (outside(vUv + motion)) return 0.1;
    float sum = 0.0;
    for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
            vec2 p = vUv + vec2(x, y) * uTexel, d = current(p) - other(p + motion);
            sum += dot(d, d);
        }
    return sum;
}
void main() {
    // Start from the smoothed field, so flat areas follow their surroundings.
    // Motion that matches badly counts less.
    vec2 best = vec2(0.0);
    float total = 0.0;
    for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
            vec2 o = vec2(x, y);
            vec4 field = texture2D(uFlow, vUv + o * uSmoothing * uTexel);
            float w = exp(-0.5 * dot(o, o)) / (0.1 + field.b);
            best += field.rg * w;
            total += w;
        }
    best /= total;
    // Take over the motion of a neighbor that matches better.
    float bestCost = cost(best) * 0.95;
    for (int i = 0; i < 4; i++) {
        vec2 o = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(-1.0, 0.0) : i == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
        vec2 motion = texture2D(uFlow, vUv + o * uReach * uTexel).rg;
        float c = cost(motion);
        if (c < bestCost) { bestCost = c; best = motion; }
    }
    // Or that of the whole picture, which also decides where nothing shows motion.
    vec2 first = cameraMotion(texture2D(uFirst, vec2(0.5))), second = cameraMotion(texture2D(uSecond, vec2(0.5)));
    float firstCost = cost(first), secondCost = cost(second);
    if (firstCost < bestCost + 0.0005) { bestCost = firstCost; best = first; }
    if (bestCost > 0.015 && secondCost < 0.7 * bestCost) { bestCost = secondCost; best = second; }
    // Lucas-Kanade step. Pixels that do not match weigh less.
    vec3 a = vec3(0.0);
    vec2 b = vec2(0.0), dx = vec2(uTexel.x, 0.0), dy = vec2(0.0, uTexel.y);
    for (int y = -2; y <= 2; y++)
        for (int x = -2; x <= 2; x++) {
            vec2 o = vec2(x, y), p = vUv + o * 1.5 * uTexel;
            if (outside(p + best)) continue;
            vec2 gx = 0.5 * (current(p + dx) - current(p - dx)), gy = 0.5 * (current(p + dy) - current(p - dy));
            vec2 r = other(p + best) - current(p);
            float w = exp(-0.28 * dot(o, o)) / (1.0 + 30.0 * dot(r, r));
            a += w * vec3(dot(gx, gx), dot(gx, gy), dot(gy, gy));
            b += w * vec2(dot(gx, r), dot(gy, r));
        }
    a.xz += 0.00002 + 0.01 * (a.x + a.z);
    vec2 delta = vec2(a.z * b.x - a.y * b.y, a.x * b.y - a.y * b.x) / (a.x * a.z - a.y * a.y);
    best -= clamp(delta, -1.5, 1.5) * uTexel;
    vec2 mean = vec2(0.0), square = vec2(0.0);
    for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
            vec2 value = current(vUv + 2.0 * vec2(x, y) * uTexel);
            mean += value / 9.0;
            square += value * value;
        }
    vec2 spread = square - 9.0 * mean * mean;
    // The limit is a fraction of the frame height.
    float speed = length(best * vec2(uTexel.y / uTexel.x, 1.0));
    gl_FragColor = vec4(best * min(1.0, uLimit / max(speed, 0.000001)), bestCost, outside(vUv + best) ? 0.0 : spread.x + spread.y);
}
