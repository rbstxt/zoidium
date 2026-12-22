(function installTimelineRepaint(global) {
  "use strict";

  // CM3 rewrote every ruler label and marker on each display frame, also when
  // nothing moved, and read the scroll position back after each write. Scroll
  // first, then write only what changed.
  const { timeline, audioMeter } = global.PZ.ui;
  timeline.prototype.update = function () {
    this.animFrameReq = requestAnimationFrame(this._updateFn);
    const { playback } = this.editor, { zoom } = this;
    const cursor = this.frameToPx(playback.currentFrame);
    if (playback.speed !== 0) this.scrollToShow(cursor);
    this.keyframes.update();
    this.tracks.update();

    const scroll = this.scrollBar.scrollLeft;
    const view = [scroll, zoom, this.timeFormat, playback.frameRate].join("|");
    const unit = this.timeUnits[Math.min(Math.max(Math.floor(Math.log10(0.5 / zoom)) + 1, 0), 4)];
    const step = unit * Math.pow(2, Math.floor(Math.log2(1 / zoom / unit)));
    const width = 400 * zoom * step;
    this.timelabels.forEach((label, index) => {
      if (label.pz_view === view) return;
      label.pz_view = view;
      label.style.left = index * width - scroll % width + "px";
      label.style.width = width / 2 + "px";
      label.textContent = this.formatTime((index + Math.floor(scroll / width)) * step);
    });
    for (const label of this.markers) {
      const { frame, value } = label.pz_marker, key = view + "|" + frame + "|" + value;
      if (label.pz_view === key) continue;
      label.pz_view = key;
      label.style.left = this.frameToPx(frame) - scroll + "px";
      label.textContent = value;
    }
    // Changing the text node itself, unlike innerText, does not wake the
    // observers that wait for new elements in the page.
    const time = String(this.formatTime(playback.currentTime));
    const text = this.timestamp.firstChild || this.timestamp.appendChild(document.createTextNode(""));
    if (text.data !== time) text.data = time;
    // The browser ignores a write of the same position.
    this.cursor.style.left = cursor - scroll + "px";
    this.selectionShadow.style.left = this.frameToPx(this.selectionStart) - scroll + "px";
  };

  // Selecting a clip rebuilds its property rows. CM3 measured the panel and
  // coloured all rows again for each row that it removed or added. Rebuild the
  // hidden lists, then size and colour the rows once.
  const rows = timeline.keyframes.prototype, { objectsChanged, updateTrackColors, zoom } = rows;
  let rebuilding = false;
  rows.updateTrackColors = function () {
    return rebuilding ? 0 : updateTrackColors.apply(this, arguments);
  };
  rows.objectsChanged = function () {
    const lists = [this.container, this.container.pz_labels];
    for (const { style } of lists) style.display = "none";
    rebuilding = true;
    try { objectsChanged.call(this); } finally {
      rebuilding = false;
      for (const { style } of lists) style.display = "";
    }
    this.updateTrackColors(this.container);
    zoom.call(this);
  };

  // A click on another clip deselects and selects in two steps, and every panel
  // was built for both. Report the final selection only.
  const tracks = timeline.tracks.prototype, { clipDragStart } = tracks;
  tracks.clipDragStart = function () {
    const { onListChanged } = this.ctx.selection;
    let changed = false;
    onListChanged.update = () => { changed = true; };
    try { return clipDragStart.apply(this, arguments); } finally {
      delete onListChanged.update;
      if (changed) onListChanged.update();
    }
  };

  // The meter is at rest once the peak has fallen to zero. Only playback feeds it.
  const { update } = audioMeter.prototype;
  audioMeter.prototype.update = function () {
    if (this.peak > 0 || this.editor.playback.speed !== 0) update.call(this);
    else this.animFrameReq = requestAnimationFrame(this._updateFn);
  };
})(window);
