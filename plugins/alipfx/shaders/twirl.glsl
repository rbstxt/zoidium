precision highp float;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
varying vec2 vUv;

uniform float angle;
uniform float twirlRadius;
uniform vec2 twirlCenter;

void main() {
    if (angle == 0.0 || twirlRadius <= 0.0) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
    }

    vec2 safeRes = max(resolution, vec2(1.0));
    vec2 delta = vUv * safeRes - twirlCenter;
    float distSq = dot(delta, delta);

    if (distSq >= twirlRadius * twirlRadius) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
    }

    float twist = radians(angle) * (1.0 - sqrt(distSq) / twirlRadius);
    float cosT = cos(twist);
    float sinT = sin(twist);
    vec2 rotated = vec2(delta.x * cosT - delta.y * sinT, delta.x * sinT + delta.y * cosT);

    gl_FragColor = texture2D(tDiffuse, (twirlCenter + rotated) / safeRes);
}
