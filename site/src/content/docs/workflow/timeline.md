---
title: Timeline and frame rate
description: Jump to a typed frame or timecode, change sequence frame rate without shifting timing, trim multiple clips together, and manage linked timeline clips.
---
Zoidium extends the native CM3 timeline with typed frame and timecode seeking, track insertion between rows, multi-clip trimming, linked-clip cleanup, and frame-rate changes that preserve timing in seconds.

## Change the sequence frame rate without changing timing

When you change **Frame rate** in **Sequence**, Zoidium rescales supported clip boundaries, keyframes, and timing controls so your edit stays the same length in seconds.

1. Open **Sequence**.
2. Set **Frame rate** to a value from `1` to `120`.
3. Finish the edit. A notice confirms **Timing kept in seconds**.

For example, a move that ends at frame 30 at 30 FPS moves to frame 60 at 60 FPS. Both finish at 1 second.

- **Precomp+ compositions:** Every composition uses the sequence frame rate, including **Main** when another composition is open. A frame-rate change also rescales the markers saved with each composition. Check nested compositions after a frame-rate change.
- **Expressions:** Expressions that read `frame` keep their per-frame meaning. Review them after changing FPS, or use `time` when you want seconds instead.
- **Lowering FPS:** At a lower frame rate, keyframes and clip boundaries can land between whole frames. Keep those fractional positions to preserve timing and adjacent clip edges. The playhead displays the nearest whole frame.

### Keep the rate for this project or for new projects

- To apply the change only to this project, click **Just this project** on the notice.
- To also make the new rate the default for future projects, click **Make 60 fps default** (showing your chosen rate). This button appears only when the new rate differs from the current default. A follow-up notice confirms **New projects will use 60 fps.**
- To change the default rate without editing an open sequence, set **Default frame rate** in **Settings**.

### Undo a frame-rate change

1. Click **Undo** in the frame-rate notice, or press Ctrl+Z.
2. Press Ctrl+Y (or Cmd+Shift+Z on macOS) to redo the change.

If you made edits after the frame-rate change, undo those edits first. One **Undo** restores both the previous frame rate and every adjusted time.

## Jump to a frame or timecode

Click the current time at the top left of the timeline to type a target frame or timecode instead of dragging the playhead.

1. Click the current time readout at the top left of the timeline.
2. Type a frame number or timecode in any of the three formats that right-click cycles through.
3. Press **Enter** to move the playhead.

You can enter any of these three formats, no matter which format the readout currently shows:

| Format | Example | Meaning |
| --- | --- | --- |
| `HH:MM:SS.sss` | `00:00:01.500` | Hours, minutes, and seconds (fractional seconds are optional). |
| `HH:MM:SS:FF` | `00:00:02:10` | Hours, minutes, seconds, and frames within the second. |
| Plain frame number | `120` | Whole frame index from the start of the sequence. |

- **Cancel:** Press **Escape** or click outside the field to close it without moving the playhead. If an input method editor (IME) is composing, pressing **Enter** does not commit the seek.
- **Range and validation:** A negative frame number jumps to frame `0`. If a timecode in `HH:MM:SS:FF` has a frame field at or above the sequence frame rate, Zoidium rejects it and leaves the playhead where it is. Unrecognized text also leaves the playhead where it is.
- **Shortcuts and Undo:** Typing in the time field does not trigger timeline shortcuts. Seeking to a frame does not add an **Undo** step.

## Group timeline markers

Put related markers in a named, colored group to hide the markers that you do not need. For example, hide the beat markers while you work on scene changes.

1. Add a marker: move the playhead to a frame and press **M**.
2. Right-click the marker on the timeline ruler.
3. Click **New group**. Zoidium creates **Group 1** and colors the marker.
4. Right-click another marker and click **Group 1** to add that marker to the same group.

To take a marker out of its group, right-click the marker and click **No group**.

You can also right-click a marker's diamond on the **Markers** keyframe row. If you select several diamonds first, the choice applies to all of them.

To open the same menu from the keyboard, move the focus to the timeline and press the context menu key or **Shift+F10**. The menu applies to the visible marker at the playhead. If the playhead is not on a visible marker, the menu applies to the selected diamonds.

### Rename, recolor, hide, or delete a group

Open **Sequence** and find **Markers**. Each group has one line below the marker controls.

- **Color:** Click the color box and choose a color.
- **Name:** Type a new name and press **Enter**. Two groups cannot have the same name.
- **Show or hide:** Click the eye button. You can also right-click the ruler and click the group under **Visible marker groups**.
- **Delete:** Click the delete button. The markers stay on the timeline without a group.

Each change is one **Undo** step.

### How hidden markers behave

- Hidden markers do not appear on the ruler or on the **Markers** keyframe row.
- Clips and keyframes do not snap to hidden markers. The previous marker and next marker shortcuts (**Ctrl+Left Arrow** and **Ctrl+Right Arrow**) skip them.
- If you press **M** on a frame that has a hidden marker, Zoidium keeps the marker and shows a notice.
- A frame holds one marker. If you drag or paste a marker onto a frame that has a hidden marker, the new marker replaces the hidden one. **Undo** restores it.

Groups are saved with the project. A group ends when you remove its last marker. CM3 without Zoidium opens the project and shows every marker, but it drops the groups when it saves.

In Precomp+, each composition keeps its own markers and groups, separate from **Main**. See [Precomp+ compositions](/docs/workflow/precomp/#markers-and-sequence-settings).

## Solo and lock tracks

Each timeline track has **Solo** and **Lock** switches next to its visibility switch. They apply to every clip on the track.

- **Solo:** When any track is soloed, only soloed tracks draw in the preview and in exports. Video and audio tracks are soloed separately, and inside a Precomp+ composition Solo applies to that composition's tracks only. A shared Camera+ camera or a Layer Input source on another track keeps working. Solo does not change the visibility switch: a hidden track stays hidden.
- **Lock:** A locked track's clips cannot be moved, trimmed, deleted, or edited in the viewport, the timeline, or the properties panel. You can still select a locked clip to inspect it, play, and export.
- **Swipe:** Press a visibility, **Solo**, or **Lock** switch and drag up or down across other tracks to give them the same state as the first switch you pressed. The drag is one **Undo** step. A click toggles one track.

Solo and lock are saved with the project, and every change can be undone.

## Find slow layers with Render Time

Click **Render Time** at the top of the timeline labels to show how long each track and each effect took to draw in the last preview frame. Click it again to hide the column; while hidden it measures nothing.

- Each cell shows both **CPU** and **GPU** times, such as `CPU 0.12 · GPU 1.30 ms`. **CPU** is the wall time spent in JavaScript submitting the layer's drawing. That time can include waits for the graphics driver. A **CPU** number does not mean the layer renders on the CPU. **GPU** is the elapsed time measured by GPU timer queries.
- When GPU timing is unavailable or not ready, the cell shows `GPU —`. Hover a cell to see the reason, such as a pending query, an unavailable timer, or a timeout. For measured GPU times, the tooltip also shows how old the GPU sample is. The **GPU** value can lag the **CPU** value by a few frames.
- Times are smoothed so they stay readable during playback. Rows overlap: a Scene includes everything inside it, and a track includes its effects. Do not add rows up to get the frame time.
- When an effect renders other layers to build temporal samples, that time counts on the effect and its layer. For example, motion blur or echo on an adjustment layer can give that layer a large time.
- Colours compare the larger of **CPU** and **GPU** with one frame at the project frame rate: bold red for half a frame or more, a softer colour for a tenth or more.
- **Cached** means the preview reused stored pixels for that frame instead of drawing it.

Render Time affects the preview only; exports are unchanged.

## Move clips without overwriting other clips

Moving clips never overwrites other clips. When a drop would make the moved clips overlap a clip on the destination row, Zoidium puts them on a new track instead.

- **Drop on a row:** If the clips fit in empty space on that row, they land there. If they would overlap another clip, Zoidium creates a new track directly above that row (below it for audio) and puts the clips there. The other clip stays unchanged.
- **Drop between rows:** Drag the clips to the edge between two rows of the same track type, or just past the first or last row. An insertion line appears, and releasing there creates a new track at that position.
- **Insertion line:** While you drag, a line shows where the new track will go. Without a line, the clips land on the row under the pointer.
- **Overwrite:** Hold **Shift** while you drop to overwrite the overlapping part of other clips, as in earlier versions. **Shift** also turns off snapping during the drag.
- **Undo:** One **Undo** removes the new track and returns the clips to their previous tracks.
- **Multiple source rows:** If you drag clips from several tracks, each destination row that would overlap gets its own new track, and the order is kept. Linked video and audio stay linked.
- **Locked tracks:** You cannot drag clips from a locked track, and a locked destination row refuses the drop. If you drop unlocked clips on a boundary next to a locked track, Zoidium inserts a new unlocked track there. The locked track shifts position and its clips stay unchanged.
- **Cancel:** Press **Escape** during the drag to cancel without changing the timeline.

## Trim multiple clips at once

Dragging a clip's left or right edge while multiple clips are selected trims the same edge of every selected clip by the same frame delta.
One **Undo** restores all trimmed clips together.

- Dragging a clip outside the current selection trims only that clip.
- Each trim handle is at least `8` px wide. Short clips keep at least one third of their width in the middle for moving.
- Trimming the left edge of a masked **Scene** or **Adjustment** clip shifts its clip-local mask keyframes together with the clip start so they stay at the same project frames.

## Split or trim a clip without a jump

Splitting a clip, or trimming its left edge, does not change the picture of the part that stays.
Noise, shake, particles, time effects, and expressions keep their count from the old start of the clip.

- Time effects such as **Time Remap** and **Echo** still read frames from the other side of the cut.
- Trimming the left edge back to its old place, or using **Undo**, gives the exact old project data.
- Moving a clip without a trim does not change its clock.
- To start such an animation again at the cut, add a new clip or a new effect. Its clock starts at the start of that clip.

## Path and mask keyframe rows

When a single **Scene**, **Adjustment**, or **Shape+** clip is selected, the timeline keyframes panel shows logical path rows (**Masks > `<mask name>` > Mask Path** and **Shape+ > `<path name>` > Path**). Click a diamond to move the playhead, `Shift`-click to select multiple diamonds on a row, drag to retime them in one **Undo** step, or press `Delete` to remove selected keys. For full path and mask editing details, see [Shape+ and layer masks](/docs/2d-and-text/shape-plus/).

## Change the volume of a sound clip

Select the audio clip and open the **Edit** panel. **Volume** is in the **Audio** group, below **Media** and **Time**. `1` is the original level, `0.5` is half, and `2` is twice as loud. There is no upper limit, but loud sounds can distort above `1`. Use the stopwatch to keyframe a fade. The preview and every export with sound use the same volume.

## Linked timeline clips

- Deleting a track removes its clips from any clip links. Linked clips on other tracks stay selectable and draggable.
- **Undo** restores the deleted track, its clips, and their links. **Redo** removes them again.
- Opening a project automatically strips link members that no longer belong to the sequence and drops links with fewer than two members. This repair adds no undo step and keeps valid links intact.

## Related animation controls

- For incoming Bezier curves, see [Easing+](/docs/animation/easing-plus/).
- For full curve and tangent editing, see [Graph Editor 2](/docs/animation/graph-editor/).
- For viewport position trajectories, see [Motion Paths](/docs/animation/motion-paths/).
- For viewport pause and quality controls, see [Preview and cache](/docs/workflow/preview-and-cache/).
