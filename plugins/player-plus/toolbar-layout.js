"use strict";

// Player+ toolbar layout: keeps the transport buttons centered and observes
// later toolbar changes.
// CM3 centers its toolbar as text, which keeps play in the middle. The
// flex layout keeps narrow toolbars scrollable, so the native separators on
// each side of the transport buttons take the free space instead.
// Widths for the separators before and after the transport buttons. The
// measurements include the separators' current widths, which are removed
// first. Without enough room, play moves as close to the center as fits.
// Offset and client sizes are rounded to whole pixels while the controls
// lay out at fractional widths, so filling the measured room exactly can
// overflow by a fraction and show a scrollbar. One pixel stays free.
function playSpaces({ width, right, before, after, playLeft, playWidth, padding = 5, base = 8, spare = 1 }) {
  const extraBefore = before - base, extraAfter = after - base;
  const slack = Math.max(0, Math.floor(width - padding - spare - (right - extraBefore - extraAfter)));
  const center = playLeft - extraBefore + playWidth / 2;
  // Whole pixels only: offsetLeft and offsetWidth are rounded, so a
  // fractional separator measures differently on the next pass and the
  // buttons shiver between two positions.
  const shift = Math.min(slack, Math.max(0, Math.round(width / 2 - center)));
  return [base + shift, base + slack - shift];
}

function createToolbarLayout(state) {
  function centerPlayButton() {
    state.layoutFrame = 0;
    const toolbar = state.toolbar, Node = state.window?.Node;
    if (!toolbar?.isConnected || !Node) return;
    if (state.overflow?.layout()) { scheduleCentering(); return; }
    const children = Array.from(toolbar.children);
    const play = children.find(el => el.tagName === "BUTTON" && el.title === "play (space)");
    if (!play) return;
    const spans = children.filter(el => el.tagName === "SPAN");
    const before = spans.filter(el => el.compareDocumentPosition(play) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
    const after = spans.find(el => play.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!before || !after) return;
    let right = 0;
    for (const el of children) if (el.offsetParent) right = Math.max(right, el.offsetLeft + el.offsetWidth);
    const widths = playSpaces({ width: toolbar.clientWidth, right, before: before.offsetWidth, after: after.offsetWidth,
      playLeft: play.offsetLeft, playWidth: play.offsetWidth });
    for (const [span, width] of [[before, widths[0]], [after, widths[1]]]) {
      // Keep the current width unless it is at least a pixel off, so rounding
      // in the next measurement can never start a back-and-forth.
      const current = parseFloat(span.style.getPropertyValue("--zoidium-player-plus-space"));
      if (Number.isFinite(current) && Math.abs(current - width) < 1) continue;
      span.dataset.zoidiumPlayerPlusSpace = "true";
      span.style.setProperty("--zoidium-player-plus-space", width + "px");
    }
  }

  function scheduleCentering() {
    if (!state.layoutFrame && state.window) state.layoutFrame = state.window.requestAnimationFrame(centerPlayButton);
  }

  function watchToolbarLayout(toolbar) {
    unwatchToolbarLayout();
    const win = state.window;
    if (!win?.MutationObserver || !win.Node) return;
    if (win.ResizeObserver) {
      const resize = new win.ResizeObserver(scheduleCentering);
      resize.observe(toolbar);
      state.layoutObservers.push(resize);
    }
    // Other plugins add, hide, and show toolbar buttons after Player+.
    // Our own separator widths are style changes too; reacting to them would
    // re-measure the layout we just set.
    const mutations = new win.MutationObserver((records) => {
      if (records.every(record => record.type === "attributes" && record.attributeName === "style" &&
        record.target?.dataset?.zoidiumPlayerPlusSpace === "true")) return;
      scheduleCentering();
    });
    mutations.observe(toolbar, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "class"] });
    state.layoutObservers.push(mutations);
    scheduleCentering();
  }

  function unwatchToolbarLayout() {
    for (const observer of state.layoutObservers) observer.disconnect();
    state.layoutObservers = [];
    if (state.layoutFrame) state.window?.cancelAnimationFrame(state.layoutFrame);
    state.layoutFrame = 0;
  }

  return { playSpaces, centerPlayButton, scheduleCentering, watchToolbarLayout, unwatchToolbarLayout };
}

module.exports = { createToolbarLayout };
