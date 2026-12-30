// One Lucas-Kanade step with a wide soft window. It follows whole letters and
// pictures reliably, but blurs the motion over their edges. Red and green
// follow the motion from rest, blue and alpha from the motion of the camera.
uniform sampler2D uBand, uFlow, uOther, uCamera;
uniform vec2 uTexel, uCoarse, uChoose;
uniform int uStarts;
varying vec2 vUv;
bool outside(vec2 p) { return any(greaterThan(abs(p - 0.5), vec2(0.5))); }
// Every other point of a 9 x 9 window is enough.
bool skipped(int x, int y) { return mod(float(x + y), 2.0) > 0.5; }
vec2 follow(vec2 motion) {
    vec3 a = vec3(0.0);
    vec2 b = vec2(0.0);
    for (int y = -4; y <= 4; y++)
        for (int x = -4; x <= 4; x++) {
            if (skipped(x, y)) continue;
            vec2 o = vec2(x, y), p = vUv + o * uTexel, q = p + motion;
            if (outside(p) || outside(q)) continue;
            vec3 here = texture2D(uBand, p).rgb;
            float r = texture2D(uBand, q).a - here.b, w = exp(-0.13 * dot(o, o));
            a += w * vec3(here.r * here.r, here.r * here.g, here.g * here.g);
            b += w * r * here.rg;
        }
    a.xz += 0.00002 + 0.01 * (a.x + a.z);
    vec2 delta = vec2(a.z * b.x - a.y * b.y, a.x * b.y - a.y * b.x) / (a.x * a.z - a.y * a.y);
    return motion - clamp(delta, -2.0, 2.0) * uTexel;
}
void main() {
    vec4 motion = vec4(0.0);
    float total = 0.0;
    for (int y = -2; y <= 2; y++)
        for (int x = -2; x <= 2; x++) {
            vec2 o = vec2(x, y);
            float w = exp(-0.25 * dot(o, o));
            motion += w * texture2D(uFlow, vUv + o * uCoarse);
            total += w;
        }
    motion /= total;
    if (uStarts == 1) motion.ba = texture2D(uOther, vUv).rg;
    if (uChoose.x > 0.0) {
        // Does the motion of the other start, or none, fit this place better?
        vec2 first = texture2D(uOther, vUv).ba;
        vec3 miss = vec3(0.0);
        float size = 0.0;
        for (int y = -4; y <= 4; y++)
            for (int x = -4; x <= 4; x++) {
                if (skipped(x, y)) continue;
                vec2 o = vec2(x, y), p = vUv + o * uTexel;
                if (outside(p)) continue;
                float here = texture2D(uBand, p).b, w = exp(-0.13 * dot(o, o));
                vec3 there = vec3(texture2D(uBand, p + motion.rg).a, texture2D(uBand, p + first).a, texture2D(uBand, p).a) - here;
                size += w * here * here;
                miss += w * mix(there * there, vec3(here * here), vec3(outside(p + motion.rg), outside(p + first), 0.0));
            }
        miss += 0.00002;
        // A camera motion that explains nearly the whole picture needs less proof.
        float sure = texture2D(uCamera, vUv).b;
        if (miss.y < miss.x * mix(uChoose.x, 1.5, sure) || miss.x > size + 0.0001) { miss.x = miss.y; motion.rg = first; }
        if (miss.z < miss.x * uChoose.y * (1.0 - sure)) motion.rg = vec2(0.0);
    }
    gl_FragColor = vec4(follow(motion.rg), uStarts > 0 ? follow(motion.ba) : vec2(0.0));
}
