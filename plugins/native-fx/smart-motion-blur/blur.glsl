// Averages what each pixel shows while the shutter is open. Two surfaces can
// pass a pixel: its own and the fastest one nearby.
uniform sampler2D uImage, uField, uNear, uKeep;
uniform vec2 uSize, uScale, uTiles;
uniform float uReach;
uniform int uView;
varying vec2 vUv;
vec4 colorAt(vec2 p) { return texture2D(uImage, clamp(p, 0.5 / uSize, 1.0 - 0.5 / uSize) * uScale); }
// One time sample. Two readings close the gap to the next one.
vec4 trailAt(vec2 p, vec2 gap) { return 0.5 * (colorAt(p - gap) + colorAt(p + gap)); }
vec2 motionAt(vec2 p) { return texture2D(uField, clamp(p, 0.5 / uSize, 1.0 - 0.5 / uSize)).rg; }
// Finds the point that a surface with about this motion brings here at time t.
// Returns how surely it does: a point with another motion goes elsewhere.
float find(inout vec2 motion, float t, out vec2 p) {
    p = vUv - t * motion;
    vec2 there = motionAt(p), q = vUv - t * there;
    motion = motionAt(q);
    vec2 miss = (motion - there) * uSize * t;
    float sure = exp(-dot(miss, miss));
    p = mix(p, q, sure);
    return sure;
}
void main() {
    vec2 own = motionAt(vUv);
    vec4 near = texture2D(uNear, vUv);
    float keep = texture2D(uKeep, vec2(0.5)).r, open = uReach * keep, reach = max(length(own * uSize), length(near.xy * uSize)) * open;
    if (uView == 1) {
        vec2 motion = own * keep * -4.0;
        gl_FragColor = vec4(0.5 + motion, min(1.0, length(motion) * 8.0), 1.0);
        return;
    }
    if (uView == 2) { gl_FragColor = vec4(vec3(1.0 - texture2D(uField, vUv).b), 1.0); return; }
    if (reach < 0.25) { gl_FragColor = colorAt(vUv); return; }
    vec4 sum = vec4(0.0);
    float count = clamp(ceil(reach * 0.5), 3.0, 32.0);
    float gap = open * 0.5 / count;
    if (near.a * open < 1.0) {
        // Everything around moves alike.
        for (int i = 0; i < 32; i++) {
            if (float(i) >= count) break;
            sum += trailAt(vUv + own * open * ((float(i) + 0.5) / count * 2.0 - 1.0), own * gap);
        }
        gl_FragColor = sum / count;
        return;
    }
    for (int i = 0; i < 32; i++) {
        if (float(i) >= count) break;
        float t = ((float(i) + 0.5) / count * 2.0 - 1.0) * open;
        // Each sample asks another nearby tile, so tile borders do not show.
        near = texture2D(uNear, vUv + (fract(float(i) * vec2(0.7549, 0.5698) + 0.5) - 0.5) / uTiles);
        vec2 p, q, a = own, b = near.xy, apart = (b - a) * uSize * t;
        if (dot(apart, apart) < 0.1) {
            // Usually there is only one surface.
            p = vUv - t * own;
            vec2 miss = (motionAt(p) - own) * uSize * t;
            if (dot(miss, miss) < 0.1) { sum += trailAt(p, a * gap); continue; }
        }
        float sureA = find(a, t, p), sureB = find(b, t, q);
        // Which of the two covers the other?
        float faster = clamp(length(b * uSize) - length(a * uSize), -1.0, 1.0), front = 0.5 + 0.5 * faster * (2.0 * near.z - 1.0);
        float weightA = sureA * (1.0 - sureB * front), weightB = sureB * (1.0 - sureA * (1.0 - front)), weight = weightA + weightB;
        vec4 color = trailAt(p, a * gap), other = trailAt(q, b * gap), shown = (color * weightA + other * weightB) / max(weight, 0.0001);
        if (weight < 0.99) {
            // The own surface shows nothing here. Either it is in front and its
            // edge has passed, so the picture there is what it uncovers, or
            // another one covers it, and the other side shows it better.
            vec2 c = own, r;
            float covered = clamp(length(motionAt(vUv - t * own) * uSize) - length(own * uSize), -1.0, 1.0) * (2.0 * near.z - 1.0);
            if (covered > 0.0) { covered *= find(c, -t, r); color = mix(color, colorAt(r), covered); }
        }
        sum += mix(color, shown, min(1.0, weight));
    }
    gl_FragColor = sum / count;
}
