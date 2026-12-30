// All bandpass levels in one atlas from the recursive pair pyramid.
uniform sampler2D uCurrent, uOther, uP1, uP2, uP3, uP4, uP5;
uniform vec4 uBox0, uBox1, uBox2, uBox3, uBox4, uBox5;
uniform int uLevels;
const vec4 LIGHT = vec4(0.3, 0.59, 0.11, 0.5);
bool inBox(vec2 fc, vec4 box) {
    return all(greaterThan(fc, box.xy - 1.0)) && all(lessThan(fc, box.xy + box.zw + 1.0));
}
vec4 computeBand(sampler2D fine, sampler2D coarse, vec2 p, vec2 texel, bool hasCoarse) {
    vec2 dx = vec2(texel.x, 0.0), dy = vec2(0.0, texel.y);
    vec2 c = texture2D(fine, p).rg;
    float r = texture2D(fine, p + dx).r, l = texture2D(fine, p - dx).r;
    float u = texture2D(fine, p + dy).r, d = texture2D(fine, p - dy).r;
    if (hasCoarse) {
        c -= texture2D(coarse, p).rg;
        r -= texture2D(coarse, p + dx).r; l -= texture2D(coarse, p - dx).r;
        u -= texture2D(coarse, p + dy).r; d -= texture2D(coarse, p - dy).r;
    }
    return vec4(0.5 * (r - l), 0.5 * (u - d), c);
}
void main() {
    vec2 fc = gl_FragCoord.xy;
    gl_FragColor = vec4(0.0);
    if (inBox(fc, uBox0)) {
        vec2 texel = 1.0 / uBox0.zw, p = clamp((fc - uBox0.xy) * texel, 0.5 * texel, 1.0 - 0.5 * texel);
        vec2 dx = vec2(texel.x, 0.0), dy = vec2(0.0, texel.y);
        vec2 c = vec2(dot(texture2D(uCurrent, p), LIGHT), dot(texture2D(uOther, p), LIGHT));
        float r = dot(texture2D(uCurrent, p + dx), LIGHT), l = dot(texture2D(uCurrent, p - dx), LIGHT);
        float u = dot(texture2D(uCurrent, p + dy), LIGHT), d = dot(texture2D(uCurrent, p - dy), LIGHT);
        if (uLevels > 1) {
            c -= texture2D(uP1, p).rg;
            r -= texture2D(uP1, p + dx).r; l -= texture2D(uP1, p - dx).r;
            u -= texture2D(uP1, p + dy).r; d -= texture2D(uP1, p - dy).r;
        }
        gl_FragColor = vec4(0.5 * (r - l), 0.5 * (u - d), c);
    } else if (uLevels > 1 && inBox(fc, uBox1)) {
        vec2 texel = 1.0 / uBox1.zw, p = clamp((fc - uBox1.xy) * texel, 0.5 * texel, 1.0 - 0.5 * texel);
        gl_FragColor = computeBand(uP1, uP2, p, texel, uLevels > 2);
    } else if (uLevels > 2 && inBox(fc, uBox2)) {
        vec2 texel = 1.0 / uBox2.zw, p = clamp((fc - uBox2.xy) * texel, 0.5 * texel, 1.0 - 0.5 * texel);
        gl_FragColor = computeBand(uP2, uP3, p, texel, uLevels > 3);
    } else if (uLevels > 3 && inBox(fc, uBox3)) {
        vec2 texel = 1.0 / uBox3.zw, p = clamp((fc - uBox3.xy) * texel, 0.5 * texel, 1.0 - 0.5 * texel);
        gl_FragColor = computeBand(uP3, uP4, p, texel, uLevels > 4);
    } else if (uLevels > 4 && inBox(fc, uBox4)) {
        vec2 texel = 1.0 / uBox4.zw, p = clamp((fc - uBox4.xy) * texel, 0.5 * texel, 1.0 - 0.5 * texel);
        gl_FragColor = computeBand(uP4, uP5, p, texel, uLevels > 5);
    } else if (uLevels > 5 && inBox(fc, uBox5)) {
        vec2 texel = 1.0 / uBox5.zw, p = clamp((fc - uBox5.xy) * texel, 0.5 * texel, 1.0 - 0.5 * texel);
        gl_FragColor = computeBand(uP5, uP5, p, texel, false);
    }
}
