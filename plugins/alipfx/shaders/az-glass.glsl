precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;

uniform float Property;
uniform float Softness;
uniform float Height;
uniform float Displacement;

varying vec2 vUvScaled;

float pickProperty(vec4 c, int p) {
    if (p == 1) return c.r;
    if (p == 2) return c.g;
    if (p == 3) return c.b;
    if (p == 4) return c.a;
    if (p == 5) return dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
    float mx = max(max(c.r, c.g), c.b);
    float mn = min(min(c.r, c.g), c.b);
    return (mx + mn) * 0.5;
}

vec3 surfaceNormal(vec2 uv, vec2 px) {
    if (Height == 0.0) return vec3(0.0, 0.0, 1.0);

    int p = int(Property + 0.5);
    float hL = pickProperty(texture2D(tDiffuse, uv - vec2(px.x, 0.0)), p);
    float hR = pickProperty(texture2D(tDiffuse, uv + vec2(px.x, 0.0)), p);
    float hD = pickProperty(texture2D(tDiffuse, uv - vec2(0.0, px.y)), p);
    float hU = pickProperty(texture2D(tDiffuse, uv + vec2(0.0, px.y)), p);

    vec2 grad;
    if (Softness == 0.0) {
        grad = vec2(hR - hL, hU - hD) * 0.5;
    } else {
        float hLL = pickProperty(texture2D(tDiffuse, uv - vec2(2.0 * px.x, 0.0)), p);
        float hRR = pickProperty(texture2D(tDiffuse, uv + vec2(2.0 * px.x, 0.0)), p);
        float hDD = pickProperty(texture2D(tDiffuse, uv - vec2(0.0, 2.0 * px.y)), p);
        float hUU = pickProperty(texture2D(tDiffuse, uv + vec2(0.0, 2.0 * px.y)), p);
        float hLU = pickProperty(texture2D(tDiffuse, uv + vec2(-px.x,  px.y)), p);
        float hRU = pickProperty(texture2D(tDiffuse, uv + vec2( px.x,  px.y)), p);
        float hLD = pickProperty(texture2D(tDiffuse, uv + vec2(-px.x, -px.y)), p);
        float hRD = pickProperty(texture2D(tDiffuse, uv + vec2( px.x, -px.y)), p);

        // Center pixel cancels in both (bR - bL) and (bU - bD).
        float blurDiffX = (hRR - hLL + (hRU + hRD) - (hLU + hLD)) * 0.25;
        float blurDiffY = (hUU - hDD + (hLU + hRU) - (hLD + hRD)) * 0.25;
        vec2 rawDiff = vec2(hR - hL, hU - hD);
        vec2 blurDiff = vec2(blurDiffX, blurDiffY);

        if (Softness > 0.0) {
            grad = mix(rawDiff, blurDiff, clamp(Softness, 0.0, 1.0)) * 0.5;
        } else {
            float k = clamp(-Softness, 0.0, 1.0);
            grad = (rawDiff + k * (rawDiff - blurDiff)) * 0.5;
        }
    }

    return normalize(vec3(-grad * (Height * 0.1), 1.0));
}

void main() {
    vec2 uv = vUvScaled;
    vec2 safeRes = max(resolution, vec2(1.0));
    vec3 n = surfaceNormal(uv, 1.0 / safeRes);

    vec2 offset = Displacement != 0.0 ? n.xy * (Displacement / safeRes.y) : vec2(0.0);
    vec4 base = texture2D(tDiffuse, uv + offset);

    float edge = smoothstep(0.015, 0.12, length(n.xy));

    const vec3 lightDir = vec3(-0.32444284, -0.48666426, 0.81110711);
    const vec3 halfDir  = vec3(-0.17074694, -0.25612041, 0.95143579);

    float diff = max(dot(n, lightDir), 0.0) * edge;
    float s = max(dot(n, halfDir), 0.0);
    s *= s; s *= s; s *= s; s *= s; s *= s; s *= s;
    float spec = s * edge;

    float om = 1.0 - max(n.z, 0.0);
    float fresnel = om * om * om;

    vec3 result = base.rgb * 0.9 + diff * 0.35 + spec * 1.2 + fresnel * 0.4;
    gl_FragColor = vec4(result, base.a);
}
