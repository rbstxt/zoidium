precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Opacity;
uniform vec2 Scale;
uniform float Rotation;
uniform float Offset;
uniform float Offset2;
uniform float Margin;
uniform float StripeWidth;
uniform float StripeMargin;
uniform float StripeOffset;
uniform float StripeRotation;
uniform float PatternRotation;
uniform vec2 PatternScale;
uniform vec2 Position;
uniform vec3 Color;

vec4 sourceOverColor(vec4 backgroundColor, vec3 effectColor, float effectAlpha) {
    float sourceAlpha = clamp(effectAlpha, 0.0, 1.0);
    float invAlpha = 1.0 - sourceAlpha;
    return vec4(effectColor * sourceAlpha + backgroundColor.rgb * invAlpha,
                sourceAlpha + clamp(backgroundColor.a, 0.0, 1.0) * invAlpha);
}

varying vec2 vUvScaled;

const float DEG2RAD = 3.14159265359 / 180.0;

vec2 standardObjectUv(vec2 uv, float aspect) {
    vec2 p = uv * 2.0 - 1.0;
    p -= Position;
    p.x *= aspect;
    float standardRotation = Rotation * DEG2RAD;
    float c = cos(standardRotation);
    float s = sin(standardRotation);
    p = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
    p /= max(abs(Scale), vec2(0.0001));
    p.x /= aspect;
    return p * 0.5 + 0.5;
}

vec2 rotate(vec2 uv, float angle) {
    float cosR = cos(angle);
    float sinR = sin(angle);
    return vec2(uv.x * cosR - uv.y * sinR, uv.x * sinR + uv.y * cosR);
}

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0 || abs(PatternScale.x) < 1e-5 || abs(PatternScale.y) < 1e-5 || abs(StripeWidth) < 1e-5) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspect);
    vec2 uv = objectUv + Position * 0.05;
    vec2 centeredUv = vec2(uv.x - 0.5, (uv.y - 0.5) / aspect);

    vec2 rotatedUv = rotate(centeredUv, PatternRotation * DEG2RAD);
    vec2 rotatedUv2 = rotate(centeredUv, StripeRotation * DEG2RAD);

    float newOffset = Offset + Offset2;
    float newStripeOffset = StripeOffset + StripeWidth * StripeMargin * 0.5;
    float manhattanDist = abs(rotatedUv.x) / PatternScale.x + abs(rotatedUv.y) / PatternScale.y - newOffset;

    if (fract(manhattanDist) < Margin && fract((rotatedUv2.y + newStripeOffset * 0.01) / (StripeWidth * 0.01)) < StripeMargin) {
        gl_FragColor = sourceOverColor(sourceTexel, Color, Opacity);
    } else {
        gl_FragColor = sourceTexel;
    }
}
