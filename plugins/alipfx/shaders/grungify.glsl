precision highp float;

varying vec2 vUv;
uniform sampler2D tDiffuse;

uniform float Threshold;
uniform float Interval;
uniform float Overlap;
uniform float Invert;
uniform float Seed;
uniform float time;

float random(vec2 st) {
    return fract(sin(dot(st, vec2(12.9898, 78.233))) * 43758.5453123);
}

void main() {
    float thresh = Threshold * 0.01;
    int stacks = int(Overlap) + 1;
    float finalMask = 0.0;

    float tOff = floor(time * 12.0) * 0.01;
    float angleScale = 3.14159 * (Interval * 0.1);
    float offsetScale = Interval * 0.05;
    vec2 centeredUv = vUv - 0.5;

    for (int i = 0; i < 20; i++) {
        if (i >= stacks) break;
        float fi = float(i);

        vec2 seedVec = vec2(Seed + fi * 1.13, Seed - fi * 0.77 + tOff);
        float angle = (random(seedVec) * 2.0 - 1.0) * angleScale;
        vec2 offset = (vec2(random(seedVec + vec2(1.0, 0.0)), random(seedVec + vec2(0.0, 1.0))) * 2.0 - 1.0) * offsetScale;

        float s = sin(angle);
        float c = cos(angle);
        vec2 uv = vec2(centeredUv.x * c - centeredUv.y * s, centeredUv.x * s + centeredUv.y * c) + 0.5 + offset;
        uv = clamp(uv, 0.0, 1.0);

        float luma = dot(texture2D(tDiffuse, uv).rgb, vec3(0.299, 0.587, 0.114));
        if (luma >= thresh) {
            finalMask = 1.0;
            break;
        }
    }

    if (Invert > 0.5) {
        finalMask = 1.0 - finalMask;
    }

    gl_FragColor = vec4(vec3(finalMask), 1.0);
}
