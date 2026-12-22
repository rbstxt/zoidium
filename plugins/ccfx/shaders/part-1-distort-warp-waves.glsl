precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform float uTime;

varying vec2 vUvScaled;

uniform float uAmplitude;
uniform float uFrequency;
uniform float uAngle;
uniform float uDisplaceAngle;
uniform float uPhaseStart;
uniform float uPhaseSpeed;
uniform bool uMirrorEdges;

void main() {
    if (uAmplitude == 0.0) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    float angleRad = radians(uAngle);
    float displaceRad = radians(uAngle + uDisplaceAngle);

    vec2 dir = vec2(cos(angleRad), sin(angleRad));
    vec2 displaceDir = vec2(cos(displaceRad), sin(displaceRad));

    float wavePos = dot(vUvScaled, dir) * uFrequency;
    float totalPhase = uPhaseStart + (uTime * uPhaseSpeed);
    float wave = sin(wavePos + totalPhase) * uAmplitude;

    vec2 distortedUv = vUvScaled + (displaceDir * wave);
    vec2 finalUv = uMirrorEdges
        ? abs(mod(distortedUv - 1.0, 2.0) - 1.0)
        : clamp(distortedUv, 0.0, 1.0);

    gl_FragColor = texture2D(tDiffuse, finalUv);
}
