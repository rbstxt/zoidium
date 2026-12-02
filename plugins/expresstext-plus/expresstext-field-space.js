"use strict";

// Field space per stack layer. Inline ExpressText+ sections measure fields in
// the connected run's shared space (Across texts). A legacy effector object
// keeps each text's own local space, as it did before letter scopes existed,
// so its guide and its evaluation agree: one box per text, anchored on that
// text. The flag rides the layer's property reader, never the project data.
const localFieldReaders = new WeakSet();

function markLocalField(props) {
  try {
    if (props && (typeof props === "object" || typeof props === "function")) {
      localFieldReaders.add(props);
    }
  } catch (_flag) {}
}

function isLocalField(props) {
  try {
    return !!props && localFieldReaders.has(props);
  } catch (_flag) {
    return false;
  }
}

module.exports = { isLocalField, markLocalField };
