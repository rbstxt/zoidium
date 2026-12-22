(function installClipKeyframeShift(global) {
  "use strict";

  // Cutting a clip creates the second half and then moves its keyframes by the
  // cut position, in the same call. Effects and materials read their data only
  // after their script file has arrived, so CM3 moved nothing for them: their
  // animation started again after the cut, and each Redo moved it further away.
  // Move the keyframes in the data that those objects are about to read.

  // Some objects count time from the start of their clip: noise, particles, the
  // speed of a Time Remap. Such an object sets `zoidiumClipClock`. Its property
  // list then keeps `zoidiumClockOffset`: the frames cut from the start of the
  // clip since the object began to count. The clock shows the clip frame plus
  // this offset. A clip also keeps it, for time effects that read the frames
  // before a cut. The value is saved only when it is not 0.
  const OFFSET = "zoidiumClockOffset";
  // Set on the first half of a split clip: where the source ended before the
  // cut, on the same clock. Time effects can still read up to that frame.
  const END = "zoidiumClockEnd";
  // The place of a property when its clip was split. `wiggle()` makes its random
  // seed from the place, and the second half has another one.
  const SEED = "zoidiumExpressionSeed";
  const NATIVE_CLOCKS = new Set(["shake", "static"]);

  function setField(list, key, value) {
    // Hidden from Object.keys(), which lists the properties. An empty field stays,
    // so the plugin manager does not write the value of the opened file again.
    if (value || Object.hasOwn(list, key)) {
      Object.defineProperty(list, key, { configurable: true, writable: true, value: value || undefined });
    }
  }

  // A Video material waits for its Start offset, so only then its wait counts.
  // The argument is a property list or the data of one.
  const startsLater = list => Number(list?.startOffset?.value ?? list?.startOffset) > 0;
  const isVideoMaterial = object => object?.baseTypeString === "material" && object.type === "video";

  function hasClock(object) {
    return Boolean(object?.zoidiumClipClock ||
      object?.baseTypeString === "effect" && NATIVE_CLOCKS.has(object.type) ||
      isVideoMaterial(object) && startsLater(object.properties));
  }

  function moveClock(list, offset) {
    if (list) setField(list, OFFSET, (list[OFFSET] || 0) - offset);
  }

  // The data of an object that has not read it yet. An object without a clock
  // ignores the value. A property with an expression keeps its own value.
  function moveUnreadClocks(value, offset, seen = new Set()) {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (value.expression) {
      const next = (value[OFFSET] || 0) - offset;
      if (next) value[OFFSET] = next;
      else delete value[OFFSET];
    }
    if ((value.type ?? value.kind) !== undefined && value.properties && !Array.isArray(value.properties)) {
      const next = (value.properties[OFFSET] || 0) - offset;
      if (next) value.properties[OFFSET] = next;
      else delete value.properties[OFFSET];
    }
    for (const child of Object.values(value)) moveUnreadClocks(child, offset, seen);
  }

  function installClockData(PZ) {
    const prototype = PZ?.propertyList?.prototype;
    if (typeof prototype?.load !== "function" || prototype.load.__zoidiumClipClock) return;
    const { load, toJSON } = prototype;
    prototype.load = function loadWithClock(data) {
      const owner = this.parent;
      if (owner?.properties === this && (isVideoMaterial(owner) ? startsLater(data) : hasClock(owner))) {
        for (const key of [OFFSET, END]) {
          setField(this, key, Number.isFinite(data?.[key]) ? data[key] : 0);
        }
      }
      return load.apply(this, arguments);
    };
    prototype.load.__zoidiumClipClock = true;
    prototype.toJSON = function clockToJSON() {
      const result = toJSON.apply(this, arguments);
      for (const key of [OFFSET, END]) if (this[key]) result[key] = this[key];
      return result;
    };
    installExpressionClock(PZ);
    // A shader can read `zFrame` (Expressions+).
    if (PZ.effect?.shader) PZ.effect.shader.prototype.zoidiumClipClock = true;
    if (PZ.clip?.video) PZ.clip.video.prototype.zoidiumClipClock = true;
    installNativeClocks(PZ);
  }

  // An expression counts `frame` from the start of the clip. Expressions+ adds
  // the offset, so the result does not jump after a cut.
  function installExpressionClock(PZ) {
    const prototype = PZ.property?.dynamic?.prototype;
    if (typeof prototype?.load !== "function") return;
    const { load, toJSON } = prototype;
    prototype.load = function loadWithClock(data) {
      setField(this, OFFSET, data?.expression && Number.isFinite(data[OFFSET]) ? data[OFFSET] : 0);
      setField(this, SEED, data?.expression && typeof data[SEED] === "string" ? data[SEED] : "");
      return load.apply(this, arguments);
    };
    prototype.toJSON = function clockToJSON() {
      const result = toJSON.apply(this, arguments);
      for (const key of [OFFSET, SEED]) if (this.expression && this[key]) result[key] = this[key];
      return result;
    };
  }

  // CM3's own clocks: the noise of the Static effect, and the shake of the Shake
  // effect and of cameras. Without an offset these functions change nothing.
  function installNativeClocks(PZ) {
    const shake = PZ.shake?.prototype, camera = PZ.object3d?.camera?.prototype;
    const clock = object => object.properties[OFFSET] || 0;
    function shaking(update, speedKey) {
      return function updateWithShakeClock(frame) {
        const offset = clock(this);
        if (!offset || !this.shake) return update.apply(this, arguments);
        this.shake.zoidiumTime = (frame + offset) * (this.properties[speedKey].get(frame) / 30);
        try { return update.apply(this, arguments); } finally { delete this.shake.zoidiumTime; }
      };
    }
    if (shake) {
      const original = shake.shake;
      shake.shake = function shakeOnClock(time, ...args) {
        return original.call(this, this.zoidiumTime ?? time, ...args);
      };
    }
    if (shake && camera) {
      camera.zoidiumClipClock = true;
      camera.update = shaking(camera.update, "shakeSpeed");
    }
    const create = PZ.effect?.create;
    if (!create) return;
    PZ.effect.create = function createWithClock(type) {
      const effect = create.apply(this, arguments);
      if (!NATIVE_CLOCKS.has(type)) return effect;
      const { load } = effect;
      effect.load = async function loadWithClock() {
        // The script of the effect installs its own update during the load.
        await load.apply(this, arguments);
        const { update } = this;
        this.update = type === "shake" ? shaking(update, "speed") : function updateStatic(frame) {
          update.apply(this, arguments);
          if (this.pass && clock(this)) this.pass.uniforms.time.value = frame + clock(this);
        };
      };
      return effect;
    };
  }

  function eachKeyframe(value, change, seen = new Set()) {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value.keyframes)) {
      for (const key of value.keyframes) if (typeof key?.frame === "number") change(key);
    }
    for (const child of Object.values(value)) eachKeyframe(child, change, seen);
  }

  // Runs a native clip move that also moves keyframes. CM3 asks the clip for its
  // keyframes once for the offset and once for the scale, before it rebuilds the
  // schedule. A Text or preset shape layer lists the properties of its shape
  // under its own properties too, so CM3 moved those keyframes twice. Objects
  // that keep frame numbers outside dynamic properties have a
  // `zoidiumMoveFrames(offset, scale)` method.
  function moveKeyframesOnce(PZ, clip, offset, scale, move) {
    const { forEachItemOfType } = clip || {};
    if (typeof forEachItemOfType !== "function") return move();
    let moved = false;
    clip.forEachItemOfType = function forEachItemOnce(type, visit) {
      if (!moved) {
        moved = true;
        this.object?.traverse?.(node => {
          node.zoidiumMoveFrames?.(offset, scale);
          if (offset && hasClock(node)) moveClock(node.properties, offset);
        });
        if (offset && hasClock(this)) moveClock(this.properties, offset);
        const { dynamic } = PZ.property || {};
        if (offset && dynamic) {
          const expressions = new Set();
          forEachItemOfType.call(this, dynamic, item => { if (item.expression) expressions.add(item); });
          for (const item of expressions) moveClock(item, offset);
        }
      }
      const seen = new Set();
      forEachItemOfType.call(this, type, item => {
        if (seen.has(item)) return;
        seen.add(item);
        visit(item);
      });
    };
    try { return move(); } finally { delete clip.forEachItemOfType; }
  }

  function install(PZ) {
    installClockData(PZ);
    const prototype = PZ?.ui?.timeline?.tracks?.prototype;
    if (typeof prototype?.createClip !== "function" || typeof prototype.moveClip !== "function"
      || prototype.createClip.__zoidiumKeyframeShift) return false;
    const { createClip, moveClip } = prototype;
    // Data of the clips created in the current call. Nothing has read it yet.
    let unread = new Map();

    prototype.createClip = function createClipWithOwnData(params) {
      let { data } = params;
      if (data instanceof PZ.clip) {
        // The original clip must keep its own keyframes.
        const { link } = data;
        data = JSON.parse(JSON.stringify(data));
        data.link = link;
      }
      const result = createClip.call(this, data === params.data ? params : { ...params, data });
      const sequence = this.timeline.sequence;
      const clip = (params.type === 0 ? sequence.videoTracks : sequence.audioTracks)[params.newTrackIdx]?.clips[params.newIdx];
      if (clip && data?.object) {
        if (!unread.size) Promise.resolve().then(() => { unread = new Map(); });
        unread.set(clip, data.object);
      }
      return result;
    };
    prototype.createClip.__zoidiumKeyframeShift = true;

    prototype.moveClip = function moveClipWithUnreadData(params) {
      // The native function changes the sign of these for the inverse command.
      const { offset, scale } = params, sequence = this.timeline.sequence;
      const tracks = params.type === 0 ? sequence.videoTracks : sequence.audioTracks;
      if (!offset && !scale) return moveClip.apply(this, arguments);
      const clip = tracks[params.oldTrackIdx]?.clips[params.oldIdx];
      const result = moveKeyframesOnce(PZ, clip, offset || 0, scale || 1, () => moveClip.apply(this, arguments));
      const data = [unread.get(clip)];
      // An object in a Repeater or a Text+ object reads a copy of the clip data,
      // and effects/materials can still hold unread settings while loading.
      const settings = PZ.zoidium?.unreadSettings;
      if (settings) clip?.object?.traverse?.(node => {
        const own = settings(node);
        if (typeof own?.toJSON !== "function") data.push(own);
      });
      eachKeyframe(data, key => { key.frame = (key.frame + (offset || 0)) * (scale || 1); });
      if (offset) moveUnreadClocks(data, offset);
      return result;
    };

    const { splitClips } = prototype;
    if (typeof splitClips === "function") {
      prototype.splitClips = function splitClipsWithSourceEnd(elements) {
        // Native splitClips allows offset === 0, which leaves a zero-length
        // clip and a duplicate. Filter out boundary clips individually.
        const frame = this.timeline?.editor?.playback?.currentFrame;
        if (Number.isFinite(frame)) {
          elements = Array.from(elements).filter(element => {
            const clip = element?.pz_object;
            return clip && frame > clip.start && frame < clip.start + clip.length;
          });
          if (!elements.length) return;
        }
        const ends = Array.from(elements, element => {
          const clip = element.pz_object;
          const end = (clip.properties?.[OFFSET] || 0) + clip.length;
          return { clip, length: clip.length, end };
        });
        // The second half is a copy of the clip, so the copy carries the seeds.
        const seeded = new Set();
        for (const { clip } of ends) {
          if (PZ.property?.dynamic) clip.forEachItemOfType(PZ.property.dynamic, property => {
            if (!property[SEED] && /wiggle/i.test(property.expression?.source || "")) seeded.add(property);
          });
        }
        for (const property of seeded) setField(property, SEED, property.getAddress().join("."));
        let result;
        try { result = splitClips.call(this, elements); }
        finally { for (const property of seeded) setField(property, SEED); }
        for (const { clip, length, end } of ends) {
          if (clip.length < length && hasClock(clip) && !clip.properties[END]) setSourceEnd.call(this, { clip: clip.getAddress(), end });
        }
        return result;
      };
    }
    function setSourceEnd(params) {
      const { properties } = this.timeline.sequence.addressLookup(params.clip, 1);
      const previous = properties[END];
      setField(properties, END, params.end);
      this.timeline.editor.history.pushCommand(setSourceEnd.bind(this), { clip: params.clip, end: previous });
    }

    // Stretching a clip over the start of the next one trims that clip. CM3
    // passes the trimmed length as a positive offset there, which moves the
    // keyframes and the media time the wrong way. Its own start trim and cut use
    // a negative one. The dragged clips name a destination track, these do not.
    const { moveClipProxies } = prototype;
    if (typeof moveClipProxies === "function") {
      prototype.moveClipProxies = function moveProxiesWithTrimOffset() {
        if (Object.hasOwn(this, "moveClip")) return moveClipProxies.apply(this, arguments);
        this.moveClip = function moveTrimmedClip(params) {
          if (params.newTrackIdx === undefined && params.offset > 0) params.offset = -params.offset;
          return Object.getPrototypeOf(this).moveClip.call(this, params);
        };
        try { return moveClipProxies.apply(this, arguments); }
        finally { delete this.moveClip; }
      };
    }
    return true;
  }

  if (typeof module === "object" && module.exports) module.exports = { eachKeyframe, install, setField };
  else install(global.PZ);
})(typeof window !== "undefined" ? window : globalThis);
