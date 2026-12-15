"use strict";
// The Feedback kind: the output of this shader at the frame before. Core draws
// and keeps the earlier outputs (plugins/core/temporal-feedback.js).
const { kindOf, MAX_FEEDBACK } = require("./kinds.js");
const GUARD = "#ifndef ZOIDIUM_SHADER_FEEDBACK\n#error Shader+ Feedback requires Shader+ v38 or newer\n#endif\n";
const LIMIT = "Shader+ supports one Feedback property per effect";
const feedbackOf = effect => Array.from(effect.customProperties || []).filter(p => kindOf(p) === "feedback");
function readFeedback(effect) {
  const properties = feedbackOf(effect);
  if (properties.length > MAX_FEEDBACK) throw new Error(LIMIT);
  const [property] = properties;
  return property ? { property, name: effect.fixPropertyName(property.properties.name.get()), input: Number(property.get()) === 1 } : null;
}
// Part of the sampler request. Core reads the clip and the effects before this
// one by itself. A path, a project control or an expression can read more.
function requestFeedback(effect) {
  if (!readFeedback(effect)) return null;
  const { enabled, fragShader } = effect.properties;
  const animated = enabled.expression || enabled.keyframes?.length > 1;
  return {
    isEnabled: animated ? frame => Number(enabled.get(frame)) === 1 : null,
    readsProject: effect.customProperties.some(p => kindOf(p) === "path" || p.expression) || /\bctl_/.test(fragShader.get()),
  };
}
// An image property that still loads would leave a blank texture in the history.
async function imagesReady(effect) {
  for (const { asset } of effect.textures?.values() || []) {
    const image = asset?.data?.image;
    if (image?.complete === false) await image.decode().catch(() => {});
  }
}
// Binds the earlier output for one draw and returns the history to update.
function bindFeedback(effect, temporal, input) {
  const feedback = readFeedback(effect);
  if (!feedback) return null;
  const history = temporal?.resolveFeedback?.(effect);
  if (!history) throw new Error("Shader+ Feedback history is unavailable. Render the frame after temporal preparation completes.");
  const uniform = effect.pass.uniforms[feedback.name];
  if (uniform) uniform.value = history.texture || (feedback.input ? input.texture : history.empty);
  return history;
}
module.exports = { GUARD, LIMIT, feedbackOf, readFeedback, requestFeedback, imagesReady, bindFeedback };
