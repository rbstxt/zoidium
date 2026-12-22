// OpenZoid Trapcode Suite — Particular System per-frame methods.
/*
 * particular-system.js
 *
 * The System methods that run every frame: CPU/GPU path selection,
 * the simTable cache, frame simulation, and update/prepare. They
 * extend PZ.object3d.particular.system, defined in particular.js.
 */

var PZ = PZ || {};

(function () {
    var T = PZ.trapcode;
    var SIM = T.particularSim.SIM;
    var SimTable = T.particularSim.SimTable;
    var simulateSystem = T.particularSim.simulateSystem;
    var simVector = T.particularSim.simVector;
    var audioReactorLevel = T.particularSim.audioReactorLevel;
    var audioReactorsOn = T.particularSim.audioReactorsOn;
    var stopsSignature = T.stopsSignature;
    var fillGradient = T.fillGradient;
    var fillCurve = T.fillCurve;

    function appendValue(val) {
        if (val === null || val === undefined) return "";
        if (typeof val !== "object") return String(val);
        if (Array.isArray(val)) {
            var s = "[";
            for (var i = 0; i < val.length; i++) s += (i ? "," : "") + appendValue(val[i]);
            return s + "]";
        }
        if (val.position !== undefined && val.color !== undefined) return val.position + ":" + val.color;
        return JSON.stringify(val);
    }

    function appendProperty(prop) {
        if (!prop || typeof prop !== "object") return String(prop);
        if (Object.prototype.hasOwnProperty.call(prop, "toJSON")) return JSON.stringify(prop.toJSON());
        if (Array.isArray(prop.objects)) {
            var g = prop.expression ? "GE:" + appendValue(prop.expression.text || prop.expression) + "(" : "G(";
            for (var o = 0; o < prop.objects.length; o++) g += (o ? "," : "") + appendProperty(prop.objects[o]);
            return g + ")";
        }
        if (Array.isArray(prop.keyframes)) {
            var k = (prop.animated ? "A" : "S") + (prop.expression ? "E:" + appendValue(prop.expression.text || prop.expression) : "") + "(";
            for (var i = 0; i < prop.keyframes.length; i++) {
                var kf = prop.keyframes[i];
                k += (i ? ";" : "") + kf.frame + ":" + appendValue(kf.value) + ":" + kf.tween;
                if (kf.controlPoints) k += ":" + appendValue(kf.controlPoints);
                if (kf.continuousTangent === false) k += ":0";
            }
            return k + ")";
        }
        if (Array.isArray(prop.keys)) return "K(" + appendValue(prop.keys) + ")";
        return "value" in prop ? appendValue(prop.value) : JSON.stringify(prop);
    }

    function propertiesSignature(properties) {
        var out = "";
        var groups = Object.keys(properties);
        for (var g = 0; g < groups.length; g++) {
            var gKey = groups[g], group = properties[gKey];
            if (!group || typeof group !== "object" || typeof group.get === "function") {
                out += gKey + "=" + appendProperty(group) + ";";
                continue;
            }
            out += gKey + "{";
            var keys = Object.keys(group);
            for (var i = 0; i < keys.length; i++) out += keys[i] + "=" + appendProperty(group[keys[i]]) + ";";
            out += "}";
        }
        if (properties.zoidiumClockOffset) out += "co=" + properties.zoidiumClockOffset;
        return out;
    }
    // Guarded property reads for parameters added after earlier saves:
    // objects deserialized from old projects lack these controls, so every
    // new read falls back to the definition default instead of throwing.
    function tnum(obj, key, fb) {
        try {
            if (!obj || !obj[key]) return fb;
            var v = obj[key].get(PZ.trapcode.currentTime);
            return typeof v === "number" && isFinite(v) ? v : fb;
        } catch (err) {
            return fb;
        }
    }

    PZ.object3d.particular.system.prototype.needsCPU = function (spinActive) {
        var p = this.properties;
        var e = p.emitter;
        if (spinActive === undefined ? T.particularSpin.active(this, PZ.trapcode.currentTime, this.sceneRate()) : spinActive) return true;
        if (e.emitFromParent && e.emitFromParent.get(PZ.trapcode.currentTime) === 1) return true;
        var particular = this.parentParticular;
        if (particular && particular.systems && particular.systems.indexOf) {
            var myIndex = particular.systems.indexOf(this);
            for (var sib = 0; sib < particular.systems.length; sib++) {
                var child = particular.systems[sib];
                if (child === this) continue;
                var ce = child.properties && child.properties.emitter;
                if (!ce || !ce.emitFromParent || ce.emitFromParent.get(PZ.trapcode.currentTime) !== 1) continue;
                var wants = child.parentSystemIndex !== undefined ? child.parentSystemIndex : 0;
                if (wants === myIndex) return true;
            }
        }
        if (e.position.animated || e.direction.animated || e.velocity.animated || e.velocityDistribution?.animated) return true;
        // Air density scales resistance. Its integrated path also handles
        // density zero, without changing the legacy density-one GPU path.
        // Animated resistance stays integrated at zero: the GPU path has no
        // damping history, so switching paths there would jump particles.
        if ((tnum(p.environment, "airDensity", 1) !== 1 || p.environment.airDensity?.animated) &&
            (tnum(p.physics, "drag", 0) > 0 || p.physics.drag?.animated)) return true;
        if (p.physics.enabled.get(PZ.trapcode.currentTime) === 1) return true;
        if (p.physics.bounceEnabled.get(PZ.trapcode.currentTime) === 1) return true;
        if (p.physics.meanderEnabled.get(PZ.trapcode.currentTime) === 1) return true;
        if (p.physics.flockingEnabled.get(PZ.trapcode.currentTime) === 1) return true;
        if (p.physics.fluidEnabled.get(PZ.trapcode.currentTime) === 1) return true;
        if (p.environment.turbulenceEnabled.get(PZ.trapcode.currentTime) === 1) return true;
        if (p.displace.disperse.get(PZ.trapcode.currentTime) !== 0) return true;
        if (p.displace.twist.get(PZ.trapcode.currentTime) !== 0) return true;
        if (p.displace.spinAmplitude.get(PZ.trapcode.currentTime) !== 0) return true;
        // Per-particle mass/drag variance has no closed GPU form.
        try {
            if (p.physics.massRandom && p.physics.massRandom.get(PZ.trapcode.currentTime) !== 0) return true;
            if (p.physics.sizeAffectsMass && p.physics.sizeAffectsMass.get(PZ.trapcode.currentTime) !== 0) return true;
            if (p.physics.airResistanceRandom && p.physics.airResistanceRandom.get(PZ.trapcode.currentTime) !== 0) return true;
            if (p.physics.sizeAffectsAirResistance && p.physics.sizeAffectsAirResistance.get(PZ.trapcode.currentTime) !== 0) return true;
        } catch (_mv) { /* absent on old saves: stays on GPU */ }
        if (p.spherical.strength.get(PZ.trapcode.currentTime) !== 0) return true;
        if (p.kaleidospace.mirrorX.get(PZ.trapcode.currentTime) === 1 || p.kaleidospace.mirrorY.get(PZ.trapcode.currentTime) === 1 || p.kaleidospace.mirrorZ.get(PZ.trapcode.currentTime) === 1) return true;
        return false;
    };
    PZ.object3d.particular.system.prototype.secondaryCountMultiplier = function () {
        // System 2+ (any non-primary system) runs at 2x density: its final
        // particle count is doubled, so its effective particles/sec doubles.
        // Primary System (index 0) is unaffected.
        try {
            var particular = T.findParent(this, PZ.object3d.particular);
            if (!particular || !particular.systems || !particular.systems.indexOf) return 1;
            return particular.systems.indexOf(this) > 0 ? 2 : 1;
        } catch (err) {
            // Defensive default: an unreadable parent chain counts as the primary system.
            return 1;
        }
    };
    // Cached row table for this system at a nesting depth. Keyed by a
    // serialization of every input, so a stale table is never reused.
    PZ.object3d.particular.system.prototype.simTable = function (depth) {
        var fps = this.sceneRate();
        var parentSystem = depth < SIM.MAX_DEPTH ? this.parentSystem : null;
        var parentTable = parentSystem && parentSystem !== this ? parentSystem.simTable(depth + 1) : null;
        var signature = propertiesSignature(this.properties) + "|" + fps + "|" + depth + "|" + SIM.STEP + "|" + this.secondaryCountMultiplier() + "|" +
            (T.particularSpin.enabled(this) ? 1 : 0) + "|" +
            (parentTable ? parentTable.signature : "");
        this._simTables = this._simTables || {};
        var cached = this._simTables[depth];
        if (cached && cached.signature === signature) return cached;
        var table = new SimTable(this, fps, parentTable, signature);
        this._simTables[depth] = table;
        return table;
    };
    // Pure function of (properties, seed, project frame e).
    PZ.object3d.particular.system.prototype.simulateFrame = function (e) {
        var seconds = (e + T.clockOffset(this)) / this.sceneRate();
        if (!isFinite(seconds) || seconds < 0) seconds = 0;
        return simulateSystem(this, Math.min(seconds, SIM.MAX_TIME));
    };
    PZ.object3d.particular.system.prototype.writeCPU = function (state) {
        var live = state.count || 0;
        var needed = Math.max(live, 1);
        var geometry = this.threeObj.geometry;
        var needsAlloc = this._mode !== "cpu" || !geometry || !geometry.attributes ||
            !geometry.attributes.life || !geometry.attributes.spinOffset ||
            needed > (this._cpuCapacity || 0);
        if (needsAlloc) {
            if (geometry) geometry.dispose();
            var capacity = this._mode === "cpu" && this._cpuCapacity > 0
                ? Math.max(needed, Math.ceil(this._cpuCapacity * 1.5))
                : needed;
            var lifeInit = new Float32Array(capacity);
            lifeInit.fill(-1);
            var geo = new THREE.BufferGeometry();
            geo.addAttribute("position", new THREE.BufferAttribute(new Float32Array(capacity * 3), 3));
            geo.addAttribute("life", new THREE.BufferAttribute(lifeInit, 1));
            geo.addAttribute("pid", new THREE.BufferAttribute(new Float32Array(capacity), 1));
            geo.addAttribute("velocity", new THREE.BufferAttribute(new Float32Array(capacity * 3), 3));
            geo.addAttribute("spinOffset", new THREE.BufferAttribute(new Float32Array(capacity * 3), 3));
            this.threeObj.geometry = geo;
            geometry = geo;
            this._mode = "cpu";
            this._cpuCapacity = capacity;
            this._prevCpuCount = 0;
            this._spinDirty = false;
        }
        var attrs = geometry.attributes;
        var prev = this._prevCpuCount || 0;
        if (live > 0) {
            attrs.position.array.set(state.positions, 0);
            attrs.velocity.array.set(state.velocities, 0);
            attrs.life.array.set(state.phases, 0);
            attrs.pid.array.set(state.pids, 0);
            if (state.spinOffsets) {
                attrs.spinOffset.array.set(state.spinOffsets, 0);
                this._spinDirty = true;
                attrs.spinOffset.needsUpdate = true;
            } else if (this._spinDirty) {
                attrs.spinOffset.array.fill(0, 0, Math.max(live, prev) * 3);
                this._spinDirty = false;
                attrs.spinOffset.needsUpdate = true;
            }
        }
        if (prev > live) {
            attrs.life.array.fill(-1, live, prev);
            attrs.position.array.fill(0, live * 3, prev * 3);
            attrs.velocity.array.fill(0, live * 3, prev * 3);
            attrs.pid.array.fill(0, live, prev);
            if (this._spinDirty || state.spinOffsets) {
                attrs.spinOffset.array.fill(0, live * 3, prev * 3);
                attrs.spinOffset.needsUpdate = true;
                if (live === 0) this._spinDirty = false;
            }
        }
        if (geometry.setDrawRange) geometry.setDrawRange(0, live);
        this._prevCpuCount = live;
        this._cpuCount = needed;
        this._count = needed;
        attrs.position.needsUpdate = true;
        attrs.life.needsUpdate = true;
        attrs.pid.needsUpdate = true;
        attrs.velocity.needsUpdate = true;
    };
    // Emitter world velocity by central difference of the sampled position (GPU uniform).
    PZ.object3d.particular.system.prototype.emitterMotionAt = function (seconds) {
        var fps = this.sceneRate(), offset = T.clockOffset(this);
        var h = SIM.STEP;
        var E = this.properties.emitter;
        var a = Math.max(seconds - h, 0);
        var b = seconds + h;
        var pa = simVector(E.position, a * fps - offset, [0, 0, 0]);
        var pb = simVector(E.position, b * fps - offset, [0, 0, 0]);
        var span = b - a;
        return [(pb[0] - pa[0]) / span, (pb[1] - pa[1]) / span, (pb[2] - pa[2]) / span];
    };

    PZ.object3d.particular.system.prototype.update = function (e) {
        PZ.trapcode.setTime(e);
        if (!this.material) this.rebuildMaterial();
        var fps = this.sceneRate();
        var spinActive = T.particularSpin.active(this, e, fps);
        var useCPU = this.needsCPU(spinActive);
        var p = this.properties;
        var emitter = p.emitter;
        var burst = emitter.burstCount.get(PZ.trapcode.currentTime);

        var cpuState = null;
        if (useCPU) {
            cpuState = this.simulateFrame(e);
            this.writeCPU(cpuState);
        } else {
            this.updateGeometry();
        }
        this.updatePalettes();
        this.updateLayerMaps();
        this.updateAudio();
        var u = this.material.uniforms;
        var seconds = (e + T.clockOffset(this)) / fps;
        u.time.value = seconds;
        var perSec = emitter.particlesPerSec.get(PZ.trapcode.currentTime);
        u.rate.value = burst > 0 && perSec <= 0 ? this._count : Math.max(perSec, 1);
        u.lifetime.value = Math.max(p.particle.life.get(PZ.trapcode.currentTime), 0.0001);
        u.lifeRandom.value = p.particle.lifeRandom.get(PZ.trapcode.currentTime) / 100;
        var vectors = this.emitterVectors();
        u.ipos.value.set(vectors.position[0], vectors.position[1], vectors.position[2]);
        u.ivel.value.set(vectors.velocity[0], vectors.velocity[1], vectors.velocity[2]);
        u.speed.value = vectors.speed;
        u.emitterSize.value = vectors.emitterSize;
        u.emitterShape.value = vectors.emitterShape;
        u.behavior.value = vectors.behavior;
        u.burstInterval.value = Math.max(vectors.burstInterval, 0.0001);
        u.vspread.value = vectors.spread;
        u.controlSeed.value = tnum(emitter, "randomSeed", 100000);
        u.velocityRandom.value = tnum(emitter, "velocityRandom", 20) / 100;
        u.velocityDistribution.value = T.clamp(tnum(emitter, "velocityDistribution", 0.5), 0, 1);
        u.drift.value.set(tnum(p.displace, "driftX", 0), tnum(p.displace, "driftY", 0), tnum(p.displace, "driftZ", 0));
        u.opacityRandom.value = T.clamp(tnum(p.particle, "opacityRandom", 0) / 100, 0, 1);
        u.colorRandom.value = T.clamp(tnum(p.particle, "colorRandom", 0) / 100, 0, 1);
        u.aspect.value = Math.max(tnum(p.particle, "aspect", 1), 0.01);
        u.turbulenceSize.value = tnum(p.displace, "turbulenceAffectSize", 0) / 100;
        u.turbulenceOpacity.value = tnum(p.displace, "turbulenceAffectOpacity", 0) / 100;
        u.turbulenceScale.value = Math.max(tnum(p.environment, "turbulenceScale", 10), 0.0001);
        var gravity = p.physics.gravity.get(PZ.trapcode.currentTime);
        // Guarded: absent on projects saved before the direction control.
        var gravityDir = [0, 1, 0];
        try {
            var gd = p.physics.gravityDirection ? p.physics.gravityDirection.get(PZ.trapcode.currentTime) : null;
            if (gd && isFinite(gd[0]) && isFinite(gd[1]) && isFinite(gd[2])) {
                var gdLen = Math.sqrt(gd[0] * gd[0] + gd[1] * gd[1] + gd[2] * gd[2]);
                if (gdLen > 0.0001) gravityDir = [gd[0] / gdLen, gd[1] / gdLen, gd[2] / gdLen];
            }
        } catch (_gd) { /* old saves keep gravity on +Y */ }
        u.accel.value.set(
            p.environment.windX.get(PZ.trapcode.currentTime) + gravityDir[0] * gravity,
            p.environment.windY.get(PZ.trapcode.currentTime) + gravityDir[1] * gravity,
            p.environment.windZ.get(PZ.trapcode.currentTime) + gravityDir[2] * gravity);
        u.size.value = p.particle.size.get(PZ.trapcode.currentTime);
        u.sizeRandom.value = p.particle.sizeRandom.get(PZ.trapcode.currentTime) / 100;
        u.opacity.value = p.particle.opacity.get(PZ.trapcode.currentTime) / 100;
        var tint = p.particle.color.get(PZ.trapcode.currentTime);
        u.colorTint.value.set(tint[0], tint[1], tint[2], 1);
        u.glow.value = p.particle.glow.get(PZ.trapcode.currentTime);
        // Streak controls (guarded: absent on projects saved before them).
        var pp = p.particle;
        var D2R = Math.PI / 180;
        var emitVelAmt = tnum(emitter, "velocityFromEmitterMotion", 0) / 100;
        u.emitterVelAmt.value = emitVelAmt;
        u.massDiv.value = Math.max(tnum(p.physics, "mass", 10), 0.01) / 10;
        u.orient.value = tnum(pp, "orientToMotion", 0) / 100;
        u.orientFade.value = Math.max(tnum(pp, "orientFadeIn", 20), 0);
        u.sceneFps.value = fps || 30;
        u.rotBase.value.set(
            tnum(pp, "rotateX", 0) * D2R,
            tnum(pp, "rotateY", 0) * D2R,
            tnum(pp, "rotateZ", 0) * D2R
        );
        u.spinRate.value.set(
            tnum(pp, "degreesPerSecX", 0) * D2R,
            tnum(pp, "degreesPerSecY", 0) * D2R,
            tnum(pp, "degreesPerSecZ", 0) * D2R
        );
        u.spinRnd.value = tnum(pp, "randomRotation", 0) / 100;
        u.spinRateRnd.value = tnum(pp, "randomSpeedRotate", 0) / 100;
        u.spinDist.value = tnum(pp, "randomSpeedDistribution", 0.5);
        u.rotAir.value = Math.max(tnum(p.physics, "rotationalAirResistance", 0), 0);
        u.stretch.value = tnum(pp, "stretch", 0) / 100;
        if (!useCPU && emitVelAmt !== 0) {
            var evel = this.emitterMotionAt(seconds);
            u.emitterVel.value.set(evel[0], evel[1], evel[2]);
        } else {
            u.emitterVel.value.set(0, 0, 0);
        }
        // The Transform group moves the finished particle cloud as one object.
        // The defaults give the identity matrix.
        var transform = p.transform;
        this.threeObj.position.set(tnum(transform, "offsetX", 0), tnum(transform, "offsetY", 0), tnum(transform, "offsetZ", 0));
        var transformScale = tnum(transform, "scale", 100) / 100;
        this.threeObj.scale.set(transformScale, transformScale, transformScale);
        this.threeObj.rotation.set(
            tnum(transform, "rotationX", 0) * Math.PI / 180,
            tnum(transform, "rotationY", 0) * Math.PI / 180,
            tnum(transform, "rotationZ", 0) * Math.PI / 180
        );
        // Per-particle lighting from the scene lights (Lighting group).
        // Compute the cloud box only while shading is on.
        var shadeBox = null;
        if (tnum(p.lighting, "enabled", 0) === 1) {
            if (cpuState) {
                shadeBox = T.shading.boxFromPositions(cpuState.positions, cpuState.count);
            } else {
                var shadeLife = Math.max(p.particle.life.get(PZ.trapcode.currentTime), 0.0001);
                var shadeR = Math.max(1, vectors.emitterSize +
                    Math.abs(vectors.speed) * shadeLife + Math.abs(vectors.spread) * 2);
                var shadeC = vectors.position;
                shadeBox = {
                    min: [shadeC[0] - shadeR, shadeC[1] - shadeR, shadeC[2] - shadeR],
                    max: [shadeC[0] + shadeR, shadeC[1] + shadeR, shadeC[2] + shadeR],
                    center: [shadeC[0], shadeC[1], shadeC[2]],
                };
            }
        }
        T.shading.update(this.material, p.lighting, this.threeObj, shadeBox);
        T.setParticleBlendMode(this.material, p.particle.blending.get(PZ.trapcode.currentTime));
        if (useCPU) this.material.defines.USE_CPU = 1;
        else delete this.material.defines.USE_CPU;
        if (useCPU && spinActive) this.material.defines.USE_PARTICULAR_SPIN = 1;
        else delete this.material.defines.USE_PARTICULAR_SPIN;
        // Only a define change needs a material refresh; uniforms were just
        // written and apply on the next draw. Form guards its defines the
        // same way (form-fields.js USE_PARTICLE_ROTATION).
        var program = T.programSignature(this.material);
        if (program !== this._programSignature || this._programMaterial !== this.material) {
            this._programSignature = program;
            this._programMaterial = this.material;
            this.material.needsUpdate = true;
        }
    };
    PZ.object3d.particular.system.prototype.updatePalettes = function () {
        var palette = this.palettes;
        if (!this.material || !palette) return;
        if (this.material.uniforms.colorOverLife.value !== palette.colorOverLife) {
            this.material.uniforms.colorOverLife.value = palette.colorOverLife;
            this.material.uniforms.sizeOverLife.value = palette.sizeOverLife;
            this.material.uniforms.opacityOverLife.value = palette.opacityOverLife;
        }
        var particle = this.properties.particle;
        var colorGradient = particle.colorGradient.get(PZ.trapcode.currentTime);
        var colorSig = stopsSignature(colorGradient);
        if (this._colorSignature !== colorSig) {
            this._colorSignature = colorSig;
            fillGradient(palette.colorOverLife, colorGradient);
        }
        var sizeCurve = particle.sizeOverLife.get(PZ.trapcode.currentTime);
        var sizeEnabled = particle.sizeOverLifeEnabled.get(PZ.trapcode.currentTime);
        var sizeSig = sizeEnabled + "|" + (sizeEnabled ? stopsSignature(sizeCurve) : "");
        if (this._sizeSignature !== sizeSig) {
            this._sizeSignature = sizeSig;
            fillCurve(palette.sizeOverLife, sizeCurve, sizeEnabled);
        }
        var opacityCurve = particle.opacityOverLife.get(PZ.trapcode.currentTime);
        var opacityEnabled = particle.opacityOverLifeEnabled.get(PZ.trapcode.currentTime);
        var opacitySig = opacityEnabled + "|" + (opacityEnabled ? stopsSignature(opacityCurve) : "");
        if (this._opacitySignature !== opacitySig) {
            this._opacitySignature = opacitySig;
            fillCurve(palette.opacityOverLife, opacityCurve, opacityEnabled);
        }
    };
    PZ.object3d.particular.system.prototype.prepare = async function (e) {
        if (this.texture) await this.texture.loading;
        await this.prepareAudio(e);
    };
    // Preview frame cache probe: the sprite texture has loaded and audio
    // reactors read decoded PCM rather than their neutral placeholder level.
    PZ.object3d.particular.system.prototype.zoidiumFrameReady = function (e) {
        var texture = this.texture;
        if (texture && !texture.zoidiumLoaded) {
            Promise.resolve(texture.loading).then(function () { texture.zoidiumLoaded = true; }, function () {});
            return false;
        }
        var audio = this.properties.audio;
        if (!audioReactorsOn(audio, e)) return true;
        var source = audio.audioLayer.get(e);
        return !source || T.audioAnalysis.has(source);
    };
    // Retain decoded records in the owner's cache, including sources that were
    // already decoded by another system. Shared cache eviction cannot silence
    // any system prepared for the same frame.
    PZ.object3d.particular.system.prototype.requestAudio = function (e) {
        var audio = this.properties.audio;
        if (!audioReactorsOn(audio, e)) return null;
        var source = audio.audioLayer.get(e);
        if (!source) return null;
        if (!this._audioAssets) this._audioAssets = new T.AssetCache();
        var project = T.findParent(this, PZ.project);
        return this._audioAssets.request("audio", source, function (value) {
            return T.audioAnalysis.load(project, value).catch(function (err) {
                console.warn("Trapcode Particular: the audio reactor source could not be decoded; reactors stay neutral.", err);
                return null;
            });
        });
    };
    // Audio reactors need decoded PCM before a final render; export awaits this.
    PZ.object3d.particular.system.prototype.prepareAudio = async function (e) {
        var entry = this.requestAudio(e);
        if (entry) await entry.promise;
    };

    PZ.object3d.particular.system.prototype.defaultName = "System";
    PZ.object3d.particular.system.simulation = { SIM: SIM, audioLevel: audioReactorLevel, simulate: simulateSystem };
})();
