precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Segments;

varying vec2 vUvScaled;

const float pi = 3.14159265358979323846264;
const float two_pi = 2.0 * pi;

void main() {
    if (abs(Segments) < 1e-5) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 p = vUvScaled - 0.5;
    p.x *= aspect;

    float angle = atan(p.y, p.x);
    float radius = length(p);
    float segmentAngle = two_pi / Segments;
    float newAngle = mod(angle + pi, segmentAngle) - 0.5 * segmentAngle;
    vec2 newP = vec2(cos(newAngle), sin(newAngle)) * radius;
    newP.x /= aspect;

    gl_FragColor = texture2D(tDiffuse, newP + 0.5);
}
