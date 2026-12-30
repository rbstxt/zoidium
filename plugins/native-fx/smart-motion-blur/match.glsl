// The wide tracker blurs the motion over the edges of a surface. Here each
// pixel takes the motion found around it that matches its own surface best:
// it compares a window in which other colors count less.
uniform sampler2D uCurrent, uOther, uFlow;
uniform vec2 uTexel, uStep;
varying vec2 vUv;
vec4 patch[13];
float weight[13], total = 0.0, least = 1000.0;
// Every other point of a 5 x 5 window.
vec2 offset(int i) { float n = 2.0 * float(i); return (vec2(mod(n, 5.0), floor(n / 5.0)) - 2.0) * uTexel; }
float cost(vec2 motion) {
    vec2 middle = vUv + motion;
    if (any(greaterThan(abs(middle - 0.5), vec2(0.5)))) return 0.3;
    float sum = 0.0;
    for (int i = 0; i < 13; i++) {
        vec4 d = patch[i] - texture2D(uOther, middle + offset(i));
        float e = dot(d, d);
        sum += weight[i] * e / (e + 0.03);
        if (sum > least * total) break;
    }
    return sum / total;
}
void main() {
    vec4 here = texture2D(uCurrent, vUv);
    for (int i = 0; i < 13; i++) {
        patch[i] = texture2D(uCurrent, vUv + offset(i));
        vec4 d = patch[i] - here;
        vec2 o = offset(i) / uTexel;
        weight[i] = exp(-0.15 * dot(o, o) - 20.0 * dot(d, d));
        total += weight[i];
    }
    vec2 best = texture2D(uFlow, vUv).rg;
    least = cost(best) * 0.7 - 0.05;
    if (least > 0.0) {
        for (int i = 0; i < 8; i++) {
            float angle = 0.7854 * float(i);
            vec2 motion = texture2D(uFlow, vUv + vec2(cos(angle), sin(angle)) * uStep).rg;
            vec2 diff = (motion - best) / uTexel;
            if (dot(diff, diff) < 0.0001) continue;
            float c = cost(motion);
            if (c < least) { least = c; best = motion; }
        }
    }
    gl_FragColor = vec4(best, max(least, 0.0), 1.0);
}
