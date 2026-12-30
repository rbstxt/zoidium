// Smooths the field inside surfaces of one color and moves it to where both
// frames match (Lucas-Kanade around the smoothed motion).
uniform sampler2D uCurrent, uOther, uFlow;
uniform vec2 uTexel;
uniform float uSmoothing, uLimit;
varying vec2 vUv;
void main() {
    vec4 here = texture2D(uCurrent, vUv);
    vec2 mean = vec2(0.0);
    float total = 0.0;
    for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
            vec2 o = vec2(x, y), p = vUv + o * uTexel;
            vec4 d = texture2D(uCurrent, p) - here;
            vec3 field = texture2D(uFlow, p).rgb;
            float w = exp(-0.4 * dot(o, o) - 120.0 * dot(d, d)) / (0.03 + field.b);
            mean += w * field.rg;
            total += w;
        }
    mean /= total;
    vec3 a = vec3(0.0);
    vec2 b = vec2(0.0), dx = vec2(uTexel.x, 0.0), dy = vec2(0.0, uTexel.y);
    float bad = 0.0, count = 0.0;
    for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
            vec2 o = vec2(x, y), p = vUv + o * uTexel;
            if (any(greaterThan(abs(p + mean - 0.5), vec2(0.5)))) { bad += 0.3; count += 1.0; continue; }
            vec4 color = texture2D(uCurrent, p), r = texture2D(uOther, p + mean) - color, d = color - here;
            vec4 gx = 0.5 * (texture2D(uCurrent, p + dx) - texture2D(uCurrent, p - dx)), gy = 0.5 * (texture2D(uCurrent, p + dy) - texture2D(uCurrent, p - dy));
            float e = dot(r, r), w = exp(-0.4 * dot(o, o)) / (1.0 + 50.0 * e);
            a += w * vec3(dot(gx, gx), dot(gx, gy), dot(gy, gy));
            b += w * vec2(dot(gx, r), dot(gy, r));
            bad += e / (e + 0.03);
            count += 1.0;
        }
    a.xz += uSmoothing;
    vec2 delta = vec2(a.z * b.x - a.y * b.y, a.x * b.y - a.y * b.x) / (a.x * a.z - a.y * a.y);
    mean -= clamp(delta, -1.0, 1.0) * uTexel;
    float speed = length(mean * vec2(uTexel.y / uTexel.x, 1.0));
    gl_FragColor = vec4(mean * min(1.0, uLimit / max(speed, 0.000001)), bad / count, 1.0);
}
