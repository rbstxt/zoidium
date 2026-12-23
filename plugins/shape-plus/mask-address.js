"use strict";
// Layer masks are JSON on their layer, so CM3 has no address for the live path
// properties of mask-host.js, and the Graph Editor and the history cannot reach
// them. This module gives them one: [layer address, FIELD, mask id, ...].
const { FIELD } = require("./mask-model.js");
const { isLocked } = require("./mask-metadata.js");

const EVENTS = ["onAnimatedChanged", "onExpressionChanged"];
const KEY_EVENTS = ["onKeyframeCreated", "onKeyframeDeleted", "onKeyframeMoved", "onKeyframeChanged"];

// Attaches live mask items to their layer. `edited(item)` runs after each edit
// that reaches an item through its address.
function createMaskOwner(layer, edited) {
  const watched = new WeakSet();
  const owner = {
    parent: layer,
    parentObject: layer,
    getAddress(item) {
      const address = layer.getAddress();
      if (!item) return address;
      watch(item);
      return [...address, FIELD, item.id];
    },
  };
  // A path has six channels per point. Watch them only when something asks for
  // an address; drawing in the preview does not need it.
  function watch(item) {
    if (watched.has(item)) return;
    watched.add(item);
    const changed = () => edited(item);
    for (const channel of item.properties.path.objects) {
      for (const event of [...EVENTS, ...KEY_EVENTS]) channel[event]?.watch?.(changed);
    }
  }
  return function attach(item, data) {
    item.parent = owner;
    // The id still finds the mask after its items are rebuilt.
    item.zoidiumStableAddress = true;
    item.zoidiumLocked = isLocked(data);
    // A drag in the Graph Editor changes keys without an event.
    item.zoidiumPropertyEdited = () => edited(item);
  };
}

function installMaskAddresses(PZ, contentsOf, onDispose) {
  for (const prototype of [PZ.layer.scene.prototype, PZ.layer.adjustment.prototype]) {
    const own = Object.hasOwn(prototype, "addressLookup"), original = prototype.addressLookup;
    const lookup = function (address, depth = 0) {
      if (address[depth] !== FIELD) return original.apply(this, arguments);
      const item = contentsOf(this).find(({ id }) => id === address[depth + 1]);
      if (!item) throw Error("The layer mask is gone");
      return item.addressLookup(address, depth + 2);
    };
    prototype.addressLookup = lookup;
    onDispose(() => {
      if (prototype.addressLookup !== lookup) return;
      if (own) prototype.addressLookup = original;
      else delete prototype.addressLookup;
    });
  }
}

module.exports = { createMaskOwner, installMaskAddresses };
