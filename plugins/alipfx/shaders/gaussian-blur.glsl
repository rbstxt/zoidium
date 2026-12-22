precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2      uvScale;
uniform vec2      resolution;
varying vec2      vUvScaled;

// ===== Dynamic properties =====
uniform float Blurriness;           // σ in pixels (AE-style)
uniform float Blur_Dimensions;      // 0=Both, 1=Horizontal, 2=Vertical
uniform float Repeat_Edge_Pixels;   // 0=Off, 1=On

// ===== Performance caps (tune to taste) =====
#define MAX_RADIUS_1D   128   // Max ±radius for 1D
#define MAX_RADIUS_BOTH  24   // Max ±radius for 2D (heavy)
#define MAX_TAPS_BOTH    24   // Taps per axis at that radius

// ---- int helpers ----
int imin_int(int a, int b) { return (a < b) ? a : b; }

const float EPS = 1e-6;

// ---- robust decoder for Blur_Dimensions ----
int decodeDim(float v) {
    // [0, 0.5) => 0 (Both), [0.5, 1.5) => 1 (Horizontal), else 2 (Vertical)
    if (v < 0.5) return 0;
    else if (v < 1.5) return 1;
    else return 2;
}

// The input is premultiplied, so the sums below blur color and alpha together.
// ============================ Sampling helpers ============================
vec4 sample_clamped(vec2 uv) {
    return texture2D(tDiffuse, clamp(uv, vec2(0.0), vec2(1.0)));
}

bool inside01(vec2 uv) {
    return !(any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))));
}
vec4 sample_if_inside(vec2 uv) {
    return inside01(uv) ? texture2D(tDiffuse, uv) : vec4(0.0);
}

// ============================ FULL 1D (H or V) ============================
// Uses **Gaussian recurrence** so we do only 2 exponentials total per fragment.
// w0 = 1
// r1 = exp(-(2*1-1)/(2σ^2)) = exp(-1/(2σ^2))
// step = exp(-1/σ^2)
// w_i = w_{i-1} * r_i ; r_{i+1} = r_i * step
vec4 blur1D_full(vec2 uv, vec2 stepUV, float sigma, bool repeatEdges) {
    int r = int(ceil(3.0 * sigma));
    r = imin_int(r, MAX_RADIUS_1D);

    // Center
    vec4  c0 = repeatEdges ? sample_clamped(uv) : sample_if_inside(uv);
    vec4  acc  = c0;
    float wSum      = 1.0;

    // One bilinear tap represents the neighbouring pair (1,2), (3,4), ... .
    // The tap position is the Gaussian-weighted average of the pair.
    float invSigma2 = 1.0 / max(sigma * sigma, 1e-12);
    float pairRatioStep = exp(-4.0 * invSigma2);
    float wa = exp(-0.5 * invSigma2); // weight at 1
    float wb = exp(-2.0 * invSigma2); // weight at 2
    float ra = exp(-4.0 * invSigma2); // ratio from 1 to 3
    float rb = exp(-6.0 * invSigma2); // ratio from 2 to 4

    for (int pair = 0; pair < 64; ++pair) {
        float af = float(pair * 2 + 1);
        if (af > float(r)) break;
        float bf = af + 1.0;
        float bw = (bf <= float(r)) ? wb : 0.0;
        float w = wa + bw;
        float pos = (af * wa + bf * bw) / max(w, EPS);
        vec2 o = pos * stepUV;

        if (repeatEdges) {
            acc += (sample_clamped(uv + o) + sample_clamped(uv - o)) * w;
        } else {
            acc += (sample_if_inside(uv + o) + sample_if_inside(uv - o)) * w;
        }

        wSum += 2.0 * w;
        wa *= ra;
        wb *= rb;
        ra *= pairRatioStep;
        rb *= pairRatioStep;
    }

    return acc / wSum;
}

// ============================ BOTH (H & V) ============================
// Radii up to 6 read every texel. Larger radii put each tap between two texels
// in both directions: linear filtering then averages 2x2 texels, so a quarter
// of the reads still covers all of them.
vec4 blurBoth_full(vec2 uv, vec2 texelSize, float sigma, bool repeatEdges) {
    int r = imin_int(int(ceil(3.0 * sigma)), MAX_RADIUS_BOTH);
    bool paired = r > 6;
    float spacing = paired ? 2.0 : 1.0;
    int count = paired ? 2 * int(ceil(0.5 * min(float(r), 2.6 * sigma))) : 2 * r + 1;
    float x0 = paired ? 0.5 - float(count) : -float(r);

    // Gaussian recurrence along one axis; both axes share it.
    float inv = 0.5 / max(sigma * sigma, 1e-12);
    float weight0 = exp(-x0 * x0 * inv);
    float ratio0 = exp(-(2.0 * x0 + spacing) * spacing * inv);
    float ratioStep = exp(-2.0 * spacing * spacing * inv);

    vec4 acc = vec4(0.0);
    float total = 0.0;
    float wy = weight0;
    float ry = ratio0;
    vec2 u = uv + x0 * texelSize;
    for (int iy = 0; iy < MAX_TAPS_BOTH; ++iy) {
        if (iy >= count) break;
        float wx = wy * weight0;
        float rx = ratio0;
        u.x = uv.x + x0 * texelSize.x;
        for (int ix = 0; ix < MAX_TAPS_BOTH; ++ix) {
            if (ix >= count) break;
            acc += (repeatEdges ? sample_clamped(u) : sample_if_inside(u)) * wx;
            total += wx;
            wx *= rx;
            rx *= ratioStep;
            u.x += spacing * texelSize.x;
        }
        wy *= ry;
        ry *= ratioStep;
        u.y += spacing * texelSize.y;
    }
    return acc / total;
}

void main() {
    vec2 texelSize = 1.0 / max(resolution, vec2(1.0));
    vec2 uv        = vUvScaled;

    float sigma = max(Blurriness, 0.0);
    if (sigma <= 0.0) {
        gl_FragColor = texture2D(tDiffuse, uv);
        return;
    }

    int  dim = decodeDim(Blur_Dimensions);
    bool rep = (Repeat_Edge_Pixels >= 0.5);

    // 1D step per pixel
    vec2 stepH = vec2(texelSize.x, 0.0);
    vec2 stepV = vec2(0.0, texelSize.y);

    vec4 color;
    if (dim == 1) {
        // Horizontal
        color = blur1D_full(uv, stepH, sigma, rep);
    } else if (dim == 2) {
        // Vertical
        color = blur1D_full(uv, stepV, sigma, rep);
    } else {
        // Both (still heavy; prefer two passes for speed)
        color = blurBoth_full(uv, texelSize, sigma, rep);
    }

    gl_FragColor = color;
}
