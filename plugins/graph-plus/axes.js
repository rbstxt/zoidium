"use strict";
const { expressionOf } = require("./property-state.js");
const { controllers, liveProperty, markRows } = require("./selection.js");
const COLORS = { X: "#ed6a68", Y: "#81c784", Z: "#64b5f6", W: "#c792ea",
  R: "#ed6a68", G: "#81c784", B: "#64b5f6", A: "#c792ea" };
function axisInfo(PZ, prop) {
  const parent = prop.parent?.parent;
  if (!(parent instanceof PZ.property.dynamic.group)) return null;
  const index = parent.objects.indexOf(prop);
  const suffix = String(prop.definition.name || "").split(".").pop().toUpperCase();
  const names = parent.definition.type === PZ.property.type?.COLOR ? ["R", "G", "B", "A"] : ["X", "Y", "Z", "W"];
  // A path has six channels per point: "Point 1 In - X" is "1 In X" here.
  const axis = prop.definition.zoidiumPathLabel?.replace(/Point | -/g, "") || (COLORS[suffix] ? suffix : names[index] || prop.definition.name);
  return { parent, index, axis, color: COLORS[axis] };
}
module.exports = function ({ PZ, addrString }) {
  const proto = PZ.ui.graph.prototype;
  proto.axisInfo = function (prop) { return axisInfo(PZ, prop); };
  proto.pruneDetachedProperties = function () {
    const project = this.editor.project;
    if (!project?.addressLookup || !this.objects?.splice) return;
    controllers.get(this.editor)?.refresh(project);
    let replaced = false;
    for (const property of Array.from(this.objects)) {
      const live = liveProperty(project, property);
      if (live !== property) {
        const index = this.objects.indexOf(property);
        this.objects.splice(index, 1);
        // Plain UI arrays do not emit objectRemoved. Release surviving groups
        // explicitly, including components of a removed vector property.
        for (const gel of this.propGroups()) {
          if (gel.pz_object !== property && !property.objects?.includes(gel.pz_object)) continue;
          this.unloadProperty(gel);
          gel.remove();
        }
        if (live) { this.objects.splice(index, 0, live); replaced = true; }
      }
    }
    if (replaced) markRows(this._selectionPanel, this.objects);
  };
  proto.editableGroups = function () {
    return this.propGroups().filter(g => !globalThis.ZoidiumTrackSwitches?.isLocked(g.pz_object) && !expressionOf(g.pz_object) && g.style.display !== "none" &&
      (!this._selectedAxes?.size || this._selectedAxes.has(g.pz_object)));
  };
  proto.selectAxes = function (groups, additive) {
    if (!additive) { this.deselectAllKeyframes(); this._selectedAxes = new Set(); }
    if (!this._selectedAxes) this._selectedAxes = new Set();
    for (const group of groups) this._selectedAxes.add(group.pz_object);
    for (const group of this.propGroups()) {
      group.style.display = this._selectedAxes.has(group.pz_object) ? "" : "none";
      this._hidden[addrString(group.pz_object)] = group.style.display === "none";
    }
    for (const group of groups) for (const key of group._keys.children) this.selectKeyframe(key);
    this.updateViewBox(); this.updateLegend(); this.updateStatus();
  };
  proto.timeKeys = function (keys) {
    if (!this.options.linkAxes) return keys;
    const result = new Set(keys);
    for (const key of keys) {
      const group = key.parentElement.parentElement;
      const info = this.axisInfo(group.pz_object);
      if (!info) continue;
      for (const sibling of this.propGroups()) {
        if (expressionOf(sibling.pz_object) || this.axisInfo(sibling.pz_object)?.parent !== info.parent) continue;
        for (const candidate of sibling._keys.children) if (candidate.pz_object.frame === key.pz_object.frame) result.add(candidate);
      }
    }
    return Array.from(result);
  };
};
module.exports.axisInfo = axisInfo;

module.exports.pasteKey = function (data, name, axis, singleDestination) {
  if (data[name]) return name;
  const keys = Object.keys(data);
  const matches = axis ? keys.filter(key => key.split(".").pop().toUpperCase() === axis) : [];
  return (matches.length === 1 ? matches[0] : null) || (singleDestination && keys.length === 1 ? keys[0] : null);
};
