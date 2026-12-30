# ZSMB

ZSMB is a standalone WebGL motion blur library. It estimates motion between two frames on one CPU thread and reconstructs a directional line blur on the GPU. It has no runtime dependencies.

smokeartz made the original ZSMB. This version is reworked for Zoidium: same motion, faster analysis, and its own WebGL driver.

## Quick start

Copy `zsmb.js` next to your page. This copyable example animates two boxes and blurs the result.

```html
<canvas id="view" width="480" height="270"></canvas>
<script src="zsmb.js"></script>
<script>
	const view = document.getElementById("view");
	const gl = view.getContext("webgl2") || view.getContext("webgl");
	if (!gl) throw new Error("WebGL is unavailable");
	const width = view.width;
	const height = view.height;
	const source = document.createElement("canvas");
	source.width = width;
	source.height = height;
	const context = source.getContext("2d");

	function drawScene(time) {
		context.fillStyle = "#05070d";
		context.fillRect(0, 0, width, height);
		context.fillStyle = "#f25555";
		context.fillRect((time * 120) % (width + 100) - 50, 92, 100, 86);
		context.fillStyle = "#55a7ff";
		context.fillRect(width - ((time * 90) % (width + 80)), 42, 80, 50);
	}

	function createTexture() {
		const texture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		return texture;
	}

	function upload(texture) {
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
	}

	const blur = createZSMB(gl, { width, height });
	const current = createTexture();
	const previous = createTexture();

	function frame(milliseconds) {
		const time = milliseconds / 1000;
		drawScene(time);
		upload(current);
		drawScene(time - 1 / 60);
		upload(previous);
		blur.render({ current, previous, output: null, amount: 0.5, sensitivity: 0.7, quality: "half" });
		requestAnimationFrame(frame);
	}
	requestAnimationFrame(frame);
</script>
```

Open `example.html` for a version with amount and quality controls. It does not need a build step or a server.

## API

### `createZSMB(gl, options)`

Creates a motion blur instance.

- `gl` is a `WebGLRenderingContext` or a `WebGL2RenderingContext`.
- `options.width` is the output width in pixels. It must be an integer of at least 6.
- `options.height` is the output height in pixels. It must be an integer of at least 6.

The function returns an object with `render`, `resize`, and `dispose` methods. It throws a clear error when the context does not support a floating-point motion field.

### `blur.render(parameters)`

Renders one frame.

| Name | Type | Default | Meaning |
| --- | --- | --- | --- |
| `current` | `WebGLTexture` | required | The frame to display. |
| `previous` | `WebGLTexture` | required | An adjacent frame. It may be the preceding or following frame. |
| `output` | `WebGLFramebuffer` or `null` | `null` | The destination framebuffer. `null` draws to the canvas. |
| `amount` | number | `0.5` | Blur length from 0 to 10. `0.5` is approximately a 180-degree shutter. |
| `sensitivity` | number | `0.7` | Motion estimator response from 0 to 1. |
| `quality` | string | `"half"` | `"full"`, `"half"`, `"quarter"`, or `"eighth"`. |

`current` and `previous` must be readable RGBA8 textures. They must have the width and height given to `createZSMB` or `resize`. The color attachment of `output` must have the same size. Use premultiplied-alpha textures. Use `LINEAR` filtering and `CLAMP_TO_EDGE` wrapping for the intended scaling.

Do not use a framebuffer as `output` when its color attachment is `current` or `previous`. WebGL does not define that feedback loop.

`amount` or `sensitivity` set to 0 copies `current` without running the estimator.

### `blur.resize(width, height)`

Changes the output size. Call this method after resizing the canvas or the output framebuffer. The next render reuses compatible GPU resources and reallocates the resources that depend on the size.

### `blur.dispose()`

Deletes every WebGL object owned by the instance. The instance cannot render after disposal. Textures and framebuffers created by the caller remain owned by the caller.

## Quality

The quality setting controls the motion analysis size. It does not reduce the output resolution.

| Quality | Analysis size |
| --- | --- |
| `"full"` | source width and height |
| `"half"` | 1/8 of the source width and height |
| `"quarter"` | 1/16 of the source width and height |
| `"eighth"` | 1/32 of the source width and height |

The `"half"` name is the historical ZSMB preset. It analyzes motion at 1/8 of the width. The estimator interpolates its response for reduced sizes, so sensitivity behavior stays closer to full-quality motion estimation.

## Cost

The estimator is synchronous and uses one CPU thread. The measured cost of one estimate on an Apple M-series processor is:

| Analysis size | Time |
| --- | ---: |
| 240 x 135 | about 3 ms |
| 480 x 270 | about 10 ms |
| 960 x 540 | about 39 ms |
| 1920 x 1080 | about 177 ms |

These times measure only the estimate. They do not include texture readback, field upload, or line reconstruction. At `"half"` quality, a 1920 x 1080 frame has a 240 x 135 analysis size.

The library compiles small local WebAssembly modules for filtering and scoring when WebAssembly is available. It uses JavaScript fallbacks otherwise. WebAssembly is not an external file or runtime dependency.

## Limits

The estimate blocks the thread that calls `render`. Large analysis sizes can exceed the time available in one frame.

The estimator compares two adjacent frames. It cannot reconstruct image content that is hidden in the current frame. The reconstruction is a directional approximation of motion blur, not a physical render of every sub-frame position.

Reduced quality levels analyze less detail. Small or thin moving shapes can produce weaker or different motion at those levels.

## Browser support

The library supports WebGL 1 and WebGL 2. The fragment shader requires high-precision floating-point arithmetic. Input readback requires color-renderable RGBA8 textures.

The motion field uses a floating-point texture. The driver prefers filterable 32-bit floating-point textures and falls back to filterable 16-bit floating-point textures. If floating-point texture filtering is unavailable, it uses nearest-neighbor sampling on a supported floating-point texture. If the context supports neither 32-bit nor 16-bit floating-point textures, `createZSMB` throws a clear error.

## WebGL state

`render` saves and restores the WebGL state that it changes. This includes framebuffer bindings, the viewport, the current program, the active texture unit, and the 2D texture bindings on texture units 0 and 1. It also includes the array buffer binding, vertex attribute state, the enable flags for blending, depth, scissor, stencil, and face culling, the color mask, and the pixel-store modes used for readback and upload. The pixel-store state includes `UNPACK_FLIP_Y_WEBGL` and `UNPACK_PREMULTIPLY_ALPHA_WEBGL`; both are off while the motion field uploads.

On WebGL 2, the saved state also includes the `PIXEL_PACK_BUFFER` and `PIXEL_UNPACK_BUFFER` bindings and the sampler bindings on texture units 0 and 1. The driver unbinds them while it reads input pixels and uploads the motion field, then restores them.

The driver uses only texture units 0 and 1. It selects unit 0 before internal texture work, so it does not change texture bindings on other units. The method does not change texture parameters or pixel data on the input textures. It does change the contents of `output`, or the canvas when `output` is `null`. The readback check calls `gl.getError()`, so it clears a previously recorded GL error.

## How it works

1. The driver reads the current frame and the adjacent frame at the selected analysis size.
2. The estimator converts both RGBA images to luminance.
3. A Gaussian pyramid separates each image into frequency bands.
4. Image gradients and a smoothed structure tensor describe local edges.
5. Coarse pyramid levels estimate large motion first.
6. Finer levels refine the motion vectors with iterative residual updates.
7. Ordered propagation sweeps copy better motion vectors from neighboring pixels.
8. The sensitivity value selects the starting pyramid depth and scales the initial response.
9. The driver scales the final vectors to output pixels and uploads them as a floating-point texture.
10. The reconstruction shader samples the current image along both directions of each vector and averages the samples.

## Build

The plugin directory is the single source for the engine files. `zsmb.js` is built from these files:

- `plugins/smart-motion-blur-lite/estimator.js`
- `plugins/smart-motion-blur-lite/fast-filter.js`
- `plugins/smart-motion-blur-lite/fast-score.js`
- `plugins/smart-motion-blur-lite/shaders/reconstruct.glsl`
- `zsmb/driver.js`
- `zsmb/api.js`

Run this command after editing any input file:

```bash
node zsmb/build.js
```

The same command is available as `pnpm run build:zsmb`. The output is deterministic and is committed as `zsmb/zsmb.js`. Check freshness with `pnpm run check:zsmb` or `node --test test/zsmb-dist.test.js`.

## License

MIT.
