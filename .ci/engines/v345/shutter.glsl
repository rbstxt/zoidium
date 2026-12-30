uniform sampler2D uTap0, uTap1, uTap2, uTap3, uTap4, uTap5, uTap6, uTap7;
uniform vec2 uScale;
varying vec2 vUv;
void main() {
    vec2 uv = vUv * uScale;
    gl_FragColor = (texture2D(uTap0, uv) + texture2D(uTap1, uv) + texture2D(uTap2, uv) + texture2D(uTap3, uv) +
                    texture2D(uTap4, uv) + texture2D(uTap5, uv) + texture2D(uTap6, uv) + texture2D(uTap7, uv)) * 0.125;
}
