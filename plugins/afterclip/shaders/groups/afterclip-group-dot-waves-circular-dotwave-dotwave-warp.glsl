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
    if (Opacity <= 0.0 || abs(GridSize) < 1e-5) {
        gl_FragColor = sourceTexel;
        return;
    }

    float aspectRatio = resolution.x / max(resolution.y, 1.0);
    vec2 objectUv = standardObjectUv(vUvScaled, aspectRatio);
    vec2 centeredCoord = objectUv - vec2(0.5);
    centeredCoord.x *= aspectRatio;

    vec2 cellUV = centeredCoord * GridSize + 0.5;
    vec2 cellCoord = floor(cellUV);
    vec2 cellFract = fract(cellUV);

    vec2 cellCenterCoord = cellCoord / GridSize;
    cellCenterCoord.x /= aspectRatio;
    vec3 centerColor = texture2D(tDiffuse, cellCenterCoord + vec2(0.5)).rgb;
    float value = max(max(centerColor.r, centerColor.g), centerColor.b);
    float halfScale = mix(BoxScaleMin, BoxScaleMax, value) * 0.5;
    vec2 d = abs(cellFract - vec2(0.5));

    if (d.x <= halfScale && d.y <= halfScale) {
        gl_FragColor = sourceOverColor(sourceTexel, Color, Opacity);
    } else {
        gl_FragColor = sourceTexel;
    }
}
