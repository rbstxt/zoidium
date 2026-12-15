# Read the previous output of a shader

Use a Shader+ **Feedback** property to read the output of the current Custom Shader effect at the frame before. A shader can then build on its own result, for a trail, a write-on, or a smear.

1. Open **Shader properties**, click **+**, and select **ZOIDIUM > Feedback**.
2. Rename the property to `Previous`.
3. Select what `Previous` contains at the first frame. **Start transparent** gives an empty image. **Start with input** gives the same image as `tDiffuse`.
4. Declare the property as a texture in the shader, and click **Apply**.

```glsl
precision highp float;
uniform sampler2D tDiffuse;
uniform sampler2D Previous;
varying vec2 vUvScaled;
void main() {
	vec4 color = texture2D(tDiffuse, vUvScaled);
	vec4 previous = texture2D(Previous, vUvScaled);
	previous = max(previous * 0.95 - 1.0 / 255.0, 0.0);
	gl_FragColor = previous * (1.0 - color.a) + color;
}
```

This shader draws the layer over a trail that fades. Put a moving object on a transparent layer to see it.

To start with a working shader, select **New from template > Write-on with feedback**, then click **Add properties** and **Apply**. The template reveals the layer along the keyframes of the **Brush** point. Edit the two coordinates of **Brush** to change the path, and raise **Fade** to let the stroke disappear.

## Write the shader

- Sample `Previous` with `vUvScaled`, like all input textures.
- Keep the colors premultiplied. `Previous` contains exactly what the shader wrote to `gl_FragColor`.
- Subtract a small step when you fade. Each channel has 256 steps, so a multiplication alone stops before it reaches zero.
- To read the layer itself at another time, use a [Time sample property](shader-time-samples.md). One effect can use both.

Each effect supports one Feedback property. `Previous` includes the earlier effects and the current effect. It excludes the later effects.

## Know what a frame depends on

The output at a frame depends on every frame before it. Playback, a seek, and export give the same image, because Shader+ draws the missing earlier frames with their own input and property values.

- The history starts at the first frame of the clip. If you split a clip or cut its start, the history keeps the frames before the cut.
- A frame with **Enabled** off ends the history. The next frame with **Enabled** on starts a new one.
- After an edit, Shader+ draws the history again from the start. A seek starts from the nearest output that Shader+ keeps.
- If the history is long, the preview can take a moment after an edit or a seek. During playback, the preview can skip frames until the history catches up. Export draws every frame.

To shorten the history, key **Enabled** to off for one frame where the effect is not visible.

Save the project to retain the property. Open it with Shader+ v38 or newer. Older builds report a shader compile error for the new kind.
