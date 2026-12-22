# Native FX reference

Native FX contains native image effects for the Zoidium external extension layer around CM3.
The plugin bundle contains each effect's source, modules, and shader assets.

## Smart Motion Blur

**Smart Motion Blur** estimates per-pixel motion between neighboring project frames or averages fractional scene captures.
Its stable effect ID is `smartmotionblur`.
The effect integrates a centered shutter over the current premultiplied image.

The frame sampler captures a layer before the layer's final composite transform.
Motion from that transform is absent from the captured input.
An **Adjustment** layer above the moving content includes that motion in its input.
Footage, objects inside a **3D Scene** layer, and content inside a precomposition can also supply motion.

### Properties

| Property | Default | Range or options | Meaning |
| --- | --- | --- | --- |
| Blur Amount | 0.5 | 0 to 1 | Shutter duration in project frames. The shutter angle equals this value times 360 degrees. |
| Motion Sensitivity | 70 | 0 to 100 | Tracking search limit as a percentage of Max Displacement. |
| Vector Smoothness | 50 | 0 to 100 | Regularization weight between nearby flow estimates. |
| Max Displacement (px/frame) | 256 | 1 to 256 | Maximum tracked displacement in project pixels per frame. |
| Analysis Frames | Both | Both, Previous, Next | Neighboring project frames used to estimate motion. A single direction supplies a mirrored velocity for the other shutter half. |
| Quality | Balanced | Balanced, High | Optical Flow analyses at 1/8 of the project width in Balanced and 1/4 in High. Shutter Samples captures up to 32 subframes in Balanced and up to 64 in High, scaling down in powers of two for shorter shutters. |
| View | Result | Result, Motion Vectors, Confidence | Result shows the blur. Motion Vectors encodes signed horizontal and vertical velocity in red and green. Blue indicates speed. Confidence shows match quality as grayscale. |
| Reconstruction | Automatic | Automatic, Optical Flow, Shutter Samples | Automatic uses Shutter Samples on a 3D Scene layer and Optical Flow elsewhere. |

A Blur Amount or Motion Sensitivity value of zero copies the input unchanged.
Identical neighboring images also copy the input unchanged.
At clip boundaries, the effect ignores duplicate tap times and mirrors the available direction.
When no distinct tap exists, the effect copies the input.
A large mismatch across the frame triggers a scene-cut bypass.

### Limits

Motion beyond the search limit cannot be tracked correctly.
Disoccluded content, repeating patterns, thin features, and multiple motions with similar colors can produce incorrect trajectories.
The current and neighboring frames supply the reconstruction. Background detail hidden in all of those frames is unavailable.
The effect does not provide a separate motion-vector input.
Transform-only layer motion requires an **Adjustment** layer above the moving content.
