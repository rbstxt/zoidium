precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;
varying vec2 vUv;
uniform vec2 resolution;
uniform float time;

uniform int Test_signal;
uniform float Picture_gain;
uniform float Picture_threshold;
uniform float Audio_gain;
uniform float Signal_resolution;
uniform float Steps_per_loop;
uniform float Beam_point_density;
uniform float Trace_frequency;
uniform float Phosphor_fade_time;
uniform float Beam_width;
uniform float Brightness;
uniform float Intensity_flicker;
uniform float Curvature_gain;
uniform int Transparent;

float rand(vec2 co) {
    return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
}

vec2 applyCurvature(vec2 uv, float curve) {
    if (curve <= 0.0) return uv;
    uv = uv * 2.0 - 1.0;
    vec2 offset = abs(uv.yx) * (curve * 0.25);
    uv += uv * offset * offset;
    return uv * 0.5 + 0.5;
}

void main() {
    vec2 uv = applyCurvature(vUvScaled, Curvature_gain);

    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        gl_FragColor = (Transparent == 1) ? texture2D(tDiffuse, uv) : vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    float wavePhase = uv.x * Steps_per_loop * 0.1 + time * Trace_frequency;
    float analogJitter = sin(wavePhase) * (Audio_gain * 0.0015);
    float signal;

    if (Test_signal == 1) {
        float testWave = sin(uv.x * Trace_frequency * 5.0 + time * 10.0) * 0.25 + 0.5;
        float dist = abs(uv.y - testWave + analogJitter);
        float w = Beam_width * 0.015;
        signal = (w > 0.0 ? smoothstep(w, 0.0, dist) : 0.0) * Picture_gain;
    } else {
        vec2 sampleUv = uv + vec2(0.0, analogJitter);
        vec2 stepUv = max(Beam_width, 0.1) / (max(resolution, vec2(1.0)) * max(Signal_resolution * 0.001, 0.1));

        vec4 t00 = texture2D(tDiffuse, sampleUv + vec2(-stepUv.x, -stepUv.y));
        vec4 t10 = texture2D(tDiffuse, sampleUv + vec2(0.0, -stepUv.y));
        vec4 t20 = texture2D(tDiffuse, sampleUv + vec2(stepUv.x, -stepUv.y));
        vec4 t01 = texture2D(tDiffuse, sampleUv + vec2(-stepUv.x, 0.0));
        vec4 t21 = texture2D(tDiffuse, sampleUv + vec2(stepUv.x, 0.0));
        vec4 t02 = texture2D(tDiffuse, sampleUv + vec2(-stepUv.x, stepUv.y));
        vec4 t12 = texture2D(tDiffuse, sampleUv + vec2(0.0, stepUv.y));
        vec4 t22 = texture2D(tDiffuse, sampleUv + vec2(stepUv.x, stepUv.y));

        vec4 sx = t00 + 2.0 * t01 + t02 - (t20 + 2.0 * t21 + t22);
        vec4 sy = t00 + 2.0 * t10 + t20 - (t02 + 2.0 * t12 + t22);
        float edge = length(sx) + length(sy);
        signal = smoothstep(Picture_threshold, Picture_threshold + 0.2, edge) * Picture_gain;
    }

    float flicker = 1.0 - (Intensity_flicker * 0.05 * rand(vec2(time, uv.y)));
    float sweep = fract((uv.x + uv.y) * (Steps_per_loop * 0.001) - time * (Trace_frequency * 0.1));
    float fade = mix(1.0, sweep, clamp(Phosphor_fade_time * 0.01, 0.0, 1.0));
    float densityPattern = abs(sin(uv.x * Beam_point_density));

    float intensity = clamp(signal * (Brightness * 0.1) * flicker * fade * densityPattern, 0.0, 1.0);
    float i2 = intensity * intensity;
    vec3 finalBeamColor = mix(vec3(0.2, 0.95, 0.55) * intensity, vec3(0.85, 1.0, 0.9), i2 * i2) * intensity;

    if (Transparent == 1) {
        vec4 baseTexel = texture2D(tDiffuse, uv);
        gl_FragColor = vec4(max(baseTexel.rgb, finalBeamColor), baseTexel.a);
    } else {
        gl_FragColor = vec4(finalBeamColor, 1.0);
    }
}
