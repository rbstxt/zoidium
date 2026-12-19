"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const zlib = require("node:zlib");
const { crc32, readPng, buildApng, indexApng, framePng } = require("../plugins/gif-support/apng.js");
const { createFrameCache } = require("../plugins/gif-support/frame-cache.js");
const { pickHeldFrame, loadSequence } = require("../plugins/gif-support/sequence-record.js");
const { findSequences, sequenceName, readArchive, fileItem, joinImages } = require("../plugins/gif-support/sequence-files.js");

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function chunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), data.length + 8);
  return out;
}
const color = value => [value, 255 - value, value >> 1, value * 7 & 255];
function png(value, { width = 5, height = 3, pieces = 1, extra = [], type = 6 } = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = type;
  const row = Buffer.from([0, ...Array.from({ length: width }, (_, x) => color(value + x).slice(0, type === 6 ? 4 : 3)).flat()]);
  const data = zlib.deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  const size = Math.ceil(data.length / pieces);
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), ...extra,
    ...Array.from({ length: pieces }, (_, i) => chunk("IDAT", data.subarray(i * size, (i + 1) * size))), chunk("IEND")]);
}
// Reads every chunk and checks its checksum, as a strict decoder does.
function chunks(buffer) {
  assert.deepEqual(buffer.subarray(0, 8), SIGNATURE);
  const list = [];
  for (let at = 8; at < buffer.length;) {
    const size = buffer.readUInt32BE(at), type = buffer.toString("latin1", at + 4, at + 8);
    assert.equal(buffer.readUInt32BE(at + 8 + size), zlib.crc32(buffer.subarray(at + 4, at + 8 + size)), type + " checksum");
    list.push({ type, data: buffer.subarray(at + 8, at + 8 + size) });
    at += size + 12;
  }
  assert.equal(list.at(-1).type, "IEND");
  return list;
}
const pixels = buffer => zlib.inflateSync(Buffer.concat(chunks(buffer).filter(c => c.type === "IDAT").map(c => c.data)));
const bytesOf = async blob => Buffer.from(await blob.arrayBuffer());
const file = (name, bytes) => new File([bytes], name, { type: "image/png" });
const sequenceOf = files => findSequences(files.map(fileItem))[0];
const noReencode = () => assert.fail("these images need no conversion");

test("checksums match zlib", () => {
  for (const text of ["", "IDAT", "a longer text ".repeat(20)]) assert.equal(crc32(Buffer.from(text)), zlib.crc32(text));
});

test("joined images come back as the same pixels with valid checksums", async () => {
  const sources = [10, 60, 110, 200].map((value, i) => png(value, { pieces: i + 1 }));
  const joined = await joinImages(sequenceOf(sources.map((bytes, i) => file("shot_" + (i + 1) + ".png", bytes))),
    { rate: 30, name: "shot.apng", reencode: noReencode });
  assert.deepEqual([joined.name, joined.type], ["shot.apng", "image/apng"]);
  const list = chunks(await bytesOf(joined));
  assert.deepEqual(list.map(c => c.type), ["IHDR", "acTL", "fcTL", "IDAT", "fcTL", "fdAT", "fcTL", "fdAT", "fcTL", "fdAT", "IEND"]);
  const numbers = list.filter(c => /fcTL|fdAT/.test(c.type)).map(c => c.data.readUInt32BE(0));
  assert.deepEqual(numbers, [0, 1, 2, 3, 4, 5, 6], "one counter for fcTL and fdAT");
  const index = await indexApng(joined);
  assert.deepEqual([index.width, index.height, index.plays, index.frames.length], [5, 3, 1, 4]);
  for (let i = 0; i < sources.length; i++) {
    assert.deepEqual(pixels(await bytesOf(framePng(joined, index, i))), pixels(sources[i]), "frame " + i);
  }
});

test("chunks that change decoding stay, and text is left out", async () => {
  const gamma = chunk("gAMA", Buffer.from([0, 0, 0xb1, 0x8f]));
  const images = [1, 2].map(value => png(value, { extra: [gamma, chunk("tEXt", Buffer.from("Comment\0" + value))] }));
  const joined = await joinImages(sequenceOf(images.map((bytes, i) => file(i + ".png", bytes))),
    { rate: 24, name: "a.apng", reencode: noReencode });
  assert.deepEqual(chunks(await bytesOf(joined)).slice(0, 3).map(c => c.type), ["IHDR", "gAMA", "acTL"]);
  const single = chunks(await bytesOf(framePng(joined, await indexApng(joined), 1)));
  assert.deepEqual(single.map(c => c.type), ["IHDR", "gAMA", "IDAT", "IEND"]);
});

test("a missing number holds the image before it, also for a very long gap", async () => {
  const join = (numbers, rate) => joinImages(sequenceOf(numbers.map(n => file("f" + n + ".png", png(n & 127)))), { rate, name: "f.apng", reencode: noReencode });
  let index = await indexApng(await join([1, 2, 5, 6], 10));
  assert.deepEqual(index.frames.map(frame => frame.seconds), [0.1, 0.3, 0.1, 0.1]);
  const members = [{ item: fileItem(file("a", png(1))), number: 0 }, { item: fileItem(file("b", png(2))), number: 3000 }];
  index = await indexApng(await joinImages({ members }, { rate: 23.976, name: "f.apng", reencode: noReencode }));
  assert.ok(index.frames.length > 2, "the picture repeats when its delay does not fit");
  assert.ok(Math.abs(index.frames.reduce((sum, frame) => sum + frame.seconds, 0) - 3001 / 23.976) < 1e-6);
});

test("images that store pixels differently are converted once, and other sizes are refused", async () => {
  const mixed = sequenceOf([file("a1.png", png(1)), file("a2.png", png(2, { type: 2 })), file("a3.png", png(3))]);
  let converted = 0;
  const joined = await joinImages(mixed, { rate: 30, name: "a.apng", reencode: async () => png(100 + converted++) });
  assert.equal(converted, 3, "every image uses the same format");
  assert.equal((await indexApng(joined)).frames.length, 3);
  const sizes = sequenceOf([file("a1.png", png(1)), file("a2.png", png(2, { width: 6 }))]);
  await assert.rejects(joinImages(sizes, { rate: 30, name: "a.apng", reencode: noReencode }), /same size.*"a1\.png" is 5×3 and "a2\.png" is 6×3/);
  const cut = sequenceOf([file("a1.png", png(1)), file("a2.png", png(2).subarray(0, 60))]);
  await assert.rejects(joinImages(cut, { rate: 30, name: "a.apng", reencode: noReencode }), /"a2\.png" is not a complete PNG/);
});

test("cancel stops joining", async () => {
  const controller = new AbortController();
  const sequence = sequenceOf([1, 2, 3].map(n => file("a" + n + ".png", png(n))));
  const progress = [];
  await assert.rejects(joinImages(sequence, { rate: 30, name: "a.apng", reencode: noReencode, signal: controller.signal,
    onProgress(done) { progress.push(done); if (done === 2) controller.abort(); } }), { name: "AbortError" });
  assert.deepEqual(progress, [1, 2]);
});

test("only numbered PNG files in order look like a sequence", () => {
  const find = (...names) => findSequences(names.map(name => ({ name }))).map(s => [s.prefix, s.members.map(m => m.number), s.missing]);
  assert.deepEqual(find("f_10.png", "f_9.png", "F_11.PNG", "logo.png", "f_12.jpg"), [["f_", [9, 10, 11], 0]]);
  assert.deepEqual(find("a001.png", "a002.png", "b1.png", "b2.png").map(s => s[0]), ["a", "b"]);
  assert.deepEqual(find("2.png", "1.png"), [["", [1, 2], 0]]);
  assert.deepEqual(find("v2_01.png", "v2_02.png", "v3_01.png"), [["v2_", [1, 2], 0]], "only the last number counts");
  assert.deepEqual(find("img1.png"), []);
  assert.deepEqual(find("Shot 15.20.31.png", "Shot 15.20.58.png"), [], "loose numbers");
  assert.deepEqual(find("a1.png", "a01.png"), [], "the same number twice");
  assert.deepEqual(find("one/f1.png", "two/f2.png"), [], "different folders");
  assert.deepEqual([sequenceName({ prefix: "frame_" }), sequenceName({ prefix: "" }), sequenceName({ prefix: "x" }, "my intro.zip")],
    ["frame.apng", "Image sequence.apng", "my intro.apng"]);
});

test("the exported archive and a compressed archive give their images back", async () => {
  const context = vm.createContext({ TextEncoder, Blob, globalThis: null });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../plugins/core/asset-registry-zip.js"), "utf8"), context);
  const images = [1, 2].map(value => png(value));
  const stored = await context.ZoidiumAssetRegistryParts.zip.create([
    ...images.map((bytes, i) => ({ path: "frame_000" + (i + 1) + ".png", blob: new Blob([bytes]) })),
    { path: "notes.txt", blob: new Blob(["no image"]) }]);
  const items = await readArchive(new File([stored], "frames.zip"));
  assert.deepEqual(items.map(item => item.name), ["frame_0001.png", "frame_0002.png"]);
  for (let i = 0; i < 2; i++) assert.deepEqual(await bytesOf(await items[i].blob()), images[i]);

  const name = Buffer.from("dir/a1.png"), packed = zlib.deflateRawSync(images[0]);
  const local = Buffer.alloc(30), entry = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(4, 28);
  entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(34 + name.length + packed.length, 16);
  const archive = new File([local, name, Buffer.alloc(4), packed, entry, name, end, "comment"], "a.zip");
  const [compressed] = await readArchive(archive);
  assert.equal(compressed.name, "dir/a1.png");
  assert.deepEqual(await bytesOf(await compressed.blob()), images[0]);
  assert.deepEqual(await readArchive(new File(["not an archive"], "b.zip")), []);
});

test("every project frame shows the image with the same number", () => {
  for (const rate of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60, 120]) {
    const cumulative = [];
    for (let i = 0, total = 0; i < 2000; i++) cumulative.push(total += 1 / rate);
    const total = cumulative.at(-1);
    for (let i = 0; i < 2000; i++) assert.equal(pickHeldFrame(cumulative, total, 1, i / rate), i, rate + " fps, frame " + i);
    assert.equal(pickHeldFrame(cumulative, total, 1, total + 5), 1999, "the last image stays");
    assert.equal(pickHeldFrame(cumulative, total, 1, -1), 0);
    assert.equal(pickHeldFrame(cumulative, total, 0, total + 3 / rate), 3, "an endless file repeats");
    assert.equal(pickHeldFrame(cumulative, total, 2, total + 3 / rate), 3, "the second of two plays");
    assert.equal(pickHeldFrame(cumulative, total, 2, total * 2 + 1), 1999);
  }
});

function cacheHarness(limitFrames, count = 100) {
  const ready = [], decoded = [];
  const canvas = index => ({ width: 10, height: 10, index });
  const cache = createFrameCache({ limit: limitFrames * 400, onReady: (_source, index) => ready.push(index) });
  const source = cache.createSource({ count, first: canvas(0), async decode(index) { decoded.push(index); return canvas(index); } });
  return { cache, source, ready, decoded };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test("the cache keeps its limit, but never drops a frame of the current render", async () => {
  const { cache, source } = cacheHarness(4);
  for (let i = 10; i < 20; i++) assert.equal((await source.ensure(i)).index, i);
  assert.equal(cache.size, 10, "one render may need more frames than the limit");
  assert.ok(source.has(10));
  cache.endRender();
  assert.deepEqual([cache.size, cache.bytes], [4, 1600]);
  assert.deepEqual([15, 16, 17, 18, 19].map(source.has), [false, true, true, true, true]);
  source.show(16);
  await source.ensure(30);
  assert.deepEqual([16, 17].map(source.has), [true, false], "the oldest unused frame leaves");
});

test("a late frame shows the last ready one and reports its arrival once", async () => {
  const { source, ready, decoded } = cacheHarness(8);
  assert.equal(source.show(50).index, 0);
  assert.equal(source.show(50).index, 0);
  await settle();
  assert.deepEqual(ready, [50]);
  assert.equal(source.show(50).index, 50);
  assert.equal(source.show(51).index, 50);
  await settle();
  assert.deepEqual(decoded, [50, 51, 52, 53, 54, 55], "playback decodes the next frames");
  assert.deepEqual(ready, [50, 51], "a prefetched frame redraws nothing");
});

test("fast scrubbing forgets old requests but keeps the required ones", async () => {
  const { source, decoded } = cacheHarness(50);
  const required = source.ensure(99);
  for (let i = 90; i > 10; i -= 2) source.show(i);
  assert.equal((await required).index, 99);
  await settle();
  await settle();
  assert.ok(decoded.length < 30, "decoded " + decoded.length);
  assert.ok(decoded.includes(12), "the newest request is decoded");
});

test("a frame that cannot be decoded fails for an export and is not retried by the preview", async () => {
  let calls = 0;
  const cache = createFrameCache();
  const source = cache.createSource({ count: 2, first: { width: 1, height: 1 }, async decode() { calls++; throw new Error("bad data"); } });
  await assert.rejects(source.ensure(1), /bad data/);
  source.show(1); source.show(1);
  await settle();
  assert.equal(calls, 1);
});

test("an APNG with partial frames stays a still image", async () => {
  const still = png(9);
  const control = Buffer.alloc(26);
  control.writeUInt32BE(4, 4); control.writeUInt32BE(3, 8); control.writeUInt16BE(1, 20); control.writeUInt16BE(10, 22);
  const at = 8 + 25;
  const partial = Buffer.concat([still.subarray(0, at), chunk("acTL", Buffer.from([0, 0, 0, 1, 0, 0, 0, 0])), chunk("fcTL", control), still.subarray(at)]);
  assert.equal(await indexApng(new Blob([partial])), null);
  assert.equal(await indexApng(new Blob([still])), null, "a still PNG");
  const scope = { createImageBitmap: async () => ({ width: 5, height: 3 }) };
  const canvas = { getContext: () => ({ drawImage() {} }) };
  const record = await loadSequence(scope, new Blob([partial]), createFrameCache(), () => canvas);
  assert.deepEqual([record.frames.length, record.lazy], [1, undefined]);
});

test("building rejects nothing that readPng accepts, and readPng refuses other files", () => {
  assert.equal(readPng(Buffer.from("GIF89a")), null);
  assert.equal(readPng(png(1).subarray(0, -12)), null, "no end mark");
  const image = readPng(png(1));
  const parts = buildApng({ ...image, frames: [{ data: image.data, length: image.length, crc: image.crc, hold: 1 }], rate: 30 });
  assert.equal(chunks(Buffer.concat(parts)).filter(c => c.type === "fcTL").length, 1);
});

// --- Runtime ----------------------------------------------------------------

async function runtime(count = 8) {
  const { loadGifSupport, makeFakeHost, makeAssetRecord } = require("./gif-support-fixture.js");
  const files = Array.from({ length: count }, (_, i) => file("f" + i + ".png", png(i * 3 + 1)));
  const asset = makeAssetRecord("f.apng", "blob:f");
  asset.file = await joinImages(sequenceOf(files), { rate: 30, name: "f.apng", reencode: noReencode });
  const decoded = [], arrived = [];
  const { GifSupport, sandbox } = loadGifSupport({ Blob, DataView, TextDecoder, URL, AbortController, setImmediate,
    ZoidiumFramePacing: { invalidate: (_viewport, reason) => arrived.push(reason) },
    async createImageBitmap(blob) { const value = pixels(await bytesOf(blob))[1]; decoded.push((value - 1) / 3); return { width: 5, height: 3, value }; } });
  const { PZ } = makeFakeHost();
  PZ.layer.prototype.prepare = async function () { return "prepared"; };
  PZ.compositor.prototype.renderSequence = function () { this.draw(); return "rendered"; };
  const canvas = () => { const result = { width: 0, height: 0, getContext: () => ({ createImageData() {}, putImageData() {}, clearRect() {},
    drawImage(source) { result.value = source.value; } }) }; return result; };
  const disposers = [], window = {}, native = { prepare: PZ.layer.prototype.prepare };
  await GifSupport.activate({ PZ, window, document: { createElement: canvas }, lifecycle: { onDispose: fn => disposers.push(fn) } });
  const wrapper = new PZ.asset.image(asset);
  wrapper.decodeBrowser();
  await asset.data.loading;
  const texture = Object.assign(wrapper.getTexture(), { wrapS: 1001, wrapT: 1001, minFilter: 1008 });
  const layer = new PZ.layer();
  Object.assign(layer, { image: wrapper, tryGetParentOfType: () => ({ properties: { time: { get: frame => frame / 30 } } }) });
  return { PZ, layer, texture, decoded, arrived, disposers, window, sandbox, native, shown: () => (texture.image.value - 1) / 3 };
}

test("the preview shows the last image while a frame decodes, then draws again", async () => {
  const { layer, shown, arrived, decoded, texture } = await runtime();
  assert.deepEqual(decoded, [0], "opening decodes one frame");
  layer.update(5);
  assert.equal(shown(), 0);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(arrived, ["image-sequence"]);
  layer.update(5);
  assert.equal(shown(), 5);
  assert.equal(texture.minFilter, 1006, "three.js keeps the size of the frame");
  layer.update(100);
  await new Promise(resolve => setTimeout(resolve, 20));
  layer.update(100);
  assert.equal(shown(), 7, "the last image stays");
});

test("an export waits for its frame and reports only missing images that are drawn", async () => {
  const { PZ, layer, texture, shown } = await runtime();
  const compositor = new PZ.compositor();
  const exporter = { exportPolicy: {}, compositor };
  assert.equal(await layer.prepare(3, exporter), "prepared");
  compositor.draw = () => { layer.update(3); texture.onUpdate?.(); };
  assert.equal(compositor.renderSequence(3), "rendered");
  assert.equal(shown(), 3);
  assert.equal(compositor.zoidiumMissingInputs, null);

  compositor.draw = () => { layer.update(6); };
  compositor.renderSequence(3);
  assert.equal(compositor.zoidiumMissingInputs, null, "a hidden layer does not hold up the export");

  compositor.draw = () => { layer.update(1); texture.onUpdate?.(); };
  compositor.renderSequence(3);
  assert.ok(compositor.zoidiumMissingInputs, "a shutter sample needs another frame");
  await compositor.zoidiumMissingInputs;
  compositor.renderSequence(3);
  assert.deepEqual([compositor.zoidiumMissingInputs, shown()], [null, 1]);
});

test("a nested layer keeps its own clock", async () => {
  const { PZ, layer, shown } = await runtime();
  const outer = new PZ.layer();
  Object.assign(outer, { objects: [layer], tryGetParentOfType: () => ({ properties: { time: { get: () => 0.1 } } }) });
  await layer.prepare(6);
  layer.update(6);
  outer.update(0);
  assert.equal(shown(), 6);
});

test("turning the plugin off restores the host and the import entry", async () => {
  const { PZ, window, disposers, native } = await runtime();
  const plain = [file("logo.png", png(1)), file("a1.png", png(2))];
  assert.equal(typeof window.ZoidiumImageSequences.prepare, "function");
  const same = await window.ZoidiumImageSequences.prepare(plain);
  assert.equal(same.length, 2);
  for (const dispose of disposers) await dispose();
  assert.equal(window.ZoidiumImageSequences, undefined);
  assert.equal(PZ.layer.prototype.prepare, native.prepare);
});

test("a dropped folder gives the files in it", async () => {
  const { droppedFiles } = require("../plugins/core/media-drop.js");
  const inside = ["a1.png", "a2.png", ".DS_Store"].map(name => ({ isFile: true, name, file: resolve => resolve({ name }) }));
  const batches = [inside.slice(0, 1), [...inside.slice(1), { isFile: false, isDirectory: true, name: "deeper" }], []];
  const folder = { isDirectory: true, name: "shots", createReader: () => ({ readEntries: resolve => resolve(batches.shift()) }) };
  const loose = { isFile: true, name: "b.mp4" };
  const item = entry => ({ kind: "file", webkitGetAsEntry: () => entry });
  const read = droppedFiles({ files: [{ name: "shots" }, { name: "b.mp4" }], items: [item(folder), item(loose)] });
  assert.deepEqual((await read()).map(entry => entry.name), ["b.mp4", "a1.png", "a2.png"]);
  const files = [{ name: "b.mp4" }];
  assert.deepEqual(droppedFiles({ files, items: [item(loose)] }), files);
});

test("the preview warms frame one only when frame zero is shown", async () => {
  const { layer, decoded, shown } = await runtime();
  assert.deepEqual(decoded, [0]);
  layer.update(0);
  layer.update(0);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(decoded, [0, 1]);
  layer.update(1);
  assert.equal(shown(), 1);
});
