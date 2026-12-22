precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float u_time;
uniform float amplitude;
uniform float frequency;
uniform float relHeight;
uniform float rotatePuddle;
uniform vec2 center;
uniform float phaseStart;
uniform float phaseSpeed;
uniform float innerRadius;
uniform float innerSoftness;
uniform float outerRadius;
uniform float outerSoftness;
uniform int edgeBehavior;

void main() {
    if (amplitude == 0.0) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    vec2 p = vUvScaled - 0.5 - center;
    float rad = radians(rotatePuddle);
    float s = sin(rad);
    float c = cos(rad);
    p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);

    vec2 stretchedP = vec2(p.x, p.y / max(relHeight, 0.001));
    float dist = length(stretchedP);

    float inMask = innerSoftness > 0.0
        ? smoothstep(innerRadius, innerRadius + innerSoftness, dist)
        : step(innerRadius, dist);
    float outMask = 1.0 - (outerSoftness > 0.0
        ? smoothstep(outerRadius, outerRadius + outerSoftness, dist)
        : step(outerRadius, dist));
    float finalMask = inMask * outMask;

    float currentPhase = phaseStart + (u_time * phaseSpeed);
    float wave = sin((dist * frequency * 10.0) - currentPhase);

    vec2 dir = (dist > 0.0) ? (stretchedP / dist) : vec2(0.0);
    vec2 finalUv = vUvScaled + dir * (wave * amplitude * finalMask);

    if (edgeBehavior == 1) {
        gl_FragColor = texture2D(tDiffuse, fract(finalUv));
    } else if (edgeBehavior == 2) {
        finalUv = 1.0 - abs(fract(finalUv * 0.5) * 2.0 - 1.0);
        gl_FragColor = texture2D(tDiffuse, finalUv);
    } else if (edgeBehavior == 3) {
        if (finalUv.x < 0.0 || finalUv.x > 1.0 || finalUv.y < 0.0 || finalUv.y > 1.0) {
            gl_FragColor = vec4(0.0);
        } else {
            gl_FragColor = texture2D(tDiffuse, finalUv);
        }
    } else {
        gl_FragColor = texture2D(tDiffuse, clamp(finalUv, 0.0, 1.0));
    }
}
