// CC Wide Time (Native FX): one weighted-accumulation pass. The host evaluates
// the current frame plus explicitly requested forward/backward frame taps;
// the first tap pass also folds in that current frame. Average mode divides by the tap count (uniform weight);
// accumulate mode sums like a photographic shutter. External frames use uvScale;
// layer-sized accumulation targets use the unit scale.
precision highp float;

uniform sampler2D tAcc;
uniform sampler2D tFrame;
uniform float uWeight;
uniform int uInit;
uniform int uAccumulate;
uniform vec2 accScale;
uniform vec2 frameScale;

varying vec2 vUv;

void main() {
  vec4 acc = texture2D(tAcc, vUv * accScale);
  vec4 frame = texture2D(tFrame, vUv * frameScale);
  if (uInit != 0) {
    if (uAccumulate != 0) {
      gl_FragColor = vec4(acc.rgb + frame.rgb, min(1.0, acc.a + frame.a));
    } else {
      gl_FragColor = (acc + frame) * uWeight;
    }
    return;
  }
  if (uAccumulate != 0) {
    gl_FragColor = vec4(acc.rgb + frame.rgb, min(1.0, acc.a + frame.a));
  } else {
    gl_FragColor = acc + frame * uWeight;
  }
}
