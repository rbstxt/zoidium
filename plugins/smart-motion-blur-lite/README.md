# ZSMB reference

ZSMB (beta 1.1) adds optical-flow motion blur as a native effect in the Zoidium
external extension layer around CM3. Its stable effect ID is
`smart-motion-blur-lite`.

The effect tracks one adjacent frame through the shared frame sampler, runs the
shared GPU optical-flow pyramid solver, and blurs along the estimated motion
field. The solver follows wide soft windows from a coarse to a fine picture, once
from rest and once from the zoom, turn and shift of the whole picture, and keeps
the better match. Then each pixel takes the nearby motion that fits its own
surface. The blur decides from the other frame which of two surfaces is in front,
so trails cross the edges of a moving object and uncover the background. When
most of the picture has no match in the other frame, the frame counts as a cut
and stays sharp. Exports use native media decoding. Preview can use a bounded decoder
that is enabled only after a per-source pixel comparison with the native path.

## Properties

| Property | Default | Range or options | Meaning |
| --- | --- | --- | --- |
| Quality | 1/2 | Full, 1/2, 1/4, 1/8 | Motion analysis detail. Full, 1/2, 1/4, and 1/8 analyse at 1/4, 1/8, 1/16, and 1/32 of the project width. |
| Enabled | on | off, on | Off passes the current image through without changing source timing. |
| Track Frame | Previous | Previous, Next | Adjacent frame used for tracking. Only at the original start of the clip, Previous uses the next frame. |
| Blur Amount | 0.5 | 0 to 10 | Trail length. 0 adds no blur. 0.5 approximates a 180-degree shutter. |
| Motion Sensitivity | 70 | 0 to 100 | Longest motion that is tracked. 70 follows about half of the frame height per frame, 100 the whole height. 0 bypasses the blur. |

The Quality level sets the finest optical-flow pyramid level from the project
resolution. The rendered frame caps that size, so a reduced Player+ preview
quality limits the analysis width and exports larger than the project keep the
project-relative analysis width. The blur length stays proportional to the
frame, so the look matches the full-size frame at a lower resolution.

Projects store the Quality value with the effect. `qualityPresetVersion` is 2
for projects saved by this build. Projects saved before it store 0 (Full) or 1
(1/2) and keep that meaning. The older migration, which mapped Quarter and
Eighth values to 1/2, now applies only to projects below version 2.

## Modules

| File | Role |
| --- | --- |
| `effect.js` | Property definitions, frame-sampler request, lifecycle, and GPU flow dispatch. |
| `../native-fx/smart-motion-blur/flow.js`, `gl.js`, `*.glsl` | Shared GPU half-float pyramid solver and gather blur bundled into this plugin. |
| `video-decoder.js` | Preview sample decoding with bounded caching and a native parity check. |
| `tooltips.js` | Host integration for hover text. |

The preview decoder loads Mediabunny 1.62.0 from `plugins/mp4-export/vendor/`
on demand through this plugin's optional bundle, so ZSMB works when the MP4
Export plugin is disabled.

Contributed by Zoidium contributors.
