(function (global) {
  "use strict";

  const prototype = global.PZ?.ui?.timeline?.keyframes?.prototype;
  if (!prototype || prototype.__zoidiumKeyframeDragPatch) return;

  if (typeof prototype.initProxies === "function") {
    const original = prototype.initProxies;
    prototype.initProxies = function () {
      const seen = new Set();
      const selected = this.ctx.container.querySelectorAll(".kfobject.selected");
      for (const node of selected) {
        if (seen.has(node.pz_object)) node.classList.remove("selected");
        else seen.add(node.pz_object);
      }
      return original.apply(this, arguments);
    };
  }

  const { keyframeDragStart, keyframeDrag, keyframeDragUpdate, keyframeDragEnd } = prototype;
  if ([keyframeDragStart, keyframeDrag, keyframeDragUpdate, keyframeDragEnd]
      .every(fn => typeof fn === "function")) {
    // CM3 runs a final drag update on mouse-up, which snaps an unmoved click
    // onto a nearby playhead or marker. Skip updates until horizontal movement.
    const presses = new WeakMap();
    const pointerX = event => (event?.touches?.[0] ?? event)?.pageX;

    prototype.keyframeDragStart = function (event) {
      presses.delete(this);
      const result = keyframeDragStart.apply(this, arguments);
      if (result !== false) {
        const Clip = global.PZ?.clip;
        if (!this.frameOffset && Clip && this.kf?.parentElement?.pz_object instanceof Clip) {
          this.frameOffset = this.kf.parentElement.pz_object.start;
        }
        if (this.guideEl && this.ctx?.timeline && this.ctx.container) {
          this.guideEl.style.left = this.ctx.timeline.frameToPx(this.startFrame) - this.ctx.container.scrollLeft + "px";
        }
        const x = pointerX(event);
        if (Number.isFinite(x)) presses.set(this, x);
      }
      return result;
    };

    prototype.keyframeDrag = function (event) {
      const press = presses.get(this);
      if (press !== undefined) {
        const x = pointerX(event);
        if (Number.isFinite(x) && x !== press) presses.delete(this);
      }
      return keyframeDrag.apply(this, arguments);
    };

    prototype.keyframeDragUpdate = function () {
      if (!presses.has(this)) return keyframeDragUpdate.apply(this, arguments);
    };

    prototype.keyframeDragEnd = function (event) {
      presses.delete(this);
      if (event?.type?.startsWith("key") && event.key === "Escape") {
        this.guideEl?.parentElement?.removeChild(this.guideEl);
        if (this.moved) {
          const restores = this.clone ? [] : this.kfobjects.map(proxy => ({
            track: proxy.parentElement,
            key: proxy.pz_object,
            frame: proxy.pz_oldFrame,
          }));
          this.ctx.unloadProxies.call(this);
          if (!this.clone) {
            this.ctx.selectNewKeyframes = true;
            for (const item of restores) {
              item.key.frame = item.frame;
              if (item.track) this.ctx.addKeyframe(item.track, item.key);
            }
            this.ctx.selectNewKeyframes = false;
            for (const track of this.kftracks || []) delete track.pz_paramList;
          }
        }
        this.ctx.timeline.editor.history.finishOperation();
        return;
      }
      return keyframeDragEnd.apply(this, arguments);
    };
  }

  prototype.__zoidiumKeyframeDragPatch = true;
})(window);
