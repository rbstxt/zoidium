"use strict";

// Player+ toolbar style sheet, injected once into the host document.
const STYLE_ID = "zoidium-player-plus-style";

function installStyle(state, gridStyle, gridButtonClass) {
    const existing = state.document.getElementById(STYLE_ID);
    if (existing) {
      state.style = existing;
      return;
    }
    const style = state.document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .zoidium-player-plus-toolbar {
        display: flex !important;
        align-items: center;
        gap: 2px;
        overflow-x: hidden;
        padding: 5px !important;
        position: absolute !important;
      }

      .zoidium-player-plus-toolbar > * {
        flex-shrink: 0;
      }

      .zoidium-player-plus-toolbar > button {
        box-sizing: border-box;
        margin: 0 !important;
        padding: 0 !important;
        width: 29px;
      }

      .zoidium-player-plus-toolbar.is-player-plus-compressed {
        gap: 0;
        padding: 0 !important;
      }

      .zoidium-player-plus-toolbar.is-player-plus-compressed > span {
        width: 0 !important;
      }

      .zoidium-player-plus-toolbar > span {
        width: var(--zoidium-player-plus-space, 8px) !important;
      }

      .zoidium-player-plus-pause,
      .zoidium-player-plus-render-once,
      .${gridButtonClass} {
        background: transparent !important;
        border: 2px solid transparent !important;
        box-sizing: border-box;
        cursor: pointer;
        height: 29px !important;
        left: 5px;
        margin: 0 !important;
        padding: 0 !important;
        position: static !important;
        top: 5px;
        width: 30px;
      }

      .zoidium-player-plus-pause {
        left: 5px;
      }

      .zoidium-player-plus-render-once {
        left: 40px;
      }

      .zoidium-player-plus-pause:focus,
      .zoidium-player-plus-render-once:focus,
      .${gridButtonClass}:focus {
        border-color: var(--zui-accent) !important;
        outline: 0;
      }

      .zoidium-player-plus-render-once {
        height: 26px !important;
        width: 27px;
        top: 6px;
      }

      .zoidium-player-plus-pause svg,
      .zoidium-player-plus-render-once svg {
        fill: var(--zui-text-muted);
        height: 25px;
        pointer-events: none;
        width: 25px;
      }

      .zoidium-player-plus-render-once svg {
        height: 23px;
        width: 23px;
      }

      .zoidium-player-plus-pause.is-paused svg {
        fill: var(--zui-value);
      }

      .zoidium-player-plus-speed,
      .zoidium-player-plus-quality {
        background-color: var(--zui-bg-input);
        border: 1px solid var(--zui-border);
        border-radius: 0;
        box-sizing: border-box;
        color: var(--zui-value);
        cursor: pointer;
        font-family: var(--zui-font);
        font-size: var(--zui-font-size-small);
        height: 27px;
        line-height: 25px;
        min-width: 58px;
        padding: 0 4px;
        position: static;
        order: 2;
        right: 5px;
        text-align: left;
        top: 6px;
        z-index: 2;
      }

      .zoidium-player-plus-toolbar > .zoidium-player-plus-quality {
        width: auto;
        padding: 0 6px !important;
        white-space: nowrap;
      }
      .zoidium-player-plus-speed {
        order: 1;
        min-width: 82px;
        width: 82px;
      }

      .zoidium-player-plus-speed:focus-visible,
      .zoidium-player-plus-quality:focus-visible {
        border-color: var(--zui-accent);
        outline: 0;
      }

      .zoidium-player-plus-speed option,
      .zoidium-player-plus-quality option {
        background-color: var(--zui-bg-input);
        color: var(--zui-text);
      }
      .zoidium-player-plus-toolbar > .zoidium-player-plus-overflow {
        width: 29px;
        height: 27px;
        order: 3;
        background: var(--zui-bg-input);
        border: 1px solid var(--zui-border);
        color: var(--zui-value);
        cursor: pointer;
      }
      .zoidium-player-plus-overflow[hidden] { display: none !important; }
      .zoidium-player-plus-overflow-menu > * { position: static !important; margin: 2px !important; }
      .zoidium-player-plus-popup {
        z-index: 10000;
        background: var(--zui-bg-input);
        border: 1px solid var(--zui-border);
        color: var(--zui-text);
        font: var(--zui-font-size-small) var(--zui-font);
        padding: 4px;
        min-width: 130px;
      }
      .zoidium-player-plus-popup[hidden] { display: none; }
      .zoidium-player-plus-popup > button, .zoidium-player-plus-popup > label {
        display: flex;
        align-items: center;
        width: 100%;
        box-sizing: border-box;
        gap: 6px;
        padding: 4px;
        background: transparent;
        border: 0;
        color: inherit;
        text-align: left;
        font: inherit;
      }
      .zoidium-player-plus-popup > label[hidden] { display: none; }
      .zoidium-player-plus-popup > button:hover, .zoidium-player-plus-popup > button:focus {
        background: var(--zui-accent);
      }
      .zoidium-player-plus-hint {
        box-sizing: border-box;
        width: 100%;
        max-width: 130px;
        padding: 0 4px 4px 22px;
        color: var(--zui-text-muted, #999);
        font-size: var(--zui-font-size-small);
        line-height: 1.35;
        white-space: normal;
        overflow-wrap: break-word;
      }
      ${gridStyle}
    `;
    state.document.head.appendChild(style);
    state.style = style;
  }

module.exports = { installStyle };
