(function (global) {
  "use strict";
  const edit = global.PZ.ui.edit.prototype;
  const generateAdd = edit.generateAdd;

  edit.generateAdd = function (target, event) {
    const opener = event.currentTarget;
    const previous = this.emptyMessage.nextElementSibling;
    const result = generateAdd.apply(this, arguments);
    const picker = this.emptyMessage.nextElementSibling;
    if (picker === previous) return result;

    const [cancel, filter, list] = picker.children;
    const doc = picker.ownerDocument;
    const status = doc.createElement("div");
    status.className = "zoidium-add-picker-status";
    status.setAttribute("role", "status");
    picker.insertBefore(status, list);
    filter.setAttribute("aria-label", "Filter choices");

    const search = filter.onkeyup;
    filter.onkeyup = null;
    filter.oninput = () => {
      search();
      status.textContent = list.firstElementChild ? "" : "No matches";
    };

    const close = cancel.onclick;
    cancel.onclick = () => {
      const restoreFocus = picker.contains(doc.activeElement);
      close();
      if (restoreFocus) opener.focus({ preventScroll: true });
    };
    cancel.onkeydown = null;
    picker.addEventListener("keydown", key => {
      if (key.key !== "Escape" || key.isComposing) return;
      key.preventDefault();
      key.stopPropagation();
      cancel.click();
    });

    filter.onkeydown = key => {
      if (key.isComposing || !["ArrowDown", "ArrowUp", "Enter"].includes(key.key)) return;
      key.preventDefault();
      key.stopPropagation();
      const rows = Array.from(list.children).filter(row => row.tagName === "LI");
      const index = rows.findIndex(row => row.classList.contains("active"));
      if (key.key === "Enter") {
        rows[index]?.dispatchEvent(new doc.defaultView.MouseEvent("click", { bubbles: true, ctrlKey: key.ctrlKey }));
      } else if (rows.length) {
        rows[index]?.classList.remove("active");
        const next = key.key === "ArrowDown" ? (index + 1) % rows.length : (index <= 0 ? rows.length - 1 : index - 1);
        rows[next].classList.add("active");
        rows[next].scrollIntoView({ block: "nearest" });
      }
    };
    return result;
  };
})(window);
