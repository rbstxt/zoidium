# Graph Editor 2 (graph-plus)

A theme-aware port of OpenZoid's rebuilt F-curve editor (DaviFX) as a
reversible Zoidium extension.

When enabled, it replaces `PZ.ui.graph`, `PZ.ui.graph.grid` and
`PZ.ui.graphEditor` with the Graph Editor 2 implementation:

- Toolbar: Linear / Step / Ease / break / auto tangents, custom-easings
  popup with all 33 `PZ.tween.easingList` presets, Pan / Marquee (default), Fit (`\`),
  Frame (`F`), Normalize (`N`), Snap (`S`), +Key (`K`), Delete, Bezier (`I`),
  Link (`T`), Flat (`R`), Copy / Paste, Labels, Follow selection.
- Eased-segment rendering through the real easing functions, hold-step
  display, canvas ruler with scrub-to-playhead, mouse-anchored wheel zoom,
  space-drag pan, double-click keyframe add, snap-to-playhead/keys drag,
  Bezier handle drag with tangent-break detection.
- Track list with live values and eye toggles, hover tooltips, status bar,
  full keyboard set (arrows nudge, Ctrl+C/X/V/A, Esc).
- Every edit is one CM3 history step via `editor.history`, exactly like the
  stock editor.

Look: the original grey band and dark tiles follow CM3 chrome through the
`--zui-*` theme tokens (panel/title backgrounds, theme accent for selection
and active tools, theme value color for numbers, `var(--zui-font)`). All
rules stay scoped under `.g2-*`. Existing native popup panels still receive
styles through per-document injection.

Stock CM3 already provides the marker prev/next shortcuts and the Ctrl+G
floating graph window. This plugin upgrades every graph panel the native
wiring opens. While enabled, the graph button
and Ctrl+G open one centered, resizable Zoidium window with standard chrome,
maximize and remembered geometry. Reopening focuses that window and keeps
its curves and view. Graph shortcuts stay inside the window; the native
popup's Ctrl+N/M/O/S/Z/Y editor commands still work. Closing releases the
panel, observers and listeners. Disabling closes the Zoidium graph window,
restores native popup opening and rebuilds other open graph panels in place;
no reload is required.

Right-click an animatable property row in Edit, Objects, Effects, Sequence,
or the corresponding timeline label/track and choose **Show in Graph Editor**.
Native detached Edit windows support the same menu and shortcut.
All components of a vector or color open together in the existing graph window
and fit to its canvas. Focus a row or one of its fields and press **Alt+Shift+G**
for the same action. This modifier combination is unused by the native CM3
and Zoidium shortcuts; Ctrl+G keeps its existing window-opening behavior.

**Follow selection** starts on. Click a property to replace the shown curves,
or Ctrl/Shift-click to add properties. Selecting timeline keys follows their
properties. Selecting an object or layer shows its animated properties,
including nested material, geometry and plugin properties. Turn Follow
selection off to pin the current curves. This preference persists locally;
explicit Show in Graph Editor still works while pinned. Manual picker choices
remain until the next property, keyframe or object selection change. Following
never focuses the graph or fits on playback ticks. Opening and following do
not write project data or add history entries.

Disabling removes the property menus, selection marks, row focus attributes,
shortcut and native selection hooks, as well as the graph window. The property
menu and shortcut are available only while Graph Editor 2 is enabled.

Coexists with Easing+: Easing+ patches the property-row controls and the
keyframe move/scale paths. Graph Editor 2 follows row and selection events
without replacing their controls or history operations. Both read and write the same Bezier handles through
`PZ.tween.correctCurve` and the native `propertyOps` hooks.

The bundle loads its source modules with the shared `modules.createRequire`
loader. `graph-plus.js` owns installation and window cleanup; `pointer.js`
tracks owner documents and active drags; `theme.js` owns theme and CSS.
`editor.js` assembles the editor from `editor-helpers.js`, `editor-core.js`,
`toolbar.js`, `canvas.js`, `interaction.js`, `curves.js`, and `operations.js`.
`selection.js` maps property identities and owns the UI selection model;
`selection-host.js` binds property rows, timeline keys and native selection events.
These files are declared text resources inside the same plugin bundle.

Vector and color tracks have parent and axis rows. Click an axis to select its
keys, or Ctrl-click or Shift-click to combine axes. The parent row selects all
components. Each axis has an eye button and an S button for solo. Link axes
moves same-frame siblings in time while value drags stay per axis. Copy and
paste keep axis names; a single copied axis can target another selected axis.

Expression-driven tracks show dashed, read-only evaluated curves. Fit and Frame
wait until the expression curves are ready. Very slow expressions may draw
over several redraws.
Easing curves subdivide in screen space, and preset entries show thumbnails.


## Mouse and trackpad gestures

The **Wheel** setting on the **?** gesture card controls wheel scrolling when no modifier key is pressed. **Auto** zooms for mouse-wheel steps and pans for small trackpad movements. **Zoom** always zooms the X axis. **Pan** always pans the X and Y axes. Wheel zooming uses the pointer position as its center. The setting is saved locally.

| Input | Action |
| --- | --- |
| Wheel without a modifier | Follows the **Wheel** setting. |
| Alt+wheel | Zooms Y. |
| Shift+wheel | Pans X. |
| Pinch or Ctrl+wheel | Zooms X and Y around the pointer. |
| Alt+pinch | Zooms Y. |
| Middle-drag or Space-drag | Pans the view. |
| Left-drag with **Marquee** | Selects keys. This tool starts on. |
| Left-drag on the ruler or right-drag on the graph | Scrubs the playhead. |
| Ctrl during a key drag | Locks the frame; changes the value only. |
| Shift during a key drag | Locks the value; changes the frame only. |

On the ruler, all wheel gestures affect X only, including Alt+wheel. **?** opens the gesture card.

## Bezier handle gestures

Selected keys show handles. Short handles have a minimum display length without changing their values.

| Input | Action |
| --- | --- |
| Handle drag | Changes the selected keys' handles. Dragging a preset segment converts that segment to Bezier. |
| Alt during a handle drag | Pressing Alt breaks the tangent, including when held at drag start. Releasing Alt rejoins the tangent. |
| Shift while dragging | Constrains the angle to 45-degree increments. |
| Ctrl or Command while dragging | Snaps near a flat tangent or the neighboring key's slope. |
| Double-click a handle | Resets both handles to the default flat ease. |

Each handle gesture creates one undo step. With multiple axes selected, value drags apply the same value delta to every selected key.
