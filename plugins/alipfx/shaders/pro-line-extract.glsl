precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;
uniform vec2 resolution;

uniform float Method;
uniform float Threshold;
uniform float Line_Thickness;
uniform float Softness;
uniform float Noise_Reduction;
uniform float Sigma;
uniform float Sigma_Ratio;
uniform float Sharpness;
uniform float Edge_Hardness;
uniform float Detail_Boost;
uniform float Invert_Lines;
uniform float Output_Mode;
uniform vec3 Line_Color;
uniform float Use_Line_Color;
uniform vec3 Background_Color;
uniform float Background_Opacity;

float sampleLum(vec2 uv) {
    return dot(texture2D(tDiffuse, uv).rgb, vec3(0.299, 0.587, 0.114));
}

void main() {
    vec2 uv = vUvScaled;
    vec2 px = 1.0 / max(resolution, vec2(1.0));

    float s1 = max(Sigma, 0.01);
    float s2 = (Sigma > 0.0) ? max(s1 * Sigma_Ratio, 0.01) : max(Sigma_Ratio, 0.01);
    s1 += Line_Thickness;
    s2 += Line_Thickness;

    float k1 = -0.5 / (s1 * s1);
    float k2 = -0.5 / (s2 * s2);

    // 5x5 Gaussian has only 6 distinct squared radii: 0, 1, 2, 4, 5, 8.
    vec2 g0 = vec2(1.0);
    vec2 g1 = exp(vec2(k1, k2));
    vec2 g2 = exp(2.0 * vec2(k1, k2));
    vec2 g4 = exp(4.0 * vec2(k1, k2));
    vec2 g5 = exp(5.0 * vec2(k1, k2));
    vec2 g8 = exp(8.0 * vec2(k1, k2));

    float centerLum = sampleLum(uv);

    float ring1 = sampleLum(uv + vec2( px.x, 0.0)) + sampleLum(uv + vec2(-px.x, 0.0)) +
                  sampleLum(uv + vec2(0.0,  px.y)) + sampleLum(uv + vec2(0.0, -px.y));
    float ring2 = sampleLum(uv + vec2( px.x,  px.y)) + sampleLum(uv + vec2(-px.x,  px.y)) +
                  sampleLum(uv + vec2( px.x, -px.y)) + sampleLum(uv + vec2(-px.x, -px.y));
    float ring4 = sampleLum(uv + vec2( 2.0 * px.x, 0.0)) + sampleLum(uv + vec2(-2.0 * px.x, 0.0)) +
                  sampleLum(uv + vec2(0.0,  2.0 * px.y)) + sampleLum(uv + vec2(0.0, -2.0 * px.y));
    float ring5 = sampleLum(uv + vec2( 2.0 * px.x,  px.y)) + sampleLum(uv + vec2(-2.0 * px.x,  px.y)) +
                  sampleLum(uv + vec2( 2.0 * px.x, -px.y)) + sampleLum(uv + vec2(-2.0 * px.x, -px.y)) +
                  sampleLum(uv + vec2( px.x,  2.0 * px.y)) + sampleLum(uv + vec2(-px.x,  2.0 * px.y)) +
                  sampleLum(uv + vec2( px.x, -2.0 * px.y)) + sampleLum(uv + vec2(-px.x, -2.0 * px.y));
    float ring8 = sampleLum(uv + vec2( 2.0 * px.x,  2.0 * px.y)) + sampleLum(uv + vec2(-2.0 * px.x,  2.0 * px.y)) +
                  sampleLum(uv + vec2( 2.0 * px.x, -2.0 * px.y)) + sampleLum(uv + vec2(-2.0 * px.x, -2.0 * px.y));

    vec2 sums = centerLum * g0 + ring1 * g1 + ring2 * g2 + ring4 * g4 + ring5 * g5 + ring8 * g8;
    vec2 weights = g0 + 4.0 * (g1 + g2 + g4 + g8) + 8.0 * g5;

    float blur1 = sums.x / weights.x;
    float blur2 = sums.y / weights.y;
    float dog = abs(blur2 - blur1) * Sharpness + abs(centerLum - blur1) * Detail_Boost;

    float thresh = Threshold + Noise_Reduction * 0.05;
    float hard = clamp(Edge_Hardness * 0.01, 0.0, 1.0);
    float lineMask;

    if (Method < 0.5) {
        float soft = mix(0.15, 0.001, hard) + Softness * 0.1;
        lineMask = smoothstep(thresh - soft, thresh + soft, dog);
    } else if (Method < 1.5) {
        float edgeMask = step(thresh, dog);
        float fillMask = Softness > 0.0
            ? (1.0 - smoothstep(thresh - Softness * 0.05, thresh + Softness * 0.05, centerLum))
            : (1.0 - step(thresh, centerLum));
        lineMask = max(edgeMask, fillMask);
    } else {
        float soft = mix(0.1, 0.001, hard) + Softness * 0.05;
        lineMask = smoothstep(thresh - soft, thresh + soft, dog);
    }

    if (Invert_Lines > 0.5) {
        lineMask = 1.0 - lineMask;
    }
    lineMask = clamp(lineMask, 0.0, 1.0);

    vec3 lineCol;
    vec3 bgCol = mix(vec3(1.0), Background_Color, Background_Opacity * 0.01);
    if (Method > 1.5) {
        lineCol = (Use_Line_Color > 0.5) ? Line_Color : vec3(1.0);
        bgCol = vec3(0.0);
    } else {
        lineCol = (Use_Line_Color > 0.5) ? Line_Color : vec3(0.0);
    }

    if (Output_Mode < 0.5) {
        gl_FragColor = vec4(mix(bgCol, lineCol, lineMask), 1.0);
    } else {
        gl_FragColor = vec4(lineCol * lineMask, lineMask);
    }
}
