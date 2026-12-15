"use strict";

// These controls have limits that the reference pages must state. Each test
// pins the code that sets the limit together with the English and Japanese text.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const row = (page, label) => page.split("\n").find(line => line.startsWith("| **" + label + "**")) || "";
const docs = name => [read("site/src/content/docs/3d/" + name), read("site/src/content/docs/ja/3d/" + name)];

test("Aperture docs state where the Camera+ blur reaches its maximum", () => {
  assert.match(read("plugins/camera-plus/scene-dof.js"), /min\( aperture \* 0\.02 \* minSide, minSide \* 0\.05 \)/);
  for (const page of docs("camera-plus.md")) assert.match(row(page, "Aperture"), /2\.5/);
});

test("Stretch docs state its dependency on Orient to motion", () => {
  assert.match(read("plugins/trapcode-suite/particular.js"), /float wBlend = orient \* wFade;[\s\S]{0,40}1\.0 \+ stretch \* min\(wSpd \* 0\.9, 3\.0\) \* wBlend/);
  for (const page of docs("trapcode-particular.md")) assert.match(row(page, "Stretch along motion"), /\*\*Orient to motion\*\*/);
});

test("Optical Flares docs state which textures use Falloff and Illumination", () => {
  const shader = read("plugins/optical-flares/optflares-shaders.js");
  const start = shader.indexOf("vec3 lensTexture(");
  const body = shader.slice(start, shader.indexOf("void main()", start));
  const modes = body.split("if (mode == ").slice(1);
  assert.deepEqual(modes.filter(mode => mode.includes("falloff")).map(mode => mode[0]), ["3"]);
  assert.equal(modes.find(mode => mode[0] === "6").includes("ill"), false);
  for (const page of docs("optical-flares.md")) assert.match(page, /\*\*Falloff\*\*[^\n]*\*\*Ring\*\*[^\n]*\*\*Illumination\*\*[^\n]*\*\*Orbs\*\*/);
});

test("Optical Flares docs state which element types use Animate", () => {
  const shader = read("plugins/optical-flares/optflares-shaders.js");
  const start = shader.indexOf('if (etype == 0)');
  const blocks = shader.slice(start, shader.indexOf('c *= (etype == 0)', start)).split("if (etype == ").slice(1);
  assert.deepEqual(blocks.filter(block => /\banimate\b/.test(block)).map(block => parseInt(block, 10)), [7, 9]);
  for (const page of docs("optical-flares.md")) assert.match(page, /\*\*Animate\*\*[^\n]*\*\*Sparkle\*\*[^\n]*\*\*Hoop\*\*/);
});

test("Particular seed docs state what the seed changes on the GPU path", () => {
  const source = read("plugins/trapcode-suite/particular.js");
  const seeded = source.split("\n").filter(line => /rand\(vec2\(\w+ \+ controlSeed/.test(line));
  assert.equal(seeded.length, 3, "velocity distribution, color random, and opacity random");
  for (const page of docs("trapcode-particular.md")) {
    const text = page.split("\n").find(line => line.startsWith("| **Random seed**"));
    assert.match(text, /\*\*Velocity distribution\*\*[^\n]*\*\*Color random\*\*[^\n]*\*\*Opacity random\*\*/);
  }
});

test("Material+ Blending docs state its dependency on Transparency", () => {
  for (const page of docs("material-plus.md")) {
    const rows = page.split("\n").filter(line => line.startsWith("| **Blending**"));
    assert.equal(rows.length, 3);
    for (const line of rows) assert.match(line, /\*\*Transparency\*\*/);
  }
});

test("Shader editor docs list redo and both Enter modifiers for applying the draft", () => {
  assert.match(read("plugins/shader-plus/code-aids.js"), /mod && \["z", "y"\]\.includes\(key\)\) \{ write\(key === "y" \|\| event\.shiftKey \? history\.redo\(\)/);
  assert.match(read("plugins/shader-plus/code-window.js"), /\(event\.ctrlKey \|\| event\.metaKey\) && \(event\.key\.toLowerCase\(\) === "s" \|\| event\.key === "Enter"\)/);
  for (const page of [read("site/src/content/docs/shaders/editor.md"), read("site/src/content/docs/ja/shaders/editor.md")]) {
    assert.match(page, /Ctrl (or|または) Cmd \+ Y/);
    assert.match(page, /Ctrl (or|または) Cmd \+ Shift \+ Z/);
    assert.match(page, /Ctrl (or|または) Cmd \+ Enter/);
  }
});
