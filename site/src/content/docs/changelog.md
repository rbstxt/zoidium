---
title: Changelog
sidebar:
  label: Changelog
---
## Unreleased (beta)

New and changed since the last stable release. Entries use plain user language:
each line describes one visible change.

### Added

- A **Viewport shading** menu beside the editing camera button offers **Rendered**, **Solid**, and **Wireframe** for 3D scenes. **Solid** and **Wireframe** skip lights, shadows, and materials, so heavy scenes move more smoothly while you edit. The menu works for the editing camera and for the view through the project camera or a Camera+ camera. Exports always use the full picture.
- Geometry+: draw a **Spline** in the 3D viewport. Choose **Draw spline** beside **Points**, click to add points, and click the first point to close the curve. You can also drag points, click the curve to insert one, and press **Delete** to remove one.
- Geometry+: the new **Bezier** interpolation gives every point of a **Spline** two handles, as with the Pen. With the pen, drag right after a click to pull them. On an existing point, hold **Alt** and drag.
- 3D Text+: **Random Scatter** has a **Field** (linear, box, sphere, cylinder, or noise), so only the letters inside a region scatter. Turn on **Edit field in viewport** to move it in the preview.
- ExpressText+: right-click a section such as **Plain** and choose **Rename…** to give it your own name.
- Camera+: **Position Frequency** and **Rotation Frequency** of Vibrate can be keyframed. The shake speeds up or slows down without jumping.
- Graph Editor 2: the **?** card has a **Wheel** setting. **Auto** tells a mouse wheel from a trackpad, **Zoom** always zooms, and **Pan** always pans.
- ExpressText+: the **Spline** effector can arrange letters along a Geometry+ Spline or a Wire shape in the same 3D scene. Set **Path** to **Spline / Wire** and pick the path from the **Object** menu. The letters follow the path when it moves or its points are animated.
- ExpressText+: **Box** and **Sphere** fields have **Field falloff** and **Field curve** to set how wide and how bent their fade is.
- Trapcode Particular has **Pre-run (s)**, so the first frame of a clip can already show an explosion or a moving stream.
- Lights that cast shadows have **Shadow detail** (512 to 4096) for finer shadow edges.
- Mask paths can be edited in **Graph Editor 2** like other animated properties, both from the **Edit** panel and from the timeline.
- The **+ Add mask** menu on Scene and Adjustment layers now offers **Rectangle**, **Rounded rectangle**, **Ellipse**, **Polygon**, and **Star** masks in addition to **Pen**. Choose **Add centered** to place a shape in the middle of the layer, or **Draw in the preview** to drag one out directly (hold Shift for equal sides, hold Alt or Option to draw from the center, click for a default size, or press Escape to cancel).
- Material+ adds a **Bump** node. Connect a height map to **Height** and the result to **Output** › **Normal**. You can also combine it with an existing normal map.
- After an update, the **What's new in Zoidium** window lists what changed since the
  version you last marked as read. You can hide it until the next update, or turn it
  off with **Settings** › **Update notes**. **Settings** › **What's new** opens it at
  any time.
- **Export** › **Device** can write a PNG sequence (**.png sequence (ZIP, no audio)**).
  Every frame is a lossless image, and **Transparent background** keeps soft
  transparency. The numbered images arrive in one ZIP file.
- Numbered PNG files can be imported as one animated clip, with transparency. Drop
  the files, their folder, or an exported ZIP file, or use **Import**, and choose the
  frame rate. Long sequences work, because only the frames near the playhead are
  decoded.
- Timeline markers can be put in named, colored groups, and each group can be
  hidden. Right-click a marker on the ruler to group it, or edit the groups under
  **Sequence** › **Markers**. Hidden markers are also skipped by snapping and by the
  previous and next marker shortcuts.
- Trapcode Form and Particular Designer blocks now show live 2D sketches of their
  current settings.
- **Plugins** › **Developer Mode** (off by default) loads your own plugin bundles
  (`.json`) and scripts (`.js`) from your device; they run without a sandbox, so
  only load code that you wrote or trust.
- Shader+: Added the **Feedback** property so a custom shader can read its own
  previous rendered frame (with a **Write-on with feedback** template).
- **Export** › **Device** can write an animated GIF (**.gif (animated, no audio)**), with
  your size and frame rate and an optional transparent background. Only the changed
  area of each frame is stored.
- **Settings** › **Editor font** has four more fonts: **Google Sans Code** and
  **Commit Mono**, monospaced fonts used for the editor interface and the code and
  expression editors, and **Google Sans** and **Google Sans Flex**, which use Google
  Sans Code in the code and expression editors.
- **Settings** › **Editor font** has **OpenMono**, a monospaced font used for the
  editor interface and the code and expression editors.
- Moving clips no longer overwrites other clips. Dropping clips where they would
  overlap another clip puts them on a new track directly above that row, and
  dropping on the boundary between two tracks, or past the first or last track,
  inserts a new track there. An insertion line shows where the new track goes,
  and one Undo reverts it. Hold **Shift** while dropping to overwrite as before.
- The Player+ quality menu has **Upscale** (**Smooth** or **Sharp**) for reduced
  preview quality, and **Exact effects (full-resolution layers)**, which renders
  layers and effects at the sequence resolution and reduces only the viewer, so
  shaders that read exact pixels look the same at every preview quality. Both
  are off by default and do not change the export.
- Effector has a **Radial Repeater** (copies on a circle, with radius, plane,
  start angle, sweep and an option to face outward) and a **Grid Repeater**
  (copies in a 3D grid with per-axis counts and spacing). While any repeater is
  selected, the editing view marks each copy's position with a point. The points
  never appear in the render or the export.
- Effector has a **Shear** deformer next to Twist and Warp. It slants meshes
  along one axis, and fields and Delay work with it like they do with Twist.
- Video and Single Color materials have a **Render side** setting (front, back
  or both), for example to show a video on the inside of a sphere. Existing
  projects keep their current look.
- The MP4 export progress page shows the last finished frame and a line with
  the percentage, frame count, elapsed time and estimated remaining time. Turn
  it off with **Show preview**. The exported file is the same either way.
- Shape+ groups can hold your own properties (Slider, Toggle, Angle, Point,
  Color, Dropdown) from the **+** on the group header. They animate like other
  properties and Expressions+ can read them from any layer.
- Player+ has an optional **FPS meter** that shows the playback frame rate
  over the viewer and turns red when playback is not realtime, and the
  timeline shows a green bar over the frames held in the preview cache.
- Export can write audio only: **.wav** (16-bit PCM, 48 kHz stereo) or **.m4a**
  (AAC, with WAV suggested when AAC is unavailable). It uses the same mix as
  MP4 export, including muted tracks, audio Solo and Precomp+ audio, and
  renders no video frames.
- The Shader+ docs explain how a Path property makes something follow a path
  (`Points`) instead of masking it (`Coverage`), with a glow and a moving
  particles example.
- The export page has a **Transparent background** option for PNG, WebP, and
  WebM/MKV (VP8 with alpha). Transparent and partly transparent pixels keep
  their alpha in the exported file. It is off by default and hidden for MP4 and
  JPEG.
- The timeline has an optional **Render Time** column that shows how long each
  track and effect took to draw in the last preview frame, coloured against
  the frame budget, so slow layers stand out. It is off by default and
  measures nothing while hidden.
- Timeline tracks have **Solo** and **Lock** switches. Solo draws only the
  soloed tracks in the preview and in exports; Lock stops every edit to the
  track's clips. Drag across visibility, Solo, or Lock switches to set several
  tracks at once in one undo step.
- Player+ has a **Show transparency grid** switch that shows a checkerboard
  behind transparent parts of the preview. Exports are unaffected.
- Scene layers have a **Scene Backdrop** setting: **Transparent** (the default)
  or **Solid Color** with **Backdrop Color** and **Backdrop Opacity**.
- Player+ has an **Adaptive** preview quality switch. While playing, it lowers
  the preview quality step by step when frames take too long, never below the
  **Lowest** setting, and returns to your chosen quality when you pause.
  Exports are unaffected.
- Masks and Shape+ paths share one path editor. Q (or P) is the Pen: the
  first click draws a mask on a selected Scene or Adjustment layer, a path on a
  selected Shape+ layer, or a new Shape+ layer when nothing suitable is selected.
  V selects points with a marquee and Shift; hold Ctrl/Cmd in the Pen to select,
  Alt to break or convert handles. Escape finishes a path (a second Escape
  clears the selection); Enter is no longer required. Clicking a mask name, a
  Shape+ path, or an outline in the preview starts editing it, and repeated
  clicks cycle overlapping paths.
- The mask row is rebuilt: rename, combine mode, invert, a keyframe diamond,
  Edit, delete, and an expandable section with Feather, Opacity, Expansion
  (-128 to 128 px), outline colour, lock, duplicate, and move up or down. A
  locked mask cannot be reshaped, keyed or deleted but can still be reordered.
  Shift-click names to edit several masks at once.
- Path editing is more precise: points and segments are picked within 9 screen
  pixels at any zoom or layer transform, the Pen cursor shows what a click will
  do (close, continue, delete, add), selected points can be moved, scaled and
  rotated together, segments can be dragged, points snap to other points,
  frame edges and axes, Space-drag pans and the wheel zooms, and Set First
  Vertex is in the right-click menu. Point and handle sizes are adjustable.
- Mask and Shape+ path keyframes show as diamonds in the timeline (Masks >
  name > Mask Path). Editing an animated path keys the current frame; adding
  or deleting points keeps the animation between keys, and is refused with an
  explanation when that cannot be guaranteed. Paths can be copied and pasted,
  and converted between masks and Shape+ paths with their animation.
- ExpressText+ has a Letters setting. Per text treats each text under the
  container as its own set of letters, the same as giving each text its own
  copy of the container with the same settings; Across texts numbers letters
  continuously across every text, as before. New containers start on Per text.
  Existing projects open on Across texts and look the same.
- A 3D Text row has Split into letters, which replaces the text with a group of
  one Text per letter in the same places. Position, rotation, and scale
  keyframes and expressions move to the group. One undo restores the original.
- Each effect has an eye button in its header that turns the effect off
  without deleting it. A turned-off effect does nothing in preview or export,
  including time effects, effect groups (and everything inside them), and
  effects read by Layer Input. Its settings, keyframes, and Enabled value stay
  as they are. The state is saved with the project and can be undone. Existing
  projects load with every effect on.
- Click the current time at the top left of the timeline to type a frame number
  or a timecode, then press Enter to jump there. Escape cancels. The value can be
  typed in any of the three time formats that right-click cycles through.
- Smart Motion Blur now has a keyframeable Enabled switch so you can turn
  it off without removing the effect. Existing projects load with it on.
- Ctrl/Cmd+V pastes images, video, and audio from the clipboard into Project
  media; with the timeline focused, the clip is placed at the playhead.
- Native FX has a Time Remap effect for adjustment layers and clips. Speed
  mode retimes with a keyframeable Speed (%) — 0 holds a frame and negative
  values play backwards. Remap mode sets the Source time directly, so a static
  value freezes a frame and Easing+ curves give speed ramps. Frame mix blends
  the two nearest source frames when the time falls between them.
- Two contributed effects, both Zoidium only: ZSMB (beta 1.0), an optical-flow
  motion blur with Full and 1/2 quality, Blur Amount, Motion Sensitivity, and
  Previous or Next frame tracking; and S_Glow (beta 1.0), a glow with
  customizable spread, blend modes, expanded borders, and atmosphere.
  Enable them in the Plugins panel.
- Easing+ can copy and paste a curve: Copy and Paste in the curve window, or
  Ctrl/Cmd+C and Ctrl/Cmd+V while the window has focus. Paste accepts
  `cubic-bezier(x1, y1, x2, y2)`, four plain numbers, or a JSON array.
- Shader+ custom properties have Rename when: rules that show another name for
  a property while a chosen property has a matching value, using the same
  conditions as Visible when. Only the label changes; values, keyframes, and
  the shader do not.
- Lights have a Cast shadows switch in their properties. Turning it off for a
  light that does not need shadows removes its shadow pass, which is the main
  cost of a shadowed point light. Spot, point, directional, and the Trapcode
  Spot, Point, Infinite, and Sun lights start with it on; the Trapcode Area,
  Portal, and IES lights start with it off, so existing projects look the
  same. The switch cannot be keyframed.
- Scene and Adjustment layers can have masks drawn with the Mask pen (Q in
  the toolbar), with Add, Subtract, and Intersect modes, Feather, Opacity,
  Invert, and an animatable path. On an Adjustment layer, its effects apply
  only inside the mask. Masks are listed under Masks in the layer's
  Properties.
- Shader+ custom properties have a Path type that reads a layer mask or a
  Shape+ path: the shader gets its coverage, 256 points along it, its length,
  and the point count, so effects can follow a path.
- 3D objects (shapes, text, lights, particles, models, Particular, Form,
  Plexus, and other pack objects) have an Enabled switch that can be
  keyframed. A disabled object is not drawn, casts no shadow, gives no light,
  and skips its work, so heavy objects stop costing time while off. Cameras
  do not have it yet.
- A composition clip that contains a Scene has Edit 3D in comp in its menu:
  it opens the composition with the Scene selected and the 3D view on.
  Back from 3D edit in Comps returns to the previous composition.
- Shader properties: Slider, Seed, Angle, and Time sample have a Snap
  setting. Dragging, arrow keys, and typed values land on multiples of Snap,
  for example 0.00, 0.50, 1.00. Leave it blank to keep the current behavior.
- Shader properties: a property group has Visible when, under Group
  settings… on a grouped row's menu. A row shows only when its own condition
  and its group's condition both pass.
- Shader properties: Time sample has Minimum, Maximum, Step, and Decimals in
  its settings, and Slider, Seed, and Angle have Decimals.
- Shader properties has a Show hidden button (an eye) on its heading. It
  shows, dimmed, the properties that Visible when currently hides, so you can
  open their settings. A condition that can never match a Toggle or Dropdown
  shows a warning when applied, but is still saved.
- Device render has a Custom resolution with exact width and height, so you
  can export sizes such as 3440×1440 or 2560×1080. Export settings are now
  remembered between exports.
- Constraints has Follow: a group or object can copy the position, rotation,
  and scale of a group or object in another scene layer, with per-channel
  switches, offsets, and World or Local space.
- Shader+ custom properties have a reset button that returns them to their
  Default values, removing keys and expressions, as one undo step.
- The Shader properties "+" list has Group, which moves the selected
  properties into a new group.
- Visible when accepts comparisons such as `> 5.5`, `>= 1`, `!= 3`, and
  ranges such as `1..5`.
- A Toggle can display as a one-click checkbox.
- Custom properties can be organized into named, collapsible groups, using
  Group… on a property's menu. A group's Settings has its name and a Lock that
  stops its rows being dragged. 3D groups have a Lock button in the Objects
  panel. Grouping and locks only affect the panel, never the picture.
- Trapcode Form has particle rotation: Rotate X, Y, Z, Random rotation,
  Degrees/sec X, Y, Z, Random speed rotate, and Random speed distribution, in
  the panel and the Form Designer. Existing Forms look the same.
- ExpressText+ shows each effector's Field as a wire box in the 3D view while
  the text is selected. The box is not in the Preview cache or exports.
- ExpressText+ effectors can be reordered by dragging their rows.
- ExpressText+ Shake has a Mode: Sine, as before, or Noise.
- Player+ has a playback speed menu, from 0.25x to 2x, which follows J, K, and L.
- Expressions can read the project frame rate as `fps`, and shaders as
  `uniform float zFps;`.
- Graph Editor 2 zooms in much further: 200 times closer in time and 1000 times
  closer in value.
- Delay has Spring damping and Spring cycles controls for much stronger overshoot.
  Their defaults keep existing projects unchanged.
- Plugin windows can open as separate browser windows, so you can move Graph
  Editor 2, the code editors, the Trapcode designers, and other tools to another
  monitor. Use Pop out in the window's title bar. Closing the separate window
  returns the tool to the editor.
- Shader+ has a Time sample property. A shader can read its input at up to four
  other times, in frames or seconds, with keyframes and expressions. Templates
  and docs show motion vectors and time jitter.
- A small dot on the Save button shows that the project has changes that are
  not saved to disk. It turns to the accent colour after 10 minutes, and the
  Save button's tooltip says how long. Automatic restore points do not count
  as saving. Choose the time or turn it off in the Restore panel.
- Shader+ has a "Velocity from a property" code template, and the docs explain
  how to pass another property's velocity to a shader. Expressions can use
  `thisComp.frameDuration`.
- Fonts imported in Assets appear under **Project fonts** in every font
  picker, drawn in their own lettering, and can be chosen and keyframed like
  built-in fonts. Arrow keys and Enter now work in the font list.
- Built-in fonts: Geist, Geist Mono, Geist Pixel (Circle, Grid, Line, Square,
  Triangle), Geist Serif (with Square, Triangle, and Heart styles), Inter, and
  Paper Mono, in every font picker. Geist, Geist Mono, and Inter are variable
  fonts, so Shape+ Text can animate their weight without importing a font.
- The font picker's preview image is now generated from the font list, so new
  built-in fonts show their own lettering.
- Shape+ Text: a live text item in Shape+ contents. Fills, strokes, gradients,
  path modifiers, Repeater and Merge Paths act on its letters like on any path.
  Source Text, font, Fallback Font, size, tracking, leading, baseline shift,
  scale, caps, alignment and box text with wrapping are animatable.
  Double-click the text in the preview to edit it.
- Variable fonts in Shape+ Text: each font axis (weight, width and others) is
  an animatable property, and **Style** applies the font's named styles.
  TTF, OTF and WOFF fonts work; WOFF2 shows an unsupported-format notice.
- Shape+ Text Animators: a Text Animator below a text item moves, scales,
  rotates, skews, tracks or offsets selected characters, and shifts each
  variable font axis per character. A Range Selector (shape, ease, mode,
  randomize) and an optional Wiggly Selector choose the characters by
  character, word or line. Add one from the text's right-click menu.
- **Create Shapes from Text** in Shape+ turns a text item into editable paths,
  one group per character, with the same pixels as the text.
- Graph Editor 2 shows expression output as a read-only dashed curve, draws
  every easing preset in its true shape, and previews each preset in
  Custom easings.
- Graph Editor 2 lists vector and colour properties as one row with X, Y, Z
  (or R, G, B, A) rows. Each axis can be shown, soloed, and edited alone.
  **Link axes** moves same-frame keys on the other axes in time.
- ExpressText+ by DaviFX: a container over 3D Text that moves each letter
  with Shake, Plain, Random, Formula, Delay, Spline, Orbit, Repeater, Twist,
  Wrap, and Voronoi effectors.
- Assets panel in the After Effects style: every file, font, image, model, and
  composition in one place, with usage, missing, and failed badges.
- Asset commands: Import, Delete, Remove Unused Items, Replace, Reload,
  Relink, Resolve Fonts, and Export.
- Asset folders and labels with drag and drop, plus Collect Files and
  Consolidate All Footage.
- Dropping an Assets item onto an animated property keys that property.
- Shape+ vector editing: grouped path keys, a Shape Editor with canvas tools,
  gesture history, and lossless topology.
- Shape+ paint and procedural geometry: strokes, deformations, wiggles,
  offsets, clipping, native conversion, and SVG paste.
- Expressions+: modern expressions, Sequence Controls, Graph Editor 2
  authoring, same-frame world sampling, camera helpers, and shader bindings.
- Shader+: texture kinds (ramps, curves, text), editors inside the native
  property sidebar, and font preparation.
- Shader authoring tools: confirmed templates, isolated draft checks,
  completion, help, find, local history, and JSON export.
- Node Effect graphs with validation, native parameter animation, and
  starter recipes.
- Node Material catalogue with ramp and curve editors, surface tracks,
  and recipes.
- Constraints with a Track To constraint and dependency-cycle checks.
- Motion Paths viewport plugin with draggable key editing.
- Theme Editor with palettes, undo, and legacy Custom profile sync.
- Native MP4 export with streaming encoding, quality controls, and
  error recovery.
- Smart Motion Blur with optical-flow and shutter-sample reconstruction
  and motion diagnostics.
- Text+ native 2D character animation, per-face character materials, and
  three stacked character categories.
- Centered editor layouts (Clipmaker 3 Centered, Video Editor 2 Centered,
  Video Editor 2 Centered 2) with a second panel sidebar.
- Right-click a panel tab in a centered layout to move it within or across
  sidebars; the arrangement is remembered with the editor settings.
- Effect picker grouped by category, with counts and recently used effects.
- Editor chrome and popup menus follow the active theme.
- Export Bitrate multiplier in the device render options.
- Effect sources that read frames from another layer as input.
- Particular Displace Spin along seeded circular orbits and a shared
  Twist pivot.
- Developer preview, off by default: local community effect packages with
  validated controls, local package storage, local-only frame sampling of
  other frames, and project records that survive a missing package. On
  desktop, packages persist in the app data folder and each package runs in
  its own isolated session. Not yet for general use.

### Changed

- During playback the preview draws the current frame instead of the one before it, so picture, playhead, and sound line up. The timeline, the audio meter, and the viewport also do less work per frame.
- ExpressText+ plays and scrubs far more smoothly with many **Plain** sections, animated fields, and Text+ layers, and above all with **Delay** on long texts.
- ZSMB analyses motion about twice as fast at every **Quality** level, with exactly the same picture.
- Smart Motion Blur (**Optical Flow**) analyses motion far more accurately. 3D text no longer gets wobbly edges, blobs, or streaks. Letters and objects blur past their own edges, still objects in front of a moving background stay sharp, and fast zooms, spins, and small projects blur cleanly.
- Voronoi Fracture cuts the original shape once and then moves the pieces, so animated effectors around it no longer restart the cutting on every frame. Existing projects that place another effector before Voronoi Fracture can show different piece shapes.
- The preview does less checking work while it plays, so filling the **Preview cache** disturbs playback less.
- Camera+: **Position Amplitude** and **Rotation Amplitude** of Vibrate can be keyframed. The other Vibrate settings now have **Vibrate** in their name.
- Masks with **Feather** or **Expansion** play much faster, above all with an animated path.
- S_Glow is much faster across glow widths and quality levels, and **Atmosphere** renders at lower cost. Preview now follows the active viewport resolution instead of forcing the whole sequence to project resolution, and **Expand Borders** caps its padding to the graphics card texture limit instead of failing on extreme widths. Under **Blur Engine**, **Performance (legacy)** is now called **Compatibility (legacy)** because **AE Match (3-box)** is now faster. **Compatibility (legacy)** keeps the blur of older projects.
- Smart Motion Blur (**Optical Flow**) has a faster GPU optical-flow engine. **Shutter Samples** captures fewer subframes when **Blur Amount** is short, keeping up to 32 at **Balanced** and 64 at **High** for the default 0.5 shutter, and **Optical Flow** leaves scene cuts unblurred.
- Heavy shader effects in Afterzoid Shader Pack 5 run much faster: Gaussian Blur, S_Glint, Volumetric Cloud Shader, Impact Lines, AZ Snowfall, AZ Rainfall, AZ Bubbles, Star Trail Motion, Kanta Random3D, Minimax V2, S_WipePlasma, Nisai Stroke, AZ Drizzle, and A_Outline. A shader pack effect that is already in a project keeps the shader it was saved with; add the effect again to use the faster one.
- S_Glow, Deep Glow, and Gaussian Blur in Afterzoid Shader Pack 5 draw in several small passes now. At 1080p they take a few milliseconds instead of 100 to 600, without grain or stripes. Gaussian Blur covers the full **Blurriness** in both directions, where it used to stop at 24 pixels. The controls of S_Glow and Deep Glow that did nothing (**Atmosphere** color, **Gamma_Correction**, and **Scene_Gamma**) are gone.
- When newly added, AZ Snowfall, AZ Rainfall, and AZ Bubbles place their flakes, drops, and bubbles in a different arrangement while keeping the same density and look, with AZ Snowfall keeping a few larger flakes close to the camera. AZ Snowfall also removes the **Stochastic Wiggle** control.
- Dozens of medium and light shader effects in AlipFX, AfterClip, and CCFX run faster, including Atomico, AZ Blobbylize, AZ Burn Film, AZ Light Burst 2.5, AZ Light Rays, Box Roll Transition (Reverse), Bubble Fill, ChromAbba, Glasswork, Glow, Mt's PixelSorter, QC Color Analyzer, S_EdgeColorize, Plexus V1, Plexus V2, Linear Repeat, Gradient Linear Repeat, Radial Repeat, Polygon Echo, and Fractal Noise.
- In newly added effects, semi-transparent colors and soft edges now blend accurately in AlipFX (S_WipeCells, S_WipeMoire, proGradient, Pro Line Extract, Burn Transition, Ellipse, AZ Threads, and Gaussian Blur, which now softens the edges of transparent layers), AfterClip shape, repeat, and warp effects, and CCFX (MxsterFX Dot BG (By CCFX), MxsterFX Square BG (By CCFX), Sunburst V2, and Hexagon Array). AfterClip and CCFX effects now follow the actual sequence aspect ratio instead of assuming 16:9.
- Trapcode Particular, Trapcode Form, Trapcode Plexus, Trapcode Lights, and Particles+ run faster by reusing earlier simulation steps, skipping unchanged deformations and draws, and cutting repeated per-frame audio and light work.
- Geometry+ updates and rebuilds procedural meshes and splines faster, and smooth shading around round shapes and splines no longer shows a visible seam. Material+ avoids unnecessary shader compilations, graph evaluations, and texture uploads. Effector, ExpressText+, Text+, and Camera+ do less repeated work per frame and skip inactive depth-of-field stages.
- Expressions+, Graph Editor 2, Easing+, Motion Paths, Shader+, Node Effect, Layer Input, Constraints, and Precomp+ run faster during playback and editing. Node Effect no longer recompiles the effect when you only move nodes on the canvas.
- Magic Looks skips tools left at neutral settings, Optical Flares skips off-screen flares, and VHS, Echo (Legacy), Datamosh, ASCII, Echo, CC Wide Time, Time Difference, and Time Displacement skip unnecessary copy steps and use less GPU memory on smaller layers.
- Drop Shadow, Timecode, Numbers, CC Pixel Polly, and Key Cleaner do less work per frame: Drop Shadow works at the layer size instead of the full output frame, Timecode and Numbers upload only the text area instead of the full frame, CC Pixel Polly reuses piece motion across frames, and Key Cleaner uses a lighter blur. Drop Shadow, Radial Shadow, Card Wipe, Time Remap, Color Curves, Radial Blur (Spin), Radio Waves, Beam, Timecode, Color Difference Key, Linear Color Key, Advanced Spill Suppressor, and Key Cleaner cost nothing while their settings leave the picture unchanged.
- Existing projects, new look: Card Wipe, CC Page Turn, Radial Shadow, and CC Pixel Polly used an upside-down vertical direction and now follow their setting names (grid rows and flip order in Card Wipe, fold position and direction in CC Page Turn, **Light Source Y** in Radial Shadow, and vertical motion in CC Pixel Polly). Existing projects that use these four effects look different.
- MP4 export avoids extra frame copies before encoding and checks audio tracks in parallel, GIF decoding and frame lookup are much faster, Player+ avoids redundant preview toolbar updates and idle FPS meter work, and searching in **Assets** is faster.
- The **Preview cache** keeps frames captured during playback, fills gaps nearest the playhead first while idle, drops the farthest frames first when full, and clears only the frame range of an edited clip instead of the whole sequence. The green cache bar on the ruler aligns cleanly to timeline pixels.
- While paused or unchanged, the timeline ruler, audio waveforms, and silent audio meter stop redrawing on every display frame, and changing the selection rebuilds keyframe rows once.
- Mask rows under **Masks** now use the same controls, icons, and bright text as the rest of **Properties**, and property panels start with a 50% label column so values stay readable in narrow sidebars. **Plugins** shows a message when no bundled plugins match your filter, enabling **Developer Mode** scrolls its file button into view, and **Restore** shortens **Automatic backup interval** to **Backup interval** so the label is not cut off.
- When browser storage is full or unavailable, Zoidium now shows a notice that theme changes apply only to the current session.
- Shader pack effects now store their plugin identity in saved effect settings instead of a comment in the visible shader code, so editing the code no longer loses it (older projects migrate on open). When two **Developer Mode** scripts register the same effect type, Zoidium now names both scripts instead of letting one replace the other silently.
- PNG sequences preload the second frame when playback starts and avoid an extra image copy on supported browsers.
- ExpressText+ reuses letter selections during each render to speed up long text with multiple effectors.
- New Shape+ text is centered: its origin is the middle of the text, and
  **Alignment** starts at `center`. The new **Text Anchor** property can put the first
  baseline on the origin instead. Text in existing projects stays where it was.
- The **Animated GIF** plugin is now called **GIF & PNG Sequences** and is on by
  default, so imported GIFs play without turning it on first. Turn it off in
  **Plugins** to show GIFs as still images.
- The last page of an MP4 export shows the measured video bitrate next to the one you
  set. Simple frames need fewer bits, so a lower number there is normal. It replaces
  the low-bitrate warning.
- Character Material has a **Bevel material** option: **Front** (default) continues the
  cap material over the bevel, and **Side** uses the side material.
- The Player+ quality menu explains **Adaptive**: it lowers quality only while
  playback runs slower than real time, and **Lowest** is the limit.
- Video playback and preview rendering skip redundant frames when the project
  frame has not changed, and idle paused viewports stop redrawing until an edit,
  seek, or resize occurs. Video textures update at the sequence frame rate
  instead of every display refresh.
- Supported video clips decode through a shared WebCodecs stream with forward
  lookahead and a bounded frame cache, reducing seek stalls during playback and
  letting the preview cache store exact video frames while playing. Unsupported
  codecs fall back to the browser video element.
- MP4 export overlaps WebGL2 YUV readback with double-buffered pixel buffer
  objects and reuses decoded source frames when consecutive output frames land
  in the same source frame interval. Exported pixels stay unchanged.
- The **Render Time** column shows CPU and GPU time side by side
  (`CPU 0.12 · GPU 1.30 ms`). When the GPU timer is unavailable it shows
  `GPU —` with the reason in the tooltip, instead of a CPU label that looked
  like the layer rendered on the CPU. The tooltip explains what each number
  includes.
- The export **Bitrate** tooltip and the export docs now say the value is a
  target. MP4 uses variable bitrate, so simple, dark or slow footage encodes
  below it and detailed, fast footage can go above it.
- Path and mask vertex channels show readable names such as **Point 1 - X**
  in the properties panel, the timeline, and Graph Editor 2 instead of internal
  IDs. Saved projects and expressions are unchanged.
- The Player+ toolbar no longer overflows. Preview quality, **Adaptive**, and
  **Lowest** share one compact quality button with a menu, the speed menu is
  shorter, and when the toolbar is narrow the least-used Player+ controls move
  to a **⋯** menu.
- The effect eye button now sits in the same rightmost column on every effect
  row and matches the other header buttons. Press an eye and drag up or down
  across other effects to set them all the same way; the drag is one undo step.
- ZSMB and S_Glow are now named beta 1.1, so bug reports can name the exact
  version. Effects saved under the old name are renamed when a project opens.
- Material+ Bump Noise Scale goes up to 1024. Values above 64 repeat a seamless
  noise tile at a higher frequency.
- Magic Looks Haze shades the haze spillage toward the frame edges instead of
  darkening the whole scene.
- The documentation is reorganized by topic (workflow and export, animation,
  2D and text, 3D scenes, effects, shaders) with fewer, longer pages. Old links
  redirect to the new pages.
- S_Glow: Atmosphere Amp is now half as strong for the same slider value,
  as the effect's author intended; it was twice too strong. Saved slider
  values do not change, so projects that use atmosphere look softer.
- Expressions+: Checkbox controls now return the numbers 1 and 0 to
  expressions, like After Effects, instead of the text "1" and "0".
  Expressions that compare with the text "1" or "0", or combine the value
  with text, may need updating.
- Existing projects, new look: ASCII now keeps its texture at the full
  render size instead of scaling non-power-of-two frames down. Existing
  ASCII renders look sharper at those sizes and no longer log repeated
  resize warnings.
- ZSMB's Quality setting is back with Full, 1/2, 1/4, and 1/8. It sets how
  finely motion is analysed and also applies to exports, so 1/2 exports render
  much faster than Full. The preview size still follows Player+; the analysis
  never exceeds what the preview frame holds.
- Existing projects, new look: a light whose Enabled switch is off no longer
  lights Trapcode Form and Particular particles.
- Projects that use Camera+, Layer Input, or Expressions+ can now use the
  Preview cache. Cached frames match a fresh render exactly. A project stays
  uncached when an expression may keep values between frames, for example by
  changing Math or an array it did not create; such expressions still render
  as before.
- Undo and redo now work across composition switches. Switching is an undo
  step, so a pre-compose can be undone after opening the composition. Parked
  compositions release their GPU memory and media.
- The reset button on a Shader effect's Properties keeps the shader code.
- Undoing a change to the number of lights no longer recompiles shaders the
  scene already used, so going back and forth between light setups does not
  freeze the editor. The first time a new light setup is drawn still compiles.
- Shape+ Text edits in place, like After Effects: double-click the text to
  place a caret on the rendered letters, type with live updates (IME
  included), select with Shift or by dragging, and press Escape or click
  outside to finish. One edit session is one undo step. The Source Text and
  Style controls now match the rest of the panel.
- After a sequence frame rate change, the notice offers **Undo**, **Just this
  project**, and **Make 60 fps default**, which also sets the default frame
  rate for new projects.
- Shape+ Text names variable font axes in full, for example "Weight (wght)",
  and lists them directly below **Style**. A static font shows "Static font:
  no variable axes" on its row.
- Shape+ is faster: fills triangulate up to about 10 times faster, the Shape
  Editor skips distant curves when it looks for what is under the pointer, and
  a Text Animator without a Wiggly Selector no longer rebuilds its text every
  frame. Animated shapes reuse their GPU buffers instead of recreating them.
  On large paths the Shape Editor evaluates the scene once per pointer event
  and writes only the changed path values while dragging, so hovering,
  selecting, and dragging points respond several times faster. Output is
  unchanged.
- Graph Editor 2 works with a mouse and a trackpad. The mouse wheel zooms
  time around the pointer. Two-finger scroll pans. Pinch or Ctrl+wheel
  zooms both axes. Middle-drag or Space-drag pans. The **?** button lists
  every gesture.
- Graph Editor 2 Bezier handles are easier to grab, and short handles stay
  visible. Alt breaks or rejoins a tangent, even mid-drag. Shift snaps to
  45°. Ctrl or Cmd snaps to flat or the neighbour's slope. Double-click
  resets a handle. Dragging a preset easing's handle turns it into Bezier.
- Graph Editor 2 groups its toolbar by purpose and fits it on one row in
  wide windows. Buttons that cannot apply are disabled, and the status bar
  shows what is under the pointer. Axes use the viewport gizmo's red,
  green, and blue. Dragging values with several axes selected moves each
  axis by the same amount.
- Smart Motion Blur with Optical Flow skips redundant GPU passes (about
  6–12% less GPU time at 1/8 quality). The output is unchanged.
- Shape+ boolean, offset, and stroke operations run faster (boolean
  intersection about twice as fast). The generated shapes are unchanged.
- Existing projects, new look: effects that read other frames no longer
  darken soft or semi-transparent input (particles, text edges, faded
  layers). This affects Echo, CC Wide Time, Time Difference, Time
  Displacement, Smart Motion Blur with Optical Flow, Echo (Legacy), VHS,
  and Datamosh. Opaque footage renders the same.
- Existing projects, new look: Trapcode Particular now applies Velocity
  distribution, Aspect ratio, Opacity random, Color random, Air density,
  Drift X/Y/Z, Disperse strength over (life) with its curve, and Turbulence
  field affect size and opacity. These controls had no effect before.
  Projects that keep their default values render the same.
- Trapcode Particular hides controls that have no effect: Particle type,
  Set color, the flocking controls, the light/layer/model/text emitter
  types, and the velocity/position modes of Disperse strength over.
  Saved values are kept. Bounce height is now named Bounce boost.
- Existing projects, new look: Smart Motion Blur at Automatic now uses
  Shutter Samples on a 3D Scene layer and Optical Flow elsewhere. Projects
  without a stored Reconstruction value use Automatic. To keep flow-based
  blur on a 3D Scene, select Optical Flow.
- Existing projects, new look: Trapcode Particular and Form shading now
  applies ambient and hemisphere light at half intensity once instead of
  twice, so lit particles render brighter.
- Existing projects, new look: Drop Shadow now renders stored zero values
  instead of replacing them with defaults.
- Timing: changing the sequence frame rate keeps clip and animation timing
  in seconds, with Undo and Redo and a notice for fractional positions.
- Preview cache gains a session memory ceiling, GPU-failure handling, and
  live usage in Settings.
- Magic Looks gains an instance model, a setup window, narrow layouts,
  keyboard controls, and look preservation.
- Lower idle and export-preparation cost across expressions, constraints,
  Motion Paths, Native FX, and the project scanner.

### Fixed

- Graph Editor 2: keyframes copied from one point of a mask path can be pasted onto the same point of another mask.
- ExpressText+: when several paths share a name, the **Object** menu of **Spline** now picks each of them.
- Voronoi Fracture keeps its pieces when an animated **Twist** or **Warp** around it passes through zero.
- Projects save again when a file in them can no longer be read, for example because it was moved, changed, or its drive was disconnected. Zoidium names the files and offers **Locate**, **Save without it**, and **Cancel**. Restore points leave such files out instead of failing.
- Imported files up to 256 MB keep working when the original file is moved, changed, or deleted afterwards.
- **Assets** shows a file that can no longer be read as missing, and **Locate** works on it.
- Camera+ layers follow **Follow** and **Track To** constraints on their camera or its parent groups.
- Graph Editor 2: a smooth or high-resolution mouse wheel zooms again instead of panning.
- A 3D Text inside groups with an animated field no longer stays on "Fracturing..." with Voronoi Fracture.
- Smart Motion Blur (**Optical Flow**) keeps its blur through fast zooms, spins, and whips instead of losing it or tearing the picture, and the first frame after a cut stays sharp.
- Smart Motion Blur (**Optical Flow**) no longer draws streaks over soft backgrounds or tears small letters and lights.
- Mask path keyframes edited in the graph editor are saved and can be undone.
- In a small editor window, labels in **Settings** and **Export** › **Device** no longer slide under their controls, and floating windows stay inside when the editor gets smaller.
- Escape closes an idle graph window and leaves a color field in **Theme Editor** without trapping the keyboard. Copying with no clip selected no longer breaks the next paste.
- Dragging a numeric property slowly now updates the value smoothly instead of opening text editing on release.
- Dragging 2D or 3D viewport handles works on animated vector properties such as **Position** and **Scale**, and **Undo** after dragging a 3D viewport handle restores the original position.
- Clicking a keyframe diamond without dragging no longer snaps it onto a nearby playhead or marker, and pressing Escape while trimming a clip, dragging keyframes, or reordering rows in the object tree now cancels the edit instead of committing it.
- Ctrl+Shift+Z now redoes instead of undoing another edit. On macOS, Cmd+C, Cmd+X, and Cmd+V copy, cut, and paste clips instead of splitting them.
- Trimming the left edge of a clip whose **Time** property is animated keeps the frame at the new start in place instead of jumping back to the old first frame, and pressing C to split a clip on its first frame no longer leaves a zero-length clip behind.
- Moving a clip keeps the blue selection underline and keyframe diamonds in sync (without shifting twice when several animated objects are selected), renaming an object updates its keyframe row heading right away, and zooming in near the right edge of a scrolled timeline keeps the frame under the pointer.
- Undoing a split or added clip clears the removed clip from the selection, and holding Alt while dragging an item in the object tree places the copy on the row you aimed at instead of one sibling too high.
- Copying and pasting keyframes when several selected objects share a property name such as **Position.X** puts each key back on its own row in both the graph editor and **Graph Editor 2** instead of pasting into the first matching row.
- Clicking **Back** after an export, changing the sequence length, and starting another export now renders the current project length instead of the old duration, and slow or looping playback no longer briefly steps onto an empty frame past the end of the sequence.
- MP4 export with audio now works in browsers that can encode AAC but cannot decode it, by using Opus audio instead. H.264 MP4 exports also get the right color tags with hardware encoders that were left untagged before.
- Pressing Delete or Ctrl+X while typing in the **Project media** search box edits the search text instead of deleting selected media items, and pasting copied media items can now be undone in one step.
- In **Assets**, creating a new folder inside a collapsed folder now expands the parent folder so the name field is visible, missing assets are reported for a project that is already open, and font previews refresh reliably when items update.
- Typing a color in the color picker applies reliably when leaving the field, pressing Escape cancels and closes the picker, and clearing **Position %**, **Opacity %**, or **Midpoint %** in the gradient editor keeps the current value instead of jumping to 0.
- Add pickers work with the Up and Down arrows, Enter, and Escape, show **No matches** when a filter finds nothing, and return focus to the button that opened them.
- Native text fields fit inside narrow property panels, effects still loading show **Loading effect…** instead of an empty label, confirmation dialogs and the welcome tour keep keyboard focus inside the dialog, failed image exports show one explanation instead of repeating messages, and failed project operations show one notification with a **Download debug log** action while recording the failure in the debug log.
- Cancelling the browser's leave-page prompt no longer stops automatic restore-point backups from running.
- Trimmed closed splines in Geometry+ now keep their end caps, and lowering **Points** on a spline preserves the hidden point values while editing.
- Multiple renderers on one Trapcode Plexus object keep their own **Color** and **Opacity**, and applying a Trapcode Designer preset that edits or adds systems records as one full **Undo** step.
- Impact Lines **Multiply** blend mode now multiplies instead of acting like **Add**, AfterClip Duplicate (Extended) mode 3 renders its output again, and zero-width or zero-softness edge cases no longer break Twirl, Iris Wipe, Grid, KO_BandFill, Oscilloscope, Sword Slash Transition, Puddle, or CCFX wipe transitions.
- CC Pixel Polly now fills layers smaller than the output frame instead of drawing a shrunken picture in a corner, and its spinning pieces show both sides instead of vanishing when they turn over.
- Camera+ keeps text fragments opaque when nearby objects have stronger **Far Blur Level** settings.
- Material+ now uses values and masks connected to **Normal strength** on the **Output** node.
- In Shader+, pressing Escape no longer discards unapplied code or expression edits.
- After you press Enter in a numeric field, Escape can close the floating window again.
- Video decoders release samples when frame conversion fails.
- Animated GIFs on image layers play again. They stayed on their first frame, even
  with the plugin turned on.
- Text and preset shape layers keep their animation in place when a clip is cut or
  trimmed. Before, it moved twice as far as it should. Animated font axes of Shape+
  text also stay in place.
- A Precomp+ clip continues its composition after a cut or a trimmed start. Before,
  the composition started again.
- Undo returns the exact earlier state in more cases: after a reset of a clip's
  **Time**, a stretch, a trim, an expression, or joined keyframe handles, and after
  you delete an object that was still loading.
- Resetting all properties of a layer or a clip no longer makes the layer disappear
  or removes its image, model or media file.
- Optical Flares keeps its elements after Undo of a deleted or cut clip.
- The timeline ruler shows the markers of the composition that is open. Before, it
  kept the markers of the previous timeline.
- Composition markers are saved with their composition and stay separate from Main
  markers, and resolution, motion blur and other sequence settings edited inside a
  composition stay with the project.
- Deleting or unloading clips, materials, effects and community previews no longer
  throws when an asynchronous load, timer or edit callback finishes after removal,
  and shared material texture disposal now releases its GPU texture.
- Resetting a custom property on a Shader Object preset restores its initial value
  even when the preset omits a separate default.
- GIF playback no longer updates assets from a closed or replaced project, and Node
  Effect ignores edits on deleted effects and preserves leaf keyframes behind a
  group expression.
- Cancelling an MP4, GIF or audio export now stops pending decodes and releases the
  preview and exporter immediately, detached options pages no longer overwrite the
  current format, and GIF export accepts unaligned pixel buffers.
- Easing+ keeps Undo/Redo working after disabling the plugin and discards curves for
  replaced projects or invalid handles; Particles+ keeps history usable if sprite
  creation fails; Motion Paths ignores zero-length segments, closes failed history
  edits cleanly, and skips degenerate resolutions.
- Gradient, Theme, Save Reminder and dialog windows recover cleanly from malformed
  stored settings or failed commits, and opening Rename twice in the Theme Editor no
  longer fails.
- Layer Input, Graph Editor 2 and Player+ recover cleanly from detached sources or
  keyframes, failed edits or activations, malformed graph clipboard data, invalid
  bezier handles, and missing toolbar controls.
- Constraints keeps Undo/Redo working after disabling the plugin and closes failed
  edits cleanly; Geometry+ caps extreme saved segment counts and recovers from
  malformed input or dispose failures; Assets keeps active filters after selecting
  an imported item and guards detached rename and drag actions.
- Desktop recovery prompts can retry after a failure, failed initial page loads
  clean up their window, unnamed blank popups are denied, and snapshot URLs and
  community plugin storage validate malformed data strictly.
- Older projects with Trapcode lights open correctly while Constraints is enabled.
- Deleting an effect releases its graphics memory, so long sessions use less of it.
- Geometry+ splines with thickness stay round and closed at sharp bends.
- ExpressText+ keeps a name that you cleared when you split text into letters, and
  splitting uses frame 0 instead of the playhead position.
- Shape+ text with very detailed outlines fills each letter correctly, and the
  headings of custom group properties update when a group changes.
- In Assets, showing where an asset is used no longer selects a wrong object after
  the project changed, downloaded text files keep their names, and **Consolidate All
  Footage** reports what it skipped.
- Floating Zoidium tool windows—including the Trapcode Designer—reopen inside the
  editor even if they were closed near the edge or their popout disappeared, and
  Trapcode Form and Particular **Size Over**, **Opacity Over** and **Disperse**
  curves now default to a 1-to-0 taper when enabled while preserving saved flat
  curves.
- ZSMB skips preparation after deletion or unload and stops re-probing undecodable
  videos on every preview frame, and S_Glow keeps non-finite glow widths finite and
  restores Expand Borders when an instance reloads.
- ExpressText+ Delay recalculates long timelines faster after an edit.
- CM3 setup only treats HTML responses as browser checks and guards Zoidium stage
  paths regardless of letter case, and plugin tooling now rejects duplicate registry
  entries, encodes optional bundle versions, ignores comments when ordering pre-init
  scripts, and guards symlinked community packer outputs.
- Camera+ vibrate, projection, shared-camera motion blur and Focus **Set Once** now
  stay finite when expressions or positions are non-finite.
- Shared Zoidium helpers now reject `__proto__` namespace definitions, recover
  window geometry from corrupted arrays, ignore non-finite render-target sizes and
  color channels, treat saved `null` vector/color components as missing, clean
  deeply nested JSON iteratively, and clear stale export failures on new renders.
- AfterClip Line Wave, Line Wave Mask and Shockwave no longer go blank when **Step**
  or **N** is set to 0.
- CCFX Voronoi Cell Pattern no longer goes blank when **Enable Tiling** is turned on
  with a zero tiling cell count.
- Restore points recover from damaged or far-future writer leases, keep rendering
  the list when a point has a broken timestamp, ignore duplicate clicks on running
  error-toast actions, and editor startup falls back cleanly on corrupted layout
  names and redacts secrets and local user paths in bootstrap failure logs.
- In OpenZoid Legacy, the ASCII and Tracery setup windows guard damaged colors and
  transforms, true datamosh exports write accurate WebM SeekHead offsets and ignore
  broken clip times, and one-step slider edits in the VHS and Datamosh setup windows
  are recorded for Undo and synced cleanly.
- The node editor now opens cleanly on damaged color ramps, keeps decimals for very
  small numeric steps, and ignores keydowns without a key; panel search ignores
  letter case across every entry source, window skin CSS closes escaped/unclosed
  remote fetch and at-rule scoping gaps, and failed attribute panels release their
  watchers and editors.
- Clearing Hue shift or Saturation in Settings or an R/G/B field in the gradient
  color panel keeps the current value instead of resetting to 0, and debug journals
  now redact quoted JSON secrets, escaped Windows user paths and Linux `/home/` user
  paths.
- The documentation link check reports malformed links with their page and ignores
  `data-id` attributes, and the development server no longer rebuilds all bundles at
  Linux startup or drops edits saved mid-build.
- Expressions+ blocks sandbox escapes that reached `Function` constructors or
  mutated editor built-ins through values, `Object.create` accessors, property
  descriptors or caught errors, reports a missing 3D scene cleanly from
  `toScreen`/`fromScreen`, and rejects empty Slider settings fields instead of
  reading them as 0.
- Node Effect recreates its shader-validation WebGL context after a GPU reset
  instead of failing graph edits until reload.
- Holding Undo or Redo while an effect or material is still loading no longer drops
  history steps, fast undo/redo of stretches and trims keeps unread effect keyframes
  in place, early-returning deleted effects keep their settings for Undo, and audio
  clips without a media file no longer stop timeline waveform drawing.
- Opening another project now releases GPU memory held by Shape+, Smart Motion Blur,
  ZSMB and Magic Looks as well as ZSMB's background analysis worker, and deleting a
  motion blur effect while its preview is loading no longer logs console errors.
- Text+ no longer shifts characters after a glyph the font cannot draw when
  character spacing is set.
- The project rescue tool keeps own `__proto__` keys during object-by-object
  recovery, and Scene+ effector workers stay within their shared memory budget after
  a parameter edit made before their first job.
- Preview frames use less CPU time and memory in projects with nested compositions,
  animated Shape+ layers, ExpressText+ layers with many letters, and scenes with
  many Material+ materials or animated properties.
- Shader+ now reports missing sources for every Path property instead of only the
  first, pressing a Slider bar without moving it keeps following undo and keyframes,
  and Find Previous in the shader editor wraps from a match at the start to the last
  match.
- Material+ Magic and Voronoi nodes now stay within their Depth and Scale limits
  when those inputs are linked, so a large linked value no longer stalls or breaks
  baking.
- Magic Looks now imports `.cube` LUT files that specify their input domain with
  `LUT_3D_INPUT_RANGE`, as exported by DaVinci Resolve.
- Fit in Graph Editor 2 now frames both keys and tangent handles whether the handles
  point up or down.
- Plexus now skips malformed vertex lines in OBJ files instead of sampling NaN
  points, and Form's Fractal Field Gamma at 0 or below no longer throws particles
  out of the scene.
- Shape+ SVG import now starts a new subpath when drawing continues after `Z` and
  copies a missing `<rect>` corner radius before clamping to half the width or
  height.
- Clearing a mask Opacity, Feather or Expansion field in Shape+ now restores the
  previous value instead of committing 0, and ray-plane path projection rejects
  intersections behind the camera.
- Dropping or importing a video, audio or image file without a system MIME type
  (such as `.mkv`, `.mov` or `.flac`) now imports it as media, and unreadable or
  WOFF2 3D font files now report a clear font-format error instead of a JSON parse
  error.
- Dragging a custom property group heading and releasing elsewhere no longer
  swallows the next click on its buttons, and WebM recordings saved without a header
  duration (such as from MediaRecorder) now finish importing with their real length
  instead of hanging on Loading.
- Pressing Escape during a Shape+ item marquee selection now restores the previous
  item selection and active item.
- In Assets, **Resolve Fonts** now keeps a refused font choice for retry and shows a
  notification if a replacement throws instead of silently failing.
- Export time-remaining estimates now keep the native calculating placeholder for
  any non-finite value.
- Disabling or reloading Shape+ now releases its layer-mask GPU resources, and open
  paths with repeated endpoints keep their Square stroke caps.
- Real-size WebM files now answer the audio-track probe instead of falling back to
  unknown, cancelled video prefetch steps reseek cleanly instead of skipping frames,
  and stalled WebCodecs playback re-requests the latest frame instead of treating an
  older frame as exact.
- Web builds now sweep leftover `dist/.web-stage-*` directories from interrupted
  builds, and the icon sheet generator no longer overwrites its SVG when exporting a
  PNG from a path without `.svg`.
- Damaged projects with circular asset folder parents now load as a normal tree,
  failed GPU layer-mask passes free their coverage target before falling back to
  CPU, Smart Motion Blur switches cleanly to shutter samples after a failed flow
  rebuild, fonts that parse but fail to draw show the failed badge instead of a
  blank preview, and a failed async 3D object restore replaces only its own current
  slot without overwriting a sibling or bringing back a deleted object.
- In Assets, file sizes just below 1 MB or 1 GB now display as `1.0 MB` or `1.0 GB`
  instead of `1024 KB`/`1024 MB`; dragging a Shape+ control handle skips moves
  cleanly if the view temporarily loses its mapping; and reused ExpressText+ field
  guides now update to the color of the field they currently show.
- Splitting a clip or trimming its start no longer restarts clip-clock animations or
  loses earlier frames across the cut (covering Time Remap, Posterize Time, Pixel
  Polly, noise and shake, particles, Shape+ wiggles, ExpressText+ and Text+ delays,
  Echo, Time Displacement, VHS, Datamosh, ZSMB and expressions), and materials
  inside Repeater and Text+ objects now shift their keyframes accurately on cuts and
  redo.
- Cancelling a PNG or JPG export no longer blocks subsequent saves and exports or
  opens "Render complete"; dropping or importing an unreadable or unsupported file
  now warns and lets later imports continue; Replace keeps working footage when the
  replacement cannot be decoded; Reload preserves the length of browser-recorded
  WebM files; and switching projects mid-seek no longer marks working videos
  unsupported for the rest of the session.
- Projects with damaged or missing lists, unavailable effects/materials/objects, or
  settings from newer plugin versions now open with the rest intact and preserve
  those entries on save while notifying you, the preview resumes drawing after a
  failed project, and Zoidium notifies you when a required plugin fails to load.
- Splitting a clip while the preview is preparing a time effect no longer logs a
  `getRequest` console error.
- Constraints **Follow** now continues seamlessly when its target clip is split, a
  Video material with a **Start offset** no longer restarts its wait after a split
  or start trim, projects with damaged or self-referencing compositions open, draw
  and save with a notice, re-importing the same OBJ file no longer duplicates model
  assets or Blob URLs, and the Image layer picker now warns when an image cannot be
  decoded.
- Restoring a lost WebGL graphics context (for example after sleep) now recovers
  clean frames without `INVALID_OPERATION` errors across Time sample, Echo, Time
  Displacement, CC Wide Time, Time Difference, Time Remap, Smart Motion Blur, ZSMB,
  VHS, Datamosh and Shape+ GPU layer masks, and an empty preview cache keeps its
  session limit on a first context loss.
- Echo, Time sample and Feedback now read earlier frames of a split or trimmed Video
  material with a Start offset; Undo right after splitting a clip while a Time
  sample or Feedback shader is still loading no longer fails; replacing a project
  that used Shader+, Layer Input, ExpressText+ or Node Material now releases the old
  project and its workers from memory; and a lost graphics context no longer turns
  off fast video decoding for a file.
- Replaced projects now leave memory across all plugins and panels (eliminating
  memory growth, leaked export renderers/WASM fonts/3D selection buffers and
  exhausted IES light slots after opening projects one after another), and saved
  Trapcode Hemisphere Lights now light the scene again on reopen.
- In the desktop app, **Save** writes the chosen project file. Before, saving failed
  and left an empty file. Pop-out windows also close when the editor crashes or
  restarts, the app says why it cannot start when its port is in use, and you can
  start it with `--zoidium-safe-mode`.
- Selecting an unloadable placeholder light or camera no longer throws; Video
  materials and audio inside compositions play with accurate timing including Start
  offset, splits and Echo; Node Material hides the Selected node image field when
  undo removes the node; Font Picker clears project-font previews when switching
  back to a built-in font; Shader+ find buttons focus the code area and
  Undo/Redo/Save work while a Shader+ Slider/Checkbox or Color Ramp stop has focus;
  and Expressions+ clears old runtime errors when an expression changes.
- Splitting a clip keeps the animation of its effects, materials and masks in the
  second part. Before, their keyframes started again after the cut, and each Redo
  moved them further away.
- Stretching a clip over the start of the next one trims that clip without changing
  what it shows. Before, its keyframes and video time moved the wrong way.
- Choosing an image on a Texture node in the Node Editor now puts it in the node.
  Before, the image was added to Assets but the node stayed on **(none)**.
- 3D objects no longer disappear in scenes with many lights. When lights and
  textures need more texture slots than the GPU has, the objects are drawn without
  received shadows and a notice says so. To get the shadows back, use fewer lights:
  as soon as one light casts shadows, every Directional, Spot and Point light uses
  a slot.
- The preview no longer stops with an error when an effect such as Pixel Sort is
  added before its shader file has arrived, for example on a slow connection. Such an
  effect can also be deleted or undone while it is still loading.
- When a rendering error stops the preview, it draws again after your next edit, for
  example an Undo of the change that caused it. Before, it stayed stopped until you
  reloaded the editor.
- A tool window that was collapsed opens in full the next time you open it, and new
  tool windows open inside the editor when the editor is small.
- If an Undo or Redo step fails, the project goes back to how it was before the step
  and the other steps stay usable. Before, the history could be left half applied.
- An object with a **Video** material can be given another material or deleted, and
  Undo works. Before, each of these stopped halfway with an error.
- The **True datamosh** setting is hidden for formats it cannot process, such as MP4.
- Redo of a Camera+ **Field of view** change restores the value you had set.
- **Cast shadows** is disabled on Area and Portal lights, which cannot cast shadows.
  It had no effect and could cause shader warnings.
- A 3D-tracked Video or Image layer is no longer cut off diagonally when the camera
  is tilted or far away, and it follows the camera in every rotation order.
- A Material+ texture on a 3D Text keeps its scale and position when the text moves
  into a Text+ container.
- MP4 export no longer freezes when a source video stops decoding, and **Back** gives
  the editor back at once when you cancel.
- Escape, V or a second click on the **Mask pen** button leaves mask editing. **Add
  mask** starts drawing in the new mask, and the Masks list no longer shows
  duplicate rows or loses focus while you type.
- Effectors now work in the 3D Scene that is already there when the editor
  opens. Voronoi Fracture, Twist, Warp, Shear, Plain and Delay had no effect in
  it until you deleted the scene and added a new one.
- An object added to an Echo Repeater now appears as soon as it finishes
  loading. Before, a Text stayed invisible until you changed a value or moved to
  another frame.
- **Letters** set to **Across texts** now applies a finite ExpressText+ field
  (Linear, Box, Sphere and the others) as one ramp across all the texts, in
  the container's space, so the effect follows the field guide drawn in the
  viewport. Before, each text measured the field from its own origin. Delay,
  nested Groups and older effector objects follow the same rule. **Per text**
  and an ExpressText+ with one text render as before.
- Projects that use Material+, Shape+, Geometry+, Easing+, Particles+ or
  Precomp+ now use the preview cache. Material+ node graphs, PBR+ environment
  images and scene reflections, Shape+ vector text, an open Precomp+
  composition and render-used animated GIFs keep drawing live, and the status
  says why.
- Pressing Space, clicking Play or scrubbing no longer makes playback skip the
  frames already in the preview cache. The cache also starts filling by itself
  after a project opens and after Undo or Redo, and idle caching continues
  after a slow frame instead of stopping.
- Playback no longer stores a frame past the end of the sequence, and the FPS
  label no longer reports more cached frames than the sequence has. The
  preview cache status no longer keeps saying that validation is deferred after
  validation has run.
- Opening, creating or restoring a project no longer waits on a restore point
  when nothing would be lost: a new untouched project, a project unchanged since
  it was saved or opened, or one the newest restore point already covers opens
  the next project at once. When saving the restore point takes longer than 8
  seconds, a dialog offers **Continue without backup**, **Keep waiting** or
  **Cancel**. Clicking Open, New or Restore while another project operation is
  running says what is still running instead of doing nothing.
- Moving a Camera+ clip together with a linked clip no longer throws an error
  and breaks the clip and the track controls. Dropping several clips at once
  keeps every dropped clip and its links.
- Resetting an effect to its defaults shows its Layer Input as having no source
  instead of **(Missing source)**. In projects saved with the older track
  numbering, reordering tracks no longer switches a Layer Input to another
  track; deleting its track reports the source as missing.
- Smart Motion Blur at Quality **1/8** no longer leaves some moving frames
  unblurred when the reduced analysis image is too small to see the motion.
- Turning **Render Time** off after a track gained a button (such as the
  Camera+ **3D** badge) no longer pushes that track's delete button onto a
  second line.
- Text+ effectors placed between ExpressText+ and a 3D Text no longer cancel
  the ExpressText+ letter animation: both apply, in scene order. With an
  ExpressText+ Repeater or Voronoi section, the text keeps the ExpressText+
  result.
- MP4 exports are tagged with the BT.709 transfer instead of sRGB, so YouTube
  no longer shows them darker. The pixel values are unchanged.
- A video that stops getting new frames for 1.5 seconds while the playhead moves
  switches to the browser's built-in decoder, and the debug log records the
  switch. Repeated requests for the same frame are no longer sent while one is
  decoding.
- Scrubbing the timeline ruler ends correctly when the mouse button is released
  outside the window or the window loses focus. The playhead position is
  computed from the visible scroll position on every move.
- Turning the timeline **Render Time** toggle off restores the track label
  column. Before, each on/off moved the timeline further to the right.
- Shape+ **Merge Paths** no longer erases the whole group when one shape
  becomes empty, for example a polygon animated to radius 0. Subtracting an
  empty shape keeps the other shape, and intersecting with one gives nothing.
- The Shader+ code check no longer reports `',' : syntax error` on a line that
  samples a Layer Input property. Completions and checks treat Layer Input
  properties as images.
- The Shader+ code check no longer asks for a declaration named after a Path
  property itself. It expects the four Path uniforms (`Coverage`, `Points`,
  `Length`, `Count`) and, when another property reuses one of those names,
  names both properties.
- A Material+ node graph image that failed to load is loaded again the next
  time the graph needs it, instead of staying blank.
- Precomp+ audio inside a composition is no longer lost after reopening a
  saved project.
- Scenes that use Camera+ now draw as soon as a project opens. Before, some
  Scenes stayed missing from the preview until their layer was selected.
- ZSMB no longer renders black at 1/2 quality and below on 3D Scenes that use a
  shared Camera+ layer, including after reopening a saved project or switching
  preview quality.
- Trimming the start of a clip with masks keeps the mask animation aligned
  with the clip's content.
- A stationary click on a timeline clip no longer nudges it.
- Saving a Shape+ project without changes keeps the file byte-identical.
- Shape+ uses far less GPU memory in the preview. Each layer used to keep a
  full-frame supersampled image (about 127 MiB at 1080p and at 4K); now it keeps
  only the finished image, the cache is capped at 256 MiB, and one shared work
  image is reused. With 50 Shape+ layers at 4K this drops from about 6.3 GB to
  about 380 MiB, so large projects no longer exhaust integrated GPUs and turn
  the preview white. The preview looks exactly the same.
- Exports with many Shape+ layers use much less GPU memory: each layer's
  supersampled raster is freed as soon as it has been drawn into the frame.
  At 4K this saved about 380 MiB in a three-frame test, which lowers the chance
  of a lost WebGL context on integrated GPUs. Output pixels are unchanged.
- After the browser loses and restores the WebGL context (for example when a
  heavy export runs out of GPU memory), Shape+ layers draw again in the preview
  instead of staying blank. When an export stops because the context was lost,
  the message now suggests lowering the export resolution or closing other
  GPU-heavy tabs.
- S_Glow no longer darkens particles or other partly transparent content when
  it is on, even with glow Brightness 0.
- S_Glow with Affect Alpha 0 no longer leaves bright fringes at transparent
  edges, and Source Opacity then fades the whole result evenly.
- S_Glow on an adjustment layer with Source Opacity 0 shows only the glow; the
  original image no longer shows through underneath.
- Inside a precomp, changing a Scene layer's values can be undone and redone
  again, and the cursor no longer stays on the move icon after dragging a value.
- A 3D Scene taken out of a precomp now draws its contents right away instead of
  only after switching camera editing.
- Preview no longer stops when a Repeater clones a Geometry+ object whose
  geometry was released.
- Dragging keyframes no longer throws an error and leaves undo stuck when
  the same keyframe is selected in two places in the timeline. The drag
  moves each key once, and one undo restores every key.
- Dragging the playhead along the timeline ruler follows the pointer when
  the page is scrolled sideways or the interface is zoomed. Before, the
  playhead landed away from the pointer.
- Native particles and Trapcode Form, Particular, and Plexus keep the same
  particle size relative to the picture in every preview size, in
  fullscreen, at every preview quality, and in exports. Before, the size
  changed with the preview window, and only adding ZSMB happened to correct
  native particles. Particles in existing projects may look slightly
  different in the preview; they now match the export.
- A disabled S_Glow no longer changes how the rest of the scene renders.
  Before, particles and Form looked different until the effect was deleted.
- ZSMB blurs scenes whose camera comes from a Camera+ layer. Before, it
  passed those frames through unchanged.
- Shader+ custom property rows show their name once. A second copy of the
  name could appear behind the label after Rename when rules or group
  settings refreshed the row.
- Echo, Time Remap, Time Difference, Time Displacement, CC Wide Time, and
  Magic Looks now free their GPU memory when removed.
- Audio track mute and Shader+ Layer Input mode changes can now be undone
  and redone. Replacing multiple fonts in Resolve Fonts now undoes and
  redoes as one step, and undoing an Image or Texture node edit in Node
  Material restores both the graph and the Selected node image field.
- Undo and redo now keep working for layer masks after deleting and
  restoring their layer, and for items added in Trapcode Designer after
  deleting and restoring the parent object or reordering the list.
- Finishing an unfinished project-name edit after opening another project
  no longer renames the newly opened project.
- Native FX and OpenZoid Legacy dropdown and switch settings now take
  effect after selection, undo, or reopening a project. In Native FX, the
  fix covers Enabled and options on Color Difference Key, Advanced Spill
  Suppressor, Key Cleaner, and Linear Color Key, plus Enabled on Time
  Offset, Posterize Time, CC Page Turn, Radial Shadow, Card Wipe, Color
  Curves, Drop Shadow, and CC Pixel Polly. In OpenZoid Legacy, it covers
  Enabled on Posterize Time (Legacy), Jpeg Damage, and VHS, plus Enabled
  and options on ASCII and Tracery.
- Trapcode Form and Plexus dropdown and switch settings now take effect
  after selection, undo, or reopening a project: Trapcode Form (Base Form,
  Fluid Motion, Mirror On X, Y, and Z, Layer Maps, Audio React, Shading,
  and Blend Mode) and Plexus (object Enabled, Geometry type, Primitive,
  Color map by, and Renderer type). Applying the Plexus Terrain preset now
  reuses existing Points and Lines renderers instead of adding duplicates.
- Switches and dropdowns now take effect after selection, undo, or
  reopening a project in Optical Flares (Occlude, High Quality, Scale
  Offset, Scale With Distance, element Enabled, Solo, and Animate, plus
  window checkboxes and row toggles), Magic Looks (master Enabled and Tool
  chain toggles), and Camera+ (camera Enabled, Depth of Field, and
  motion-blur Track Frame). Disabled Shader+ effects no longer request
  Time sample frames.
- Material+ dropdown and switch settings now take effect when selected and
  after reopening a saved project: Transparency on Image+ and Node Material,
  Blending and Render side, and Node Material and PBR+ options such as Use
  node graph, Bump Noise, reflections, Color Ramp, Fresnel, Ambient
  Occlusion, cel shading, and shadow side. Switching a material's Node
  Editor control to open now opens the Node Editor window.
- Saved dropdown and switch settings now take effect after reopening a
  project in Camera+ (Active Camera, Vibrate switches, and sequence motion
  blur), light Cast shadows, export motion-blur shutter sampling, 3D object
  Enabled, S_Glow (Enabled, Time Mode, Expand Borders, and other options),
  Radial Blur (Spin) Enabled, and Shape+ (item Enabled, Text Animator
  options, Wiggly Selector, and closed or open path state while editing).
  Older Effector projects saved with low curve quality also keep
  low-polygon subdivision when opened.
- Shader+ Visible when (on properties and groups) and Rename when rules now
  match static dropdown properties by their option index, and the
  unreachable-condition warning recognizes those choices.
- Radial Blur (Spin) now restores normalized brightness when Overbright is
  turned off, and setting Overbright Weight to 0 with Overbright off no
  longer breaks the rendered image.
- Card Wipe no longer produces broken pixels when a rotating card passes
  through its perspective pole. Those pixels now render transparent.
- More input-method (IME) fixes across windows, menus, and pickers:
  composing keys no longer close shared windows or trigger context menus,
  panel tabs, list rows, picker group headings, the font picker, or Assets
  table navigation, and arrow keys now move through IME candidates in an
  empty picker. Composing Ctrl+Z, Ctrl+Y, and Ctrl+S in plugin windows,
  asset paste, 3D object copy or delete, and Graph Editor 2 shortcuts while
  composing or typing in a field no longer reach the editor.
- Input-method composition and typing in text fields no longer interrupt
  controls or active edits in Theme Editor (rename, color fields, and
  undo), Expressions+ control renames, Shape+ (Source Text, clipboard, and
  Space release), Shader+ angle dial, curve graphs, gradient and Node
  Editor ramp stops, Magic Looks controls, Motion Paths drags, Effector
  field editing, and Tracery point placement.
- Disabling Shader+ now closes any open angle dial, and disabling Assets
  now cancels pending save-problem notices so they do not appear after the
  plugin is turned off.
- Typing Japanese, Chinese, or Korean with an input method no longer
  triggers editor actions: Enter or Escape while composing text no longer
  confirms or closes dialogs, renames, numeric fields, or search, and
  shortcuts no longer fire while you type in a text field.
- A pre-composed selection whose media finish loading later now appears in
  the paused preview without reloading the project. Pre-compose also places
  the composition on a visible track when the top selected track is muted.
- Expressions+: a numeric expression that returns NaN, Infinity, or a
  non-number now uses the keyed value for that frame, as documented.
- GIF import: interlaced GIFs show their rows in the right order, slightly
  truncated GIFs import with the pixels they contain, and a malformed frame
  can no longer request gigabytes of memory.
- Scrubbing a paused preview from one video clip to another no longer waits
  for the first clip's seek, and background preview prefetch pauses while the
  tab is hidden.
- Layer masks drawn without the GPU sample fractional edges at pixel centres
  like the GPU path. Shader+ Path inputs ignore disabled masks, removing one
  Path property no longer breaks another that shares its coverage, and Path
  properties recover when the mask cache drops their texture.
- Optical Flares keeps the underlay's blending after a project reload, and
  the underlay no longer appears in auxiliary passes such as depth of field.
- Card Wipe keeps its random texture when the effect reloads, and Drop Shadow
  and CC Pixel Polly free all their resources when removed.
- Desktop: starting the app by opening a file no longer creates two windows,
  and opening a project while a save is in progress waits for the save.
- Trimming several selected clips together keeps every clip edge on a whole
  frame, also when a clip's media starts between frames.
- Dropping or pasting several files in quick succession gives each import its
  own undo step, and pasted media without a name get distinct names. A slow
  import is never cancelled; after a minute a notice says later drops will
  follow when it finishes.
- Changing a Layer Input source mode from a script now refreshes the cached
  preview frame.
- Opening another project after one with Plexus no longer logs cleanup errors
  or skips releasing the objects below Plexus.
- In the graph editor, arrow-key nudges and vertical value drags keep
  keyframes on fractional frames instead of rounding their time.
- When a Follow target is deleted, channels that were not set to copy keep
  their own animation instead of freezing.
- Geometry+ B-Spline works on open splines with three points, and round start
  caps on spline tubes are no longer twisted.
- Muted audio tracks inside a composition stay silent in Main.
- Assets with equal values in the sorted column are ordered by name.
- Constraints data is kept when a project is opened with Constraints disabled
  and comes back when the plugin is enabled.
- Node Effect keeps values you edited in the Effects panel when the graph's
  default changes; untouched values, including colours and vectors, still
  follow the new default.
- Easing+ Copy keeps the full precision of the curve.
- Particular secondary systems with continuous emission emit at their doubled
  density, like counted and burst emission already did.
- The Particles+ texture picker shows the right texture after undo.
- Echo Repeater updates when Count or Offset change through expressions on the
  same frame.
- Camera layers ignore cameras inside repeaters and use the next camera.
- ZSMB with Previous tracking blurs frames between 0 and 1, and removing ZSMB
  while its video is opening releases the video.
- Projects with ZSMB or other frame-sampling effects play much faster: the
  temporal input key is reused until the next edit instead of re-serializing
  the whole project on every frame.
- Dropping media files anywhere on the Media panel imports them, not only on
  a preset tile. Dropping on the timeline imports and places a clip at the drop
  position, and dropping on the preview places it at the playhead. Text fields
  keep their normal drop behaviour.
- ZSMB no longer overrides the player's Preview quality: preview size follows
  Player+, and ZSMB picks its analysis detail from it (exports always use full
  analysis). ZSMB's own Quality setting is gone.
- Dragging the edge of a clip that is part of a selection now trims every
  selected clip by the same number of frames, in one undo step.
- Clip edges are easier to grab: the trim handle is at least 8 pixels wide,
  and short clips keep their middle third for moving.
- The preview no longer keeps showing a Layer Input source after Layer Input
  clears it on its own, such as when a loaded project's source would form a
  circular reference.
- The play controls under the preview no longer shiver by a pixel while the
  playback toolbar keeps re-centering them.
- Playback does less work per frame in every project: the shader cache only
  scans the program list when three.js adds a program, and Constraints finds
  Follow links from its scene index instead of walking every object each
  frame.
- MP4 exports keep their brightness in After Effects, VLC, and other players
  that read only the H.264 stream. Some hardware encoders wrote full-range
  video tagged only in the MP4 box, so those players showed it darker with
  lost shadow detail. Exports are now limited-range BT.709 with the same
  colour tags in the box and the stream.
- Playback no longer sometimes jumps back to an earlier frame and repeats a
  section when a shape with a video material that has a Start offset begins
  playing.
- The playback toolbar under the preview no longer sometimes shows a
  horizontal scrollbar when it has room for every control.
- Turning a light off with its Enabled switch, or keyframing Enabled, no
  longer freezes playback while every lit material is rebuilt. The light
  stays in the scene with no output, so the first toggle costs about as much
  as an ordinary frame.
- Trapcode Particular no longer refreshes its material on every frame, and
  directional light shadows are recalculated only when the light changes.
- When the Trapcode Area light's sampled fallback is asked for shadows, only
  its centre sample casts one.
- MKV and WebM export no longer fails with "The rendered video could not be
  read back from the browser's temporary file" when the encoder finishes
  writing the file a moment after handing it over. The read is retried from a
  fresh copy of the file.
- MP4 export no longer reports success for a movie that was copied
  incompletely or as an empty file. When a read-back fails, the message now
  says whether the temporary file was changed or locked by another program
  (for example antivirus or a disk indexer) or was removed.
- The Bitrate choice in the render options is kept while the page stays open,
  instead of returning to 1x each time the export dialog opens.
- The debug log now records each export's start, finish, and failure with the
  error and its causes, keeps startup restore-point checks from pushing out
  other entries, and names the scripts behind a freeze of a second or more.
- MP4 export no longer ends with "MP4 export failed. Failed to fetch" when the
  browser briefly cannot read back the finished movie from temporary storage.
  It tries again, and if that still fails it downloads the temporary file
  directly. When the file really is unreadable, the message says so and
  suggests freeing disk space or using MKV/WebM.
- The Bitrate choices in the render options now show the video bitrate each
  one targets at the current size and frame rate, for example "8x: 72 Mbps
  target" at 1080p30, so the highest setting is visible.
- A property whose keyframe list is empty, such as Markers after deleting the
  last marker, no longer stops the preview with "Cannot read properties of
  undefined (reading 'frame')" when something reads it.
- A video file without sound no longer adds an empty audio clip when it is
  placed on the timeline, and MP4 export no longer fails with "MP4 could not
  decode an audio asset" because of such a clip. Projects saved with one
  export as video-only.
- Phone and screen recordings with a variable frame rate now show the right
  frame when the preview or export lands exactly on a frame boundary. Before,
  such videos could repeat one frame and skip the next.
- Projects with many expressions play faster: each expression evaluation
  takes less than half the time it did and leaves far less memory to clean
  up, so playback stalls less often.
- ExpressText+ with a Delay effector no longer slows down as playback moves
  toward the end of the timeline. Each frame now costs about the same at the
  start and at the end, also with several ExpressText+ objects in one scene.
- Projects with many 3D Text objects play faster: Text+ and ExpressText+ no
  longer add work to Text objects that are not inside a Text+ or ExpressText+
  object.
- Playback no longer freezes or crawls at about 1 fps after you switch to
  another window or tab while the preview plays. When the browser pauses a
  video or audio clip in the background, playback keeps its pace and the clip
  resumes in sync.
- The preview no longer stops with "Maximum call stack size exceeded" in
  projects with a camera inside a group on a 3D track (for example after
  copying a Camera+ camera into a group), and such projects export again.
- Selecting a Scene or Adjustment layer no longer turns drags in the preview
  into a mask selection box: the editing camera orbits again, and T shows the
  transform controls again. Mask editing now starts only with the Mask pen
  (Q): press Q to draw, again to edit points, and again to stop. M toggles
  markers as before.
- An export that fails because of a program error no longer says that MP4
  ran out of memory or temporary storage.
- Shape+ SVG import accepts files from Inkscape, Illustrator, Figma, and
  Scratch that include comments, editor metadata, titles, or an empty defs
  section. These parts are ignored; the imported shapes are unchanged.
- While paused, scrubbing or stepping through a video layer no longer shows
  the previous video frame for a moment before the requested one.
- During playback, layers with a Time sample or another effect that reads
  other times update steadily instead of stopping on one frame while the next
  is prepared. Paused frames and exports are unchanged.
- Exports and scrubbing of H.264 MP4 video show the intended source frame.
  At frame boundaries they often showed the previous frame, so exports
  repeated and skipped frames. Exports of affected projects change: each
  output frame now uses the correct video frame.
- Alt-dragging a Scene or Camera clip, or a layer with Track To or Follow,
  makes a working duplicate. It was left as a ghost that could not be
  selected, and duplicates no longer save unused constraint settings.
- Shader+: the Toggle checkbox follows the theme colors instead of a white
  box.
- The play button is back at the center of the playback toolbar on wide
  panels. The quality and speed menus stay at the right edge.
- Shader+: settings of one custom property, such as Visible when or its
  group, no longer spread to other properties or to Numbers added later,
  including in a new Shader. Grouping a property from the "+" list no longer
  makes the group disappear.
- Timeline: after deleting a track with linked video or audio clips, the
  remaining clips can be selected and dragged again, and lasso boxes no longer
  stay on screen. Undo restores the clips and their links. Projects saved in
  this state are repaired when opened.
- After Pre-compose selection, or after switching compositions, clips that no
  longer existed stayed selected. Their panels could not add objects or set
  keys, and a failed add made Ctrl+Z do nothing. The selection now clears.
- Group… with several custom properties selected now puts all of them in the
  group, as one undo step.
- With ExpressText+ on, Shader+ slider, seed, and angle rows repeated their
  slider or button thousands of times, which made selecting a shader slow.
  Each row now has one control again.
- Audio waveforms were blank for 44.1 kHz audio. They now draw.
- Waveforms of long files slowly drifted from the sound, by over a second at
  five minutes. WAV peaks now land on the exact point and MP3 peaks within
  10 ms. Two timeline windows no longer stop each other's waveform.
- Graph Editor 2 grid lines did not line up with the frame ruler or their value
  labels. They now share the same steps.
- A clip's Time expression could fail as if it referred to itself. It now
  evaluates, so projects with a Time expression can look different.
- Shader+ Property settings called a plain number a Toggle, hid Minimum and
  Maximum, and Apply could turn it into a toggle. Numbers now show Slider
  settings, and Apply with no change does nothing.
- ExpressText+ Letters and Formula Expression fields were hidden between
  keyframes. They can now be edited on any frame.
- Delay's tooltip and docs explain that Plain and Random need animated values
  for Delay to show.
- Nested effectors with Delay render about 28% faster in a test scene. The
  picture is unchanged.
- Pasting into another project lost embedded files, such as a material's image.
  The files now come along.
- Undo restored the wrong value after edits between keyframes in Magic Looks,
  Optical Flares, and the Trapcode designers, and a Trapcode preset on animated
  values could hang. Closing Optical Flares options mid-drag now records the
  edit, and Command+Z and Shift+Z work in plugin windows.
- Replacing a project now releases more of the old project. Text+ projects, Material+
  graphs and workers, Optical Flares objects, shader passes, and composition clips
  no longer stay in memory for the session.
- Rebuilding the property panel, deleting a Particular designer, and deleting media
  no longer keep their old panels, rows, and thumbnails alive. Rebuilding the panel
  used to add 495 listeners each time.
- Deleting audio clips no longer leaves active decoders behind.
- Switching between compositions no longer multiplies keyframes on sequence
  properties, which could grow a saved project to several megabytes.
- ExpressText+ section header rows no longer have fields. Clicking those blank
  fields used to write NaN and off into the section's first rows. Damaged values
  are repaired when a project loads. Turn the section back on if needed.
- Voronoi's off switch in ExpressText+ now works. Letters with Voronoi off render
  whole in existing projects.
- Delay is much faster: playback with 24 history frames and two Text objects fell
  from 157 ms to 17.5 ms per frame. History frames now go up to 120.
- Video with alpha now keeps it on Video layers and on Video materials with
  Transparency on. It used to render over opaque black. Existing projects using
  such clips will look different.
- A video or audio file that cannot be decoded no longer leaves a tile stuck on
  Loading. It shows a warning and keeps a named entry, and importing it again
  warns again. The Video material file picker checks the file too.
- Turning on a keyframe stopwatch scrolls the keyframe panel to the new row.
- Particular Transform (rotation, scale, offset) now moves the particle cloud, and
  Spherical field Scale X, Y, Z now stretch the field. These values were ignored,
  so existing projects that set them will look different.
- Timecode with Time Source set to Composition now counts from the sequence start.
  Clips that do not start at frame 0 will show a different time.
- Controls that had no effect are hidden or removed from new effects: Particular
  Particle Random seed and five rows in shader effects. Saved values still load.
- Reference pages now state what several controls actually do.
- New and Open no longer rebuild a restore point when the project has not
  changed, and they no longer wait for another tab. A progress message appears
  for slow operations, and a repeated click says the operation is already
  running.
- Restore points made automatically before New and Open now follow the same
  limits as other automatic points, so they no longer fill browser storage.
  Backup now points stay until you delete them.
- Editing no longer stalls while the preview cache checks a captured frame: the
  longest stall in a 20-minute session fell from 400 ms to 186 ms.
- Repeated exports no longer use up graphics contexts. The preview used to be
  lost at the 16th export in a session.
- Undo, redo, New, Open, and Restore are refused during an export, with a
  message. Undo or redo during an export could write a corrupt file.
- Cancelling an export during audio no longer makes the next export fail.
- Time effects now reach video inside a pre-comp. Time Offset and Posterize Time
  on a pre-comp clip or an Adjustment above it now move that video, and samplers
  such as Echo, Time Displacement, and Smart Motion Blur read the correct frame.
  Existing projects with these setups will look different, and preview and
  export now match.
- A time effect running past a trimmed video's end holds its last frame instead
  of showing the frame after the out point. Later effects on a clamped video
  can read a clock up to one frame earlier.
- Asking for a video's last frame twice no longer fails.
- An expression with no usable number now shows a message instead of silently
  giving 0.
- Replacing a project now releases the previous project's media files. They
  used to stay in memory or browser storage until the tab closed, so reopening
  a project with large media kept adding to that use.
- Long Shape+ text and very complex Shape+ paths now draw their fill at Full
  quality. Fills that were skipped at the old limit now appear.
- Form and Particular particles with Add blending and low opacity now show in
  the camera view over an empty scene. Soft Add particles over an empty scene
  can look stronger than before in existing projects.
- Particular's Screen and Multiply blend modes now take effect. Existing
  projects that chose them rendered them as Normal and will now look different.
  Over an empty scene, Multiply draws dark particles.
- Editing text with a Material+ UV layout freezes for less than half as long.
- Deleting or copying a group together with its selected child now works.
  Before, Delete raised an error and could not be undone, and Copy repeated the
  child.
- Undoing a deleted Particular or Form keeps its texture in the project, so a
  later save does not lose it.
- Disabling a plugin after opening another project now works and no longer
  blocks enabling it again. The Text+ switch is no longer locked by text from a
  project that is closed.
- Copies made with an Alt-drag no longer store an internal render counter in the
  project.
- Preview caching no longer keeps old copies of a 3D scene in memory while you
  edit. A scene with eight lights and 64 spheres used to add about 35 MB each
  time its background preview was replaced.
- Deleting a clip that holds a 3D scene no longer keeps that scene in memory.
- Preview cache checks are about ten times faster on large 3D scenes, because
  they read saved project data only. Cached frames are unchanged.
- The Save dot stays on when you edit while the file is being written, and it
  appears when you rename a saved project. Undoing back to the saved state or
  restoring the saved name clears it.
- Graph Editor 2 no longer throws an error when a drag ends because the window
  lost focus or the panel closed. The drag stays one undo step.
- Shape+ now shows a notice when a fill exceeds its geometry limit and cannot be
  drawn, for example long text at Full quality. Before, the fill was missing
  without explanation.
- Exact decoding works for video whose stream starts later than 0, such as a 5
  second start time. Before, it failed with a seek error.
- Opening projects one after another in the same session no longer keeps the
  previous projects in memory, which used to add about 13 MB of heap and 4 MB of
  textures per open. Hidden Restore rows no longer build up either.
- Resizing the sequence after deleting the active camera no longer throws an
  error.
- Deleting 3D objects and lights no longer keeps large amounts of memory. Undo
  history used to hold each deleted object's full geometry, about 13 MB for a
  dense sphere, and each deleted light kept its shadow map on the GPU. Undo and
  redo restore the same result.
- Dragging an object onto the top or bottom edge of a group next to it now puts
  it in the group. Before, that drop left the order unchanged, so nothing
  happened. Drops that really change the order work as before.
- 3D and native Text in an opened project appear on the first frame, also when
  they sit on tracks outside the visible timeline or start later. Before, they
  could stay missing until the next redraw.
- The clip menu of an audio clip names its source type as Audio instead of
  "type undefined".
- Expressions that read the `velocity` or `speed` of another layer's vector
  property (for example `thisComp.layer("Ball").property("Position").velocity`)
  return the real per-second value. They returned `[0, 0]` or `0` before, so
  projects that use them render differently. Scalar properties are unchanged.
- Custom properties can be renamed again from their right-click menu
  (**Rename…**). The Zoidium menus had replaced the native right-click rename.
- Graph Editor 2 draws fast expressions (for example `shake()`) as a clean band
  when zoomed out, after Fit (`\`) and when it opens, instead of a blurry
  streak of dashes.
- Projects saved by Clipmaker 2 open again. They failed with "The project
  data is missing from the archive".
- Projects that use the Glitch effect no longer stop rendering with an
  error.
- Keyframing Font Family, Fallback Font, or Style on Shape+ Text no longer
  freezes the editor. Font changes at other frames add hold keys, and
  keyed fonts stay loaded while scrubbing.
- Native Text set in the built-in Geist, Geist Mono, Geist Serif, or Inter
  fonts no longer draws broken letters such as a wedge-shaped "i" or a filled
  "A". These presets now use the official static Regular files; Shape+ Text
  still animates their variable axes. Native Text in these fonts changes
  only where letters were drawn wrong.
- Font names in the font picker are centred in their rows and buttons, and an
  empty Fallback Font shows **None**.
- The Shape+ Text editing caret and selection now sit on the text line
  instead of below it, including text moved by Position or Baseline Shift.
- `pnpm dev` picks up source, plugin and font changes, including added and
  removed files, without a restart, and no longer crashes with "too many open
  files" under heavy request load.
- Hovering a key or handle in Graph Editor 2 no longer wraps the status bar
  to a second row, so the graph no longer shifts under the pointer.
- Time Offset on a video no longer shows black or unrelated frames when
  its offset jumps, for example with a `shake()` expression, and playback
  no longer jumps the playhead backwards.
- WebM clips show the correct frame at every frame boundary in preview and
  export. Before, a frame could show the previous one because WebM stores
  times in whole milliseconds. Exports of constant-frame-rate WebM clips can
  change by one source frame at those points. MP4 clips are unchanged.
- Graph Editor 2 curves stay sharp at extreme zoom. Undo after a key nudge or
  tangent change restores the exact values. Moving many keys no longer slows
  the graph, and deleted layers no longer leave curves behind.
- Voronoi Fracture builds several pieces at once and skips work that cannot
  change the result. The first fractured frame and Cells or Seed changes are
  ready about three to five times sooner, with the same output.
- Collect Files no longer creates a ZIP where a file and a folder share a name,
  which some extractors could not open.
- Deleting a scene while its Effectors are still preparing no longer keeps
  their fracture data in memory.
- Opening another project in the middle of a Shape Editor drag no longer adds
  that drag to the new project's undo history.
- Voronoi Fracture plays back smoothly again. Frames whose pieces are already
  built are computed right away instead of waiting in the background queue, so
  playback no longer stays on one held image.
- Fractured pieces follow Node Material graphs that rebuild their shader, and
  fractured Text+ Character Material text no longer keeps rebuilding its UVs.
  Fractured single-material meshes now use the same Material+ UV layout as the
  unbroken mesh.
- Material+ lays out UVs for deep extrusions much faster, with the same result.
- ExpressText+ Orbit and Spline give the same result on the first render of a
  frame as on later renders.
- ExpressText+ letters inside nested Groups move with the Group once, follow a
  Text moved to another Group, and keep the latest text when ExpressText+ is
  removed or turned off.
- ExpressText+ Formula and Shake count seconds at the sequence frame rate.
  Projects at 30 fps look the same; other rates change speed.
- Changing the sequence frame rate converts ExpressText+ frame delays, so
  staggers keep their length in seconds.
- Voronoi Fracture builds its pieces in the background. The preview keeps the
  last exact image and shows "Fracturing..." until the new frame is ready,
  instead of freezing the editor.
- Fragment scale 0 now shrinks every fully affected piece to nothing, even with
  Randomness. Projects that combine Fragment scale with Randomness change size.
- Fractured pieces keep each face's own material and follow later changes to
  the source material's shader values, textures, and colors.
- Overlapping fractured pieces draw in a fixed order, so the same frame looks
  the same every time. A few pixels on overlap edges can change.
- Leaving or reloading the page while a project is saving now asks first, and
  a "Saving..." notice stays until the save finishes. If a save into a newly
  chosen file fails, the message says the file may now be empty.
- Opening an empty project file explains that a save was probably interrupted
  and points to the Restore points panel.
- Effector preview frames now always show the exact result for that frame, the
  same as export. Playback may slow on heavy fractures instead of showing an
  earlier frame or the unbroken object.
- Voronoi Fracture accepts larger meshes and cap outlines, so bevelled 3D text
  breaks with closed pieces instead of falling back.
- Voronoi Fracture keeps the source material's face sides for closed pieces,
  so resting pieces shade like the unbroken object.
- Text+ characters use their Material+ texture layout from the first frame,
  so textures no longer change after a later update.
- Playback no longer stops the preview with "offset is out of bounds" when an
  Effector with Voronoi Fracture alternates with simpler frames.
- Image textures and Image layers keep more detail. An image whose sides are
  not a power of two now uploads at the nearest power of two with smooth
  resampling, so a 1920-pixel image uses 2048 pixels instead of 1024.
- Redo after undoing an added property group with nested groups no longer
  raises an error.
- Shape+ Offset Paths now works on open paths. It outlines the path on both
  sides. Before, a stroke after it drew nothing.
- The preview cache no longer stops preparing video frames at some frames of
  29.97 fps clips.
- While paused, the preview cache also prepares up to 30 frames ahead and 4
  behind in projects with visible video, using the same exact decoding. Any
  input stops this work at once.
- The preview cache now stores the paused frame in projects with visible
  video. After the editor is idle for a moment, Zoidium decodes that frame
  exactly and caches it. Frames during playback are still drawn live.
  Settings now says when video frames are not cached.
- The preview cache now releases the private copies it uses to prepare
  frames, instead of keeping them in memory.
- Smart Motion Blur on an Adjustment layer with nothing opaque below it now
  blurs. Before, Optical Flow (also used by Automatic on Adjustment layers)
  treated every frame as a scene cut and returned the sharp image. Other
  effects that read other frames on such Adjustment layers now see the same
  opaque black background as the current frame.
- The preview cache keeps working when an unused, disabled plugin failed to
  download, and pre-renders frames in projects with video when no video is
  near those frames.
- Trapcode Particular no longer jumps particles when an animated Air
  resistance reaches 0 while Air density is not 1.
- The preview cache works again for projects that use Native FX, Text+,
  Effector, Trapcode, Optical Flares, or the CCFX pack. Its approval list
  had fallen behind the plugin versions, so these projects were never
  cached. Every approved plugin passed a byte-for-byte check of cached
  frames against live renders.
- Settings shows why the preview cache is not storing frames ("Not caching:"
  followed by the reason). The memory warning no longer mentions only Macs.
- Smart Motion Blur with Shutter Samples no longer darkens soft or
  semi-transparent content such as particles. The sample capture applied
  alpha twice. Opaque content, Optical Flow, and other effects are
  unchanged.
- Material panels no longer go blank with the Zoidium gradient editor. Adding
  a PBR+ material while its panel was open could stop the material from
  loading, which left the header as "undefined" and the values empty. A
  failing custom control now falls back to the standard control instead of
  stopping the panel.
- UV Custom Material keeps **Wrap** set to **none** when a saved project
  is opened again. Before, the texture tiled after reopening.
- Detached temporal effects are skipped safely, and datamosh export cuts
  stay aligned, including clean cut-only exports with no cuts.
- Frame capture encodes JPEG captures and recovers from frame export
  failures.
- Trapcode decoded audio stays available for live consumers, and decoded
  records survive a source reload.
- Shape+ layers stay safe during delete, preview, and cleanup; Shader+
  asynchronous loads and Material+ UV state recover after removal.
- Stale Shader+ font imports and detached Shape+ conversions are rejected
  or rolled back.
- Setup windows close when their project targets leave the live tree.
- Native effects are no longer retained after project replacement, and
  pending filter loads are cancelled.
- Queued encode requests can be cancelled before native encoding starts.
- Effector preparation recovers after object removal, late LUT imports are
  cleaned up with their project, and a failed startup cleans up the web
  stage.
- MP4 export cleanup failures are non-fatal.
- Smart Motion Blur skips fully transparent texels and candidates outside
  the displacement limit.
- Failed exports keep exact shutter clocks with procedural fallbacks, and
  the preview survives cancellation.
- Export context loss fails fast instead of producing corrupt frames.
- Camera+ restores registered track fields and reduces shared-camera
  search updates.

### Docs

- Time Offset on a plain layer also retimes the effects after it. The
  reference now says so.
- The user guides and reference pages are shorter and keep only what users
  need. Saving and plugin-manager internals moved to the Plugin development
  pages.
- New documentation site served alongside the editor, with a Japanese
  locale.
- Native FX reference: index, image filters, time, keying, generators,
  and transitions.
- Feature guides: Effector, curve editor, Optical Flares, shader packs,
  preview, lights, particles, GIF, and Graph Editor 2.
- Editor workflows and export guides (video options, frame capture,
  datamosh) in both locales.
- Developer references in Japanese, with Japanese links pointing at
  translated anchors.
- Shader authoring reference generated from the Shader+ property model.
- Task guides: precompose, repair assets, layer input, legacy effects,
  and heavy-project preview.
