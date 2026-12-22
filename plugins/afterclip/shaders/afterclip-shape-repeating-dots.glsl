precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Opacity;
uniform vec2 Scale;
uniform float Rotation;
uniform vec3 Color;
uniform vec2 Position;
uniform float Radius;
uniform float YInterval;
uniform float XInterval;
uniform int XRepeat;

vec4 sourceOverColor(vec4 backgroundColor, vec3 effectColor, float effectAlpha) {
    float sourceAlpha = clamp(effectAlpha, 0.0, 1.0);
    float invAlpha = 1.0 - sourceAlpha;
    return vec4(effectColor * sourceAlpha + backgroundColor.rgb * invAlpha,
                sourceAlpha + clamp(backgroundColor.a, 0.0, 1.0) * invAlpha);
}

varying vec2 vUvScaled;

vec2 standardObjectUv(vec2 uv, float aspect) {
    vec2 p = uv * 2.0 - 1.0;
    p -= Position;
    p.x *= aspect;
    float standardRotation = Rotation * 3.14159265359 / 180.0;
    float c = cos(standardRotation);
    float s = sin(standardRotation);
    p = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
    p /= max(abs(Scale), vec2(0.0001));
    p.x /= aspect;
    return p * 0.5 + 0.5;
}

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0 || Radius <= 0.0 || XRepeat < 0) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspect);
    vec2 adjustedCoord = (objectUv - 0.5) * 20.0;
    adjustedCoord.x *= aspect;

    float offsetY = abs(YInterval) > 1e-5
        ? mod(adjustedCoord.y + YInterval * 0.5, YInterval) - YInterval * 0.5
        : adjustedCoord.y;

    if (abs(offsetY) > Radius) {
        gl_FragColor = sourceTexel;
        return;
    }

    float y2 = offsetY * offsetY;
    float invCount = 1.0 / float(XRepeat + 1);
    bool drawn = false;

    for (int i = 0; i < 100; i++) {
        if (i > XRepeat) break;
        float fi = float(i);
        float scaledRadius = Radius * (1.0 - fi * invCount);
        float dx = adjustedCoord.x - fi * XInterval;
        if (dx * dx + y2 <= scaledRadius * scaledRadius) {
            drawn = true;
            break;
        }
    }

    gl_FragColor = drawn ? sourceOverColor(sourceTexel, Color, Opacity) : sourceTexel;
}
