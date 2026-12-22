precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float Opacity;
uniform vec2 Scale;
uniform float Rotation;
uniform vec2 Position;
uniform float GridSize;
uniform float BoxScaleMin;
uniform float BoxScaleMax;
uniform vec3 Color;

vec4 sourceOverColor(vec4 backgroundColor, vec3 effectColor, float effectAlpha) {
    float sourceAlpha = clamp(effectAlpha, 0.0, 1.0);
    float invAlpha = 1.0 - sourceAlpha;
    return vec4(effectColor * sourceAlpha + backgroundColor.rgb * invAlpha,
                sourceAlpha + clamp(backgroundColor.a, 0.0, 1.0) * invAlpha);
}

varying vec2 vUvScaled;

const float SQRT3 = 1.732050808;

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

vec4 getHexCell(vec2 p) {
    vec2 s = vec2(1.0, SQRT3);
    vec2 h = s * 0.5;
    vec2 a = mod(p, s) - h;
    vec2 b = mod(p - h, s) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    return vec4(gv, p - gv);
}

float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, SQRT3 * 0.5)), p.x);
}

void main() {
    vec4 sourceTexel = texture2D(tDiffuse, vUvScaled);
    if (Opacity <= 0.0 || abs(GridSize) < 1e-5) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspectRatio = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspectRatio);
    vec2 uv = objectUv - vec2(0.5);
    uv.x *= aspectRatio;

    vec4 hex = getHexCell(uv * GridSize);
    vec2 sampleUV = hex.zw / GridSize;
    sampleUV.x /= aspectRatio;
    sampleUV = clamp(sampleUV + vec2(0.5), 0.0, 1.0);

    vec3 texColor = texture2D(tDiffuse, sampleUV).rgb;
    float value = max(max(texColor.r, texColor.g), texColor.b);
    float currentRadius = 0.5 * mix(BoxScaleMin, BoxScaleMax, value);

    if (hexDist(hex.xy) < currentRadius) {
        gl_FragColor = sourceOverColor(sourceTexel, Color, Opacity);
    } else {
        gl_FragColor = sourceTexel;
    }
}
