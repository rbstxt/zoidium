precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

// Built-in Panzoid uniforms
uniform vec2 resolution;

// Custom properties (dynamic)
uniform float Drops;          // Number of raindrops
uniform float Size;           // Raindrop size
uniform float Scene_Depth;    // Z-axis spread
uniform float Speed;          // Fall speed
uniform float Wind;           // Wind angle in degrees
uniform float Wind_Variation; // Wind variation %
uniform float Spread;         // Global chaos
uniform vec3 Color;           // Rain color
uniform float Opacity;        // Rain opacity
uniform float Time;           // Animation time

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);

    vec2 uv = vUvScaled; // normalized UV (0.0 to 1.0)
    float rainAlpha = 0.0;

    float baseAngle = radians(Wind);
    float s = sin(baseAngle), c = cos(baseAngle);
    vec2 travel = Speed * Time / resolution;
    vec2 spread = Spread * Time / resolution;

    // Loop through raindrops (limited for performance)
    for (int i = 0; i < 200; i++) {
        if (float(i) >= Drops) break;

        // Cheap pseudo-random sequence: depth and drift direction
        float fi = float(i);
        vec2 rnd = fract(fi * (fi * vec2(0.36787944, 0.22360680) + vec2(0.75487767, 0.56984029)));
        float depth = rnd.x;

        // Farther drops are smaller, slower and blurrier
        float depthFactor = 1.0 / (1.0 + depth * Scene_Depth * 0.01);
        float dropSize = Size / resolution.x * depthFactor + 0.003 * depth;
        float dropLength = Size * 0.02 * depthFactor + 0.003 * depth;

        // Wind direction with per-drop variation
        if (Wind_Variation != 0.0) {
            float angle = baseAngle + radians((fract(rnd.y * 61.7) - 0.5) * 2.0 * Wind_Variation);
            s = sin(angle);
            c = cos(angle);
        }

        // Every drop also drifts in its own direction, independent of wind
        vec2 drift = spread * (rnd.yx * 2.0 - 1.0);
        vec2 start = vec2(rnd.x * 91.7 + rnd.y * 37.3, rnd.x * 53.1 + rnd.y * 131.7);
        vec2 diff = uv - fract(start + drift + vec2(s, -c) * travel * depthFactor);

        // Rotate the streak with the wind
        diff = abs(vec2(c * diff.x + s * diff.y, c * diff.y - s * diff.x));
        float streak = smoothstep(dropSize, 0.0, diff.x) * smoothstep(dropLength, 0.0, diff.y);

        // Farther drops fade out
        rainAlpha += streak * mix(1.0, 0.2, depth);
    }

    // Clamp and apply Opacity as intensity multiplier
    rainAlpha = clamp(rainAlpha * Opacity, 0.0, 1.0);

    vec4 rainColor = vec4(Color, rainAlpha);
    gl_FragColor = mix(texel, rainColor, rainAlpha);
}
