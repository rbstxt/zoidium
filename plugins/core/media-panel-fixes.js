(function installMediaPanelFixes(global) {
  "use strict";

  const PZ = global.PZ;
  const prototype = PZ?.ui?.media?.list?.project?.prototype;
  if (typeof prototype?.keydown !== "function" || prototype.keydown.__zoidiumMediaPanelFixes) return;

  // Keystrokes in the search field belong to the field, and pasted media must
  // go through createMedia so one undo step removes the duplicate.
  prototype.keydown = async function keydown(event) {
    if (PZ.ui.toolbar.prototype.shouldIgnoreKeydown(event.target, event.key)) return;
    if ("Delete" === event.key || "Del" === event.key) {
      event.stopPropagation();
      const rows = this.el.querySelectorAll(".selected");
      this.editor.history.startOperation();
      this.deleteMedia(rows);
      this.editor.history.finishOperation();
    }
    if (event.ctrlKey) if ("c" === event.key || "x" === event.key) {
      const selected = Array.from(this.el.querySelectorAll(".selected"), row => row.pz_object);
      navigator.clipboard.writeText(JSON.stringify(selected));
      if ("x" === event.key) {
        const rows = this.el.querySelectorAll(".selected");
        this.editor.history.startOperation();
        this.deleteMedia(rows);
        this.editor.history.finishOperation();
      }
    } else if ("v" === event.key) {
      let items = [];
      try {
        items = JSON.parse(await navigator.clipboard.readText());
      } catch (error) { /* Invalid clipboard JSON. */ }
      if (!Array.isArray(items)) items = [];
      this.editor.history.startOperation();
      for (const data of items) {
        this.media.createMedia({ address: [1, this.editor.project.media.length], data });
      }
      this.editor.history.finishOperation();
    }
  };
  prototype.keydown.__zoidiumMediaPanelFixes = true;
})(typeof window !== "undefined" ? window : globalThis);
