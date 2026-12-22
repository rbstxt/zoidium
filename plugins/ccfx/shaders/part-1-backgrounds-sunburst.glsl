precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float rotation;
uniform float rotation_offset;
uniform float speed;
uniform float dashes;
uniform float progress;
uniform vec2 scale;
uniform vec2 center;
uniform float swirl;
uniform vec3 color1;
uniform vec3 color2;
uniform float uTime;

void main() {
    vec2 safeScale = vec2(
        abs(scale.x) > 1e-5 ? scale.x : 1e-5,
        abs(scale.y) > 1e-5 ? scale.y : 1e-5
    );
    vec2 centeredUv = (vUvScaled - center) / safeScale;

    float angle = atan(centeredUv.y, centeredUv.x);
    float dist = length(centeredUv);
    angle += dist * swirl;

    float animOffset = radians(rotation + rotation_offset) + (speed * uTime);
    float normalizedAngle = fract((angle - animOffset) / 6.2831853);
    float stepValue = fract(normalizedAngle * dashes);

    float rayMask = step(progress, stepValue);
    float alpha = 1.0 - rayMask;
    vec3 finalColor = mix(color1, color2, rayMask);
    gl_FragColor = vec4(finalColor * alpha, alpha);
}
