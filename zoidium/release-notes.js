// What changed in each version, for the What's new window (zoidium/whats-new.js).
// Newest first. `version` is the assetVersion in zoidium/runtime-config.js, and
// every shipped assetVersion needs an entry here (test/whats-new.test.js checks it).
// Write one visible change per line in plain user language; **text** is bold.
// The complete list stays in site/src/content/docs/changelog.md.
(function (global) {
  "use strict";

  global.ZoidiumReleaseNotes = [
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
