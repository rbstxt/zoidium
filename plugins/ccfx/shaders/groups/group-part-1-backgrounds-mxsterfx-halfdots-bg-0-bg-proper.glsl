precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
varying vec2 vUvScaled;

uniform float t;
uniform float size;
uniform float min;
uniform float u_max;
uniform float wl;
uniform vec2 u_center;

void main() {
    vec2 aspectScale = vec2(1.0, resolution.y / max(resolution.x, 1.0));
    vec2 vSc = vUvScaled * aspectScale;
    vec2 center_aspect = u_center * aspectScale;

    float main_dst = distance(vSc, center_aspect);
    float grid_dst = distance(fract(vSc * size), vec2(0.5)) * 0.70710678119;
    grid_dst += sin(main_dst * wl - t) * 0.5 + 0.5;

    float a = float(1.0 - grid_dst * u_max > min);
    gl_FragColor = vec4(a);
}
