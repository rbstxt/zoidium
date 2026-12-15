(function (global) {
  "use strict";
  // A timeline marker is a keyframe of the sequence property "markers". Each
  // grouped marker carries a copy of its group record, so the group moves with
  // copy, undo, and the composition switches of Precomp+, which keep keyframes
  // but no other sequence fields. The name identifies a group.
  const FIELD = "zoidiumMarkerGroup";
  const COLORS = ["#e0724f", "#d9a441", "#8fbf4d", "#4fb3bf", "#5b8def", "#9b7be0", "#d56fa8"];

  function record(value) {
    const name = typeof value?.name === "string" ? value.name.trim().slice(0, 100) : "";
    if (!name) return undefined;
    const color = /^#[0-9a-f]{6}$/i.test(value.color) ? value.color.toLowerCase() : COLORS[0];
    return value.hidden === true ? { name, color, hidden: true } : { name, color };
  }
  function store(marker, value) {
    const next = record(value);
    if (next) marker[FIELD] = next; else delete marker[FIELD];
  }

  function install(PZ) {
    const Keyframes = PZ.property.dynamic.keyframes, changes = new WeakMap();
    const isMarkers = property => property instanceof Keyframes &&
      property.definition === PZ.sequence.propertyDefinitions.markers;
    const group = marker => marker?.[FIELD];
    const isHidden = marker => marker?.[FIELD]?.hidden === true;
    const visible = property => Array.from(property.keyframes).filter(marker => !isHidden(marker));
    function groups(property) {
      const found = new Map();
      for (const marker of property.keyframes) {
        const value = group(marker);
        if (value && !found.has(value.name)) found.set(value.name, value);
      }
      return Array.from(found.values());
    }
    const find = (property, name) => groups(property).find(value => value.name === name);

    // Fires after a group edit, its undo, or its redo, and after Precomp+
    // replaces the marker keys.
    function changed(property) {
      let observable = changes.get(property);
      if (!observable) changes.set(property, observable = new PZ.observable());
      return observable;
    }

    const load = PZ.keyframe.prototype.load, toJSON = PZ.keyframe.prototype.toJSON;
    // Undo of a delete passes the removed live marker here instead of JSON.
    PZ.keyframe.prototype.load = function (data) {
      const result = load.apply(this, arguments);
      if (data?.[FIELD] !== undefined || this[FIELD] !== undefined) store(this, data?.[FIELD]);
      return result;
    };
    PZ.keyframe.prototype.toJSON = function () {
      const data = toJSON.apply(this, arguments);
      if (this[FIELD] !== undefined) data[FIELD] = this[FIELD];
      return data;
    };
    // A pasted marker can hold an older record of a group that exists here.
    const addKeyframe = Keyframes.prototype.addKeyframe;
    Keyframes.prototype.addKeyframe = function (marker) {
      if (group(marker) && isMarkers(this)) {
        const current = find(this, group(marker).name);
        if (current) store(marker, current);
      }
      return addKeyframe.apply(this, arguments);
    };

    function apply(property, state) {
      state.forEach((value, index) => store(property.keyframes[index], value));
    }
    function exchange(editor, command) {
      const property = editor.project.addressLookup(command.address);
      const previous = Array.from(property.keyframes, group);
      apply(property, command.state);
      editor.history.pushCommand(next => exchange(editor, next), { address: command.address, state: previous });
      changed(property).update();
    }
    function edit(editor, property, change) {
      if (editor.history.operation !== null) return false;
      const before = Array.from(property.keyframes, group);
      const state = Array.from(property.keyframes, (marker, index) => record(change(marker, before[index])));
      if (JSON.stringify(before) === JSON.stringify(state)) return false;
      editor.history.startOperation();
      exchange(editor, { address: property.getAddress(), state });
      editor.history.finishOperation();
      return true;
    }
    // An unknown name creates the group. An empty name removes the markers
    // from their groups.
    function assign(editor, property, markers, name, color) {
      const picked = new Set(markers), label = String(name ?? "").trim();
      const target = label ? find(property, label) || { name: label, color: color || nextColor(property) } : undefined;
      return edit(editor, property, (marker, current) => picked.has(marker) ? target : current);
    }
    function update(editor, property, name, values) {
      const current = find(property, name);
      if (!current) return false;
      const next = record({ ...current, ...values });
      if (!next || next.name !== name && find(property, next.name)) return false;
      return edit(editor, property, (marker, value) => value?.name === name ? next : value);
    }
    const remove = (editor, property, name) =>
      edit(editor, property, (marker, value) => value?.name === name ? undefined : value);
    function nextName(property) {
      let index = 1;
      while (find(property, "Group " + index)) index++;
      return "Group " + index;
    }
    function nextColor(property) {
      const used = new Set(groups(property).map(value => value.color));
      return COLORS.find(color => !used.has(color)) || COLORS[used.size % COLORS.length];
    }

    // CM3 reads the marker list directly while it snaps. Give such a
    // synchronous read the visible markers only.
    function withVisible(property, read) {
      const all = property?.keyframes;
      if (!all?.some(isHidden)) return read();
      property.keyframes = visible(property);
      try { return read(); } finally { property.keyframes = all; }
    }
    // Same rules as CM3: without a marker in the direction, the first or last
    // marker is the target.
    function neighbour(property, frame, direction) {
      const list = visible(property);
      if (direction < 0) return list.filter(marker => marker.frame < frame).pop() || list[0] || null;
      return list.find(marker => marker.frame > frame) || list[list.length - 1] || null;
    }
    for (const [name, direction] of [["getPreviousKeyframe", -1], ["getNextKeyframe", 1]]) {
      const original = Keyframes.prototype[name];
      Keyframes.prototype[name] = function (frame) {
        return isMarkers(this) && this.keyframes.some(isHidden)
          ? neighbour(this, frame, direction) : original.apply(this, arguments);
      };
    }

    return { FIELD, record, isMarkers, group, groups, isHidden, visible, changed, assign, update, remove,
      nextName, withVisible, neighbour };
  }
  if (typeof module === "object" && module.exports) module.exports = { install };
  else {
    global.PZ.zoidium = global.PZ.zoidium || {};
    global.PZ.zoidium.markerGroups = install(global.PZ);
  }
})(typeof window !== "undefined" ? window : globalThis);
