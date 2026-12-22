precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float Channel;
uniform float Highlights;
uniform float Midtones;
uniform float Shadows;

float clamp01(float x) { return clamp(x, 0.0, 1.0); }

float hermite(float yA, float yB, float mA, float mB, float t) {
    float t2 = t * t;
    float t3 = t2 * t;
    return (2.0 * t3 - 3.0 * t2 + 1.0) * yA +
           (t3 - 2.0 * t2 + t) * (0.25 * mA) +
           (-2.0 * t3 + 3.0 * t2) * yB +
           (t3 - t2) * (0.25 * mB);
}

float evalCurve(float x, float y1, float y2, float y3, float m0, float m1, float m2, float m3, float m4) {
    x = clamp01(x);
    if (x < 0.25) return clamp01(hermite(0.0, y1, m0, m1, x * 4.0));
    if (x < 0.50) return clamp01(hermite(y1, y2, m1, m2, (x - 0.25) * 4.0));
    if (x < 0.75) return clamp01(hermite(y2, y3, m2, m3, (x - 0.50) * 4.0));
    return clamp01(hermite(y3, 1.0, m3, m4, (x - 0.75) * 4.0));
}

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);
    if (Shadows == 0.0 && Midtones == 0.0 && Highlights == 0.0) {
        gl_FragColor = texel;
        return;
    }

    float y1 = clamp01(0.25 + 0.25 * Shadows);
    float y2 = clamp01(0.50 + 0.25 * Midtones);
    float y3 = clamp01(0.75 + 0.25 * Highlights);

    float m0 = y1 * 4.0;
    float m1 = y2 * 2.0;
    float m2 = (y3 - y1) * 2.0;
    float m3 = (1.0 - y2) * 2.0;
    float m4 = (1.0 - y3) * 4.0;

    int ch = int(floor(Channel + 0.5));
    if (ch == 0) {
        texel.r = evalCurve(texel.r, y1, y2, y3, m0, m1, m2, m3, m4);
        texel.g = evalCurve(texel.g, y1, y2, y3, m0, m1, m2, m3, m4);
        texel.b = evalCurve(texel.b, y1, y2, y3, m0, m1, m2, m3, m4);
    } else if (ch == 1) {
        texel.r = evalCurve(texel.r, y1, y2, y3, m0, m1, m2, m3, m4);
    } else if (ch == 2) {
        texel.g = evalCurve(texel.g, y1, y2, y3, m0, m1, m2, m3, m4);
    } else if (ch == 3) {
        texel.b = evalCurve(texel.b, y1, y2, y3, m0, m1, m2, m3, m4);
    } else {
        texel.a = evalCurve(texel.a, y1, y2, y3, m0, m1, m2, m3, m4);
    }

    gl_FragColor = texel;
}
