precision highp float;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float uPatternType;
uniform float uInvert;
uniform float uContrast;
uniform float uOverflow;

uniform float uDisperse;
uniform float uSize;
uniform vec2 uOffset;

uniform float uEnableTiling;
uniform vec2 uCellsTiling;

uniform float uEvolution;
uniform float uCycleEvolution;
uniform float uCycle;
uniform float uSeed;

float fmod(float x, float y) {
    if (y == 0.0) return x;
    return x - y * floor(x / y);
}

vec2 fmod2(vec2 x, vec2 y) {
    return vec2(fmod(x.x, y.x), fmod(x.y, y.y));
}

float hashZ(vec2 p, float seedScale) {
    return fract(sin(dot(p, vec2(419.2, 371.9))) * seedScale);
}

vec2 hash2(vec2 p, float seedScale) {
    vec2 q = vec2(dot(p, vec2(127.1, 311.7)),
                  dot(p, vec2(269.5, 183.3)));
    return fract(sin(q) * seedScale);
}

vec3 cellularNoise(vec2 uv, float time, float seedScale, bool needId) {
    vec2 i_st = floor(uv);
    vec2 f_st = fract(uv);

    float m_dist = 100.0;
    float m_dist2 = 100.0;
    vec2 bestCoord = i_st;
    float disp = 0.5 * uDisperse;
    bool tiling = uEnableTiling > 0.5;

    for (float y = -1.0; y <= 1.0; y += 1.0) {
        for (float x = -1.0; x <= 1.0; x += 1.0) {
            vec2 neighbor = vec2(x, y);
            vec2 tiledCoord = i_st + neighbor;
            if (tiling) {
                tiledCoord = fmod2(tiledCoord, uCellsTiling);
            }

            vec2 pointHash = hash2(tiledCoord, seedScale);
            vec2 point = 0.5 + disp * sin(time + 6.2831 * pointHash);
            vec2 diff = neighbor + point - f_st;
            float d2 = dot(diff, diff);

            if (d2 < m_dist) {
                m_dist2 = m_dist;
                m_dist = d2;
                bestCoord = tiledCoord;
            } else if (d2 < m_dist2) {
                m_dist2 = d2;
            }
        }
    }

    float m_id = needId ? hashZ(bestCoord, seedScale) : 0.0;
    return vec3(sqrt(m_dist), sqrt(m_dist2), m_id);
}

void main() {
    vec2 uv = vUvScaled + uOffset;

    if (uEnableTiling > 0.5) {
        uv *= uCellsTiling;
    } else {
        uv *= (uSize * 0.1);
    }

    float time = uEvolution;
    if (uCycleEvolution > 0.5 && uCycle > 0.0) {
        time = fmod(time, uCycle);
    }

    float seedScale = 43758.5453 + uSeed;
    float val = 0.0;

    if (uPatternType >= 2.5 && uPatternType < 3.5) {
        vec2 staticGrid = floor(uv);
        if (uEnableTiling > 0.5) staticGrid = fmod2(staticGrid, uCellsTiling);
        val = hashZ(staticGrid, seedScale);
    } else {
        bool needId = (uPatternType >= 1.5 && uPatternType < 2.5) ||
                      (uPatternType >= 4.5 && uPatternType < 6.5);
        vec3 noise = cellularNoise(uv, time, seedScale, needId);
        float f1 = noise.x;
        float f2 = noise.y;
        float cellID = noise.z;

        if (uPatternType < 0.5) {
            val = 1.0 - f1;
        } else if (uPatternType < 1.5) {
            val = f1;
        } else if (uPatternType < 2.5) {
            val = cellID;
        } else if (uPatternType < 4.5) {
            val = f2 - f1;
        } else if (uPatternType < 5.5) {
            val = (1.0 - (f2 - f1)) * cellID;
        } else if (uPatternType < 6.5) {
            val = (f1 + cellID) * 0.5;
        } else if (uPatternType < 7.5) {
            val = (f1 + f2) * 0.5;
        } else {
            val = smoothstep(0.0, 0.1, f2 - f1);
        }
    }

    val = (val - 0.5) * uContrast + 0.5;

    if (uOverflow < 0.5) {
        val = clamp(val, 0.0, 1.0);
    } else if (uOverflow < 1.5) {
        val = smoothstep(0.0, 1.0, val);
    } else {
        float temp = fmod(abs(val), 2.0);
        if (temp > 1.0) temp = 2.0 - temp;
        val = temp;
    }

    if (uInvert > 0.5) {
        val = 1.0 - val;
    }

    gl_FragColor = vec4(vec3(val), 1.0);
}
