// One Lucas-Kanade step with a wide soft window.
uniform sampler2D uBand, uFlow, uOther;
uniform vec2 uTexel, uCoarse, uChoose;
uniform int uStarts;
varying vec2 vUv;
varying vec3 vCamera;
uniform vec4 uCell;
vec4 bandAt(vec2 p) { return texture2D(uBand, p * uCell.xy + uCell.zw); }
bool outside(vec2 p) { return any(greaterThan(abs(p - 0.5), vec2(0.5))); }
bool skipped(int x, int y) { return mod(float(x + y), 2.0) > 0.5; }
vec2 follow(vec2 motion) {
    vec3 a = vec3(0.0);
    vec2 b = vec2(0.0);
    for (int y = -4; y <= 4; y++)
        for (int x = -4; x <= 4; x++) {
            if (skipped(x, y)) continue;
            vec2 o = vec2(x, y);
            if (dot(o, o) > 16.5) continue;
            vec2 p = vUv + o * uTexel, q = p + motion;
            if (outside(p) || outside(q)) continue;
            vec3 here = bandAt(p).rgb;
            float r = bandAt(q).a - here.b, w = exp(-0.13 * dot(o, o));
            a += w * vec3(here.r * here.r, here.r * here.g, here.g * here.g);
            b += w * r * here.rg;
        }
    a.xz += 0.00002 + 0.01 * (a.x + a.z);
    vec2 delta = vec2(a.z * b.x - a.y * b.y, a.x * b.y - a.y * b.x) / (a.x * a.z - a.y * a.y);
    return motion - clamp(delta, -2.0, 2.0) * uTexel;
}
void main() {
    vec4 motion = vec4(0.0);
    // Exact 5x5 Gaussian via 9 bilinear taps.
    for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
            float wx = x == 0 ? 1.0 : 1.1466802, wy = y == 0 ? 1.0 : 1.1466802;
            motion += (wx * wy) * texture2D(uFlow, vUv + vec2(float(x), float(y)) * 1.3208213 * uCoarse);
        }
    motion /= 10.846223;
    if (uStarts == 1) motion.ba = vCamera.rg;
    if (uChoose.x > 0.0) {
        vec2 first = texture2D(uOther, vUv).ba;
        vec2 mPx = motion.rg / uTexel, fPx = first / uTexel;
        if (dot(mPx, mPx) > 0.0025 || dot(fPx, fPx) > 0.0025) {
            vec3 miss = vec3(0.0);
            float size = 0.0;
            for (int y = -4; y <= 4; y++)
                for (int x = -4; x <= 4; x++) {
                    if (skipped(x, y)) continue;
                    vec2 o = vec2(x, y);
                    if (dot(o, o) > 16.5) continue;
                    vec2 p = vUv + o * uTexel;
                    if (outside(p)) continue;
                    float here = bandAt(p).b, w = exp(-0.13 * dot(o, o));
                    vec3 there = vec3(bandAt(p + motion.rg).a, bandAt(p + first).a, bandAt(p).a) - here;
                    size += w * here * here;
                    miss += w * mix(there * there, vec3(here * here), vec3(outside(p + motion.rg), outside(p + first), 0.0));
                }
            miss += 0.00002;
            float sure = vCamera.b;
            if (miss.y < miss.x * mix(uChoose.x, 1.5, sure) || miss.x > size + 0.0001) { miss.x = miss.y; motion.rg = first; }
            if (miss.z < miss.x * uChoose.y * (1.0 - sure)) motion.rg = vec2(0.0);
        }
    }
    vec2 rest = follow(motion.rg), apart = (motion.ba - motion.rg) / uTexel;
    gl_FragColor = vec4(rest, uStarts == 0 ? vec2(0.0) : dot(apart, apart) < 0.0001 ? rest : follow(motion.ba));
}
