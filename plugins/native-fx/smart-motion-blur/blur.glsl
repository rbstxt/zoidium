uniform sampler2D uImage, uBefore, uAfter;
uniform vec2 uSize, uScale, uReach;
uniform int uView;
varying vec2 vUv, vKeep;
vec4 colorAt(vec2 p) { return texture2D(uImage, clamp(p, 0.5 / uSize, 1.0 - 0.5 / uSize) * uScale); }
void main() {
    vec3 previous = texture2D(uBefore, vUv).rgb, next = texture2D(uAfter, vUv).rgb;
    vec2 before = previous.xy * uReach.x * vKeep.x, after = next.xy * uReach.y * vKeep.y;
    if (uView == 1) {
        vec2 motion = (after - before) * 4.0;
        gl_FragColor = vec4(0.5 + motion, min(1.0, length(motion) * 8.0), 1.0);
        return;
    }
    if (uView == 2) {
        gl_FragColor = vec4(vec3(exp(-4.0 * max(previous.z, next.z))), 1.0);
        return;
    }
    vec4 sum = colorAt(vUv);
    float reach = max(length(before * uSize), length(after * uSize));
    if (reach < 0.5) { gl_FragColor = sum; return; }
    // One bilinear tap covers two pixels. Longer trails space the taps further apart.
    float count = min(32.0, ceil(reach * 0.5));
    for (int i = 1; i <= 32; i++) {
        if (float(i) > count) break;
        float t = (float(i) - 0.25) / count;
        sum += colorAt(vUv + before * t) + colorAt(vUv + after * t);
    }
    gl_FragColor = sum / (2.0 * count + 1.0);
}
