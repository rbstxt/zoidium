"use strict";

// Finds numbered PNG files, also inside a ZIP archive, and joins them.

const { buildApng, readPng } = require("./apng.js");

const END = 0x06054b50, ENTRY = 0x02014b50;
const ZIP64 = 0xffffffff;

const baseName = path => String(path).replace(/^.*[\\/]/, "");
const isZip = file => /\.zip$/i.test(file?.name || "") || /^application\/(x-)?zip(-compressed)?$/.test(file?.type || "");

function numberOf(name) {
  const match = /^(|.*\D)(\d{1,9})\.png$/i.exec(String(name || ""));
  return match ? { prefix: match[1], number: Number(match[2]) } : null;
}

// Groups files such as frame_0001.png, frame_0002.png. Half of the numbers
// must exist, so dates and other loose numbers do not look like a sequence.
function findSequences(items) {
  const groups = new Map();
  for (const item of items) {
    const found = numberOf(baseName(item.name));
    if (!found) continue;
    const key = String(item.name).slice(0, -baseName(item.name).length) + "\n" + found.prefix.toLowerCase();
    if (!groups.has(key)) groups.set(key, { prefix: found.prefix, items: [] });
    groups.get(key).items.push({ item, number: found.number });
  }
  const result = [];
  for (const { prefix, items: members } of groups.values()) {
    members.sort((a, b) => a.number - b.number);
    const first = members[0].number, last = members[members.length - 1].number, span = last - first + 1;
    if (members.length < 2 || new Set(members.map(entry => entry.number)).size !== members.length) continue;
    if (members.length * 2 < span) continue;
    result.push({ prefix, members, missing: span - members.length, length: span });
  }
  return result;
}

function sequenceName(sequence, archive) {
  const name = archive ? baseName(archive).replace(/\.zip$/i, "") : sequence.prefix.replace(/[\s._-]+$/, "");
  return (name || "Image sequence") + ".apng";
}

// Lists the PNG files of an archive. Their bytes are read later, one by one.
async function readArchive(file) {
  const tail = new DataView(await file.slice(Math.max(0, file.size - 65557)).arrayBuffer());
  let at = tail.byteLength - 22;
  while (at >= 0 && tail.getUint32(at, true) !== END) at--;
  if (at < 0) return [];
  const size = tail.getUint32(at + 12, true), offset = tail.getUint32(at + 16, true);
  if (size === ZIP64 || offset === ZIP64) throw new Error(file.name + " is larger than 4 GB. Extract it and import the images.");
  const directory = new DataView(await file.slice(offset, offset + size).arrayBuffer());
  const items = [], decoder = new TextDecoder();
  for (let position = 0; position + 46 <= directory.byteLength && directory.getUint32(position, true) === ENTRY;) {
    const method = directory.getUint16(position + 10, true), stored = directory.getUint32(position + 20, true);
    const nameLength = directory.getUint16(position + 28, true), start = directory.getUint32(position + 42, true);
    const name = decoder.decode(new Uint8Array(directory.buffer, position + 46, nameLength));
    position += 46 + nameLength + directory.getUint16(position + 30, true) + directory.getUint16(position + 32, true);
    if (!/\.png$/i.test(name) || /^__MACOSX\/|(^|\/)\._/.test(name) || method !== 0 && method !== 8) continue;
    items.push({ name, async blob() {
      const header = new DataView(await file.slice(start, start + 30).arrayBuffer());
      const from = start + 30 + header.getUint16(26, true) + header.getUint16(28, true);
      const data = file.slice(from, from + stored);
      return method ? new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob() : data;
    } });
  }
  return items;
}

const fileItem = file => ({ name: file.name, file, blob: async () => file });

async function itemFile(item) {
  return item.file || new File([await item.blob()], baseName(item.name), { type: "image/png" });
}

// `reencode(bytes)` draws an image on a canvas and returns PNG bytes. It is
// only used when the images store their pixels in different ways.
async function joinImages(sequence, { rate, name, reencode, onProgress = () => {}, signal }) {
  const { members } = sequence;
  const read = async (item, convert) => {
    const bytes = new Uint8Array(await (await item.blob()).arrayBuffer());
    const image = readPng(bytes);
    if (!image) throw new Error("\"" + baseName(item.name) + "\" is not a complete PNG image.");
    return convert ? readPng(await reencode(bytes)) : image;
  };
  const same = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
  for (const convert of [false, true]) {
    const frames = [];
    let head = null, width = 0, height = 0, equal = true;
    for (let index = 0; index < members.length; index++) {
      signal?.throwIfAborted();
      const { item, number } = members[index];
      const image = await read(item, convert);
      if (!index) ({ head, width, height } = image);
      if (image.width !== width || image.height !== height) {
        throw new Error("All images of a sequence need the same size. \"" + baseName(members[0].item.name) + "\" is " + width + "×" + height +
          " and \"" + baseName(item.name) + "\" is " + image.width + "×" + image.height + ".");
      }
      equal = same(head, image.head);
      if (!equal) break;
      // A Blob keeps the data outside the script memory, and independent of
      // the files that were chosen.
      frames.push({ data: [new Blob(image.data)], length: image.length, crc: image.crc,
        hold: index + 1 < members.length ? members[index + 1].number - number : 1 });
      onProgress(index + 1, members.length);
    }
    if (equal) return new File(buildApng({ width, height, head, frames, rate }), name, { type: "image/apng" });
  }
  throw new Error("The images could not be converted to one format.");
}

module.exports = { baseName, isZip, findSequences, sequenceName, readArchive, fileItem, itemFile, joinImages };
