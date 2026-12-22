precision highp float;
precision highp int;

uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform vec2 uvScale;
varying vec2 vUvScaled;

// ---- 5 parameters (Dynamic Number) ----
uniform float Operation;           // 0=Maximum, 1=Minimum, 2=Opening, 3=Closing
uniform float Radius;              // 0..127 px
uniform float Channel;             // 0=Color, 1=Alpha+Color, 2=R, 3=G, 4=B, 5=Alpha
uniform float Direction;           // ANGLE in degrees (0..360)
uniform float Dont_Shrink_Edges;   // 0/1

// ---- Pass (Static Number) ----
#ifndef Pass
  #define Pass 1
#endif

#define MAX_RADIUS 127

vec4 tex(vec2 uv)
{
  return texture2D(tDiffuse, clamp(uv, vec2(0.0), uvScale - uvScale / resolution * 0.5));
}

void main()
{
  vec4 center = tex(vUvScaled);

  int op  = int(floor(Operation + 0.5));
  int ch  = int(floor(Channel + 0.5));
  float r = clamp(floor(Radius + 0.5), 0.0, float(MAX_RADIUS));

  // ---- Two-pass stage selection ----
  bool bypass = r == 0.0;
#if Pass == 1
  bool stageIsMax = (op == 0 || op == 3);
#else
  bool stageIsMax = (op == 2);
  if (op == 0 || op == 1) bypass = true;
#endif

  if (bypass) { gl_FragColor = center; return; }

  // Weights that turn a sample into its sort key; negative keys turn the maximum into a minimum
  vec4 key = vec4(0.0, 0.0, 0.0, 1.0);
  if (ch == 0) key = vec4(0.299, 0.587, 0.114, 0.0);
  else if (ch == 2) key = vec4(1.0, 0.0, 0.0, 0.0);
  else if (ch == 3) key = vec4(0.0, 1.0, 0.0, 0.0);
  else if (ch == 4) key = vec4(0.0, 0.0, 1.0, 0.0);
  if (!stageIsMax) key = -key;

  // ---- Sample along the rotated direction, one pixel apart ----
  float ang = radians(Direction);
  vec2 stepUv = vec2(cos(ang), sin(ang)) * uvScale / resolution;
  vec4 picked = center;
  float pickedKey = dot(center, key);
  for (int i = 0; i <= 2 * MAX_RADIUS; i++)
  {
    float offset = float(i) - r;
    if (offset > r) break;
    vec4 s = tex(vUvScaled + stepUv * offset);
    float k = dot(s, key);
    if (k > pickedKey) { pickedKey = k; picked = s; }
  }

  // ---- Channel output rules ----
  vec4 outc = center;

  if (ch == 0) outc.rgb = picked.rgb;
  else if (ch == 1) outc = picked;
  else if (ch == 2) outc.r = picked.r;
  else if (ch == 3) outc.g = picked.g;
  else if (ch == 4) outc.b = picked.b;
  else outc.a = picked.a;

  // ---- Don't Shrink Edges ----
  if (Dont_Shrink_Edges > 0.5 && !stageIsMax && (ch == 1 || ch == 5))
    outc.a = max(outc.a, center.a);

  gl_FragColor = outc;
}
