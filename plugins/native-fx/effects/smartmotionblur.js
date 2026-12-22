"use strict";

const effect = this, getAsset = this._zoidiumGetAsset.bind(this);
const load = ZoidiumPluginApis.modules.createRequire(getAsset, { root: "./plugins/native-fx/smart-motion-blur/" });
const math = load("./math.js"), flow = load("./flow.js"), shutter = load("./shutter.js");
const active = settings => settings.enabled === 1 && settings.amount > 0 && settings.sensitivity > 0;
const usesShutter = settings => math.usesShutterSamples(settings,
  Boolean(PZ.layer?.scene && effect.parentLayer instanceof PZ.layer.scene));

ZoidiumPluginApis.defineFrameSampler.call(this, {
  displayName: math.DISPLAY_NAME,
  properties: math.properties(PZ.property.type),
  getRequest(_effect, frame) {
    const settings = math.readSettings(effect.properties, frame);
    if (!active(settings)) return { enabled: false };
    if (!usesShutter(settings)) return { preserveInputRGB: true, frames: math.offsets(settings.analysis) };
    return {
      preserveInputRGB: true,
      reduceSamples: effect._smartMotionBlurShutter.reduceBatch,
      frames: math.shutterTimes(settings.amount, math.captureCount(settings.quality, settings.amount)),
    };
  },
  lifecycle: {
    load(data) {
      this._smartMotionBlur = flow.create(THREE, ZoidiumPluginApis.gl, getAsset);
      this._smartMotionBlurShutter = shutter.create(THREE, ZoidiumPluginApis.gl, getAsset);
      this.pass = {
        enabled: true, needsSwap: true, clear: false, renderToScreen: false,
        uniforms: { uvScale: { value: new THREE.Vector2(1, 1) } },
        render(renderer, output, input) {
          const frame = effect._zoidiumFrameSamplerFrame || 0, settings = math.readSettings(effect.properties, frame);
          const samples = PZ.zoidium.temporal.resolveFrameSamples(effect);
          const uv = effect.pass.uniforms.uvScale.value, scale = [uv.x, uv.y];
          if (usesShutter(settings)) return effect._smartMotionBlurShutter.render(renderer, output, input, samples, scale);
          const project = effect.parentProject.sequence.properties.resolution.get();
          effect._smartMotionBlur.render(renderer, output, input, samples,
            frame + (effect.parentLayer.tryGetParentOfType(PZ.clip)?.start || 0), {
              scale, amount: settings.amount, view: settings.view,
              detail: project[0] / (settings.quality ? 4 : 8), smoothing: settings.smoothness / 40,
              limit: settings.maxDisplacement * settings.sensitivity / 100 / project[1],
            });
        },
      };
      this.properties.load(data?.properties);
    },
    update(frame) {
      if (this.pass) this.pass.enabled = active(math.readSettings(this.properties, frame));
    },
    async prepare() {},
    resize() {},
    unload() {
      this._smartMotionBlur?.dispose();
      this._smartMotionBlurShutter?.dispose();
      this._smartMotionBlur = this._smartMotionBlurShutter = this.pass = null;
    },
  },
});

ZoidiumPluginApis.installFrameSamplerContext(this);
