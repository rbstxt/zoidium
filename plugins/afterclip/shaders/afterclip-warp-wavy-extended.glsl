precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform float Time;
uniform float Amount;
uniform float Size;
uniform float Angle;
uniform float WarpAngle;
uniform int Repeat;

varying vec2 vUvScaled;

vec2 wrap(vec2 uv, int mode) {
    if (mode == 0) {
        return clamp(uv, 0.0, 1.0);
    } else if (mode == 1) {
        return fract(uv);
    } else if (mode == 2) {
        vec2 m = mod(uv, 2.0);
        return 1.0 - abs(m - 1.0);
    }
    return uv;
}

void main() {
    if (Amount == 0.0) {
        gl_FragColor = texture2D(tDiffuse, vUvScaled);
        return;
    }

    vec2 uv = vUvScaled;
    vec2 warp_vector = vec2(cos(WarpAngle), sin(WarpAngle));
    vec2 propagation_vector = vec2(cos(Angle), sin(Angle));
    float phase_offset = dot(uv - vec2(0.5), propagation_vector);
    float wave_value = sin(phase_offset * Size + Time);
    vec2 distorted_uv = uv + warp_vector * (wave_value * Amount * 0.01);

    if (Repeat == 3) {
        if (distorted_uv.x < 0.0 || distorted_uv.x > 1.0 ||
            distorted_uv.y < 0.0 || distorted_uv.y > 1.0) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
        }
        gl_FragColor = texture2D(tDiffuse, distorted_uv);
        return;
    }

    gl_FragColor = texture2D(tDiffuse, wrap(distorted_uv, Repeat));
}
