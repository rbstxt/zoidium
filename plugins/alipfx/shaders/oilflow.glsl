precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUv;
uniform vec2 uvScale;
uniform vec2 resolution;

uniform float Oil_Amount;
uniform float Brush_Size;
uniform float Bristle_Length;
uniform float Bristle_Strength;
uniform float Bump_Depth;
uniform float Light_Intensity;
uniform float BG_Brush_Offset;
uniform float BG_Bump_Multiplier;
uniform float Glaze_Strength;
uniform float Glaze_Threshold;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
    vec2 uv = vUv;
    vec2 baseUv = uv * uvScale;
    vec2 pixel = 1.0 / max(resolution, vec2(1.0));
    vec2 pixelScaled = pixel * uvScale;

    float oilAmount = clamp(Oil_Amount * 0.01, 0.0, 1.0);
    float brushSize = max(1.0, Brush_Size);
    float bristleLength = clamp(Bristle_Length * 0.01, 0.0, 1.0);
    float bristleStrength = clamp(Bristle_Strength * 0.01, 0.0, 1.0);
    float bumpDepth = clamp(Bump_Depth * 0.01, 0.0, 1.0);
    float lightIntensity = clamp(Light_Intensity * 0.01, 0.0, 1.0);
    float bgBrushOffset = clamp(BG_Brush_Offset * 0.01, 0.0, 1.0);
    float bgBumpMult = clamp(BG_Bump_Multiplier * 0.01, 0.0, 1.0);
    float glazeStrength = clamp(Glaze_Strength * 0.01, 0.0, 1.0);
    float glazeThreshold = clamp(Glaze_Threshold / 255.0, 0.0, 1.0);

    vec2 radiusScaled = brushSize * pixelScaled;
    vec3 centerColor = texture2D(tDiffuse, baseUv).rgb;
    vec3 baseColor = centerColor;

    if (oilAmount > 0.0) {
        vec3 rightColor = texture2D(tDiffuse, baseUv + vec2(pixelScaled.x, 0.0)).rgb;
        vec3 bottomColor = texture2D(tDiffuse, baseUv + vec2(0.0, pixelScaled.y)).rgb;

        const vec3 LUMA = vec3(0.299, 0.587, 0.114);
        float lumCenter = dot(centerColor, LUMA);
        vec2 gradient = vec2(dot(rightColor, LUMA) - lumCenter, dot(bottomColor, LUMA) - lumCenter);
        float gradLen = length(gradient);
        vec2 bristleDir = gradLen > 0.001 ? (gradient / gradLen) : vec2(1.0, 0.0);

        vec2 strokeBase = bristleDir * radiusScaled * (bristleLength * 2.0);
        vec2 scatterScale = radiusScaled * (1.0 - bristleStrength * 0.8);
        float tolerance = 0.3 * (1.0 - oilAmount * 0.8);

        vec3 oilColor = vec3(0.0);
        float totalWeight = 0.0;

        for (int i = 0; i < 24; i++) {
            float fi = float(i);
            float t = fi * (1.0 / 23.0) - 0.5;
            vec2 scatter = fract(sin(fi * vec2(12.9898, 78.233)) * 43758.5453) - 0.5;
            vec2 sampleUv = baseUv + strokeBase * t + scatter * scatterScale;
            vec3 sampleColor = texture2D(tDiffuse, sampleUv).rgb;

            float diff = abs(dot(sampleColor, LUMA) - lumCenter);
            float weight = smoothstep(tolerance, 0.0, diff);

            oilColor += sampleColor * weight;
            totalWeight += weight;
        }

        vec3 paintedColor = totalWeight > 0.0 ? oilColor / totalWeight : centerColor;
        baseColor = mix(centerColor, paintedColor, oilAmount);
    }

    if (lightIntensity > 0.0) {
        if (bumpDepth > 0.0) {
            float bumpScale = bumpDepth * 3.0;
            vec2 uv150 = uv * 150.0;
            float n1 = hash(uv150);
            float n2 = hash(uv150 + vec2(1.0, 0.0));
            float n3 = hash(uv150 + vec2(0.0, 1.0));
            vec3 normal = normalize(vec3(-(n2 - n1) * bumpScale, -(n3 - n1) * bumpScale, 1.0));
            const vec3 lightDir = vec3(0.40824829, 0.40824829, 0.81649658);
            float diffuse = max(dot(normal, lightDir), 0.0);
            baseColor *= 0.6 + 0.4 * diffuse * lightIntensity;
        } else {
            baseColor *= 0.6 + 0.32659863 * lightIntensity;
        }
    } else {
        baseColor *= 0.6;
    }

    vec3 finalColor = baseColor;
    if (glazeStrength > 0.0) {
        float baseLum = dot(baseColor, vec3(0.299, 0.587, 0.114));
        float glazeMask = smoothstep(glazeThreshold - 0.05, glazeThreshold + 0.05, baseLum);
        if (glazeMask > 0.0) {
            vec2 bgOffset = vec2(hash(uv * 70.0) - 0.5, hash(uv * 70.0 + 10.0) - 0.5) * (bgBrushOffset * 3.0);
            vec3 bgColor = texture2D(tDiffuse, baseUv + bgOffset * radiusScaled).rgb;
            if (bgBumpMult > 0.0) {
                vec2 bgUvOffset = bgOffset * (brushSize * pixel);
                bgColor += (hash(uv * 100.0 + bgUvOffset * 10.0) - 0.5) * (bgBumpMult * 0.5);
            }
            finalColor = mix(baseColor, bgColor, glazeMask * glazeStrength);
        }
    }

    gl_FragColor = vec4(finalColor, 1.0);
}
