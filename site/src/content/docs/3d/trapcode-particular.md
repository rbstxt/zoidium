---
title: Trapcode Particular
description: Emit deterministic GPU or CPU particle systems in 3D Scenes with physics, fields, audio reactors, and lighting.
---
Use **Trapcode Particular** (inside **Rowbyte & Red Giant Suite**) to add an emitter-based 3D particle system edited in a floating designer window or the native Properties panel.
See [Trapcode Suite](/docs/3d/trapcode-suite/) to choose between [Trapcode Particular](/docs/3d/trapcode-particular/), [Trapcode Form](/docs/3d/trapcode-form/), [Plexus](/docs/3d/plexus/), and [Lights](/docs/3d/lights/).

## Add and hide a suite object

1. In **Plugins**, enable **Rowbyte & Red Giant Suite**.
2. Open the scene's **Objects** picker and choose **Trapcode Particular**.
3. Open its [designer window](/docs/3d/trapcode-suite/#edit-an-object-in-its-designer-window) or edit parameters directly in Properties, then inspect the result in the viewport.

To hide a 3D object and skip its update and preparation, set **Enabled** to **off** (animatable with keyframes). When re-enabled, Particular evaluates the requested frame. Cameras do not have **Enabled** yet; switch to a different camera or use Camera+ **Active Camera** instead.

**Pre-run (seconds)** on the Particular object itself starts all of its systems up to 60 seconds before the clip (default `0`). Use it when the first frame should already show an explosion, a burst, or a moving stream. Animated settings use their first value during that time.

A dash (`—`) in the tables below means no declared minimum or maximum.

## Emitter

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Emitter type** | Choice | **point**, **box**, **sphere** | **point** | Emits from a point, box, or sphere. |
| **Emitter behavior** | Choice | **continuous**, **explode**, **burst** | **continuous** | Continuous emission, one explosion, or recurring bursts. |
| **Emit from parent** | Choice | **off**, **on** | **off** | Emits from particles in the selected parent system. |
| **Parent system index** | Number | ≥ 0 | `0` | Zero-based parent system index. |
| **Inherit parent velocity[%]** | Number | 0 to 100 | `0` | Percentage of parent velocity inherited at birth. |
| **Particles/sec are % of primary** | Choice | **off**, **on** | **off** | Interprets emission rate relative to the primary system. |
| **Burst interval** | Number | ≥ 0.05 | `1` | Seconds between bursts. |
| **Particles/sec** | Number | ≥ 0 | `100` | Emission rate per second. |
| **Burst count** | Number | ≥ 0 | `0` | Particles emitted in a burst. |
| **Position** | 3D vector | — | `[0, 0, 0]` | Position in scene units. |
| **Emitter size** | Number | ≥ 0 | `100` | Extent of the emitter. |
| **Direction** | 3D vector | — | `[0, 0, 0]` | Initial velocity direction. |
| **Direction spread** | Number | ≥ 0 | `20` | Spread around the initial direction. |
| **Velocity** | Number | — | `100` | Initial particle speed. |
| **Velocity random** | Number | 0 to 100 | `20` | Variation of initial speed in percent. |
| **Velocity distribution** | Number | 0 to 1 | `0.5` | Biases random initial speed toward slower values below 0.5 and faster values above 0.5. Requires Velocity random. At 0.5, the original spread remains unchanged. |
| **Velocity from emitter motion** | Number | 0 to 100 | `0` | Contribution from emitter movement. |
| **Rotation** | Number | — | `0` | Rotation in degrees. |
| **Rotation random** | Number | ≥ 0 | `0` | Variation of initial sprite angle. |
| **Rotation speed** | Number | — | `0` | Initial sprite spin speed. |
| **Rotation speed random** | Number | ≥ 0 | `0` | Variation of sprite spin speed. |
| **Random seed** | Number | — | `100000` | Seed for repeatable random values. While no CPU-only feature, such as Physics, is on, it changes only **Velocity distribution**, **Color random**, and **Opacity random**. |


## Particle

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Life (seconds)** | Number | ≥ 0.01 | `3` | Particle lifetime in seconds. CPU simulation caps this at 30 seconds. |
| **Life random** | Number | 0 to 100 | `0` | Lifetime variation in percent. |
| **Texture** | Asset | image/* | Default sprite | Image used for the particle sprite. |
| **Size** | Number | ≥ 0 | `5` | Base particle size. |
| **Size random** | Number | 0 to 100 | `0` | Size variation. At `100`, each particle is between half and one and a half times its **Size**. |
| **Size over life** | Choice | **off**, **on** | **off** | Enables the Size curve over normalized particle age. |
| **Size curve** | Curve | Editable stops | 1 to 0 | Size multiplier over normalized particle age. |
| **Aspect ratio** | Number | ≥ 0.01 | `1` | Width divided by height. Compresses the shorter sprite axis within its point footprint. |
| **Orient to motion** | Number | 0 to 100 | `0` | Amount of alignment to motion. |
| **Orient to motion fade-in** | Number | ≥ 0 | `20` | Time over which motion alignment increases. |
| **Rotate X** | Number | — | `0` | Initial X rotation in degrees. |
| **Rotate Y** | Number | — | `0` | Initial Y rotation in degrees. |
| **Rotate Z** | Number | — | `0` | Initial Z rotation in degrees. |
| **Random rotation** | Number | 0 to 100 | `0` | Variation of initial rotation. |
| **Degrees/sec X** | Number | — | `0` | X spin speed in degrees per second. |
| **Degrees/sec Y** | Number | — | `0` | Y spin speed in degrees per second. |
| **Degrees/sec Z** | Number | — | `0` | Z spin speed in degrees per second. |
| **Random speed rotate** | Number | 0 to 100 | `0` | Variation of spin speed. |
| **Random speed distribution** | Number | 0 to 1 | `0.5` | Distribution of spin-speed variation. |
| **Stretch along motion** | Number | 0 to 100 | `0` | Amount of stretching along motion. It has no effect while **Orient to motion** is `0`. |
| **Opacity** | Number | 0 to 100 | `100` | Particle opacity in percent. |
| **Opacity random** | Number | 0 to 100 | `0` | Seeded per-particle opacity reduction. At 100, the multiplier ranges from 0 to 1. |
| **Opacity over life** | Choice | **off**, **on** | **off** | Enables the Opacity curve over normalized particle age. |
| **Opacity curve** | Curve | Editable stops | 1 to 0 | Opacity multiplier over normalized particle age. |
| **Color** | RGB color | 0 to 1 | `[1, 1, 1]` | Base RGB color. |
| **Color over life** | Gradient | Editable stops | White | Gradient sampled over normalized particle age. |
| **Color random** | Number | 0 to 100 | `0` | Mixes the tinted gradient color with a seeded random RGB color. Alpha remains unchanged. |
| **Blend mode** | Choice | **normal**, **add**, **screen**, **multiply** | **normal** | Particle blend operation. **screen** lightens and **multiply** darkens what is behind the particle. Over an empty scene, **multiply** draws dark particles. |
| **Glow** | Number | ≥ 0 | `0` | Particle brightness multiplier contribution. |


## Physics

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Enabled** | Choice | **off**, **on** | **off** | Selects CPU simulation for this system. |
| **Gravity** | Number | — | `0` | Gravity acceleration along Gravity direction. |
| **Air resistance** | Number | ≥ 0 | `0` | Air drag strength. |
| **Mass** | Number | ≥ 0.01 | `10` | Particle mass for force response. |
| **Mass random** | Number | 0 to 100 | `0` | Mass variation in percent. |
| **Size affects mass** | Number | 0 to 100 | `0` | Coupling between particle size and mass. |
| **Air resistance random** | Number | 0 to 100 | `0` | Air resistance variation. |
| **Size affects air resistance** | Number | 0 to 100 | `0` | Coupling between particle size and drag. |
| **Rotational air resistance** | Number | ≥ 0 | `0` | Damping of particle spin. |
| **Enable bounce** | Choice | **off**, **on** | **off** | Enables the bounce plane. |
| **Bounce boost** | Number | — | `500` | Adds 1% of this value to rebound velocity. The plane stays at Y = 0. |
| **Bounce strength** | Number | 0 to 100 | `50` | Velocity retained after bounce in percent. |
| **Enable meander** | Choice | **off**, **on** | **off** | Enables meandering motion. |
| **Affect direction** | Number | — | `20` | Direction change from meander. |
| **Affect speed** | Number | — | `20` | Speed change from meander. |
| **Enable fluid dynamics** | Choice | **off**, **on** | **off** | Enables the fluid force block. |
| **Fluid force** | Choice | **vortex**, **buoyancy and swirl** | **vortex** | Chooses vortex or buoyancy and swirl forces. |
| **Buoyancy** | Number | — | `5` | Buoyancy force. |
| **Random swirl** | Choice | **off**, **on** | **off** | Enables random fluid swirl. |
| **Swirl scale** | Number | ≥ 0.01 | `100` | Spatial scale of random swirl. |
| **Swirl strength** | Number | — | `100` | Strength of random swirl. |
| **Fluid seed** | Number | — | `0` | Seed for fluid motion. |
| **Vortex strength** | Number | — | `100` | Strength of the vortex. |
| **Vortex core size** | Number | 0 to 100 | `50` | Size of the vortex core in percent. |
| **Vortex tilt** | Number | — | `0` | Vortex-axis tilt in degrees. |
| **Vortex rotate** | Number | — | `0` | Vortex orientation in degrees. |
| **Fluid center offset** | 3D vector | — | `[0, 0, 0]` | Position offset of the fluid center. |
| **Fluid viscosity** | Number | ≥ 0 | `0` | Fluid damping strength. |
| **Fluid time scale [%]** | Number | ≥ 0 | `100` | Speed of fluid evolution in percent. |
| **Gravity direction** | 3D vector | — | `[0, 1, 0]` | Normalized direction of gravity. |


## Environment

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Wind X** | Number | — | `0` | Wind velocity on X. |
| **Wind Y** | Number | — | `0` | Wind velocity on Y. |
| **Wind Z** | Number | — | `0` | Wind velocity on Z. |
| **Air density** | Number | ≥ 0 | `1` | Multiplier for Air resistance. A changed value with nonzero resistance uses CPU simulation. |
| **Air turbulence** | Choice | **off**, **on** | **off** | Enables air turbulence. |
| **Affect position** | Number | ≥ 0 | `0` | Turbulence displacement strength. |
| **Affect orientation/spin** | Number | ≥ 0 | `0` | Turbulence spin contribution. |
| **Scale** | Number | — | `10` | Spatial scale of turbulence. |
| **Complexity** | Number | 1 to 8 | `3` | Noise complexity. |
| **Evolution speed** | Number | — | `50` | Speed of turbulence evolution. |


## Displace

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Drift X** | Number | — | `0` | Adds Drift X times particle age to the X position. |
| **Drift Y** | Number | — | `0` | Adds Drift Y times particle age to the Y position. |
| **Drift Z** | Number | — | `0` | Adds Drift Z times particle age to the Z position. |
| **Spin amplitude** | Number | — | `0` | Amplitude of displacement spin. |
| **Spin frequency** | Number | — | `1` | Frequency of displacement spin. |
| **Disperse** | Number | — | `0` | Seeded outward displacement. |
| **Disperse strength over** | Choice | **off**, **life** | **off** | Off keeps constant strength. Life scales each step by the Disperse curve. |
| **Disperse curve** | Curve | Editable stops | 1 to 0 | Strength multiplier when Disperse strength over is life. A flat curve at 1 keeps the original displacement. |
| **Twist** | Number | — | `0` | Angular twist contribution. |
| **Turbulence field affect size** | Number | — | `0` | Size modulation in percent from the spatial turbulence field. |
| **Turbulence field affect opacity** | Number | — | `0` | Opacity modulation in percent from the spatial turbulence field. |


## Spherical field

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Strength[%]** | Number | — | `0` | Strength of the spherical field in percent. |
| **Radius** | Number | ≥ 0 | `100` | Radius of the spherical field. |
| **Sphere position** | 3D vector | — | `[720, 540, 0]` | Center of the spherical field. |
| **Scale X** | Number | — | `100` | Spherical field axis scale in percent. |
| **Scale Y** | Number | — | `100` | Spherical field axis scale in percent. |
| **Scale Z** | Number | — | `100` | Spherical field axis scale in percent. |
| **Feather** | Number | 0 to 100 | `50` | Softness of the field boundary. |


## Kaleidospace

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Mirror on X** | Choice | **off**, **on** | **off** | Mirrors coordinates across the X center plane. |
| **Mirror on Y** | Choice | **off**, **on** | **off** | Mirrors coordinates across the Y center plane. |
| **Mirror on Z** | Choice | **off**, **on** | **off** | Mirrors coordinates across the Z center plane. |
| **Center position** | 3D vector | — | `[720, 540, 0]` | Center of the mirror planes. |


## Transform

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **X rotation** | Number | — | `0` | Transform rotation about X in degrees. |
| **Y rotation** | Number | — | `0` | Transform rotation about Y in degrees. |
| **Z rotation** | Number | — | `0` | Transform rotation about Z in degrees. |
| **Scale** | Number | — | `100` | Uniform scale in percent. |
| **X offset** | Number | — | `0` | Transform translation on X. |
| **Y offset** | Number | — | `0` | Transform translation on Y. |
| **Z offset** | Number | — | `0` | Transform translation on Z. |


## Layer maps

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Color and alpha** | Choice | **off**, **on** | **off** | Enables image-based color and alpha modulation. |
| **Color layer** | Asset | image/* | None | Image source for color and alpha. |
| **Color mix** | Number | 0 to 100 | `100` | Mix amount of the color image. |
| **Size** | Choice | **off**, **on** | **off** | Enables image-based size modulation. |
| **Size layer** | Asset | image/* | None | Image source for size. |
| **Size strength** | Number | — | `100` | Strength of the size map. |


## Audio react

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Audio layer** | Asset | audio/*,video/* | None | Audio or video asset for offline audio analysis. |
| **Audio offset (seconds)** | Number | ≥ 0 | `0` | Delay of the reactor's audio window in seconds. |
| **Audio trim in (seconds)** | Number | ≥ 0 | `0` | First media time in seconds. |
| **Audio trim out (seconds, 0 = end)** | Number | ≥ 0 | `0` | Last media time in seconds. Zero uses the available end. |
| **Reactor 1** | Choice | **off**, **on** | **off** | Enables this audio reactor. |
| **Reactor 1 target** | Choice | **size**, **opacity**, **velocity**, **color** | **size** | Parameter modulated by this reactor. |
| **Reactor 1 strength** | Number | — | `100` | Strength of audio modulation. |
| **Reactor 2** | Choice | **off**, **on** | **off** | Enables this audio reactor. |
| **Reactor 2 target** | Choice | **size**, **opacity**, **velocity**, **color** | **size** | Parameter modulated by this reactor. |
| **Reactor 2 strength** | Number | — | `100` | Strength of audio modulation. |
| **Reactor 3** | Choice | **off**, **on** | **off** | Enables this audio reactor. |
| **Reactor 3 target** | Choice | **size**, **opacity**, **velocity**, **color** | **size** | Parameter modulated by this reactor. |
| **Reactor 3 strength** | Number | — | `100` | Strength of audio modulation. |
| **Reactor 4** | Choice | **off**, **on** | **off** | Enables this audio reactor. |
| **Reactor 4 target** | Choice | **size**, **opacity**, **velocity**, **color** | **size** | Parameter modulated by this reactor. |
| **Reactor 4 strength** | Number | — | `100` | Strength of audio modulation. |


## Lighting

| Control | Type | Range or options | Default | Effect on output |
| --- | --- | --- | --- | --- |
| **Shading** | Choice | **off**, **on** | **off** | Enables particle lighting. |
| **Light falloff** | Choice | **natural (lux)**, **inverse square**, **inverse cube**, **none** | **natural (lux)** | Distance attenuation model for shading. |
| **Nominal distance** | Number | — | `250` | Reference distance for lighting attenuation. |
| **Ambient** | Number | 0 to 100 | `20` | Ambient shading contribution in percent. |
| **Diffuse** | Number | 0 to 100 | `80` | Diffuse shading contribution in percent. |
| **Specular amount** | Number | 0 to 100 | `0` | Specular highlight amount. |
| **Specular sharpness** | Number | 0 to 100 | `100` | Sharpness of specular highlights. |
| **Reflection strength** | Number | ≥ 0 | `100` | Reflection contribution. |
| **Shadowlet** | Choice | **off**, **on** | **off** | Enables the particle shadowlet approximation. |


## Evaluation and limits

CPU simulation clamps time to 600 seconds and particle life to 30 seconds. Each system keeps at most the newest 20,000 live particles. Parent emission depth is capped at two.

Offset and trim values are seconds. Reactors with the same target multiply their modulation. Outside the audio window, the level is 0.

A point is never drawn smaller than one pixel. When the points are that small, **Size random** and **Size curve** have little visible effect. To see them, raise **Size**, move the camera closer, or choose a higher preview quality.

Related suite tools: [Trapcode Form](/docs/3d/trapcode-form/), [Plexus](/docs/3d/plexus/), and [Lights](/docs/3d/lights/).
