precision highp float;

uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;

uniform vec3 uColor;
uniform float uGridScale;
uniform float uDotSize;
uniform float uGlowStrength;

varying vec2 vUvScaled;

float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
    float n = hash21(p);
    return vec2(n, hash21(p + n));
}

void main() {
    vec4 bg = texture2D(tDiffuse, vUvScaled);
    if (uDotSize <= 0.0 && uGlowStrength <= 0.0) {
        gl_FragColor = vec4(bg.rgb, 1.0);
        return;
    }

    vec2 uv = vUvScaled;
    uv.x *= uResolution.x / max(uResolution.y, 1.0);

    vec2 st = uv * uGridScale;
    vec2 id = floor(st);
    vec2 localUv = fract(st) - 0.5;

    float t = uTime * 0.5;
    float glowScale = uGlowStrength * (uDotSize * 0.1);
    float dotSizeSq = uDotSize * uDotSize;
    float dotInnerSq = dotSizeSq * 0.64;
    bool hasDot = uDotSize > 0.0;
    float accum = 0.0;

    for (float y = -1.0; y <= 1.0; y += 1.0) {
        for (float x = -1.0; x <= 1.0; x += 1.0) {
            vec2 offset = vec2(x, y);
            vec2 n = hash22(id + offset);
            vec2 pointPos = vec2(
                sin(t * n.x + n.y * 6.28),
                cos(t * n.y + n.x * 6.28)
            ) * 0.4;

            vec2 d = localUv - (offset + pointPos);
            float d2 = dot(d, d);
            accum += glowScale / (d2 + 0.0001);
            if (hasDot) {
                accum += smoothstep(dotSizeSq, dotInnerSq, d2);
            }
        }
    }

    gl_FragColor = vec4(bg.rgb + uColor * accum, 1.0);
}
