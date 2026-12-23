"use strict";
// The property list of the Graph Editor only selects curves. For a layer with
// masks it shows one path row per mask instead of the Masks controls.
function createGraphRows(panel, row, contents) {
  let items = [], rows = [];
  function clear() {
    for (const entry of rows) {
      // CM3 takes the curves of removed selected rows out of the graph. The graph
      // itself follows a rebuilt mask, and drops the curves of a deleted one.
      const list = entry.nextElementSibling;
      for (const channel of list?.querySelectorAll("li.selected") || []) channel.classList.remove("selected");
      panel.unloadListItem(entry);
    }
    items = [];
    rows = [];
  }
  function update() {
    const next = Array.from(contents()), list = row.nextElementSibling;
    if (list?.tagName !== "UL" || next.length === items.length && next.every((item, i) => item === items[i])) return;
    clear();
    items = next;
    rows = next.map(item => {
      const { path, name } = item.properties;
      const entry = panel.generateListItem(list, path);
      const label = entry.querySelector("span");
      label.textContent = label.title = name.get() + " path";
      for (const channel of entry.nextElementSibling?.querySelectorAll("li") || [])
        channel.classList.toggle("selected", panel.selection.includes(channel.pz_object));
      return entry;
    });
  }
  update();
  return { update, dispose: clear };
}

module.exports = { createGraphRows };
