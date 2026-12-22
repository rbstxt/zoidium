"use strict";

// Deep Glow native effect: bright pass, oriented glow pyramid, composite.
const createGlow = ZoidiumPluginApis.modules.createRequire(this._zoidiumGetAsset, {
  root: "./plugins/alipfx/",
})("./effects/glow-common.js");
createGlow(this, true);
