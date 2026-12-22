precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;
varying vec2 vUv;
uniform vec2 resolution;

uniform float time;
uniform float ALPHA_MODE;

const int ITERATIONS = 5;
const float SPEED = 2.0;

const float STRIP_CHARS_MIN = 3.0;
const float STRIP_CHARS_MAX = 40.0;
const float STRIP_CHAR_HEIGHT = 0.10;
const float STRIP_CHAR_WIDTH = 0.15;
const float ZCELL_SIZE = 4.0;
const float XYCELL_SIZE = 1.8;
const float BLOCK_SIZE = 8.0;

float hash(float v) {
    return fract(sin(v) * 43758.5453123);
}

float hash(vec2 v) {
    return hash(dot(v, vec2(5.3983, 5.4427)));
}

vec2 hash2(vec2 v) {
    return fract(sin(v) * 43758.5453123);
}

vec4 hash4(vec2 v) {
    vec4 p = vec4(
        dot(v, vec2(127.1, 311.7)),
        dot(v, vec2(269.5, 183.3)),
        dot(v, vec2(113.5, 271.9)),
        dot(v, vec2(246.1, 124.6))
    );
    return fract(sin(p) * 43758.5453123);
}

vec4 hash4(vec3 v) {
    vec4 p = vec4(
        dot(v, vec3(127.1, 311.7, 74.7)),
        dot(v, vec3(269.5, 183.3, 246.1)),
        dot(v, vec3(113.5, 271.9, 124.6)),
        dot(v, vec3(271.9, 269.5, 311.7))
    );
    return fract(sin(p) * 43758.5453123);
}

float rune_line_sq(vec2 p, vec2 a, vec2 b) {
    p -= a;
    b -= a;
    float h = clamp(dot(p, b) / dot(b, b), 0.0, 1.0);
    vec2 diff = p - b * h;
    return dot(diff, diff);
}

float rune(vec2 U, vec2 seed, float highlight) {
    float d2 = 1e10;
    const vec4 snaps = vec4(2.0, 3.0, 2.0, 3.0);
    const vec4 invSnaps = vec4(0.5, 1.0 / 3.0, 0.5, 1.0 / 3.0);
    for (int i = 0; i < 4; i++) {
        vec4 pos = hash4(seed);
        seed += 1.0;

        if (i == 0) pos.y = 0.0;
        else if (i == 1) pos.x = 0.999;
        else if (i == 2) pos.x = 0.0;
        else pos.y = 0.999;

        pos = (floor(pos * snaps) + 0.5) * invSnaps;
        if (pos.xy != pos.zw) {
            d2 = min(d2, rune_line_sq(U, pos.xy, pos.zw + 0.001));
        }
    }
    float d = sqrt(d2);
    return smoothstep(0.1, 0.0, d) + highlight * smoothstep(0.4, 0.0, d);
}

float random_char(vec2 outer, vec2 inner, float highlight) {
    vec2 seed = vec2(dot(outer, vec2(269.5, 183.3)), dot(outer, vec2(113.5, 271.9)));
    return rune(inner, seed, highlight);
}

vec4 rain(vec3 ro3, vec3 rd3, float t) {
    vec4 result = vec4(0.0);

    vec2 ro2 = normalize(ro3.xy);
    vec2 rd2 = normalize(rd3.xy);
    vec2 invRd2 = 1.0 / rd2;

    bool prefer_dx = abs(rd2.x) > abs(rd2.y);
    float inv_t3_to_t2 = prefer_dx ? rd2.x / rd3.x : rd2.y / rd3.y;

    ivec3 cell_side = ivec3(step(0.0, rd3));
    ivec3 cell_shift = ivec3(sign(rd3));

    float t2 = 0.0;
    ivec2 next_cell = ivec2(floor(ro2 / XYCELL_SIZE));
    const float target_rad = STRIP_CHAR_WIDTH * 0.5;
    const float inv_target_rad = 1.0 / target_rad;

    for (int i = 0; i < ITERATIONS; i++) {
        ivec2 cell = next_cell;
        float t2s = t2;

        vec2 side = vec2(next_cell + cell_side.xy) * XYCELL_SIZE;
        vec2 t2_side = (side - ro2) * invRd2;
        if (t2_side.x < t2_side.y) {
            t2 = t2_side.x;
            next_cell.x += cell_shift.x;
        } else {
            t2 = t2_side.y;
            next_cell.y += cell_shift.y;
        }

        vec2 cell_in_block = fract(vec2(cell) * (1.0 / BLOCK_SIZE));
        if (cell_in_block.x < 0.1 && cell_in_block.y < 0.1) {
            continue;
        }

        float pos_z = ro3.z + rd3.z * (t2s * inv_t3_to_t2);
        float xycell_hash = hash(vec2(cell));
        float x2 = xycell_hash * xycell_hash;
        float x4 = x2 * x2;
        float x8 = x4 * x4;
        float z_shift = xycell_hash * 11.0 - t * (0.5 + xycell_hash + x2 + x8 * x8 * 3.0);
        float char_z_shift = floor(z_shift * (1.0 / STRIP_CHAR_HEIGHT));
        z_shift = char_z_shift * STRIP_CHAR_HEIGHT;
        int zcell = int(floor((pos_z - z_shift) * (1.0 / ZCELL_SIZE)));

        for (int j = 0; j < 2; j++) {
            vec4 cell_hash = hash4(vec3(float(cell.x), float(cell.y), float(zcell)));
            vec2 target = vec2(cell) * XYCELL_SIZE + target_rad + cell_hash.xy * (XYCELL_SIZE - STRIP_CHAR_WIDTH);

            vec2 s = target - ro2;
            float tmin = dot(s, rd2);
            if (tmin >= t2s && tmin <= t2) {
                float u = s.x * rd2.y - s.y * rd2.x;
                if (abs(u) < target_rad) {
                    float chars_count = cell_hash.w * (STRIP_CHARS_MAX - STRIP_CHARS_MIN) + STRIP_CHARS_MIN;
                    float target_length = chars_count * STRIP_CHAR_HEIGHT;
                    float target_z = (float(zcell) * ZCELL_SIZE + z_shift) + cell_hash.z * (ZCELL_SIZE - target_length);
                    float z = ro3.z + rd3.z * (tmin * inv_t3_to_t2);
                    float v = (z - target_z) / target_length;
                    if (v >= 0.0 && v < 1.0) {
                        vec4 cell_hash2 = fract(cell_hash * vec4(127.1, 311.7, 271.9, 124.6));
                        float vc = v * chars_count;
                        float c = floor(vc);
                        vec2 char_hash = hash2(vec2(c + char_z_shift, cell_hash2.x));
                        if (char_hash.x >= 0.1 || c == 0.0) {
                            float q = fract(vc);
                            float cy2 = char_hash.y * char_hash.y;
                            float time_factor = floor(c == 0.0 ? t * 5.0 :
                                t * (cell_hash2.z + cell_hash2.w * cell_hash2.w * 4.0 * (cy2 * cy2)));
                            float a = random_char(vec2(char_hash.x, time_factor),
                                                  vec2((u * inv_target_rad + 1.0) * 0.5, q),
                                                  max(1.0, 3.0 - c * 0.5) * 0.2);
                            a *= clamp((chars_count - 0.5 - c) * 0.5, 0.0, 1.0);
                            if (a > 0.0) {
                                float att = 0.06 * tmin * inv_t3_to_t2;
                                float attenuation = 1.0 + att * att;
                                vec3 c_col = (c == 0.0 ? vec3(0.67, 1.0, 0.82) : vec3(0.25, 0.80, 0.40)) / attenuation;
                                float a1 = result.a;
                                result.a = a1 + (1.0 - a1) * a;
                                result.xyz = (result.xyz * a1 + c_col * (1.0 - a1) * a) / result.a;
                                if (result.a > 0.98) return result;
                            }
                        }
                    }
                }
            }
            zcell += cell_shift.z;
        }
    }
    return result;
}

void main() {
    vec2 uv = (vUv * 2.0 - 1.0) * (resolution / max(resolution.y, 1.0));
    float t = time * SPEED;

    vec3 rd = vec3(uv.x, 2.0, uv.y);
    vec3 ro = rd * 0.2;
    rd = normalize(rd);

    vec4 rain_out = rain(ro, rd, t);

    if (ALPHA_MODE > 0.5) {
        vec4 background = texture2D(tDiffuse, vUvScaled);
        gl_FragColor = vec4(mix(background.rgb, rain_out.xyz, rain_out.a), background.a);
    } else {
        gl_FragColor = vec4(rain_out.xyz * rain_out.a, 1.0);
    }
}
