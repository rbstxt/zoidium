precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform vec2 uOffset;
uniform float uSize;
uniform float uStretch;
uniform float uColoring;
uniform vec4 uColor1;
uniform vec4 uColor2;
uniform vec4 uColor3;
uniform float uAlpha;
uniform float uBlendingMode;
uniform float uScaleLayerAlpha;
uniform float uCopyLayerAlpha;
uniform float uLineWidth;
uniform float uFeather;
uniform float uAngle;
uniform float uScreenSpace;

const float PI = 3.14159265359;
const float SQRT3 = 1.7320508;

vec2 rotate2d(vec2 p, float c, float s) {
    return vec2(c * p.x + s * p.y, c * p.y - s * p.x);
}

void main() {
    vec4 base = texture2D(tDiffuse, vUvScaled);

    float rad = radians(uAngle);
    float c = cos(rad);
    float s = sin(rad);

    vec2 pos = rotate2d(vUvScaled - 0.5, c, -s) - uOffset;
    float safeStretch = max(0.001, uStretch);
    pos.y /= safeStretch;

    float gridSize = max(0.5, uSize) * 0.01;
    float scale = 1.0 / (gridSize * SQRT3);
    pos *= scale;

    vec2 r = vec2(1.0, SQRT3);
    vec2 h = r * 0.5;
    vec2 a = mod(pos, r) - h;
    vec2 b = mod(pos - h, r) - h;

    vec2 gv = dot(b, b) < dot(a, a) ? b : a;
    vec2 id = pos - gv;

    float row = floor((id.y / (SQRT3 * 0.5)) + 0.5);
    float col = floor(id.x - mod(row, 2.0) * 0.5 + 0.5);

    vec4 layerColor = vec4(0.0, 0.0, 0.0, 1.0);
    if (uColoring < 0.5 || uScaleLayerAlpha > 0.0 || uCopyLayerAlpha > 0.0) {
        vec2 centerUV = id / scale;
        centerUV.y *= uStretch;
        centerUV += uOffset;
        centerUV = rotate2d(centerUV, c, s) + 0.5;
        layerColor = texture2D(tDiffuse, centerUV);
    }
    float layerAlpha = layerColor.a;

    vec2 absGV = abs(gv);
    float dist = max(dot(absGV, vec2(0.5, SQRT3 * 0.5)), absGV.x);

    float sizeMod = mix(1.0, layerAlpha, uScaleLayerAlpha);
    float edge = 0.5 * sizeMod - uLineWidth * 0.5;
    float feather = max(0.0001, uFeather * 0.5);
    float mask = 1.0 - smoothstep(edge - feather, edge, dist);

    vec4 finalColor = uColor1;
    if (uColoring < 0.5) {
        finalColor = layerColor;
    } else if (uColoring < 1.5) {
        finalColor = uColor1;
    } else if (uColoring < 2.5) {
        finalColor = mix(uColor1, uColor2, step(0.5, mod(row, 2.0)));
    } else if (uColoring < 3.5) {
        float tri = mod(col + ceil(row * 0.5), 3.0);
        finalColor = mix(uColor1, uColor2, step(0.5, abs(tri - 1.0)));
        finalColor = mix(finalColor, uColor3, step(1.5, tri));
    } else {
        float nAngle = (atan(gv.x, gv.y) + PI) / (2.0 * PI);
        float reg;
        if (uColoring < 4.5) {
            reg = floor(nAngle * 3.0);
        } else if (uColoring < 5.5) {
            reg = mod(floor(nAngle * 6.0), 3.0);
        } else {
            reg = floor(fract(nAngle + 0.1666) * 3.0);
        }
        finalColor = mix(uColor1, uColor2, step(0.5, abs(reg - 1.0)));
        finalColor = mix(finalColor, uColor3, step(1.5, reg));
    }

    bool isPunchOut = uBlendingMode >= 4.5 && uBlendingMode <= 5.5;
    float finalMask = isPunchOut ? (1.0 - mask) : mask;

    if (isPunchOut) {
        gl_FragColor = base * finalMask;
        return;
    }

    finalColor.a *= mix(1.0, layerAlpha, uCopyLayerAlpha) * uAlpha * finalMask;

    vec3 mixedColor = finalColor.rgb;
    if (uBlendingMode >= 0.5 && uBlendingMode <= 1.5) {
        mixedColor = base.rgb * finalColor.rgb;
    } else if (uBlendingMode > 1.5 && uBlendingMode <= 2.5) {
        mixedColor = 1.0 - (1.0 - base.rgb) * (1.0 - finalColor.rgb);
    } else if (uBlendingMode > 2.5 && uBlendingMode <= 3.5) {
        mixedColor = mix(2.0 * base.rgb * finalColor.rgb, 1.0 - 2.0 * (1.0 - base.rgb) * (1.0 - finalColor.rgb), step(0.5, base.rgb));
    }

    vec4 result = base;
    if (uBlendingMode >= 3.5 && uBlendingMode < 4.5) {
        result = mix(base, vec4(mixedColor, finalColor.a), finalColor.a);
    } else {
        result.rgb = mix(base.rgb, mixedColor * base.a, finalColor.a);
        result.a = base.a;
    }

    gl_FragColor = result;
}
