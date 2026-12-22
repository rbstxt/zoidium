precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
varying vec2 vUvScaled;

// Built-in Panzoid uniforms
uniform vec2 resolution;

// Custom properties (dynamic)
uniform float Flakes;            // Number of snowflakes
uniform float Size;              // Base size
uniform float Size_Variation;    // Variation % (Size)
uniform float Scene_Depth;       // Z-axis spread
uniform float Speed;             // Fall speed
uniform float Speed_Variation;   // Variation % (Speed)
uniform float Wind;              // Wind angle in degrees
uniform float Wind_Variation;    // Variation % (Wind)
uniform float Spread;            // Global chaos
uniform float Wiggle_Amount;     // Wiggle amplitude
uniform float Wiggle_Variation;  // Variation % (Amount)
uniform float Wiggle_Frequency;  // Base wiggle frequency
uniform float Frequency_Variation; // Variation % (Frequency)
uniform float Flake_Flatness;    // Flatness %
uniform vec3 Color;              // Snow color
uniform float Opacity;           // Snow opacity
uniform float Time;              // Animation time

// Four random numbers per flake
vec4 rand4(vec3 id) {
    vec4 p = fract(id.xyzx * vec4(0.1031, 0.1030, 0.0973, 0.1099));
    p += dot(p, p.wzxy + 33.33);
    return fract((p.xxyz + p.yzzw) * p.zywx);
}

void main() {
    vec4 texel = texture2D(tDiffuse, vUvScaled);
    vec2 uv = vUvScaled;
    float snowAlpha = 0.0;

    // The flakes fall in layers. A layer is an endless grid with one flake per cell, so every
    // pixel looks at one flake per layer instead of all of them.
    const float LAYERS = 20.0;
    float flatness = Flake_Flatness / 100.0;
    vec2 flakesPerLayer = max(vec2(sqrt(min(Flakes, 300.0) / LAYERS * resolution.x / resolution.y)), 0.001);
    flakesPerLayer.y *= resolution.y / resolution.x;

    for (float layer = 0.0; layer < LAYERS; layer++) {
        vec3 rnd = fract(layer * vec3(0.75487767, 0.56984029, 0.38196601) + 0.5);
        // More layers near the camera, with fewer flakes each, so that a few large flakes pass close by
        float position = (layer + 0.5) / LAYERS;
        float depth = position * position;
        float depthFactor = 1.0 / (1.0 + depth * Scene_Depth * 0.01);
        float blurFactor = 0.004 * depth; // farther flakes are softer

        // Fall along the wind, plus a drift in the layer's own direction
        float angle = radians(Wind + (rnd.x - 0.5) * 2.0 * Wind_Variation);
        float s = sin(angle), c = cos(angle);
        float speed = Speed * depthFactor * (1.0 + (rnd.y - 0.5) * Speed_Variation / 100.0);
        float driftAngle = rnd.z * 6.2831853;
        vec2 motion = (vec2(s, -c) * speed + vec2(cos(driftAngle), sin(driftAngle)) * Spread) * Time / resolution;

        // Room a flake needs around its center; large flakes get larger cells
        vec2 size = Size / resolution.x * depthFactor * vec2(1.0, flatness);
        vec2 room = size * (1.0 + Size_Variation / 200.0) + blurFactor;
        room = vec2(abs(c) * room.x + abs(s) * room.y, abs(s) * room.x + abs(c) * room.y);
        room.x += Wiggle_Amount * (1.0 + Wiggle_Variation / 200.0) / resolution.x;
        vec2 cells = min(flakesPerLayer * sqrt(2.0 * position), 0.45 / room);
        room *= cells;

        vec2 p = (uv - motion) * cells + rnd.yz * 91.7;
        vec2 cell = floor(p);
        vec4 flakeRnd = rand4(vec3(cell, layer * 7.0));
        float sway = sin(Time * Wiggle_Frequency * (1.0 + (flakeRnd.z - 0.5) * Frequency_Variation / 100.0) + flakeRnd.x * 91.7)
            * Wiggle_Amount * (1.0 + (flakeRnd.y - 0.5) * Wiggle_Variation / 100.0) / resolution.x;
        vec2 diff = (p - cell - mix(room, 1.0 - room, flakeRnd.xy)) / cells;
        diff.x -= sway;

        // Rotate the flake with the wind
        diff = abs(vec2(c * diff.x + s * diff.y, c * diff.y - s * diff.x));
        size = size * (1.0 + (flakeRnd.w - 0.5) * Size_Variation / 100.0) + blurFactor;
        snowAlpha += smoothstep(size.x, 0.0, diff.x) * smoothstep(size.y, 0.0, diff.y) * mix(1.0, 0.3, depth);
    }

    snowAlpha = clamp(snowAlpha * Opacity, 0.0, 1.0);
    vec4 snowColor = vec4(Color, snowAlpha);
    gl_FragColor = mix(texel, snowColor, snowAlpha);
}
