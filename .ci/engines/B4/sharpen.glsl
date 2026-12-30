// The field at the size of the frame, as the motion within one frame. Each
// pixel takes the motion around it that fits its color and leads to the same
// color in the other frame. With both neighbor frames the better match counts more.
uniform sampler2D uCurrent, uOther, uGuide, uFlow, uBase;
uniform vec2 uScale, uCoarse;
uniform float uRate, uBoth;
varying vec2 vUv;
void main() {
    vec4 here = texture2D(uCurrent, vUv * uScale);
    vec2 cell = (floor(vUv / uCoarse - 0.5) + 0.5) * uCoarse;
    vec3 best = vec3(0.0);
    float least = 1000.0;
    for (int i = 0; i < 4; i++) {
        vec2 p = cell + vec2(mod(float(i), 2.0), floor(float(i) * 0.5)) * uCoarse, away = (p - vUv) / uCoarse;
        vec3 field = texture2D(uFlow, p).rgb;
        vec4 d = texture2D(uGuide, p) - here, e = texture2D(uOther, clamp(vUv + field.rg, 0.0, 1.0) * uScale) - here;
        float c = dot(d, d) / (dot(d, d) + 0.02) + 0.7 * dot(e, e) / (dot(e, e) + 0.02) + 0.5 * field.b + 0.05 * dot(away, away);
        if (c < least) { least = c; best = field; }
    }
    best.rg *= uRate;
    if (uBoth > 0.5) {
        vec3 base = texture2D(uBase, vUv).rgb;
        vec2 trust = 1.0 / (0.02 + vec2(base.b, best.b));
        best = vec3((base.rg * trust.x + best.rg * trust.y) / (trust.x + trust.y), min(base.b, best.b));
    }
    gl_FragColor = vec4(best, 1.0);
}
