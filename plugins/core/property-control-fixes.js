(function installPropertyControlFixes(global) {
  "use strict";

  const PZ = global.PZ;

  // Slow drags must accumulate the distance from the press point until the
  // threshold is crossed. CM3 reset startPt on every update before testing it.
  const Input = PZ?.ui?.input?.prototype;
  if (typeof Input?.dragUpdate === "function" && !Input.dragUpdate.__zoidiumAccumulatedDrag) {
    const dragUpdate = Input.dragUpdate;
    Input.dragUpdate = function dragUpdateAccumulated() {
      if (!this.moved) {
        const distance = this.currentPt.x - this.startPt.x - (this.currentPt.y - this.startPt.y);
        if (Math.abs(distance) <= 2) return;
        this.moved = true;
      }
      return dragUpdate.apply(this, arguments);
    };
    Input.dragUpdate.__zoidiumAccumulatedDrag = true;
  }

  // A group vector getter returns its reused value array. Keep the press
  // position for widget3d's history entry independent of later redraws.
  const Widget3d = PZ?.ui?.widget3d?.prototype;
  if (typeof Widget3d?.dragStart === "function" && !Widget3d.dragStart.__zoidiumVectorSnapshot) {
    const dragStart = Widget3d.dragStart;
    Widget3d.dragStart = function dragStartWithVectorSnapshot() {
      const result = dragStart.apply(this, arguments);
      if (Array.isArray(this.initialValue)) this.initialValue = this.initialValue.slice();
      return result;
    };
    Widget3d.dragStart.__zoidiumVectorSnapshot = true;
  }

  // startEdit recurses through group members as controls.editStart does;
  // a group has no getClosestKeyframeIndex method of its own.
  const Properties = PZ?.ui?.properties?.prototype;
  if (typeof Properties?.startEdit === "function" && !Properties.startEdit.__zoidiumGroupStartEdit) {
    const startEdit = Properties.startEdit;
    Properties.startEdit = function startGroupEdit(property, frame) {
      if (property instanceof PZ.property.dynamic.group) {
        for (const child of property.objects) this.startEdit(child, frame);
        return;
      }
      return startEdit.call(this, property, frame);
    };
    Properties.startEdit.__zoidiumGroupStartEdit = true;
  }
})(typeof window !== "undefined" ? window : globalThis);
