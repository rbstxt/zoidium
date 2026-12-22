precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform float Power;
uniform vec3 StartColor;
uniform vec3 EndColor;

varying vec2 vUvScaled;

float easeInOutPower(float t, float p) {
    float ep = max(p, 0.0);
    if (t < 0.5) {
        return 0.5 * pow(max(2.0 * t, 0.0), ep);
    }
    return 1.0 - 0.5 * pow(max(2.0 * (1.0 - t), 0.0), ep);
}

void main() {
    float eased = easeInOutPower(clamp(vUvScaled.x, 0.0, 1.0), Power);
    gl_FragColor = vec4(mix(StartColor, EndColor, eased), 1.0);
}
