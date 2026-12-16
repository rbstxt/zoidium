"use strict";
const { WAV, M4A, isAudio } = require("./audio-only.js");
const { isMp4 } = require("./export-math.js");
const { GIF, isGif } = require("./gif-export.js");
const { PNG_SEQUENCE, isPngSequence } = require("./png-sequence-export.js");

const AUDIO_HIDDEN = /^(Resolution|Output size \(px\)|Aspect ratio|Aspect ratio mode|Frame rate|Bitrate|Quality|True datamosh( .*)?)$/i;
const IMAGES_HIDDEN = /^(Bitrate|Quality|True datamosh( .*)?)$/i;
// The datamosh pass, and the note below it, apply to MKV and WebM files only.
const MP4_HIDDEN = /^True datamosh( .*)?$/i;

function addFormatOptions(page, select, owner) {
  const options = [
    [WAV, ".wav (16-bit PCM)"], [M4A, ".m4a (AAC)"], [GIF, ".gif (animated, no audio)"],
    [PNG_SEQUENCE, ".png sequence (ZIP, no audio)"],
  ].map(([format, label]) => {
    const option = document.createElement("option");
    option.text = label; option.value = String(select.options.length); select.appendChild(option);
    return { format, option };
  });
  const hidden = new Map();
  const resolution = owner.__zoidiumResolutionControls;
  const params = owner.params;
  function restore() { for (const [row, display] of hidden) row.style.display = display; hidden.clear(); }
  function update() {
    restore();
    const audioOnly = isAudio(params);
    resolution?.setVideoSizeRequired?.(!audioOnly);
    const hiddenRows = audioOnly ? AUDIO_HIDDEN : isGif(params) || isPngSequence(params) ? IMAGES_HIDDEN :
      isMp4(params) ? MP4_HIDDEN : null;
    if (!hiddenRows) return;
    for (const row of page.querySelectorAll(".proprow")) {
      const label = (row.querySelector("span")?.textContent || "").trim();
      if (hiddenRows.test(label)) {
        hidden.set(row, row.style.display); row.style.display = "none";
      }
    }
  }
  return {
    select() {
      const match = options.find(entry => select.options[select.selectedIndex] === entry.option);
      if (!match) return false;
      params.format = match.format; update(); return true;
    },
    update,
    dispose() {
      restore();
      resolution?.setVideoSizeRequired?.(true);
      options.forEach(entry => entry.option.remove());
    },
  };
}
module.exports = { addFormatOptions };
