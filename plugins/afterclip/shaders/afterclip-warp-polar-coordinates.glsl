precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;

varying vec2 vUvScaled;

void main() {
    vec2 centeredUv = vUvScaled - vec2(0.5);
    centeredUv.x *= resolution.x / max(resolution.y, 1.0);

    float r = length(centeredUv);
    float theta = atan(centeredUv.y, centeredUv.x) / (2.0 * 3.14159265) + 0.5;

    gl_FragColor = texture2D(tDiffuse, vec2(theta, r));
}
