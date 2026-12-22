precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

uniform float Direction;
uniform float SweepIntensity;
uniform float Shape;
uniform float EdgeIntensity;
uniform float EdgeThickness;
uniform vec3 LightColor;
uniform float LightReception;
uniform vec2 Center;
uniform float BeamWidth;

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);
    float alpha = texel.a;

    if (SweepIntensity == 0.0 && EdgeIntensity == 0.0 && LightReception < 1.5) {
        gl_FragColor = texel;
        return;
    }

    vec2 coord = vUvScaled - Center;
    float dist;
    if (Shape < 0.5) {
        float rad = radians(-Direction);
        float s = sin(rad);
        float c = cos(rad);
        dist = abs(coord.x * c - coord.y * s);
    } else {
        dist = length(coord);
    }

    float beam = BeamWidth > 0.0 ? (1.0 - smoothstep(0.0, BeamWidth, dist)) : 0.0;

    float edgeFactor = 0.0;
    if (beam > 0.0 && EdgeIntensity != 0.0 && alpha > 0.0) {
        vec2 offset = vec2(-1.0, 1.0) * (EdgeThickness * 0.002);
        float neighborAlpha = texture2D(tDiffuse, vUvScaled + offset).a;
        edgeFactor = max(0.0, alpha - neighborAlpha);
    }

    vec3 litRGB = LightColor * (beam * (SweepIntensity + edgeFactor * EdgeIntensity) * alpha);

    if (LightReception < 0.5) {
        gl_FragColor = vec4(texel.rgb + litRGB, alpha);
    } else if (LightReception < 1.5) {
        gl_FragColor = vec4(1.0 - (1.0 - texel.rgb) * (1.0 - litRGB), alpha);
    } else {
        gl_FragColor = vec4(litRGB, alpha);
    }
}
