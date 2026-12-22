precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
varying vec2 vUvScaled;

uniform float Amount;
uniform float Radius;
uniform float Threshold;

vec3 gaussianBlur(vec2 uv, vec3 center, float radiusPx) {
    const int K = 6;
    float sigma = max(radiusPx, 0.001);
    float invTwoSig2 = -0.5 / (sigma * sigma);
    float stepPx = max(1.0, radiusPx / float(K));
    vec2 texel = 1.0 / max(resolution, vec2(1.0));

    vec3 acc = center;
    float wsum = 1.0;

    for (int i = 1; i <= K; ++i) {
        float d = float(i) * stepPx;
        float w = exp(d * d * invTwoSig2);
        if (w < 0.001) break;
        vec2 off = texel * d;
        vec3 ring = texture2D(tDiffuse, uv + vec2(off.x, 0.0)).rgb +
                    texture2D(tDiffuse, uv - vec2(off.x, 0.0)).rgb +
                    texture2D(tDiffuse, uv + vec2(0.0, off.y)).rgb +
                    texture2D(tDiffuse, uv - vec2(0.0, off.y)).rgb;
        acc += ring * w;
        wsum += 4.0 * w;
    }
    return acc / wsum;
}

void main() {
    vec2 uv = vUvScaled;
    vec4 srcTex = texture2D(tDiffuse, uv);
    float r = max(Radius, 0.0);
    if (Amount == 0.0 || r <= 0.0) {
        gl_FragColor = vec4(srcTex.rgb, 1.0);
        return;
    }

    vec3 blur = gaussianBlur(uv, srcTex.rgb, r);
    vec3 hp = srcTex.rgb - blur;

    float thr = clamp(Threshold / 255.0, 0.0, 1.0);
    float edgeStrength = abs(dot(hp, vec3(0.2126, 0.7152, 0.0722)));
    float gate = smoothstep(thr, thr + (1.0 / 255.0), edgeStrength);

    vec3 outColor = srcTex.rgb + hp * ((Amount * 0.01) * gate);
    gl_FragColor = vec4(clamp(outColor, 0.0, 1.0), 1.0);
}
