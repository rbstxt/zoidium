# Write a local plugin

Use a script for a quick change to the editor. Use a bundle for anything that a saved project needs, such as an effect or a 3D object.

Before you start, read the warning and the steps in [Developer Mode and local plugins](developer-mode.md).

## Write a script

A script is one `.js` file. Zoidium runs it as the body of an async function, so you can use `return` and `await` at the top level. ES module syntax (`import` and `export`) is not available.

This script shows the current frame number in a corner of the editor:

```js title="frame-counter.js"
const label = document.createElement("div");
label.style.cssText = "position:fixed;right:8px;bottom:8px;z-index:9999;color:#fff;font:12px monospace";
document.body.appendChild(label);

let request = requestAnimationFrame(function draw() {
  label.textContent = "Frame " + CM.playback.currentFrame;
  request = requestAnimationFrame(draw);
});

return {
  deactivate() {
    cancelAnimationFrame(request);
    label.remove();
  },
};
```

The script can use the page globals, such as `PZ`, `CM`, `THREE`, and `ZoidiumPluginApis`. Zoidium also passes these values:

| Name | Value |
| --- | --- |
| `context` | The activation context of a plugin module. See [Plugin API](plugin-api.md). |
| `plugin` | The ID, name, and version of this plugin. |
| `module`, `exports` | CommonJS exports, as an alternative to `return`. |

Return or export an object with these functions:

| Function | When Zoidium calls it |
| --- | --- |
| `activate(context)` | After the script body finishes. Optional. |
| `deactivate()` | When you disable, replace, or remove the script. |

You can also return a cleanup function, or register one with `context.lifecycle.onDispose()`. Without any cleanup, the changes stay until you reload Zoidium.

If a script adds an effect, give the effect a `type` that no other script uses. When two scripts use one type, one effect can replace the other. Zoidium then shows a message with the names of both scripts.

## Write a bundle

A bundle is the format of the plugins that ship with Zoidium. It is one `.json` file with a manifest and the source files as text. This example adds an effect named **Red Tint**.

1. Create an empty folder for the plugin.
2. Save the manifest:

   ```json title="manifest.json"
   {
     "schemaVersion": 1,
     "id": "red-tint",
     "name": "Red Tint",
     "author": "Your name",
     "version": "1",
     "description": "Tints a layer red.",
     "nativeEffects": [
       { "id": "red-tint-filter", "name": "Red Tint", "source": "./effect.js" }
     ]
   }
   ```

3. Save the effect:

   ```js title="effect.js"
   ZoidiumPluginApis.defineFilter.call(this, {
     displayName: "Red Tint",
     fragShaderUrl: "/effect.glsl",
     uniforms: {
       uvScale: { type: "v2", value: new THREE.Vector2(1, 1) },
       amount: { type: "f", value: 0.5 },
     },
     properties: {
       amount: {
         dynamic: true,
         name: "Amount",
         type: PZ.property.type.NUMBER,
         value: 50,
         min: 0,
         max: 100,
         step: 1,
         decimals: 0,
       },
     },
     update(frame) {
       if (this.pass) this.pass.uniforms.amount.value = this.properties.amount.get(frame) / 100;
     },
   });
   ```

4. Save the shader:

   ```glsl title="effect.glsl"
   uniform sampler2D tDiffuse;
   uniform vec2 uvScale;
   uniform float amount;
   varying vec2 vUv;

   void main() {
     vec4 color = texture2D(tDiffuse, vUv * uvScale);
     color.rgb = mix(color.rgb, vec3(color.a, 0.0, 0.0), amount);
     gl_FragColor = color;
   }
   ```

5. Save a build script that combines the files:

   ```js title="build.js"
   const fs = require("node:fs");
   const read = (name) => fs.readFileSync(name, "utf8");

   fs.writeFileSync("bundle.json", JSON.stringify({
     schemaVersion: 1,
     manifest: JSON.parse(read("manifest.json")),
     assets: {
       text: {
         "/effect.js": read("effect.js"),
         "/effect.glsl": read("effect.glsl"),
       },
       json: {},
     },
   }));
   ```

6. Run `node build.js`.
7. In **Developer Mode**, load `bundle.json`.
8. Add **Red Tint** to a layer from the effect picker.

After each change, run `node build.js` again. Then click **Reload from disk** or **Replace file** on the plugin's card. Effects and materials in the open project move to the new code. If the project contains 3D objects from the plugin, the new version starts after you reload Zoidium.

### Bundle rules

- `id` uses lowercase letters, digits, and hyphens, with 64 characters or fewer. It cannot start with `community-` or `local-script-`.
- `id` cannot match a plugin that ships with Zoidium. An effect ID or material ID cannot match one that is already in use.
- The manifest needs at least one feature: `effects`, `groups`, `nativeEffects`, `objectTypes`, `objectClasses`, `materialTypes`, `modules`, or `resources`.
- An asset key is the path from the manifest without the leading dot. The manifest path `./effect.js` uses the key `/effect.js`.
- Zoidium refuses a bundle that contains the key `__proto__`, `constructor`, or `prototype`.
- `optionalBundle` resources do not work in a local plugin. Put every asset in the one file.

Keep the plugin ID and the effect, material, and object IDs stable. Saved projects refer to them.
