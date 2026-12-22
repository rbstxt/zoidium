precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;

uniform float Property;   // 1:R, 2:G, 3:B, 4:A, 5:Luma, 6:Lightness
uniform float Softness;   // Single slider: controls fusion + displacement
uniform float CutAway;    // AE-style 0..100 or normalized 0..1

varying vec2 vUvScaled;

float getChannel(vec4 c) {
    int p = int(Property + 0.1);
    if (p == 1) return c.r;
    if (p == 2) return c.g;
    if (p == 3) return c.b;
    if (p == 4) return c.a;
    if (p == 5) return dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
    if (p == 6) {
        float mx = max(max(c.r,c.g), c.b);
        float mn = min(min(c.r,c.g), c.b);
        return 0.5 * (mx + mn);
    }
    return c.a;
}

float srcField(vec2 uv) { return getChannel(texture2D(tDiffuse, uv)); }

void blobFields(vec2 uv, out float centerField, out float xField, out float yField) {
    vec2 texel = 1.0 / resolution;
    if (Softness <= 0.0) {
        centerField = srcField(uv);
        xField = srcField(uv + vec2(texel.x, 0.0));
        yField = srcField(uv + vec2(0.0, texel.y));
        return;
    }

    float centerValue = 0.0;
    float xValue = 0.0;
    float yValue = 0.0;
    float centerSum = 0.0;
    float xSum = 0.0;
    float ySum = 0.0;
    float wsum = 0.0;

    for (int x = -2; x <= 3; ++x) {
        float fx = float(x);
        float wxCenter = (x <= 2) ? exp(-fx * fx * 0.35) : 0.0;
        float fxShift = fx - 1.0;
        float wxShift = (x >= -1) ? exp(-fxShift * fxShift * 0.35) : 0.0;

        for (int y = -2; y <= 3; ++y) {
            float fy = float(y);
            float wyCenter = (y <= 2) ? exp(-fy * fy * 0.35) : 0.0;
            float fyShift = fy - 1.0;
            float wyShift = (y >= -1) ? exp(-fyShift * fyShift * 0.35) : 0.0;

            vec2 o = vec2(fx, fy);
            float v = getChannel(texture2D(tDiffuse, uv + o * texel));
            if (x == 0 && y == 0) centerValue = v;
            if (x == 1 && y == 0) xValue = v;
            if (x == 0 && y == 1) yValue = v;

            float wCenter = wxCenter * wyCenter;
            float wX = wxShift * wyCenter;
            float wY = wxCenter * wyShift;
            centerSum += v * wCenter;
            xSum += v * wX;
            ySum += v * wY;
            if (x <= 2 && y <= 2) wsum += wCenter;
        }
    }

    float s = clamp(Softness, 0.0, 100.0);
    float fuse = 1.0 - exp(-s * 0.06);
    centerField = mix(centerValue, centerSum / wsum, fuse);
    xField = mix(xValue, xSum / wsum, fuse);
    yField = mix(yValue, ySum / wsum, fuse);
}

float normalizeCut(float c) { return (c > 1.0) ? clamp(c * 0.01, 0.0, 1.0) : clamp(c, 0.0, 1.0); }

void main() {
    vec2 uv = vUvScaled;
    float h;
    float xField;
    float yField;
    blobFields(uv, h, xField, yField);
    float cut = normalizeCut(CutAway);
    float feather = 0.004;

    float mask = (CutAway <= 0.001) ? 1.0 : smoothstep(cut - feather, cut + feather, h);
    if (mask <= 0.0) {
        gl_FragColor = texture2D(tDiffuse, uv);
        return;
    }

    // Strong displacement even at Softness = 20
    float heightFactor = clamp(Softness * 0.05, 0.0, 5.0); // more aggressive scaling

    // Displacement for blob depth
    vec3 N = normalize(vec3(-(xField - h) * 28.0, -(yField - h) * 28.0, 1.0));
    vec2 displacedUV = uv + N.xy * heightFactor * 0.002;
    vec4 src = texture2D(tDiffuse, displacedUV);

    // AE-style shading: darken for contour
    vec3 L = normalize(vec3(-0.55, -0.75, 1.0));
    float diff = max(dot(N, L), 0.0);
    vec3 shading = vec3(1.0 - diff * 0.3);

    vec3 outRgb = mix(src.rgb, src.rgb * shading, mask);
    float outA = src.a;

    gl_FragColor = vec4(outRgb, outA);
}
