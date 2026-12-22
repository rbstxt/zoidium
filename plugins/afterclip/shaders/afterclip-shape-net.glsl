precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Opacity;
uniform vec2 Scale;
uniform float Rotation;
uniform vec2 Position;
uniform float PaintedWidth;
uniform float UnpaintedWidth;
uniform float Angle;
uniform float Offset;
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

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    float pattern_width = (PaintedWidth + UnpaintedWidth) * 0.01;
    if (Opacity <= 0.0 || pattern_width <= 1e-6) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspect);

    float angle_rad = (Angle - 45.0) * DEG2RAD;
    float cosAngle = cos(angle_rad);
    float sinAngle = sin(angle_rad);

    vec2 p = objectUv - vec2(0.5);
    p.y /= aspect;

    vec2 rotatedP1 = vec2(p.x * cosAngle - p.y * sinAngle, p.x * sinAngle + p.y * cosAngle);
    vec2 rotatedP2 = vec2(-rotatedP1.y, rotatedP1.x);

    float half_unpainted = UnpaintedWidth * 0.005;
    float upper = pattern_width - half_unpainted;

    float blinds1 = mod(rotatedP1.x + rotatedP1.y + Offset, pattern_width);
    float blinds2 = mod(rotatedP2.x + rotatedP2.y + Offset, pattern_width);
    float alpha = step(half_unpainted, blinds1) * step(blinds1, upper) *
                  step(half_unpainted, blinds2) * step(blinds2, upper);

    gl_FragColor = sourceOverColor(sourceTexel, Color, alpha * Opacity);
}
