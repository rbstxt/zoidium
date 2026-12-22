precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform vec2 Iris_Center;
uniform float Iris_Points;
uniform float Outer_Radius;
uniform int Use_Inner_Radius;
uniform float Inner_Radius;
uniform float Rotation;
uniform float Feather;

uniform vec2 resolution;

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);
    if (Outer_Radius <= 0.0 && Feather <= 0.0) {
        gl_FragColor = texel;
        return;
    }

    vec2 diff = vUvScaled - Iris_Center;
    float dist = length(diff);
    float angle = atan(diff.y, diff.x) + radians(Rotation);

    float sides = max(Iris_Points, 3.0);
    float starFactor = Use_Inner_Radius == 1 ? (1.0 - Inner_Radius * abs(sin(angle * sides))) : 1.0;

    float halfSeg = 3.14159265359 / sides;
    float seg = 2.0 * halfSeg;
    float polygonRadius = (cos(halfSeg) / cos(mod(angle, seg) - halfSeg)) * starFactor;
    float normalizedDist = abs(polygonRadius) > 1e-5 ? (dist / polygonRadius) : 1e6;

    float featherNorm = Feather / max(max(resolution.x, resolution.y), 1.0);
    float alpha = featherNorm > 0.0
        ? smoothstep(Outer_Radius, Outer_Radius + featherNorm, normalizedDist)
        : step(Outer_Radius, normalizedDist);

    gl_FragColor = texel * alpha;
}
