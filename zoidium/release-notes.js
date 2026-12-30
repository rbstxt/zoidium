// What changed in each version, for the What's new window (zoidium/whats-new.js).
// Newest first. `version` is the assetVersion in zoidium/runtime-config.js, and
// every shipped assetVersion needs an entry here (test/whats-new.test.js checks it).
// Write one visible change per line in plain user language; **text** is bold.
// The complete list stays in site/src/content/docs/changelog.md.
(function (global) {
  "use strict";

  global.ZoidiumReleaseNotes = [
    {
      version: 351,
      date: "2026-12-30",
      added: [
        "**Viewport shading** also works while you look through the project camera or a Camera+ camera. Choose **Solid** or **Wireframe** beside the camera button to check fast camera moves with a lighter preview. This view starts in **Rendered** each time you open the editor.",
      ],
      fixed: [
        "Graph Editor 2: keyframes copied from one point of a mask path can be pasted onto the same point of another mask.",
      ],
    },
    {
      version: 350,
      date: "2026-12-30",
      fixed: [
        "Smart Motion Blur (**Optical Flow**) no longer draws streaks over soft backgrounds or tears small letters and lights, and follows fast camera pans past small lights better.",
      ],
    },
    {
      version: 349,
      date: "2026-12-30",
      changed: [
        "ZSMB analyses motion about twice as fast at every **Quality** level, with exactly the same picture.",
        "The plugin that plays GIFs and imports numbered PNG files is now called **GIF & PNG Sequences**, so you can find it under PNG. To import a PNG sequence, turn it on in **Plugins**, then use **Import** or drop the files.",
      ],
    },
    {
      version: 348,
      date: "2026-12-30",
      changed: [
        "ZSMB uses the original motion engine by smokeartz again, the one of the stable release. Letters keep clean edges, small lights leave straight trails, and soft backgrounds no longer show streaks. **Full** analyses the whole picture again, so choose **1/2** or lower for a lighter preview.",
      ],
    },
    {
      version: 347,
      date: "2026-12-30",
      added: [
        "The 3D editing camera has a **Viewport shading** menu. **Solid** and **Wireframe** skip lights, shadows, and materials, so heavy scenes move more smoothly while you edit.",
      ],
      changed: [
        "During playback the preview draws the current frame instead of the one before it, so picture, playhead, and sound line up.",
      ],
      fixed: [
        "ExpressText+: when several paths share a name, the **Object** menu of **Spline** picks each of them.",
        "Voronoi Fracture keeps its pieces when an animated **Twist** or **Warp** around it passes through zero.",
      ],
    },
    {
      version: 346,
      date: "2026-12-30",
      added: [
        "Geometry+: draw a **Spline** in the 3D viewport with **Draw spline** beside **Points**. Drag points to move them, click the curve to insert one, and press **Delete** to remove one.",
        "Geometry+: the **Bezier** interpolation gives every point of a **Spline** two handles.",
      ],
      changed: [
        "ExpressText+ plays and scrubs far more smoothly with many **Plain** sections and animated fields, and above all with **Delay** on long texts.",
      ],
      fixed: [
        "Projects save again when a file in them can no longer be read. Zoidium names the file and offers **Locate**, **Save without it**, and **Cancel**.",
        "Imported files up to 256 MB keep working when the original file is moved, changed, or deleted.",
      ],
    },
    {
      version: 345,
      date: "2026-12-30",
      added: [
        "3D Text+: **Random Scatter** has a **Field**, so only the letters inside a region scatter. Turn on **Edit field in viewport** to move it in the preview.",
        "ExpressText+: right-click a section such as **Plain** and choose **Rename…** to give it your own name.",
        "ExpressText+: the **Spline** effector can also follow a **Wire** shape, and **Object** is now a menu of the paths in the scene.",
        "Camera+: **Position Frequency** and **Rotation Frequency** of Vibrate can be keyframed without a jump in the shake.",
        "Graph Editor 2: the **?** card has a **Wheel** setting with **Auto**, **Zoom**, and **Pan**.",
      ],
      changed: [
        "ZSMB and Smart Motion Blur (**Optical Flow**) analyse motion far more accurately. 3D text no longer gets wobbly edges, blobs, or streaks, and trails run cleanly past the edges of letters and objects.",
        "Voronoi Fracture cuts the original shape once and then moves the pieces, so animated effectors around it no longer slow it down. Existing projects that place another effector before Voronoi Fracture can show different piece shapes.",
        "Filling the **Preview cache** disturbs playback less.",
      ],
      fixed: [
        "Camera+ layers follow **Follow** and **Track To** constraints on their camera or its parent groups.",
        "Graph Editor 2: a smooth or high-resolution mouse wheel zooms again instead of panning.",
        "A 3D Text inside groups with an animated field no longer stays on \"Fracturing...\" with Voronoi Fracture.",
      ],
    },
    {
      version: 344,
      date: "2026-12-23",
      added: [
        "ExpressText+: the **Spline** effector can arrange letters along a Geometry+ Spline in the same 3D scene. Set **Path** to **Geometry+ Spline**.",
        "ExpressText+: **Box** and **Sphere** fields have **Field falloff** and **Field curve** to shape their fade.",
        "Trapcode Particular has **Pre-run (s)**, so the first frame of a clip can already show an explosion or a moving stream.",
        "Lights that cast shadows have **Shadow detail** for finer shadow edges.",
        "Mask paths can be edited in **Graph Editor 2**, from the **Edit** panel or the timeline.",
      ],
      changed: [
        "Camera+: **Position Amplitude** and **Rotation Amplitude** of Vibrate can be keyframed, and the other Vibrate settings now have **Vibrate** in their name.",
        "Masks with **Feather** or **Expansion** play much faster, above all with an animated path.",
      ],
      fixed: [
        "ZSMB and Smart Motion Blur (**Optical Flow**) keep their blur through fast zooms, spins, and whips, and the first frame after a cut stays sharp.",
        "Mask path keyframes edited in the graph editor are saved and can be undone.",
      ],
    },
    {
      version: 343,
      date: "2026-12-23",
      added: [
        "The **+ Add mask** menu on Scene and Adjustment layers can add a **Rectangle**, **Rounded rectangle**, **Ellipse**, **Polygon**, or **Star** centered on the layer, or let you draw one directly in the preview.",
      ],
      changed: [
        "Major speed-ups across S_Glow, ZSMB, Smart Motion Blur (**Optical Flow**), Deep Glow, Gaussian Blur, S_Glint, Volumetric Cloud Shader, Impact Lines, AZ Snowfall, Trapcode Suite and Particles+, Geometry+, and Material+. Drop Shadow, Timecode, Numbers, GIF decoding, and **Assets** search are also faster, and several effects cost nothing while their settings leave the picture unchanged.",
        "The **Preview cache** keeps frames captured during playback, fills gaps near the playhead first when idle, drops the farthest frames when full, and clears only the range of an edited clip.",
        "The **Masks** section now matches the controls, icons, and bright text of **Properties**, and property panels keep their label column at half width by default so values fit narrow sidebars.",
        "In S_Glow, the **Blur Engine** option **Performance (legacy)** is now called **Compatibility (legacy)** because **AE Match (3-box)** is faster, and preview resolution now follows the viewport.",
        "Card Wipe, CC Page Turn, Radial Shadow, and CC Pixel Polly used an upside-down vertical direction and now follow their setting names, and CC Pixel Polly fills smaller layers properly and shows both sides of turning pieces. Existing projects that use these four effects look different.",
        "Shader pack effects that are already in a project keep the shader they were saved with, so add an effect again to get the faster one. New ones also look different in AZ Snowfall, AZ Rainfall, and AZ Bubbles (new arrangement), Gaussian Blur (full radius in both directions), and several AlipFX, AfterClip, and CCFX effects where semi-transparent colors and soft edges now blend correctly.",
      ],
      fixed: [
        "Dragging a numeric value slowly now updates it smoothly instead of opening text editing when you release the mouse.",
        "Dragging 2D or 3D viewport handles works on animated **Position** and **Scale** properties, and **Undo** after a 3D handle drag restores the original position.",
        "Clicking a keyframe diamond without dragging no longer snaps it onto a nearby playhead or marker, and pressing Escape cancels clip trims, keyframe drags, and object-tree reorders.",
        "Ctrl+Shift+Z now redoes instead of undoing another edit, and on macOS Cmd+C, Cmd+X, and Cmd+V copy, cut, and paste clips instead of splitting them.",
        "Trimming the left edge of a clip with animated **Time** keeps the frame at the new start in place, and splitting a clip on its first frame no longer leaves a zero-length clip.",
        "Moving a clip keeps the selection underline and keyframe diamonds in sync, renaming an object updates its keyframe heading right away, and zooming near the right edge keeps the frame under the pointer.",
        "Undoing a split or added clip clears the removed clip from the selection, and holding Alt while dragging an item in the object tree drops the copy on the row you aimed at.",
        "Copying and pasting keyframes when several selected objects share a property name puts each key back on its own row in the graph editor and **Graph Editor 2**.",
        "MP4 export with audio now works in browsers that can encode but not decode AAC by using Opus audio. Starting a second export after **Back** renders the updated sequence length, and looping playback no longer flashes an empty frame past the end.",
        "In **Assets**, creating a folder inside a collapsed folder shows its name field, and missing assets are reported for a project that is already open. In **Project media**, Delete and Ctrl+X in the search box no longer delete selected items.",
        "Typing a color in the color picker applies reliably, Escape cancels the change, clearing a gradient percentage keeps the current value, and add pickers work from the keyboard.",
        "A notice now appears when browser storage cannot save theme changes, automatic backups keep running after a cancelled leave prompt, and Impact Lines **Multiply** blend multiplies instead of adding.",
        "In a small editor window, labels in **Settings** and **Export** no longer slide under their controls, and floating windows stay inside. Escape closes an idle graph window, and copying with no clip selected no longer breaks the next paste.",
      ],
    },
    {
      version: 342,
      date: "2026-12-20",
      added: [
        "Material+ adds a **Bump** node. Connect a height map to **Height** and the result to **Output** › **Normal**. You can also combine it with an existing normal map.",
      ],
      changed: [
        "PNG sequences preload the second frame when playback starts and avoid an extra image copy on supported browsers.",
        "ExpressText+ reuses letter selections during each render to speed up long text with multiple effectors.",
      ],
      fixed: [
        "Camera+ keeps text fragments opaque when nearby objects have stronger **Far Blur Level** settings.",
        "Material+ now uses values and masks connected to **Normal strength** on the **Output** node.",
        "In Shader+, pressing Escape no longer discards unapplied code or expression edits.",
        "After you press Enter in a numeric field, Escape can close the floating window again.",
        "Video decoders release samples when frame conversion fails.",
      ],
    },
    {
      version: 341,
      date: "2026-12-16",
      added: [
        "This window lists what changed after each update. You can open it again, or turn it off, in **Settings**.",
        "**Export** › **Device** can write a PNG sequence as a ZIP file. **Transparent background** keeps soft transparency.",
        "Numbered PNG files can be imported as one animated clip, with transparency. Drop the files, their folder, or an exported ZIP file, or use **Import**.",
        "Shape+ text has a **Text Anchor** property: the center of the text, or its first baseline.",
      ],
      changed: [
        "New Shape+ text is centered on its origin, and **Alignment** starts at **center**. Text in existing projects stays where it was.",
        "**Animated GIF** is now called **GIF & Image Sequences** and is on by default. Turn it off in **Plugins** to show GIFs as still images.",
      ],
      fixed: [
        "Animated GIFs on image layers play again. They stayed on their first frame, even with the plugin on.",
      ],
    },
    {
      version: 340,
      date: "2026-12-16",
      intro: "The highlights of everything that changed since the main release of October 15 (main 9).",
      added: [
        "**Shape+**: vector shapes with a pen and path editor, strokes, gradients, Repeater, Merge Paths and SVG import. Its live text has animators and variable font axes.",
        "**ExpressText+** by DaviFX: moves each letter of 3D Text with Shake, Random, Formula, Delay, Spline, Orbit, Twist and more.",
        "**Layer masks**: draw masks on Scene and Adjustment layers with the Mask pen, with animation, Feather, Opacity and combine modes.",
        "**MP4 export** with audio, and animated GIF export, in **Export** › **Device**. The resolution can be any width and height.",
        "**Assets** panel: every file, font, image, model and composition in one place, with Replace, Relink, folders, labels and Collect Files.",
        "**Expressions+**: modern expressions with controls, and **Graph Editor 2** improvements such as expression curves and separate axes.",
        "**Shader+** and **Node Effect**: build your own effects with code or nodes, with custom properties, templates and live checks.",
        "**Constraints** (Follow and Track To) and **Motion Paths** for 3D objects.",
        "New effects: Time Remap, Smart Motion Blur, ZSMB and S_Glow.",
        "**Theme editor**, more editor fonts, centered editor layouts, and plugin windows that can move to another screen.",
        "An eye button turns an effect off without deleting it, and timeline markers can be grouped.",
        "Click the current time in the timeline to jump to a frame or timecode, and paste images, video and audio from the clipboard.",
      ],
      changed: [
        "Moving a clip no longer overwrites other clips. It goes to a new track instead. Hold **Shift** while dropping to overwrite.",
        "Undo and redo work across composition switches.",
        "The Preview cache, video playback and Shape+ are faster, and more projects can use the cache.",
        "Some existing projects look different: Trapcode Particular and Form, Smart Motion Blur on Automatic, Drop Shadow, S_Glow, ASCII, and effects that read other frames. The full changelog has the details.",
      ],
      fixed: [
        "Splitting or trimming a clip keeps the animation of its effects, materials, masks and text in place.",
        "3D objects no longer disappear in scenes with many lights.",
        "The preview recovers after a rendering error or a lost graphics context instead of staying blank.",
        "MP4 export no longer freezes when a source video stops decoding.",
        "**Save** in the desktop app writes the chosen project file.",
        "Typing Japanese, Chinese or Korean no longer triggers editor shortcuts.",
        "Opening another project releases the memory of the previous one, along with several hundred smaller fixes.",
      ],
    },
  ];
})(window);
