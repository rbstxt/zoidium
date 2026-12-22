precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform float Time;
uniform float Delay;
uniform float Power;
uniform float Step;
uniform vec3 StartColor;
uniform vec3 EndColor;
uniform float ColorStep;

varying vec2 vUvScaled;

float easeInOut(float t, float p) {
    t = clamp(t, 0.0, 1.0);
    float ep = max(p, 0.0);
    if (t < 0.5) {
        return 0.5 * pow(2.0 * t, ep);
    }
    return 1.0 - 0.5 * pow(2.0 * (1.0 - t), ep);
}

float pixelateY(float y, float steps) {
    if (steps <= 0.0) {
        return y;
    }
    float offsetFromCenter = y - 0.5;
    float pixelatedOffset = floor(offsetFromCenter * steps) / steps;
    return 0.5 + pixelatedOffset;
}

void main() {
    float h = Step > 0.0 ? 1.0 / Step : 0.0;
    float yOffset = vUvScaled.y + h * 0.5;
    float yUsed = pixelateY(yOffset, Step);
    float distFromCenter = abs(yUsed - 0.5) * 2.0;
    float t = (Time * (Time + Delay)) - distFromCenter * Delay;
    float eased = easeInOut(t, Power);

    if (vUvScaled.x < eased) {
        float yColor = mix(yOffset, yUsed, ColorStep);
        gl_FragColor = vec4(mix(StartColor, EndColor, yColor), 1.0);
    } else {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
    }
}
