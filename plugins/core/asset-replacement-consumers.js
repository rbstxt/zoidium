(function (global) {
  "use strict";
  const parts = global.ZoidiumAssetRegistryParts;
  parts.patchReplacementConsumers = function (PZ) {
    const patches = [], loading = new WeakSet();
    let alive = true;
    function patch(target, key, wrap) {
      if (!target) return;
      const own = Object.prototype.hasOwnProperty.call(target, key);
      const original = target[key], replacement = wrap(original);
      target[key] = replacement;
      patches.push(() => { if (target[key] === replacement) { if (own) target[key] = original; else delete target[key]; } });
    }
    // Native clip.media.changed loads again on every edit, including undo,
    // without releasing its previous wrapper. Preserve the clip's timing.
    patch(PZ.clip?.propertyDefinitions?.media, "changed", original => function () {
      if (!alive) return original?.apply(this, arguments);
      const clip = this.parentObject, previous = clip.media;
      const value = original?.apply(this, arguments);
      if (!this.value) clip.media = null;
      if (previous) {
        clip.parentProject.assets.unload(previous);
        // Schedules keep the asset object separately from clip.media. Reset
        // them so prepare/playback binds the new URL even at the same frame.
        PZ.schedule?.analyzeSequence(clip.parentProject.sequence);
      }
      return value;
    });
    // An image layer without an image has a zero-size resolution, so its quad
    // has a zero scale and every draw warns when three inverts its singular
    // normal matrix. Hide the quad until an image exists; image layers keep
    // rendering unchanged.
    function syncImageVisibility(layer) {
      const quad = layer?.composite?.quad;
      if (quad) quad.visible = Boolean(layer.image);
    }
    // Image layers only bind their image in load(). Add the same binding to
    // property changes, while leaving the initial native load alone.
    patch(PZ.layer?.image?.prototype, "load", original => function () {
      loading.add(this);
      try { return original.apply(this, arguments); } finally {
        loading.delete(this);
        syncImageVisibility(this);
      }
    });
    // CM3 image layers inherit update. Look it up for each call, so that the
    // plugins that patch PZ.layer later also run for image layers.
    const imageLayer = PZ.layer?.image?.prototype;
    const ownUpdate = imageLayer && Object.prototype.hasOwnProperty.call(imageLayer, "update");
    patch(imageLayer, "update", original => function () {
      syncImageVisibility(this);
      const update = ownUpdate ? original : Object.getPrototypeOf(imageLayer).update;
      return update?.apply(this, arguments);
    });
    patch(PZ.layer?.image?.propertyDefinitions?.image, "changed", original => function () {
      if (!alive) return original?.apply(this, arguments);
      const value = original?.apply(this, arguments), layer = this.parentObject;
      if (!layer || loading.has(layer) || !layer.imageProperties) return value;
      const assets = layer.parentProject.assets;
      if (layer.image) assets.unload(layer.image);
      layer.texture?.dispose();
      layer.image = this.value ? new PZ.asset.image(assets.load(this.value)) : null;
      layer.texture = layer.image?.getTexture() || null;
      if (layer.texture) layer.texture.premultiplyAlpha = true;
      syncImageVisibility(layer);
      return value;
    });
    return () => { alive = false; patches.reverse().forEach(restore => restore()); };
  };
})(globalThis);
