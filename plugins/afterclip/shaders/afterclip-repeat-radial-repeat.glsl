precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform float Repeat;
uniform float Wide;
uniform int BlendOrder;

vec4 premultiplyColor(vec4 colorValue) {
    float alpha = clamp(colorValue.a, 0.0, 1.0);
    return vec4(colorValue.rgb * alpha, alpha);
}

vec4 sourceOverColor(vec4 backgroundColor, vec3 effectColor, float effectAlpha) {
    float sourceAlpha = clamp(effectAlpha, 0.0, 1.0);
    float backgroundAlpha = clamp(backgroundColor.a, 0.0, 1.0);
    float remainingBackground = backgroundAlpha * (1.0 - sourceAlpha);
    float outputAlpha = sourceAlpha + remainingBackground;
    vec3 outputColor = effectColor * sourceAlpha + backgroundColor.rgb * remainingBackground;
    return vec4(outputColor, outputAlpha);
}

varying vec2 vUvScaled;


const float PI = 3.141592653589793;
const float ASPECT = 16.0 / 9.0;

vec2 rotateAspect(vec2 uv, float angle, vec2 center) {
  uv -= center;
  uv.x *= ASPECT;

  float rad = radians(angle);
  float cosA = cos(rad);
  float sinA = sin(rad);
  uv = mat2(cosA, -sinA, sinA, cosA) * uv;

  uv.x /= ASPECT;
  uv += center;

  return uv;
}

vec4 blendColors(vec4 baseColor, vec4 overlayColor) {
    float sourceAlpha = clamp(overlayColor.a, 0.0, 1.0);
    float backgroundAlpha = clamp(baseColor.a, 0.0, 1.0);
    float remainingBackground = backgroundAlpha * (1.0 - sourceAlpha);
    float outputAlpha = sourceAlpha + remainingBackground;
    vec3 outputColor = overlayColor.rgb * sourceAlpha + baseColor.rgb * (1.0 - sourceAlpha);
    return vec4(outputColor, outputAlpha);
}

void main()
{
  vec4 color = vec4(0.0);
  vec2 center = vec2(0.5);

  int count = int(min(ceil(max(Repeat, 0.0)), 100.0));
  bool opaqueTop = false;
  vec4 topTexel = vec4(0.0);

  if (count > 0) {
    float topI = (BlendOrder == 0) ? float(count - 1) : 0.0;
    vec2 topRotatedUV = rotateAspect(vUvScaled, -topI * Wide, center);
    topTexel = texture2D(tDiffuse, topRotatedUV);
    opaqueTop = topTexel.a >= 1.0;
  }

  if (opaqueTop) {
    color = topTexel;
  } else if (BlendOrder == 0) {
    
    for (int i = 0; i < 100; ++i) {
      if (float(i) >= Repeat) break;

      float angle = float(i) * Wide;
      vec2 rotatedUV = rotateAspect(vUvScaled, -angle, center);

      vec4 texel = texture2D(tDiffuse, rotatedUV);
      color = blendColors(color, texel);
    }
  } else {
    
    for (int ii = 99; ii >= 0; --ii) {
      if (ii >= count) continue;

      float angle = float(ii) * Wide;
      vec2 rotatedUV = rotateAspect(vUvScaled, -angle, center);

      vec4 texel = texture2D(tDiffuse, rotatedUV);
      color = blendColors(color, texel);
    }
  }

  gl_FragColor = color;
}
