"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { nativeHost, cache, core } = require("./expressions-plus-harness");
const hint = require("../plugins/core/video-decode-hint.js");

const skip = !fs.existsSync(core) && "needs the CM3 resource cache";
const tick = () => new Promise(setImmediate);

// CM3's own Image entry in the list of layer types. A file whose name starts
// with "good" decodes, every other one fails.
function picker() {
  const { PZ, context } = nativeHost(), notices = [], live = new Map(), cleanups = [], created = [];
  class Image {
    set src(url) {
      const file = live.get(url);
      if (!file) return;
      [this.width, this.height] = /^good/.test(file.name) ? [40, 30] : [0, 0];
      setImmediate(() => (this.width ? this.onload?.() : this.onerror?.()));
    }
  }
  const URL = { createObjectURL(file) { const url = "blob:" + file.name; live.set(url, file); return url; }, revokeObjectURL: url => live.delete(url) };
  Object.assign(context, { Image, URL, window: { addEventListener() {} }, navigator: {}, document: {}, CSS: { supports: () => true } });
  vm.runInContext(fs.readFileSync(path.join(cache, "ui-1.0.72.js"), "utf8"), context);
  const native = PZ.ui.edit.importImage;
  const entry = () => PZ.ui.objectTypes.get(PZ.layer).find(item => item.name === "Image");
  hint.activate({ PZ, lifecycle: { onDispose: fn => cleanups.push(fn) }, window: { document: {}, Image, URL, setTimeout, clearTimeout,
    ZoidiumUI: { notify: detail => notices.push(detail) } } });
  let onPicked;
  const editor = {
    project: { assets: { async createFromFile(_type, file) { created.push(file.name); const url = URL.createObjectURL(file); return { key: "key:" + file.name, url }; } } },
    showFilePicker(done, accept) { assert.equal(accept, "image/*"); onPicked = done; },
  };
  return { PZ, native, entry, notices, created, live, editor,
    open() { const state = { result: "waiting" }; entry().data.call({ editor }).then(result => { state.result = result; }); return state; },
    async pick(...names) {
      const event = { currentTarget: { files: names.map(name => ({ name })) } };
      onPicked(event);
      await tick();
      event.currentTarget = null; // as after a real event
      for (let i = 0; i < 6; i += 1) await tick();
    },
    dispose: () => cleanups.forEach(fn => fn()) };
}

test("an unreadable image for an Image layer gives a warning and changes nothing", { skip }, async () => {
  const f = picker(), state = f.open();
  await f.pick("Photo.heic");
  assert.equal(f.notices.length, 1);
  assert.match(f.notices[0].message, /cannot decode "Photo\.heic"/);
  // The list adds a layer when this promise settles, even without any data.
  assert.equal(state.result, "waiting");
  assert.deepEqual([f.created, f.live.size], [[], 0]);
});

test("a readable image for an Image layer is imported as before", { skip }, async () => {
  const f = picker();
  const failed = f.open();
  await f.pick("broken.png");
  const state = f.open();
  await f.pick("good.png");
  assert.equal(failed.result, "waiting");
  assert.deepEqual(JSON.parse(JSON.stringify(state.result)), { effects: [], properties: { childProperties: { image: "key:good.png" }, resolution: [40, 30] } });
  assert.deepEqual([f.created, f.notices.length, f.live.size], [["good.png"], 1, 1]);
  await f.pick();
  f.dispose();
  assert.equal(f.entry().data, f.native);
  assert.equal(f.PZ.ui.edit.importImage, f.native);
});
