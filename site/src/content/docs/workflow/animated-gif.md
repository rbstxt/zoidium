---
title: Animated GIF and image sequences
description: Import animated GIFs and numbered PNG files as image layers, materials, or effect textures, and control their timing.
---
**GIF & Image Sequences** plays animated GIF files (GIF87a and GIF89a, including transparency and interlacing) and numbered PNG files in image layers, image materials, and effect textures.
The plugin is on by default. It only imports: to export a GIF or a PNG sequence, see [Exporting video and frames](/docs/workflow/export/).

## Import a PNG sequence

1. Drop the numbered PNG files on the timeline, the **Media** panel, or the preview. You can also drop the folder that contains them, or the ZIP file of a PNG sequence export. **Import** in the **Media** panel and in **Assets** accepts the files and the ZIP file.
2. In **Import image sequence**, set **Frame rate**. It starts at the project frame rate.
3. Click **Import as sequence**. To add each file as a still image instead, click **Separate images**.

The images become one asset with an `.apng` name, and a clip that is as long as the sequence. The pixels and the transparency stay the same. The project file contains the whole sequence.

- **Names:** the files need the same name with a number at the end, such as `shot_001.png` and `shot_002.png`. Leading zeros are optional.
- **Missing numbers:** the image before a gap stays visible until the next number.
- **Size:** all images need the same width and height.
- **After the last image:** a longer clip keeps showing the last image. A sequence does not repeat.

There is no frame limit. Only the frames near the playhead are decoded, so the preview can show the previous image for a moment after you move the playhead. An export always waits for the correct image.

You can also import an `.apng` file from another program. It plays when every frame covers the whole picture. Other `.apng` files show a still image.

## Add an animated GIF

For large GIFs, check the decoder limits below before importing.

1. Import the GIF as an image asset.
2. Assign the asset to an image layer, an image material, or an effect's image texture field.
3. Move the playhead to inspect the frames.

## Adjust animation timing

Decoded GIFs loop continuously, including at negative media time. Image sequences play once.
Inside a clip, the displayed frame follows that clip's media time, including clip offset and retiming.

1. Select the clip that uses the GIF or the sequence.
2. Animate the clip's **Time** property to speed up, slow down, or hold it.
3. Scrub across a loop boundary and back to an earlier frame to verify repeatable timing.

Outside a clip context, GIF playback follows project time. Exports wait for GIF decoding to finish before capturing frames.

GIF frame delays are stored in hundredths of a second. A stored delay of `0` or `1` becomes `0.10` seconds. A delay of `2` or more keeps its encoded value (for example, `2` is `0.02` seconds).

## GIF decoder limits

| Limit | Cap | Behavior when reached |
| --- | --- | --- |
| Frames | `512` | Decoding stops at the frame cap. |
| Canvas area | `67,108,864` pixels | A larger GIF canvas fails decoding. |
| Accumulated frame area | `67,108,864` pixels | Each decoded frame consumes full canvas size from this budget. Decoding stops once the remaining budget reaches zero or less. |

For video and still-image output formats, see [Exporting video and frames](/docs/workflow/export/).
