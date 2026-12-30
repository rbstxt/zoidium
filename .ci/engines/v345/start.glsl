// The motion of the camera as a field, or none if it explains too little. A few
// shapes on an empty ground can fit each other by chance, so at least a fifth of
// the places must show something. Blue: how surely the whole picture moves so.
uniform sampler2D uCamera, uBand;
uniform float uAspect, uFit;
varying vec2 vUv;
vec4 camera;
vec2 motion(vec2 p) {
    vec2 aspect = vec2(uAspect, 1.0), c = (p - 0.5) * aspect, turn = exp(camera.x) * vec2(cos(camera.y), sin(camera.y));
    return (vec2(turn.x * c.x - turn.y * c.y, turn.y * c.x + turn.x * c.y) + camera.zw - c) / aspect;
}
void main() {
    camera = texture2D(uCamera, vec2(0.5));
    float miss = 0.0, size = 0.00001;
    for (int i = 0; i < 180; i++) {
        vec2 p = (vec2(mod(float(i), 18.0), floor(float(i) / 18.0)) + 0.5) / vec2(18.0, 10.0), q = p + motion(p);
        if (any(greaterThan(abs(q - 0.5), vec2(0.5)))) continue;
        // Strong edges must not decide alone.
        float a = texture2D(uBand, p).b, b = texture2D(uBand, q).a, both = a * a + b * b, weight = min(both, 0.0003);
        if ((a - b) * (a - b) > 0.3 * both) miss += weight;
        size += weight;
    }
    gl_FragColor = vec4(miss < uFit * size && size > 0.0108 ? motion(vUv) : vec2(0.0), 1.0 - smoothstep(0.25, 0.5, miss / size), 1.0);
}
