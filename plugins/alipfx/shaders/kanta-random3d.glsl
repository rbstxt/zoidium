precision highp float;
precision highp int;

// Built-in Panzoid variables
uniform sampler2D tDiffuse;
uniform vec2 uvScale;
uniform vec2 resolution;
varying vec2 vUvScaled;
varying vec2 vUv;

// Kanta Random3D Custom Properties
uniform float Count;
uniform float Random_Seed;
uniform float Spread_X;
uniform float Spread_Y;
uniform float Spread_Z;
uniform float Scale_Min;
uniform float Scale_Max;
uniform float Rotation_X;
uniform float Rotation_Y;
uniform float Rotation_Z;
uniform float Opacity_Min;
uniform float Focal_Length;
uniform float Evolution;

// Four hashes of (x, y)
vec4 hash4(vec4 x, float y) {
    x = fract(x * 0.1031);
    y = fract(y * 0.1031);
    vec4 d = x * (y + 33.33) + y * (x + 33.33) + x * (x + 33.33);
    return fract((x + y + 2.0 * d) * (x + d));
}

// Four smooth noises for a card, based on Evolution
vec4 getNoise(float index, vec4 params) {
    float evo = Evolution / 360.0;
    float state = floor(evo);
    // Smoothstep makes the transition between random states seamless
    float blend = smoothstep(0.0, 1.0, evo - state);
    vec4 x = Random_Seed + index * 12.345 + params * 76.543;
    vec4 noise = hash4(x, state * 13.579);
    if (blend > 0.0) noise = mix(noise, hash4(x, (state + 1.0) * 13.579), blend);
    return noise;
}

// 3D Rotation helper functions
vec3 rotateX(vec3 v, float angle) {
    float s = sin(angle), c = cos(angle);
    return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}
vec3 rotateY(vec3 v, float angle) {
    float s = sin(angle), c = cos(angle);
    return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
vec3 rotateZ(vec3 v, float angle) {
    float s = sin(angle), c = cos(angle);
    return vec3(c * v.x - s * v.y, s * v.x + c * v.y, v.z);
}
vec3 rotateEuler(vec3 v, vec3 angles) {
    // Apply rotations in Z-Y-X order
    return rotateZ(rotateY(rotateX(v, angles.x), angles.y), angles.z);
}

void main() {
    // Center pixel coordinates for 3D camera mapping
    vec2 pixelCoord = (vUv - 0.5) * resolution;
    
    // Prevent Division by Zero if Focal Length is dropped to 0
    float focalDist = max(Focal_Length, 1.0);

    // Setup Camera Ray
    vec3 ro = vec3(0.0, 0.0, -focalDist);
    vec3 rd = normalize(vec3(pixelCoord.x, pixelCoord.y, focalDist));

    vec4 finalColor = vec4(0.0);
    float minDepth = 9999999.0;

    // WebGL1 requires constant upper limits for loops in fragment shaders. 
    // 500 is a safe maximum for performance. The loop will break early based on your "Count" property.
    const int MAX_CARDS = 500;

    for (int i = 0; i < MAX_CARDS; i++) {
        if (float(i) >= Count) break;
        float fi = float(i);

        // 1. Position and size, then skip cards whose bounding sphere the ray misses or that are hidden
        vec4 noise = getNoise(fi, vec4(1.0, 2.0, 3.0, 4.0));
        vec3 cardPos = (noise.xyz * 2.0 - 1.0) * vec3(Spread_X, Spread_Y, Spread_Z);
        float currentScale = mix(Scale_Min, Scale_Max, noise.w) / 100.0;
        vec2 halfSize = resolution * currentScale * 0.5;

        vec3 toCard = cardPos - ro;
        float along = dot(toCard, rd);
        float radius2 = dot(halfSize, halfSize);
        float miss2 = dot(toCard, toCard) - along * along;
        if (miss2 > radius2 * 1.001) continue;
        float halfChord = sqrt(radius2 * 1.001 - miss2) + 1.0;
        if (along + halfChord < 0.0 || along - halfChord > minDepth) continue;

        // 2. Card orientation (0.0174533 converts degrees to radians)
        noise = getNoise(fi, vec4(5.0, 6.0, 7.0, 8.0));
        vec3 cardRot = (noise.xyz * 2.0 - 1.0) * vec3(Rotation_X, Rotation_Y, Rotation_Z) * 0.0174533;

        vec3 right = rotateEuler(vec3(halfSize.x, 0.0, 0.0), cardRot);
        vec3 up = rotateEuler(vec3(0.0, halfSize.y, 0.0), cardRot);
        vec3 normal = normalize(cross(right, up));

        // 3. Ray-Plane Intersection (Calculating Camera perspective into 3D Space)
        float denom = dot(normal, rd);
        if (abs(denom) > 0.0001) {
            float t = dot(normal, toCard) / denom;

            // 4. Hit testing and Z-Sorting
            if (t > 0.0 && t < minDepth) {
                vec3 localHit = (ro + t * rd) - cardPos;

                float u = dot(localHit, right) / dot(right, right);
                float v = dot(localHit, up) / dot(up, up);

                // If Ray intersects within the bounds of the card
                if (abs(u) <= 1.0 && abs(v) <= 1.0) {
                    vec2 texUV = vec2(u * 0.5 + 0.5, v * 0.5 + 0.5);
                    
                    // Sample input layer applying uvScale to respect Panzoid buffer mapping
                    vec4 texColor = texture2D(tDiffuse, texUV * uvScale);
                    texColor.a *= mix(Opacity_Min, 100.0, noise.w) / 100.0;

                    // Alpha cutout evaluation (This correctly Z-sorts transparent layers)
                    if (texColor.a > 0.01) {
                        minDepth = t;
                        finalColor = texColor;
                    }
                }
            }
        }
    }

    // Output calculated pixel
    gl_FragColor = finalColor;
}
