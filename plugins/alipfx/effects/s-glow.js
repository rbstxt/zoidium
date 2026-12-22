"use strict";

// S_Glow native effect: threshold, per-channel glow pyramid, composite.
const createGlow = ZoidiumPluginApis.modules.createRequire(this._zoidiumGetAsset, {
  root: "./plugins/alipfx/",
})("./effects/glow-common.js");
createGlow(this, false);
