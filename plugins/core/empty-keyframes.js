(function installEmptyKeyframesRepair(global) {
  "use strict";

  // CM3 adds a property's default keyframe only when the saved data has no
  // keyframe list at all. Saved data with an empty list ("keyframes": [])
  // loads with no keyframe, and every later get() without an expression
  // throws while reading keyframes[0]. Some plugin and donor properties were
  // saved that way; a Text+ seed in that state made Text+ rebuild its glyph
  // meshes on every frame. Give such a property the default keyframe CM3
  // would have created, unless its definition allows an empty list.
  var PZ = global.PZ;
  var keyframesClass = PZ && PZ.property && PZ.property.dynamic && PZ.property.dynamic.keyframes;
  var prototype = keyframesClass && keyframesClass.prototype;
  if (!prototype || typeof prototype.load !== "function" || prototype.__zoidiumEmptyKeyframesRepair) return;

  var originalLoad = prototype.load;
  prototype.load = function load(data) {
    var result = originalLoad.apply(this, arguments);
    if (data && this.keyframes && this.keyframes.length === 0 && !(this.definition && this.definition.allowEmpty)) {
      var value = this.getDefaultValue();
      if (typeof value === "function") value(this);
      else this.keyframes.push(new PZ.keyframe(value, 0, this.defaultTween));
    }
    return result;
  };

  // A definition that allows an empty list keeps it empty, and Graph Editor 2
  // can delete the last keyframe of such a property on purpose. CM3's getter
  // then reads keyframes[0].frame without a guard and throws for every reader,
  // including the native property panel. A read has no value to return there;
  // do not let it break the caller. Expressions keep their own path.
  var originalGet = prototype.get;
  prototype.get = function get(frame) {
    // Test the list first: `expression` is an accessor, and this runs for
    // every keyframed property on every frame.
    var keyframes = this.keyframes;
    if (keyframes && keyframes.length === 0 &&
        (this.expression === null || this.expression === undefined)) return undefined;
    return originalGet.apply(this, arguments);
  };
  prototype.__zoidiumEmptyKeyframesRepair = true;
})(typeof window !== "undefined" ? window : globalThis);
(function installGroupHistoryRepair(global) {
  "use strict";

  var Group = global.PZ && global.PZ.property && global.PZ.property.dynamic && global.PZ.property.dynamic.group;
  var prototype = Group && Group.prototype;
  if (!prototype || typeof prototype.load !== "function" || prototype.__zoidiumGroupHistoryRepair) return;

  var originalLoad = prototype.load;
  prototype.load = function load(data) {
    // History passes a deleted live group to load. Its child groups have a
    // read-only animated getter, but CM3's legacy loader writes to it.
    // Use the same data that the project's JSON serializer would save.
    if (data instanceof Group) {
      var json = JSON.stringify(data);
      data = json === undefined ? undefined : JSON.parse(json);
    }
    return originalLoad.call(this, data);
  };
  prototype.__zoidiumGroupHistoryRepair = true;
})(typeof window !== "undefined" ? window : globalThis);
