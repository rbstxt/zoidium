precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform float Rotation;
uniform vec2 Offset;
uniform float Repeat;
uniform float RepeatScale;
uniform int BlendOrder;
uniform vec3 StartColor;
uniform vec3 EndColor;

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


vec4 blendColors(vec4 baseColor, vec4 overlayColor) {
    float sourceAlpha = clamp(overlayColor.a, 0.0, 1.0);
    float backgroundAlpha = clamp(baseColor.a, 0.0, 1.0);
    float remainingBackground = backgroundAlpha * (1.0 - sourceAlpha);
    float outputAlpha = sourceAlpha + remainingBackground;
    vec3 outputColor = overlayColor.rgb * sourceAlpha + baseColor.rgb * (1.0 - sourceAlpha);
    return vec4(outputColor, outputAlpha);
}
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

vec2 scaleUV(vec2 uv, float scale, vec2 center) {
  return (uv - center) / scale + center;
}

void main()
{
  vec2 offsetPixels = Offset / vec2(-1920.0, -1080.0);
  vec4 color = vec4(0.0);
  vec2 center = vec2(0.5);
  float angleIncrement = Rotation / float(Repeat);
  vec2 offsetIncrement = offsetPixels / float(Repeat);
  float scaleIncrement = (RepeatScale - 1.0) / float(Repeat);

  int count = int(min(ceil(max(Repeat, 0.0)), 1000.0));
  bool opaqueTop = false;
  vec4 topTexel = vec4(0.0);

  if (count > 0) {
    float topI = (BlendOrder == 0) ? float(count - 1) : 0.0;
    float topT = topI / max(Repeat - 1.0, 1.0);
    vec3 topColor = mix(StartColor, EndColor, topT);
    vec2 topOffset = topI * offsetIncrement;
    float topScale = 1.0 + topI * scaleIncrement;
    vec2 topUv = scaleUV(vUvScaled + topOffset, topScale, center);
    vec2 topRotatedUV = rotateAspect(topUv, -topI * angleIncrement, center);
    float topAlpha = texture2D(tDiffuse, topRotatedUV).a;
    topTexel = vec4(topColor, topAlpha);
    opaqueTop = topTexel.a >= 1.0;
  }

  if (opaqueTop) {
    color = topTexel;
  } else if (BlendOrder == 0) {
    for (int i = 0; i < 1000; ++i) {
      if (float(i) >= Repeat) break;
      float t = float(i) / max(Repeat - 1.0, 1.0);
      vec3 blendedColor = mix(StartColor, EndColor, t);
      float angle = float(i) * angleIncrement;
      vec2 offset = float(i) * offsetIncrement;
      float scale = 1.0 + float(i) * scaleIncrement;
      vec2 uv = scaleUV(vUvScaled + offset, scale, center);
      vec2 rotatedUV = rotateAspect(uv, -angle, center);
      float alpha = texture2D(tDiffuse, rotatedUV).a;
      vec4 texel = vec4(blendedColor, alpha);
      color = blendColors(color, texel);
    }
  } else {
    for (int ii = 999; ii >= 0; --ii) {
      if (ii >= count) continue;
      float i = float(ii);
      float t = float(i) / max(Repeat - 1.0, 1.0);
      vec3 blendedColor = mix(StartColor, EndColor, t);
      float angle = float(i) * angleIncrement;
      vec2 offset = float(i) * offsetIncrement;
      float scale = 1.0 + float(i) * scaleIncrement;
      vec2 uv = scaleUV(vUvScaled + offset, scale, center);
      vec2 rotatedUV = rotateAspect(uv, -angle, center);
      float alpha = texture2D(tDiffuse, rotatedUV).a;
      vec4 texel = vec4(blendedColor, alpha);
      color = blendColors(color, texel);
    }
  }

  gl_FragColor = color;
}
