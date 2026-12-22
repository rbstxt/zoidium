precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Opacity;
uniform vec2 Scale;
uniform float Rotation;
uniform vec2 Position;
uniform float GridSize;
uniform float HexScale;
uniform vec3 Color;
uniform vec2 Offset;
uniform float PatternRotation;

vec4 sourceOverColor(vec4 backgroundColor, vec3 effectColor, float effectAlpha) {
    float sourceAlpha = clamp(effectAlpha, 0.0, 1.0);
    float invAlpha = 1.0 - sourceAlpha;
    return vec4(effectColor * sourceAlpha + backgroundColor.rgb * invAlpha,
                sourceAlpha + clamp(backgroundColor.a, 0.0, 1.0) * invAlpha);
}

varying vec2 vUvScaled;

const float SQRT3 = 1.732050808;
const float DEG_TO_RAD = 3.14159265359 / 180.0;

vec2 standardObjectUv(vec2 uv, float aspect) {
    vec2 p = uv * 2.0 - 1.0;
    p -= Position;
    p.x *= aspect;
    float standardRotation = Rotation * DEG_TO_RAD;
    float c = cos(standardRotation);
    float s = sin(standardRotation);
    p = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
    p /= max(abs(Scale), vec2(0.0001));
    p.x /= aspect;
    return p * 0.5 + 0.5;
}

vec2 getHexGv(vec2 p) {
    vec2 s = vec2(1.0, SQRT3);
    vec2 h = s * 0.5;
    vec2 a = mod(p, s) - h;
    vec2 b = mod(p - h, s) - h;
    return dot(a, a) < dot(b, b) ? a : b;
}

float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, SQRT3 * 0.5)), p.x);
}

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspectRatio = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspectRatio);
    vec2 uv = objectUv - vec2(0.5);
    uv.x *= aspectRatio;
    vec2 offsetUV = uv + Offset;

    float angleRad = PatternRotation * DEG_TO_RAD;
    float s = sin(angleRad);
    float c = cos(angleRad);
    vec2 rotatedUV = vec2(c * offsetUV.x + s * offsetUV.y, -s * offsetUV.x + c * offsetUV.y);

    vec2 gv = getHexGv(rotatedUV * GridSize);
    float currentRadius = 0.5 * HexScale;

    gl_FragColor = hexDist(gv) > currentRadius
        ? sourceOverColor(sourceTexel, Color, Opacity)
        : sourceTexel;
}
