precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform float Angle;
uniform float Stretch;

varying vec2 vUvScaled;

void main() {
    if (Stretch == 1.0 || abs(Stretch) < 1e-5) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    float angleRad = Angle * (3.14159265359 / 180.0);
    vec2 localUv = vUvScaled - vec2(0.5);

    float c = cos(angleRad);
    float s = sin(angleRad);
    vec2 rotatedUv = vec2(localUv.x * c + localUv.y * s, -localUv.x * s + localUv.y * c);
    rotatedUv.x /= Stretch;
    vec2 finalUv = vec2(rotatedUv.x * c - rotatedUv.y * s, rotatedUv.x * s + rotatedUv.y * c) + vec2(0.5);

    gl_FragColor = texture2D(tDiffuse, finalUv);
}
