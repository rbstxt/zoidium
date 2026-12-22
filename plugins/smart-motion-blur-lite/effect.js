"use strict";
const effect = this, root = "/plugins/smart-motion-blur-lite/", getAsset = effect._zoidiumGetAsset.bind(effect);
const number = (key, frame, min, max) => Math.min(max, Math.max(min, Number(effect.properties[key].get(frame)) || 0));
const numeric = (name, value, min, max, step) => ({ dynamic: true, name, type: PZ.property.type.NUMBER, value, min, max, step, decimals: 2 });
const readSettings = frame => ({
  enabled: number("enabled", frame, 0, 1) >= 0.5,
  quality: Math.round(number("quality", frame, 0, 3)),
  next: number("trackFrame", frame, 0, 1) >= 0.5,
  sensitivity: number("sensitivity", frame, 0, 1),
  amount: number("amount", frame, 0, 10),
});
const active = settings => settings.enabled && settings.sensitivity > 0 && settings.amount > 0;

effect.zoidiumClipClock = true;
ZoidiumPluginApis.defineFrameSampler.call(effect, {
  displayName: "ZSMB (beta 1.1)",
  properties: {
    qualityPresetVersion: { visible: false, name: "Quality preset version", type: PZ.property.type.NUMBER, value: 2 },
    quality: { dynamic: true, name: "Quality", type: PZ.property.type.OPTION, value: 1, items: "Full;1/2;1/4;1/8", description: "Sets how much detail the motion analysis uses. Full follows small shapes best. 1/2, 1/4, and 1/8 analyse a smaller image and are faster. Blur length stays the same at every level, and a smaller preview limits the analysis size." },
    enabled: { dynamic: true, name: "Enabled", type: PZ.property.type.OPTION, value: 1, items: "off;on", description: "Turn added motion blur on or off. Off passes through the current image without changing source timing." },
    trackFrame: { dynamic: true, name: "Track Frame", type: PZ.property.type.OPTION, value: 0, items: "Previous;Next", description: "Choose the adjacent frame used for motion tracking. Previous compares against the preceding frame; Next compares against the following frame. Previous uses Next at frame 0 only. This does not shift the displayed source frame." },
    amount: { ...numeric("Blur Amount", 0.5, 0, 10, 0.5), description: "Controls trail length after motion tracking. 0 adds no blur; the default 0.5 approximates a 180-degree shutter. Larger values produce longer trails. Identical neighboring frames may produce no added blur." },
    sensitivity: { ...numeric("Motion Sensitivity", 0.7, 0, 100, 1), scaleFactor: 0.01, dragstep: 0.1, description: "Limits the motion that is tracked, separately from trail length. Lower it to reduce false motion or background smearing; raise it when large movements are missed. 0 bypasses blur. Default: 70." },
  },
  getRequest(_effect, frame) {
    const settings = readSettings(frame);
    // After a cut the frame before the clip start is still readable.
    const past = frame + (effect.properties.zoidiumClockOffset || 0), offset = settings.next || past === 0 ? 1 : -1;
    // On an adjustment layer the preview draws the captured current frame
    // instead of rendering the tracks below a second time.
    const adjustment = Boolean(PZ.layer?.adjustment && effect.parentLayer instanceof PZ.layer.adjustment);
    return {
      enabled: active(settings) && (offset > 0 || past > 0), preserveInputRGB: true, lockCurrentFrame: true,
      reuseCurrentInput: adjustment, frames: adjustment ? [offset, 0] : [offset], decodeMedia: effect._zsmbDecodeMedia,
    };
  },
  lifecycle: {
    load(data) {
      const load = path => ZoidiumPluginApis.modules.createRequire(getAsset, { root: path });
      effect._zsmbFlow = load("/plugins/native-fx/smart-motion-blur/")("./flow.js").create(THREE, ZoidiumPluginApis.gl, getAsset);
      effect._zsmbTooltips = load(root)("./tooltips.js").install(PZ, effect);
      if (typeof VideoDecoder !== "undefined") {
        effect._zsmbVideo = load(root)("./video-decoder.js").create(effect, THREE, root);
        effect._zsmbDecodeMedia = params => effect._zsmbVideo?.decode(params);
      }
      effect.pass = {
        enabled: true, needsSwap: true, clear: false, renderToScreen: false,
        uniforms: { uvScale: { value: new THREE.Vector2(1, 1) } },
        render(renderer, output, input) {
          const frame = effect._zoidiumFrameSamplerFrame || 0, { quality, sensitivity, amount } = readSettings(frame);
          const uv = effect.pass.uniforms.uvScale.value;
          // The Quality levels divide the project width by 4, 8, 16 and 32.
          effect._zsmbFlow.render(renderer, output, input, PZ.zoidium.temporal.resolveFrameSamples(effect),
            frame + (effect.parentLayer.tryGetParentOfType(PZ.clip)?.start || 0), {
              scale: [uv.x, uv.y], amount, smoothing: 1.25, limit: 0.45 * sensitivity * sensitivity,
              detail: effect.parentProject.sequence.properties.resolution.get()[0] / (4 << quality),
            });
        },
      };
      effect.properties.load(data?.properties);
      // Version 2 introduced the 1/4 and 1/8 levels. Projects saved before it
      // only offered Full and 1/2 plus the older Quarter and Eighth values,
      // which the previous build mapped to 1/2.
      const presetVersion = Number(data?.properties?.qualityPresetVersion), { quality } = effect.properties;
      if (!(presetVersion >= 2) && !quality.animated && quality.get(0) > 1) quality.set(1);
      effect.properties.qualityPresetVersion?.set?.(2);
      const savedName = data?.properties?.name;
      if (typeof savedName === "string" && /^(?:Smart Motion Blur Lite|ZSMB)(?: v\d+| \(beta [\d.]+\))?$/.test(savedName)) {
        effect.properties.name?.set("ZSMB (beta 1.1)");
      }
    },
    update(frame) { if (effect.pass) effect.pass.enabled = active(readSettings(frame)); },
    async prepare() {},
    resize() {},
    unload() {
      effect._zsmbTooltips?.release();
      effect._zsmbVideo?.dispose();
      effect._zsmbFlow?.dispose();
      effect._zsmbTooltips = effect._zsmbVideo = effect._zsmbDecodeMedia = effect._zsmbFlow = effect.pass = null;
    },
  },
});

ZoidiumPluginApis.installFrameSamplerContext(effect);
