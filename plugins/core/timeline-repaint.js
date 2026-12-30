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
    const rate = playback.frameRate;
    const labels = this.timelabels;
    if (this._pzScroll !== scroll || this._pzZoom !== zoom || this._pzTimeFormat !== this.timeFormat ||
        this._pzRate !== rate || this._pzLabelCount !== labels.length) {
      this._pzScroll = scroll;
      this._pzZoom = zoom;
      this._pzTimeFormat = this.timeFormat;
      this._pzRate = rate;
      this._pzLabelCount = labels.length;
      const view = scroll + "|" + zoom + "|" + this.timeFormat + "|" + rate;
      const unit = this.timeUnits[Math.min(Math.max(Math.floor(Math.log10(0.5 / zoom)) + 1, 0), 4)];
      const step = unit * Math.pow(2, Math.floor(Math.log2(1 / zoom / unit)));
      const width = 400 * zoom * step;
      for (let index = 0; index < labels.length; index++) {
        const label = labels[index];
        if (label.pz_view === view) continue;
        label.pz_view = view;
        label.style.left = index * width - scroll % width + "px";
        label.style.width = width / 2 + "px";
        label.textContent = this.formatTime((index + Math.floor(scroll / width)) * step);
      }
      this._pzView = view;
    }
    for (let index = 0; index < this.markers.length; index++) {
      const label = this.markers[index];
      const { frame, value } = label.pz_marker, key = this._pzView + "|" + frame + "|" + value;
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
    const cursorLeft = cursor - scroll + "px";
    if (this.cursor.style.left !== cursorLeft) this.cursor.style.left = cursorLeft;
    const shadowLeft = this.frameToPx(this.selectionStart) - scroll + "px";
    if (this.selectionShadow.style.left !== shadowLeft) this.selectionShadow.style.left = shadowLeft;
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

  rows.update = function () {
    const scroll = this.timeline.scrollBar.scrollLeft;
    if (this.container.scrollLeft !== scroll) this.container.scrollLeft = scroll;
  };
  tracks.update = function () {
    const scroll = this.timeline.scrollBar.scrollLeft;
    if (this.videoContainer.scrollLeft !== scroll) this.videoContainer.scrollLeft = scroll;
    if (this.audioContainer.scrollLeft !== scroll) this.audioContainer.scrollLeft = scroll;
    this.waveform.render();
  };

  // The meter is at rest once the peak has fallen to zero. Only playback feeds it.
  // Move its loop after timeline once the editor is running so peakEl.style.bottom
  // writes never precede timeline's layout reads inside the same display frame.
  const { update } = audioMeter.prototype;
  audioMeter.prototype.update = function () {
    if (!this._pzAfterTimeline && this.editor?.enabled && this.peak === 0 &&
        this.editor.playback?.speed === 0 && typeof global.setTimeout === "function") {
      this._pzAfterTimeline = true;
      global.setTimeout(() => { this.animFrameReq = requestAnimationFrame(this._updateFn); }, 0);
      return;
    }
    if (this.peak > 0 || this.editor.playback.speed !== 0) update.call(this);
    else this.animFrameReq = requestAnimationFrame(this._updateFn);
  };
})(window);
