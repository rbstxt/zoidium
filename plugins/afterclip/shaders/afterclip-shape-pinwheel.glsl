precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Opacity;
uniform vec2 Scale;
uniform float Rotation;
uniform vec2 Position;
uniform float Radius;
uniform vec3 Color;
uniform float PatternRotation;
uniform float Dir;
uniform float Wide;
uniform float Repeat;
uniform float Wavy;
uniform float Frequency;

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

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0 || Repeat <= 0.0) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspect);
    vec2 uv = objectUv - 0.5;
    vec2 uvCorrected = vec2(uv.x, uv.y / aspect);

    float radius = Radius * 0.01;
    float dist = length(uvCorrected);
    if (dist > radius) {
        gl_FragColor = sourceTexel;
        return;
    }

    float pixelAngleDeg = atan(uvCorrected.y, uvCorrected.x) / DEG2RAD;
    float waveOffset = Wavy > 0.0 ? sin(dist * Frequency * 50.0) * Wavy : 0.0;
    float minAngle = -waveOffset;
    float maxAngle = Dir + waveOffset;
    float wrapMin = 360.0 + minAngle;
    bool hasWrap = minAngle < 0.0;

    bool draw = false;
    for (float i = 0.0; i < 100.0; i += 1.0) {
        if (i >= Repeat) break;
        float angleDeg = mod(pixelAngleDeg - (PatternRotation + i * Wide), 360.0);
        if ((angleDeg >= minAngle && angleDeg <= maxAngle) || (hasWrap && angleDeg >= wrapMin)) {
            draw = true;
            break;
        }
    }

    gl_FragColor = draw ? sourceOverColor(sourceTexel, Color, Opacity) : sourceTexel;
}
