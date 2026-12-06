# Text+

## Native 2D Text

Native **Text** layers have a **Character** category when Text+ is enabled.
**Mode** selects None or one of the six animators listed below. When a category's
**Mode** is not None, the next category appears: **Character 2**, then
**Character 3**. Each later category transforms the characters as the earlier
categories left them, like nested 3D parents. Position and Scale use X and Y.
Rotation and Shake turn in the layer's plane. Both selected modes use the
**Characters** field. Spaces keep their native glyph slots and count toward
selection, delay, and gradient order.

Text+ transforms the native glyph paths during drawing. It retains CM3's
font layout, centering, native half-unit alignment, and fill and stroke operations.
Native Text has no line layout, alignment selector, kerning adjustment, or
letter-spacing control. Text+ preserves that behavior. Effects and masks receive
the combined layer image after character animation.

At neutral transform values, Text+ calls the native renderer without additional
canvas operations. **Mode** defaults to **None**. Frame evaluation and seeded
randomness use the same rules as the 3D animators. Expressions use native dynamic
properties, including delayed frame reads for Character Transform.

The layer remains type `7`. Project JSON stores settings in `zoidiumTextPlus2D`
with `schemaVersion: 1` and a `characterProperties` object. Projects that use
**Character 2** or **Character 3** also store `extraCharacterProperties`, an array
in category order. Files without later categories keep their earlier shape. The extension layer
retains that data when Text+ is disabled or missing. The layer then renders as
native Text. Re-enabling Text+ restores the controls and animation. Hidden live
properties retain their native addresses after disable, so existing undo
commands can still edit the saved values.

Shape+ conversion rejects active character animation. Setting every category's
**Mode** to **None** permits conversion to editable outlines without Text+ controls.
Existing 3D Text+ objects keep their published types and behavior.

## 3D Text parents

Text+ adds seven parent objects to 3D Scene. Put one or more 3D Text objects
inside any parent, directly or through ordinary Groups, and Text+ renders
each character as an independent 3D mesh. Non-text descendants keep their
normal Group behavior. Text+ also adds advanced bevel controls to the native
Text object and uses them when it rebuilds character meshes.

- `Character Transform` controls keyframed position, scale, rotation, and delay.
- `Gradient Transform` blends transforms from the first character to the last.
- `Character Shake` controls phase-driven, axis-based rotational shake.
- `Selected Character Transform` transforms only entered character numbers.
- `Selected Character Shake` shakes only entered character numbers.
- `Random Scatter` gives every character a seeded random transform.
- `Character Material` assigns separate materials to selected caps and sides.

The source Text object still owns its text, font, extrusion, bevel, default material,
center point, and object transform. Text+ preserves those settings and adds the
following animated controls around each character's own geometry center.

## Text geometry and bevels

Text objects have these geometry controls:

- `Horizontal spacing` shifts each following character left or right. It also
  applies to the per-character meshes rendered by Text+.
- `Bevel size` contains `thickness` and `width`. Width controls how far the
  bevel travels across the front and back faces.
- `Bevel side` chooses `outside` for the usual outward bevel or `inside` to
  keep the bevel inside the original outline.
- `Bevel subdivision` controls the number of bevel segments from 1 to 100.
- `Cap profile` chooses `flat` or `round` bevel walls.
- `Bevel tension` changes the curve of a round profile. Values near 0 and 1
  put more of the curve near opposite ends of the bevel.

The added controls keep the existing Text property names and serialized
values. Projects that do not use the new fields continue to use the original
outside, round, three-segment defaults.

The standard `Properties` category contains the parent layer's transform.
Text+ puts every per-character control in a separate `Character` category, so
the two sets of Position, Rotation, and Scale controls do not look identical.

Character Transform and Selected Character Transform have:

- `Position` on X, Y, and Z.
- `Scale` on X, Y, and Z.
- `Rotation` on X, Y, and Z, plus `Rotation order`.
- `Pivot` with `Character` and `Text` choices.
- `Delay`, `Delay order`, and `Seed`.

Gradient Transform has:

- `First position`, `First scale`, and `First rotation`.
- `Last position`, `Last scale`, and `Last rotation`.
- `Rotation order`.

The first character uses the First values and the last character uses the Last
values. Characters between them receive an even linear blend. A one-character
text uses the First values. All six transform vectors are animatable, and both
Scale controls link X, Y, and Z.

Character Shake and Selected Character Shake have:

- `Amplitude`, `Period`, and `Phase`.
- `Axis` as an X/Y/Z vector in character-local 3D space.
- `Pivot` with `Character` and `Text` choices.
- `Phase offset`, `Offset order`, and `Seed`.

Every Scale control links X, Y, and Z. Editing one value updates the other two.

Shake uses this angle:

```text
amplitude * sin(2 * pi * (phase - per-character phase offset) / period)
```

The timeline frame is not added automatically. A fixed Phase produces a fixed
pose; animate Phase to create the shake. The editor displays amplitude in
degrees and period, phase, and per-character phase offset in frames. An
amplitude or period of zero disables shake. The axis vector is normalized at
runtime, so `[1, 0, 0]`, `[0, 1, 0]`, and `[0, 0, 1]` rotate around the local X,
Y, and Z axes. Three components are required because Text+ operates on actual
3D geometry.

## Per-character delay

Character Transform uses a true property delay. At a delay of 3 frames,
character 1 uses the current frame, character 2 uses 3 frames earlier, and
character 3 uses 6 frames earlier. Frames before zero hold at frame zero.

Character Shake instead offsets Phase by the configured number of frames per
character. Negative phase values remain valid, so no character waits in a
frozen state at the beginning. All shake properties are evaluated at the
current timeline frame.

Each parent has its own order control with these choices:

- `Forward`
- `Reverse`
- `Center out`
- `Random`

Each parent also has its own random seed. A seed selects a deterministic
shuffle, so its delay or phase-offset order stays identical during playback,
export, and repeated renders. Seed is animatable, and fractional values are
kept as distinct random states instead of being rounded to integers.

## Selected characters

The selected variants have a `Characters` text field. Enter one-based
numbers separated by commas or periods. For example, `1,4,5` and `1.4.5.` both
affect the first, fourth, and fifth characters. Spaces, full-width commas, and
full-width periods are also accepted. Duplicate, invalid, and out-of-range
numbers are ignored. Delay order runs across the selected characters only, so
`1,4,5` with a 3-frame delay produces offsets of 0, 3, and 6 frames.

## Random scatter

`Random Scatter` has `Amount`, `Seed`, and `Min` and `Max` ranges for position,
rotation, and scale. It also has the same `Pivot` choices. Each character
receives one deterministic value inside every range. Changing `Seed` creates
another layout without flicker, and animating it can use fractional values to
select distinct layouts between integer keyframes.

`Amount` is animatable. At 0, characters keep their original transforms. At 1,
they reach their assigned random transforms. Values above 1 continue moving,
rotating, and scaling in the same direction. This makes one Amount animation
enough to spread or gather all characters. Random Scatter evaluates the
transform in its parent space around the selected pivot, so overlapping Text
layers with different local depth or scale stay aligned.

## Pivot

Every animation parent except Gradient Transform has a `Pivot` control. `Character`
rotates and scales each character around its own geometry center. `Text` uses
the center of the full rendered text bounds, independent of the Text object's
Center point setting. Position is unchanged by the pivot choice.
The Text pivot also works when a source Text scale axis is zero.

## Nesting

Text+ parents can contain each other. Each enclosed Text object is split only
once. For every character, the runtime applies the outer parent transform and
then the inner parent transform through nested 3D transform nodes. Text+ also
finds Text objects below ordinary Groups, and it works when placed inside other
Group-like objects such as Repeater.

The per-character meshes exist only at runtime. Project JSON stores the Text+
object, its controls, and the original child objects once.

## Character materials

`Character Material` has a `Characters` field, two native material slots, and a
`Bevel material` choice. `Front material` covers both caps. `Side material`
covers the extrusion walls. Each slot supports native and Material+ materials,
including their properties, asset references, and keyframes.

Three.js r91 puts every bevel ring in the side group. `Bevel material` decides
which slot the ring uses: `Front` (default) continues the cap material around
the rounded rim, and `Side` keeps the legacy grouping.

The Characters field uses the same one-based syntax as the selected animation
parents. An empty field selects every character. Spaces count as character
slots. The Text object's Index offset also applies to material selection.

For nested Character Material parents, the innermost parent that selects a
character owns both slots. An empty slot uses the source Text material for
that face, even when an outer parent has a material in that slot. Unselected
characters use the nearest outer parent that selects them, or their source
Text material. Other object types retain their materials.

Material+ applies its shared UV layout only to faces that use a UV-sampling
Material+ material. Native materials retain their native UVs on the other faces.
Character Material reaches the glyph geometry, so a change to `Bevel material`
invalidates the cached per-face UV mask.

Each glyph is its own `ExtrudeGeometry`, so its geometry records the whole-word
UV frame (`__zoidiumUvReference`). The layout uses those bounds and the glyph
offset, and the glyph's UV generator shifts native coordinates the same way.
A textured Text therefore keeps the same scale and offset inside Text+ that it
had as one unsplit mesh. Geometry without a frame keeps its previous bounds.

Generated glyph meshes and material arrays are runtime data. Project JSON stores
`frontMaterial`, `sideMaterial`, and `bevelProperties` on the parent, alongside its
native Group data.
Missing Text+ retains these slots and renders the children as a native Group.
The Plugins panel prevents disabling Text+ while its parent objects are in use.
