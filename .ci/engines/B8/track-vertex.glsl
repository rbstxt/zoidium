#ifndef SHADER_NAME
attribute vec3 position;
attribute vec2 uv;
#endif
// The motion of the camera as a field, or none if it explains too little.
uniform sampler2D uCamera, uLook;
uniform float uAspect, uFit;
uniform int uStarts;
uniform vec2 uChoose;
varying vec2 vUv;
varying vec3 vCamera;
uniform vec4 uLookCell;
vec4 lookAt(vec2 p) { return texture2D(uLook, p * uLookCell.xy + uLookCell.zw); }
void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
    vCamera = vec3(0.0);
    if (uStarts != 1 && uChoose.x == 0.0) return;
    vec4 camera = texture2D(uCamera, vec2(0.5));
    vec2 aspect = vec2(uAspect, 1.0), turn = exp(camera.x) * vec2(cos(camera.y), sin(camera.y));
    float miss = 0.0, size = 0.00001;
    for (int i = 0; i < 180; i++) {
        vec2 p = (vec2(mod(float(i), 18.0), floor(float(i) / 18.0)) + 0.5) / vec2(18.0, 10.0), c = (p - 0.5) * aspect;
        vec2 q = 0.5 + (vec2(turn.x * c.x - turn.y * c.y, turn.y * c.x + turn.x * c.y) + camera.zw) / aspect;
        if (any(greaterThan(abs(q - 0.5), vec2(0.5)))) continue;
        float a = lookAt(p).b, b = lookAt(q).a, both = a * a + b * b, weight = min(both, 0.0003);
        if ((a - b) * (a - b) > 0.3 * both) miss += weight;
        size += weight;
    }
    vec2 c = (uv - 0.5) * aspect, there = vec2(turn.x * c.x - turn.y * c.y, turn.y * c.x + turn.x * c.y) + camera.zw - c;
    vCamera = vec3(miss < uFit * size && size > 0.0108 ? there / aspect : vec2(0.0), 1.0 - smoothstep(0.25, 0.5, miss / size));
}
