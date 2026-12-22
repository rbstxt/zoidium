precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float bend;
uniform float h_dist;
uniform float v_dist;
uniform float warp_axis;
uniform float warp_style;

void main() {
    if (bend == 0.0 && h_dist == 0.0 && v_dist == 0.0) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    vec2 coord = vUvScaled * 2.0 - 1.0;

    float v_scale = 1.0 - (v_dist * coord.y);
    if (abs(v_scale) < 0.001) v_scale = v_scale < 0.0 ? -0.001 : 0.001;
    coord.x /= v_scale;

    float h_scale = 1.0 - (h_dist * coord.x);
    if (abs(h_scale) < 0.001) h_scale = h_scale < 0.0 ? -0.001 : 0.001;
    coord.y /= h_scale;

    bool is_vertical = (warp_axis > 0.5);
    if (is_vertical) {
        coord = coord.yx;
    }

    vec2 warped = coord;
    float influence_y = (coord.y + 1.0) * 0.5;

    if (warp_style < 0.5) {
        warped.y = coord.y + (bend * (cos(coord.x) - 1.0));
    } else if (warp_style < 1.5) {
        warped.y = coord.y + (bend * (1.0 - influence_y) * (cos(coord.x) - 1.0));
    } else if (warp_style < 2.5) {
        warped.y = coord.y + (bend * influence_y * (cos(coord.x) - 1.0));
    } else if (warp_style < 3.5) {
        warped.y = coord.y + (bend * abs(coord.y) * (cos(coord.x) - 1.0));
    } else if (warp_style < 4.5) {
        float dist = length(coord);
        warped = coord * (1.0 - bend * (1.0 - dist));
    } else if (warp_style < 5.5) {
        warped.x = coord.x * (1.0 + bend * (1.0 - influence_y));
        warped.y = coord.y + (bend * 0.2 * (coord.x * coord.x));
    } else if (warp_style < 6.5) {
        warped.x = coord.x * (1.0 + bend * influence_y);
        warped.y = coord.y - (bend * 0.2 * (coord.x * coord.x));
    } else if (warp_style < 7.5) {
        warped.y = coord.y + sin(coord.x * 3.0) * bend;
    } else if (warp_style < 8.5) {
        float window = 1.0 - coord.x * coord.x;
        warped.y = coord.y + sin(coord.x * 5.0) * bend * window;
    } else if (warp_style < 9.5) {
        warped.y = coord.y * (1.0 + bend * coord.x);
        warped.x = coord.x * (1.0 + bend * 0.5 * abs(coord.y));
    } else if (warp_style < 10.5) {
        warped.y = coord.y + (bend * (coord.x + 1.0) * 0.5);
    } else if (warp_style < 11.5) {
        warped = coord * (1.0 + bend * dot(coord, coord));
    } else if (warp_style < 12.5) {
        float z = sqrt(1.0 - clamp(dot(coord, coord), 0.0, 1.0));
        float factor = 1.0 + bend * z;
        if (abs(factor) < 0.001) factor = factor < 0.0 ? -0.001 : 0.001;
        warped = coord / factor;
    } else if (warp_style < 13.5) {
        float angle = bend * (1.0 - length(coord)) * 2.0;
        float s = sin(angle);
        float c = cos(angle);
        warped = vec2(coord.x * c - coord.y * s, coord.x * s + coord.y * c);
    } else {
        float squeeze_factor = 1.0 + bend * (1.0 - coord.y * coord.y);
        if (abs(squeeze_factor) < 0.001) squeeze_factor = squeeze_factor < 0.0 ? -0.001 : 0.001;
        warped.x = coord.x / squeeze_factor;
        warped.y = coord.y * (1.0 + bend * 0.2);
    }

    if (is_vertical) {
        warped = warped.yx;
    }

    vec2 final_uv = warped * 0.5 + 0.5;
    if (final_uv.x < 0.0 || final_uv.x > 1.0 || final_uv.y < 0.0 || final_uv.y > 1.0) {
        gl_FragColor = vec4(0.0);
    } else {
        gl_FragColor = texture2D(tDiffuse, final_uv);
    }
}
