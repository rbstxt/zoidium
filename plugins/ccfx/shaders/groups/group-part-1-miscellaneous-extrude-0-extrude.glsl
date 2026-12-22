precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

#define MAX_ITERATIONS 20

uniform int uIterations;
uniform vec2 uResolution;
uniform float uExtrusionDistance;
uniform vec2 uExtrusionDirection;
uniform float uScaleFactor;
uniform float uAttenuation;
uniform vec3 uExtrusionColor;
uniform float uColorMix;

void main() {
    vec4 originalTexel = texture2D(tDiffuse, vUvScaled);
    if (uIterations <= 0) {
        gl_FragColor = originalTexel;
        return;
    }

    vec4 finalColor = vec4(0.0);
    vec2 center = vec2(0.5);
    vec2 safeRes = max(uResolution, vec2(1.0));
    vec2 stepUv = uExtrusionDirection * (uExtrusionDistance / safeRes);
    float invIterations = 1.0 / float(uIterations);
    float safeScale = abs(uScaleFactor) > 1e-5 ? uScaleFactor : 1.0;

    float invScale = 1.0;
    for (int j = 0; j < MAX_ITERATIONS; ++j) {
        if (j >= uIterations) break;
        invScale /= safeScale;
    }

    vec2 baseUv = vUvScaled - stepUv * float(uIterations) - center;

    for (int i = 1; i <= MAX_ITERATIONS; ++i) {
        if (i > uIterations) break;

        vec2 transformedUv = center + baseUv * invScale;
        baseUv += stepUv;
        invScale *= safeScale;

        if (transformedUv.x >= 0.0 && transformedUv.x <= 1.0 &&
            transformedUv.y >= 0.0 && transformedUv.y <= 1.0) {
            vec4 texel = texture2D(tDiffuse, transformedUv);
            texel.rgb = mix(texel.rgb, uExtrusionColor, uColorMix);
            float fadeFactor = 1.0 - (float(uIterations - i + 1) * invIterations) * uAttenuation;
            texel.a *= fadeFactor;
            finalColor = mix(finalColor, texel, texel.a);
        }
    }

    finalColor = mix(finalColor, originalTexel, originalTexel.a);
    gl_FragColor = finalColor;
}
