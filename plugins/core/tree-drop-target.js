(function installTreeDropTarget() {
  "use strict";

  if (typeof PZ === "undefined" || !PZ.ui?.edit?.prototype) return;
  const prototype = PZ.ui.edit.prototype;
  if (prototype.itemDragUpdate.__zoidiumTreeDropTarget) return;
  const update = prototype.itemDragUpdate;
  const move = prototype.itemDrag;

  // CM3 moves only the grabbed row, even with several rows selected, so only
  // that row decides whether a before or after drop would change the order.
  function keepsOrder(drag) {
    const { target, item, operation } = drag;
    const siblings = Array.from(target.parentElement.pz_object);
    const itemIndex = siblings.indexOf(item.pz_object);
    const targetIndex = siblings.indexOf(target.pz_object);
    if (itemIndex < 0 || targetIndex < 0) return false;
    return itemIndex === targetIndex + (operation === 1 ? -1 : 1);
  }

  function shouldMoveInside(drag) {
    const { target, item, operation, indicatorEl } = drag;
    if ((operation !== 1 && operation !== 2) || drag.zoidiumCopy) return false;
    // The native after indicator sits between the row and its child list.
    const next = target.nextElementSibling;
    const destination = (next === indicatorEl ? next.nextElementSibling : next)?.pz_object;
    if (!(destination instanceof PZ.objectList)) return false;
    if (!(item.pz_object instanceof destination.type)) return false;
    if (destination instanceof PZ.objectSingleton && destination.length) return false;
    return keepsOrder(drag);
  }

  // Alt copies, and a copy beside the row is a real change. The operation is
  // decided here, so the drop always does what the indicator last showed.
  prototype.itemDrag = function (event) {
    this.zoidiumCopy = event.altKey;
    return move.call(this, event);
  };
  function itemDragUpdate() {
    const result = update.apply(this, arguments);
    if (!shouldMoveInside(this)) return result;
    this.target.parentElement.insertBefore(this.indicatorEl, this.target);
    const height = this.target.offsetHeight;
    this.indicatorEl.style.height = height + "px";
    this.indicatorEl.style.marginTop = -height + "px";
    this.indicatorEl.style.top = height + "px";
    this.operation = 3;
    return result;
  }
  itemDragUpdate.__zoidiumTreeDropTarget = true;
  prototype.itemDragUpdate = itemDragUpdate;

  // The native copy index ignores the original row, which stays in the list.
  // Count every sibling row and let the native move filter keep excluding it.
  if (typeof prototype.itemDragEnd === "function" && !prototype.itemDragEnd.__zoidiumTreeCopyIndex) {
    const end = prototype.itemDragEnd;
    function itemDragEnd(event) {
      if (!event?.altKey || !this.target || this.operation !== 1 && this.operation !== 2 ||
          !this.ctx?.createObject || !this.target.parentElement) {
        return end.apply(this, arguments);
      }
      const view = this.ctx, createObject = view.createObject, drag = this;
      view.createObject = function (command) {
        const rows = Array.from(drag.target.parentElement.children).filter(row => row.tagName === "LI");
        const newIdx = rows.indexOf(drag.target) + (drag.operation === 2 ? 1 : 0);
        return createObject.call(this, { ...command, newIdx });
      };
      try { return end.apply(this, arguments); }
      finally { view.createObject = createObject; }
    }
    itemDragEnd.__zoidiumTreeCopyIndex = true;
    prototype.itemDragEnd = itemDragEnd;
  }
})();
