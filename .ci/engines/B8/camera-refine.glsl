// Refines the coarse camera estimate in one 1x1 pass via IRLS Gauss-Newton.
uniform sampler2D uCenter, uBand;
uniform vec4 uCell0, uCell1, uCell2;
uniform vec2 uTexel0, uTexel1, uTexel2;
uniform float uAspect;
const vec2 GRID = vec2(18.0, 10.0);
vec4 evalCost(vec4 cam) {
    vec2 aspect = vec2(uAspect, 1.0);
    bool inv = cam.x > 0.0;
    float zoom = inv ? -cam.x : cam.x, angle = inv ? -cam.y : cam.y;
    vec2 turn = exp(zoom) * vec2(cos(angle), sin(angle));
    vec2 gxStep = vec2(turn.x, turn.y * uAspect) / GRID.x;
    vec2 gyStep = vec2(-turn.y / uAspect, turn.x) / GRID.y;
    vec2 shift = inv ? vec2(-turn.x * cam.z + turn.y * cam.w, -turn.y * cam.z - turn.x * cam.w) : cam.zw;
    vec2 origin = 0.5 + shift / aspect - 0.5 * (GRID.x * gxStep + GRID.y * gyStep);
    float diff = 0.0, count = 0.0;
    vec2 sq = vec2(0.0);
    for (int y = 0; y < 10; y++) {
        float fy = float(y) + 0.5;
        vec2 row = origin + fy * gyStep;
        for (int x = 0; x < 18; x++) {
            float fx = float(x) + 0.5;
            vec2 g = vec2(fx, fy) / GRID, w = row + fx * gxStep;
            vec2 p = inv ? w : g, q = inv ? g : w;
            if (any(greaterThan(abs(w - 0.5), vec2(0.5)))) continue;
            vec2 v = vec2(texture2D(uBand, p * uCell1.xy + uCell1.zw).b, texture2D(uBand, q * uCell1.xy + uCell1.zw).a);
            diff += (v.x - v.y) * (v.x - v.y);
            sq += v * v;
            count += 1.0;
        }
    }
    float cost = 1.0, share = count / 180.0;
    if (share > 0.25) cost = min(1.0, diff / (sq.x + sq.y + 0.00002 * count)) + 0.1 * (1.0 - share);
    return vec4(cost + 0.01 * dot(cam, cam), 0.0, 0.0, 0.0);
}
vec4 gnStep(vec4 cam, int level) {
    vec2 aspect = vec2(uAspect, 1.0);
    vec2 texel = level == 0 ? uTexel0 : level == 1 ? uTexel1 : uTexel2;
    vec2 invScale = 1.0 / (texel * aspect);
    bool inv = cam.x > 0.0;
    float zoom = inv ? -cam.x : cam.x, angle = inv ? -cam.y : cam.y;
    vec2 turn = exp(zoom) * vec2(cos(angle), sin(angle));
    vec2 gxStep = vec2(turn.x, turn.y * uAspect) / GRID.x;
    vec2 gyStep = vec2(-turn.y / uAspect, turn.x) / GRID.y;
    vec2 shift = inv ? vec2(-turn.x * cam.z + turn.y * cam.w, -turn.y * cam.z - turn.x * cam.w) : cam.zw;
    vec2 origin = 0.5 + shift / aspect - 0.5 * (GRID.x * gxStep + GRID.y * gyStep);
    float h00 = 0.0, h10 = 0.0, h11 = 0.0, h20 = 0.0, h21 = 0.0, h22 = 0.0, h30 = 0.0, h31 = 0.0, h32 = 0.0, h33 = 0.0;
    vec4 b = vec4(0.0);
    for (int y = 0; y < 10; y++) {
        float fy = float(y) + 0.5;
        vec2 row = origin + fy * gyStep;
        for (int x = 0; x < 18; x++) {
            float fx = float(x) + 0.5;
            vec2 g = vec2(fx, fy) / GRID, w = row + fx * gxStep;
            vec2 p = inv ? w : g, q = inv ? g : w;
            if (any(greaterThan(abs(w - 0.5), vec2(0.5)))) continue;
            vec3 here = level == 0 ? texture2D(uBand, p * uCell0.xy + uCell0.zw).rgb : level == 1 ? texture2D(uBand, p * uCell1.xy + uCell1.zw).rgb : texture2D(uBand, p * uCell2.xy + uCell2.zw).rgb;
            float other = level == 0 ? texture2D(uBand, q * uCell0.xy + uCell0.zw).a : level == 1 ? texture2D(uBand, q * uCell1.xy + uCell1.zw).a : texture2D(uBand, q * uCell2.xy + uCell2.zw).a;
            float r = other - here.b;
            float wt = 1.0 / (0.05 + r * r / (here.b * here.b + other * other + 0.0001));
            vec2 grad = here.rg * invScale, c = (p - 0.5) * aspect;
            vec4 J = vec4(dot(grad, c), grad.y * c.x - grad.x * c.y, grad.x, grad.y);
            b -= wt * r * J;
            h00 += wt * J.x * J.x;
            h10 += wt * J.y * J.x; h11 += wt * J.y * J.y;
            h20 += wt * J.z * J.x; h21 += wt * J.z * J.y; h22 += wt * J.z * J.z;
            h30 += wt * J.w * J.x; h31 += wt * J.w * J.y; h32 += wt * J.w * J.z; h33 += wt * J.w * J.w;
        }
    }
    float trace = h00 + h11 + h22 + h33;
    float damp = 0.005 * trace + 0.001;
    h00 += damp; h11 += damp; h22 += damp; h33 += damp;
    float l00 = sqrt(max(h00, 1e-12));
    float l10 = h10 / l00;
    float l11 = sqrt(max(h11 - l10 * l10, 1e-12));
    float l20 = h20 / l00;
    float l21 = (h21 - l20 * l10) / l11;
    float l22 = sqrt(max(h22 - l20 * l20 - l21 * l21, 1e-12));
    float l30 = h30 / l00;
    float l31 = (h31 - l30 * l10) / l11;
    float l32 = (h32 - l30 * l20 - l31 * l21) / l22;
    float l33 = sqrt(max(h33 - l30 * l30 - l31 * l31 - l32 * l32, 1e-12));
    float y0 = b.x / l00;
    float y1 = (b.y - l10 * y0) / l11;
    float y2 = (b.z - l20 * y0 - l21 * y1) / l22;
    float y3 = (b.w - l30 * y0 - l31 * y1 - l32 * y2) / l33;
    float d3 = y3 / l33;
    float d2 = (y2 - l32 * d3) / l22;
    float d1 = (y1 - l21 * d2 - l31 * d3) / l11;
    float d0 = (y0 - l10 * d1 - l20 * d2 - l30 * d3) / l00;
    vec4 d = clamp(vec4(d0, d1, d2, d3), -vec4(0.14, 0.08, 0.05, 0.05), vec4(0.14, 0.08, 0.05, 0.05));
    vec2 fwd = exp(cam.x) * vec2(cos(cam.y), sin(cam.y));
    cam.x += d.x;
    cam.y += d.y;
    cam.zw += vec2(fwd.x * d.z - fwd.y * d.w, fwd.y * d.z + fwd.x * d.w);
    return cam;
}
void main() {
    vec4 init = texture2D(uCenter, vec2(0.5)), cam = init;
    for (int i = 0; i < 3; i++) cam = gnStep(cam, 0);
    for (int i = 0; i < 3; i++) cam = gnStep(cam, 1);
    for (int i = 0; i < 2; i++) cam = gnStep(cam, 2);
    gl_FragColor = evalCost(cam).x < evalCost(init).x ? cam : init;
}
