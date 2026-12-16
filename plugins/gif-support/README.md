# GIF & Image Sequences

Decodes animated GIF image assets and animates them deterministically
wherever Clipmaker Gen3 uses image assets: the Image material on 3D objects,
image textures in effects and materials, and 2D image layers.

The GIF decoder (GIF87a/89a, LZW, interlace, palettes, transparency and
disposal modes 0-3, 512-frame / 64-megapixel caps) is ported from the gif.js
decoder in DaviFX's OpenZoid project (https://www.youtube.com/@davifxarts).
The render integration is a Zoidium rewrite: the shown frame is a pure
function of clip-local media time (`clip.properties.time` at the frame
already relative to the clip start), falling back to project time
(frame / sequence rate) where no clip context exists. GIFs loop, decoding is
awaited through the existing `prepare()` chains so exports never render the
loading placeholder, and disabling the plugin restores every patched
prototype.

## Image sequences

Numbered PNG files are joined into one animated PNG when they are imported
(`sequence-files.js`, `apng.js`). The compressed picture data is copied, so no
pixel changes. Only images that store their pixels in different ways are
converted first. `sequence-import.js` owns the dialog and exposes
`ZoidiumImageSequences.prepare(files)`, which every import path calls.

A sequence is not decoded as a whole: a 1080p frame needs 8 MB. The file index
lists where each frame is stored, and `frame-cache.js` decodes the needed frames
within 192 MB, for all sequences together. `asset.data.gif` holds the same fields
as for a GIF, plus `lazy`, `pick(time)`, `has(index)`, `ensure(index)` and
`prepare(time)`.

`layer.prepare()` decodes the frame of its clock. When an export render draws a
frame that is not ready, such as a wide shutter sample, the compositor gets
`zoidiumMissingInputs`, and the export waits and draws the frame again.
