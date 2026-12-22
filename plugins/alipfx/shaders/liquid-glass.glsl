precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 uvScale;
uniform vec2 resolution;

uniform sampler2D Source_Layer;
uniform float Quality;
uniform float Strength;
uniform float Scale;
uniform float IOR;
uniform float Thickness;
uniform vec3 Tint_Color;
uniform float Tint_Opacity;
uniform float Opacity;
uniform float Intensity;
uniform float Softness;
uniform float Edge_Width;
uniform float Light_Angle;
uniform vec3 Light_Color;
uniform float Highlight_Distance;
uniform float Amount;
uniform float Feather;
uniform float Edge_Blur;
uniform float Enable;
uniform float Shadow_Opacity;
uniform float Shadow_Distance;
uniform float Shadow_Softness;

varying vec2 vUv;
varying vec2 vUvScaled;

float getMaskAlpha(vec2 uvOffset) {
    vec2 targetUv = (vUv + uvOffset) * uvScale;
    if (targetUv.x < 0.0 || targetUv.x > uvScale.x || targetUv.y < 0.0 || targetUv.y > uvScale.y) {
        return 0.0;
    }
    return texture2D(tDiffuse, targetUv).a;
}

void main() {
    float currentAlpha = texture2D(tDiffuse, vUvScaled).a;
    float edgeAlpha = smoothstep(0.0, max(0.001, Feather * 0.01), currentAlpha);
    float glassAlpha = edgeAlpha * (Opacity * 0.01);

    float angleRad = Light_Angle * (3.14159265 / 180.0);
    float cosLight = cos(angleRad);
    float sinLight = sin(angleRad);

    vec4 sceneBackground = texture2D(Source_Layer, vUv);
    vec3 compositeBackground = sceneBackground.rgb;

    if (Enable > 0.5 && Shadow_Opacity > 0.0) {
        vec2 negShadowOffset = vec2(cosLight, sinLight) * (Shadow_Distance * 0.002);
        float sBlur = Shadow_Softness * 0.001;
        float shadowMask = getMaskAlpha(negShadowOffset) * 0.4;
        if (sBlur > 0.0) {
            shadowMask += (
                getMaskAlpha(negShadowOffset + vec2(sBlur, sBlur)) +
                getMaskAlpha(negShadowOffset + vec2(-sBlur, -sBlur)) +
                getMaskAlpha(negShadowOffset + vec2(sBlur, -sBlur)) +
                getMaskAlpha(negShadowOffset + vec2(-sBlur, sBlur))
            ) * 0.15;
        } else {
            shadowMask *= 2.5;
        }
        compositeBackground = mix(sceneBackground.rgb, vec3(0.0), shadowMask * (Shadow_Opacity * 0.01));
    }

    if (glassAlpha <= 0.0) {
        gl_FragColor = vec4(compositeBackground, sceneBackground.a);
        return;
    }

    int iterations = 28;
    if (Quality < 0.5) iterations = 4;
    else if (Quality < 1.5) iterations = 8;
    else if (Quality < 2.5) iterations = 16;

    vec2 grad = vec2(0.0);
    float normStep = (Scale * 0.05) / max(resolution.x, resolution.y);
    float weightSum = 0.0;

    if (Strength != 0.0 && normStep != 0.0) {
        for (int i = 1; i <= 28; i++) {
            if (i > iterations) break;
            float fi = float(i);
            float w = 1.0 / fi;
            float stepDist = normStep * fi;
            float aR = getMaskAlpha(vec2(stepDist, 0.0));
            float aL = getMaskAlpha(vec2(-stepDist, 0.0));
            float aT = getMaskAlpha(vec2(0.0, stepDist));
            float aB = getMaskAlpha(vec2(0.0, -stepDist));
            grad.x += (aL - aR) * w;
            grad.y += (aB - aT) * w;
            weightSum += w;
        }
        if (weightSum > 0.0) grad /= weightSum;
    }

    float aspectMod = resolution.x / max(resolution.y, 1.0);
    vec3 normal = normalize(vec3(grad.x * (Strength * 0.1), grad.y * (Strength * 0.1) * aspectMod, 1.0));

    float caShift = Amount * 0.001;
    vec2 refractDir = normal.xy * ((IOR - 1.0) * Strength * 0.002);
    vec2 uvG = vUv + refractDir;

    vec3 refractedCol = vec3(0.0);
    float blurRadius = Thickness * 0.002;

    if (caShift == 0.0) {
        if (blurRadius > 0.0) {
            refractedCol += texture2D(Source_Layer, clamp(uvG + vec2(blurRadius, blurRadius), 0.0, 1.0)).rgb;
            refractedCol += texture2D(Source_Layer, clamp(uvG + vec2(-blurRadius, -blurRadius), 0.0, 1.0)).rgb;
            refractedCol += texture2D(Source_Layer, clamp(uvG + vec2(blurRadius, -blurRadius), 0.0, 1.0)).rgb;
            refractedCol += texture2D(Source_Layer, clamp(uvG + vec2(-blurRadius, blurRadius), 0.0, 1.0)).rgb;
            refractedCol *= 0.25;
        } else {
            refractedCol = texture2D(Source_Layer, clamp(uvG, 0.0, 1.0)).rgb;
        }
    } else {
        vec2 uvR = vUv + refractDir * (1.0 + caShift);
        vec2 uvB = vUv + refractDir * (1.0 - caShift);
        if (blurRadius > 0.0) {
            vec2 o0 = vec2(blurRadius, blurRadius);
            vec2 o1 = vec2(-blurRadius, -blurRadius);
            vec2 o2 = vec2(blurRadius, -blurRadius);
            vec2 o3 = vec2(-blurRadius, blurRadius);
            refractedCol.r = (texture2D(Source_Layer, clamp(uvR + o0, 0.0, 1.0)).r +
                              texture2D(Source_Layer, clamp(uvR + o1, 0.0, 1.0)).r +
                              texture2D(Source_Layer, clamp(uvR + o2, 0.0, 1.0)).r +
                              texture2D(Source_Layer, clamp(uvR + o3, 0.0, 1.0)).r) * 0.25;
            refractedCol.g = (texture2D(Source_Layer, clamp(uvG + o0, 0.0, 1.0)).g +
                              texture2D(Source_Layer, clamp(uvG + o1, 0.0, 1.0)).g +
                              texture2D(Source_Layer, clamp(uvG + o2, 0.0, 1.0)).g +
                              texture2D(Source_Layer, clamp(uvG + o3, 0.0, 1.0)).g) * 0.25;
            refractedCol.b = (texture2D(Source_Layer, clamp(uvB + o0, 0.0, 1.0)).b +
                              texture2D(Source_Layer, clamp(uvB + o1, 0.0, 1.0)).b +
                              texture2D(Source_Layer, clamp(uvB + o2, 0.0, 1.0)).b +
                              texture2D(Source_Layer, clamp(uvB + o3, 0.0, 1.0)).b) * 0.25;
        } else {
            refractedCol.r = texture2D(Source_Layer, clamp(uvR, 0.0, 1.0)).r;
            refractedCol.g = texture2D(Source_Layer, clamp(uvG, 0.0, 1.0)).g;
            refractedCol.b = texture2D(Source_Layer, clamp(uvB, 0.0, 1.0)).b;
        }
    }

    vec3 glassBody = mix(refractedCol, Tint_Color, Tint_Opacity * 0.01);

    vec3 lightDir = normalize(vec3(cosLight, sinLight, 2.0 - (Highlight_Distance * 0.02)));
    vec3 halfVec = normalize(lightDir + vec3(0.0, 0.0, 1.0));

    float shinyExponent = mix(128.0, 2.0, Softness * 0.01);
    float specularIntensity = pow(max(dot(normal, halfVec), 0.0), shinyExponent) * (Intensity * 0.02);

    float rimWeight = 1.0 - normal.z;
    float edgeHighlight = smoothstep(1.0 - (Edge_Width * 0.01), 1.0, rimWeight) * (Intensity * 0.01);
    vec3 dynamicGlassOutput = glassBody + Light_Color * (specularIntensity + edgeHighlight);

    vec3 outputColor = mix(compositeBackground, dynamicGlassOutput, glassAlpha);
    float outputAlpha = max(sceneBackground.a, glassAlpha);

    if (Edge_Blur > 0.0) {
        float edgeRegion = smoothstep(0.1, 0.9, rimWeight);
        outputColor = mix(outputColor, glassBody, edgeRegion * (Edge_Blur * 0.01));
    }

    gl_FragColor = vec4(outputColor, outputAlpha);
}
