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
#define BOTH_SIDE        6    // ±lattice steps for large 2D radii
#define BOTH_COUNT       13   // 2 * BOTH_SIDE + 1
#define BOTH_ROT_C       0.9925461516
#define BOTH_ROT_S       0.1218693434

// ---- int helpers ----
int imin_int(int a, int b) { return (a < b) ? a : b; }
int iabs_int(int x) { return (x < 0) ? -x : x; }

const float EPS = 1e-6;

// ---- robust decoder for Blur_Dimensions ----
int decodeDim(float v) {
    // [0, 0.5) => 0 (Both), [0.5, 1.5) => 1 (Horizontal), else 2 (Vertical)
    if (v < 0.5) return 0;
    else if (v < 1.5) return 1;
    else return 2;
}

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
    vec3  accPremul = c0.rgb * c0.a;
    float accAlpha  = c0.a;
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
            vec4 p = sample_clamped(uv + o);
            vec4 n = sample_clamped(uv - o);
            accPremul += (p.rgb * p.a + n.rgb * n.a) * w;
            accAlpha  += (p.a + n.a) * w;
        } else {
            vec2 up = uv + o, un = uv - o;
            if (inside01(up)) {
                vec4 p = texture2D(tDiffuse, up);
                accPremul += (p.rgb * p.a) * w;
                accAlpha  += p.a * w;
            }
            if (inside01(un)) {
                vec4 n = texture2D(tDiffuse, un);
                accPremul += (n.rgb * n.a) * w;
                accAlpha  += n.a * w;
            }
        }

        wSum += 2.0 * w;
        wa *= ra;
        wb *= rb;
        ra *= pairRatioStep;
        rb *= pairRatioStep;
    }

    vec3 premul = accPremul / max(wSum, EPS);
    float a     = accAlpha  / max(wSum, EPS);
    vec3 rgb    = premul / max(a, EPS);
    return vec4(rgb, a);
}

// ============================ BOTH (H & V) ============================
// Exact 2D; still heavy. Uses symmetry + recurrence to reduce ALU work.
// NOTE: For speed, prefer two 1D passes with this same shader.
vec4 blurBoth_full(vec2 uv, vec2 texelSize, float sigma, bool repeatEdges) {
    int r = int(ceil(3.0 * sigma));
    r = imin_int(r, MAX_RADIUS_BOTH);

    float invSigma2 = 1.0 / max(sigma * sigma, 1e-12);
    int side = imin_int(r, BOTH_SIDE);
    float width = float(r);
    float baseSpacing = width / float(side);

    // A slightly rotated lattice has the same radial Gaussian weights, but its
    // missing-texel pattern does not line up with the pixel rows and columns.
    // Shrinking the outer lattice trades a little of the faint tail for much
    // denser coverage of the strong part of the kernel. Dense small radii
    // remain axis-aligned and exact.
    float coarse = smoothstep(1.0, 2.0, baseSpacing);
    float compressedWidth = max(1.0, min(width - 1.4, 2.45 * sigma));
    float sampleWidth = mix(width, compressedWidth, coarse);
    float spacing = sampleWidth / float(side);
    float rotC = mix(1.0, BOTH_ROT_C, coarse);
    float rotS = mix(0.0, BOTH_ROT_S, coarse);

    float x0 = -sampleWidth;
    float xRatio = exp(-(2.0 * x0 * spacing + spacing * spacing) * 0.5 * invSigma2);
    float ratioStep = exp(-spacing * spacing * invSigma2);
    float xWeight = exp(-x0 * x0 * 0.5 * invSigma2);

    float sum1D = 0.0;
    float nw = xWeight;
    float nr = xRatio;
    for (int i = 0; i < BOTH_COUNT; ++i) {
        if (i > 2 * side) break;
        sum1D += nw;
        nw *= nr;
        nr *= ratioStep;
    }
    float norm2D = max(sum1D * sum1D, EPS);

    vec2 xStep = vec2(rotC * texelSize.x, rotS * texelSize.y) * spacing;
    vec2 yStep = vec2(-rotS * texelSize.x, rotC * texelSize.y) * spacing;
    vec2 rowUV = uv - (xStep + yStep) * float(side);

    vec3 accPremul = vec3(0.0);
    float accAlpha = 0.0;

    float wy = xWeight;
    float ry = xRatio;
    if (r > BOTH_SIDE) {
        // Large radii always use the full lattice. Constant trip counts let the
        // shader compiler flatten the loop instead of paying for a dynamic
        // break around every texture read.
        for (int iy = 0; iy < BOTH_COUNT; ++iy) {
            float wx = xWeight;
            float rx = xRatio;
            vec2 u = rowUV;
            for (int ix = 0; ix < BOTH_COUNT; ++ix) {
                float keep = 1.0;
                if (!repeatEdges) {
                    vec2 inside = step(vec2(0.0), u) * step(u, vec2(1.0));
                    keep = inside.x * inside.y;
                }
                vec4 smp = texture2D(tDiffuse, clamp(u, vec2(0.0), vec2(1.0)));
                float w = wx * wy * keep;
                accPremul += (smp.rgb * smp.a) * w;
                accAlpha += smp.a * w;

                wx *= rx;
                rx *= ratioStep;
                u += xStep;
            }

            wy *= ry;
            ry *= ratioStep;
            rowUV += yStep;
        }
    } else {
        // Small radii are dense and exact, so stop at the real radius.
        for (int iy = 0; iy < BOTH_COUNT; ++iy) {
            if (iy > 2 * side) break;

            float wx = xWeight;
            float rx = xRatio;
            vec2 u = rowUV;
            for (int ix = 0; ix < BOTH_COUNT; ++ix) {
                if (ix > 2 * side) break;
                float keep = 1.0;
                if (!repeatEdges) {
                    vec2 inside = step(vec2(0.0), u) * step(u, vec2(1.0));
                    keep = inside.x * inside.y;
                }
                vec4 smp = texture2D(tDiffuse, clamp(u, vec2(0.0), vec2(1.0)));
                float w = wx * wy * keep;
                accPremul += (smp.rgb * smp.a) * w;
                accAlpha += smp.a * w;

                wx *= rx;
                rx *= ratioStep;
                u += xStep;
            }

            wy *= ry;
            ry *= ratioStep;
            rowUV += yStep;
        }
    }

    vec3 premul = accPremul / norm2D;
    float a = accAlpha / norm2D;
    vec3 rgb = premul / max(a, EPS);
    return vec4(rgb, a);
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
