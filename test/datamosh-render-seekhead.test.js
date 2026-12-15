"use strict";

// The true-mosh renderer rebuilds the Segment's SeekHead after it drops
// keyframes and the stale Cues. Every SeekPosition must still point at the
// element it names in the rebuilt file, counting the SeekHead's own bytes
// when it sits in front of the elements it indexes (where muxers put it).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadRenderer() {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "openzoid-legacy", "datamosh-render.js"),
    "utf8",
  );
  const sandbox = { PZ: {} };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: "datamosh-render.js" });
  return sandbox.PZ.datamoshRender;
}

function concat(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const part of parts) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

function vint(value) {
  let len = 1;
  while (len < 8 && value >= Math.pow(2, 7 * len) - 1) len += 1;
  const out = new Uint8Array(len);
  let v = value;
  for (let i = len - 1; i >= 0; i -= 1) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (len - 1);
  return out;
}

function el(id, payload) {
  return concat([id, vint(payload.length), payload]);
}

function uint(value, len) {
  const out = new Uint8Array(len);
  let v = value;
  for (let i = len - 1; i >= 0; i -= 1) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  return out;
}

const ID = {
  ebml: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
  segment: new Uint8Array([0x18, 0x53, 0x80, 0x67]),
  seekHead: new Uint8Array([0x11, 0x4d, 0x9b, 0x74]),
  seek: new Uint8Array([0x4d, 0xbb]),
  seekId: new Uint8Array([0x53, 0xab]),
  seekPos: new Uint8Array([0x53, 0xac]),
  info: new Uint8Array([0x15, 0x49, 0xa9, 0x66]),
  scale: new Uint8Array([0x2a, 0xd7, 0xb1]),
  tracks: new Uint8Array([0x16, 0x54, 0xae, 0x6b]),
  entry: new Uint8Array([0xae]),
  trackNum: new Uint8Array([0xd7]),
  codec: new Uint8Array([0x86]),
  cluster: new Uint8Array([0x1f, 0x43, 0xb6, 0x75]),
  timecode: new Uint8Array([0xe7]),
  simpleBlock: new Uint8Array([0xa3]),
  cues: new Uint8Array([0x1c, 0x53, 0xbb, 0x6b]),
};

function simpleBlock(rel, keyframe) {
  const header = new Uint8Array([0x81, (rel >> 8) & 0xff, rel & 0xff, keyframe ? 0x80 : 0x00]);
  const payload = new Uint8Array([keyframe ? 0x9c : 0x85, 0x01, 0x2a, 0x10, 0x20]);
  return el(ID.simpleBlock, concat([header, payload]));
}

function cluster(base, rels) {
  const kids = [el(ID.timecode, uint(base, 2))];
  for (const [rel, key] of rels) kids.push(simpleBlock(rel, key));
  return el(ID.cluster, concat(kids));
}

function seekEntry(targetId, pos) {
  return el(ID.seek, concat([el(ID.seekId, targetId), el(ID.seekPos, uint(pos, 4))]));
}

// Segment: SeekHead (Info, Tracks, second Cluster, Cues), Info, Tracks,
// two Clusters, Cues. Positions are relative to the Segment payload.
function webmWithSeekHead() {
  const info = el(ID.info, el(ID.scale, uint(1000000, 4)));
  const tracks = el(ID.tracks, el(ID.entry, concat([
    el(ID.trackNum, new Uint8Array([0x01])),
    el(ID.codec, Uint8Array.from("V_VP8", (c) => c.charCodeAt(0))),
  ])));
  const c1 = cluster(0, [[0, true], [33, false], [66, false]]);
  const c2 = cluster(1000, [[0, true], [33, false]]);
  const cues = el(ID.cues, new Uint8Array([0xbb, 0x80]));
  const seekHeadFor = (positions) => el(ID.seekHead, concat([
    seekEntry(ID.info, positions.info),
    seekEntry(ID.tracks, positions.tracks),
    seekEntry(ID.cluster, positions.c2),
    seekEntry(ID.cues, positions.cues),
  ]));
  const shLength = seekHeadFor({ info: 0, tracks: 0, c2: 0, cues: 0 }).length;
  const positions = {
    info: shLength,
    tracks: shLength + info.length,
    c2: shLength + info.length + tracks.length + c1.length,
    cues: shLength + info.length + tracks.length + c1.length + c2.length,
  };
  return concat([
    el(ID.ebml, new Uint8Array(0)),
    el(ID.segment, concat([seekHeadFor(positions), info, tracks, c1, c2, cues])),
  ]);
}

function readVint(bytes, pos) {
  let len = 1;
  let mask = 0x80;
  while (!(bytes[pos] & mask)) {
    mask >>= 1;
    len += 1;
  }
  let value = bytes[pos] & (mask - 1);
  for (let i = 1; i < len; i += 1) value = value * 256 + bytes[pos + i];
  return { value, len };
}

function readId(bytes, pos) {
  let len = 1;
  let mask = 0x80;
  while (!(bytes[pos] & mask)) {
    mask >>= 1;
    len += 1;
  }
  return Array.from(bytes.subarray(pos, pos + len));
}

function children(bytes, start, end) {
  const out = [];
  let pos = start;
  while (pos < end) {
    const id = readId(bytes, pos);
    const size = readVint(bytes, pos + id.length);
    const dataStart = pos + id.length + size.len;
    out.push({ id, start: pos, dataStart, dataEnd: dataStart + size.value });
    pos = dataStart + size.value;
  }
  return out;
}

function sameId(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function seekTargets(bytes) {
  const top = children(bytes, 0, bytes.length);
  const segment = top.find((e) => sameId(e.id, Array.from(ID.segment)));
  const kids = children(bytes, segment.dataStart, segment.dataEnd);
  const seekHead = kids.find((e) => sameId(e.id, Array.from(ID.seekHead)));
  assert.ok(seekHead, "the rebuilt file keeps a SeekHead");
  return children(bytes, seekHead.dataStart, seekHead.dataEnd).map((seek) => {
    const fields = children(bytes, seek.dataStart, seek.dataEnd);
    const idField = fields.find((f) => sameId(f.id, Array.from(ID.seekId)));
    const posField = fields.find((f) => sameId(f.id, Array.from(ID.seekPos)));
    let pos = 0;
    for (let i = posField.dataStart; i < posField.dataEnd; i += 1) pos = pos * 256 + bytes[i];
    const wanted = Array.from(bytes.subarray(idField.dataStart, idField.dataEnd));
    return { wanted, found: readId(bytes, segment.dataStart + pos) };
  });
}

test("the source file's SeekHead points at its own elements", () => {
  const targets = seekTargets(webmWithSeekHead());
  assert.equal(targets.length, 4);
  for (const t of targets) assert.deepEqual(t.found, t.wanted);
});

test("after a mosh every SeekHead entry still points at the element it names", () => {
  const render = loadRenderer();
  const out = render.mosh(webmWithSeekHead(), {});
  assert.equal(out.stats.dropped, 1);
  const targets = seekTargets(out.bytes);
  assert.equal(targets.length, 3, "the stale Cues entry is dropped with the Cues");
  for (const t of targets) assert.deepEqual(t.found, t.wanted);
});
