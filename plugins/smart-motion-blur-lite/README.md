# ZSMB reference

ZSMB (beta 1.1) adds optical-flow motion blur as a native effect in the Zoidium
external extension layer around CM3. Its stable effect ID is
`smart-motion-blur-lite`.

The effect tracks one adjacent frame through the shared frame sampler and
reconstructs trails from the current image and the estimated motion field.
Exports use native media decoding. Preview can use a bounded decoder that is
enabled only after a per-source pixel comparison with the native path.

## Properties

| Property | Default | Range or options | Meaning |
| --- | --- | --- | --- |
| Quality | 1/2 | Full, 1/2, 1/4, 1/8 | Motion analysis detail. Full analyses at the project size. The reduced levels analyse one eighth, one sixteenth, and one thirty-second of the project width. |
| Enabled | on | off, on | Off passes the current image through without changing source timing. |
| Track Frame | Previous | Previous, Next | Adjacent frame used for tracking. Only at the original start of the clip, Previous uses the next frame. |
| Blur Amount | 0.5 | 0 to 10 | Trail length. 0 adds no blur. 0.5 approximates a 180-degree shutter. |
| Motion Sensitivity | 70 | 0 to 100 | Motion estimation threshold. 0 bypasses the blur. |

The Quality level sets the analysis size from the project resolution. The
rendered frame caps that size, so the effect never analyses more pixels than
the preview holds. In the preview, Player+ sets the frame. A reduced preview
quality therefore caps the analysis width. **Full** analyses the whole preview
frame. The reduced levels keep their project-relative width while the frame is
at least that large.
The blur length stays proportional to the frame, so the look matches the
full-size frame at a lower resolution.

Exports use the same Quality level on their output frame. A 1/2 export at the
project resolution analyses one eighth of the project width. An export larger
than the project never analyses more than the project frame, which keeps a
1/2 export much faster than a Full export.

At 1/8, the analysis input can be small enough to sample a moving shape at the
same centres in both frames. The inputs then look identical and the motion
field is zero. When that happens, the analysis repeats once at the 1/4 size.
The two finer inputs are compared first, so a still frame keeps the zero field
and runs no second estimate. A still pair and a pair that only moves at 1/4
share the same coarse bytes, so a cached field is reused only when both of its
images match the fresh pair; the finer pair is part of that check.

The retry also costs nothing when it cannot help. The coarse pair is read once
per draw and reused by the cache check and by the retry. The analysis buffer is
allocated at the coarse size and the 1/4 buffer is created only when a retry
actually samples it, so a frame with a nonzero coarse field never pays for the
larger allocation.

The worker preview keeps the requested Quality level in its cache entry as well
as the level it analysed at. A 1/4 request and a 1/8 request therefore cannot
answer each other, even for the same frame pair.

Projects store the Quality value with the effect. `qualityPresetVersion` is 2
for projects saved by this build. Projects saved before it store 0 (Full) or 1
(1/2) and keep that meaning. The older migration, which mapped Quarter and
Eighth values to 1/2, now applies only to projects below version 2.

## Modules

| File | Role |
| --- | --- |
| `effect.js` | Property definitions, frame-sampler request, lifecycle, reconstruction draw. |
| `estimator.js` | Motion estimation and the reduced-level interpolation. |
| `fast-filter.js`, `fast-score.js` | Acceleration helpers used by the estimator. |
| `async-analysis.js` | Worker analysis for the reduced Quality levels. |
| `video-decoder.js` | Preview sample decoding with bounded caching and a native parity check. |
| `shaders/reconstruct.glsl` | Reconstruction pass from the current image and the motion field. |
| `analysis-mode.js` | Chooses the analysis size from the Quality level, the project frame, and the rendered frame. |
| `analysis-retry.js` | Chooses the coarse motion field, or the one 1/4 retry, for one frame pair. |
| `tooltips.js` | Host integration for hover text. |

The preview decoder loads Mediabunny 1.62.0 from `plugins/mp4-export/vendor/`
on demand through this plugin's optional bundle, so ZSMB works when the MP4
Export plugin is disabled.

smokeartz made the original ZSMB. This version is reworked for Zoidium: same motion, faster analysis.
