// OpenZoid Trapcode Suite — Form base lattice and asset sampling.
/*
 * form-grid.js
 *
 * The Form base lattice: grid counts, base signatures, asset
 * requests, lattice samplers (box, sphere, cylinder, circle,
 * plane), model/mask sampling, and the shared sampling math
 * (noise, layer-map sampling, scratch buffers) exposed through
 * T.formSampling for form-fields.js. The methods extend
 * PZ.object3d.form.instance, defined in form.js.
 */

var PZ = PZ || {};

(function () {
    var T = PZ.trapcode;

    // Layer maps: [enabled property, layer property, role].
    var LAYER_MAPS = [
        ["colorAlphaEnabled", "colorAlphaLayer"],
        ["displacementEnabled", "displacementLayer"],
        ["sizeEnabled", "sizeLayer"],
        ["fractalStrengthEnabled", "fractalStrengthLayer"],
        ["disperseEnabled", "disperseLayer"],
        ["rotateEnabled", "rotateLayer"],
    ];

    // Scratch buffers reused by every frame (single-threaded render path).
    var MAP_RGBA = new Float64Array(4);
    var SPHERE_OUT = new Float64Array(3);
    // Shared Form 3D value noise (zoidium/shared/random.js). Pinned
    // bit-for-bit by test/migrate-shared-pins.test.js.
    function hash3(x, y, z, seed) {
        return ZoidiumPluginApis.random.formHash3(x, y, z, seed);
    }

    // The interpolation below retains the shared helper's arithmetic order.
    // Only its eight corner hashes are memoized. Every coordinate and seed
    // is checked as a double, so slot collisions and frame history are harmless.
    // The direct-mapped cache is bounded to 388 KiB for the whole suite.
    var noiseKeys = new Float64Array(4096 * 4);
    var noiseCorners = new Float64Array(4096 * 8);
    var noiseValid = new Uint8Array(4096);
    function lerp(a, b, t) { return a + (b - a) * t; }
    function smoothNoise(x, y, z, seed) {
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(seed)) {
            return ZoidiumPluginApis.random.formSmoothNoise(x, y, z, seed);
        }
        var xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
        var slot = (Math.imul(xi, 73856093) ^ Math.imul(yi, 19349663) ^
            Math.imul(zi, 83492791) ^ Math.imul(seed, 2654435761)) & 4095;
        var k = slot * 4, c = slot * 8;
        if (!noiseValid[slot] || noiseKeys[k] !== xi || noiseKeys[k + 1] !== yi || noiseKeys[k + 2] !== zi || noiseKeys[k + 3] !== seed) {
            noiseKeys[k] = xi; noiseKeys[k + 1] = yi; noiseKeys[k + 2] = zi; noiseKeys[k + 3] = seed;
            noiseCorners[c] = hash3(xi, yi, zi, seed);
            noiseCorners[c + 1] = hash3(xi + 1, yi, zi, seed);
            noiseCorners[c + 2] = hash3(xi, yi + 1, zi, seed);
            noiseCorners[c + 3] = hash3(xi + 1, yi + 1, zi, seed);
            noiseCorners[c + 4] = hash3(xi, yi, zi + 1, seed);
            noiseCorners[c + 5] = hash3(xi + 1, yi, zi + 1, seed);
            noiseCorners[c + 6] = hash3(xi, yi + 1, zi + 1, seed);
            noiseCorners[c + 7] = hash3(xi + 1, yi + 1, zi + 1, seed);
            noiseValid[slot] = 1;
        }
        var xf = x - xi, yf = y - yi, zf = z - zi;
        var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
        var x00 = lerp(noiseCorners[c], noiseCorners[c + 1], u);
        var x10 = lerp(noiseCorners[c + 2], noiseCorners[c + 3], u);
        var x01 = lerp(noiseCorners[c + 4], noiseCorners[c + 5], u);
        var x11 = lerp(noiseCorners[c + 6], noiseCorners[c + 7], u);
        return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w) * 2 - 1;
    }

    function fbm(x, y, z, params, time) {
        var complexity = Math.max(1, Math.round(params.complexity));
        var octaveMultiplier = params.octaveMultiplier;
        var octaveScale = params.octaveScale;
        var evolution = params.flowEvolution * time;
        var amp = 1;
        var freq = 1;
        var sum = 0;
        var norm = 0;
        var seed = params.seed || 0;
        for (var o = 0; o < complexity; o++) {
            var n = smoothNoise(
                x * freq + params.flowX * evolution,
                y * freq + params.flowY * evolution,
                z * freq + params.flowZ * evolution,
                seed + o * 17.3
            );
            if (params.sum === 1) n = Math.abs(n) * 2 - 1;
            else if (params.sum === 2) n = Math.sin(n * Math.PI);
            else if (params.sum === 3) n = Math.cos(n * Math.PI);
            sum += n * amp;
            norm += amp;
            amp *= octaveMultiplier;
            freq *= octaveScale;
        }
        var value = norm > 0 ? sum / norm : 0;
        value = value - params.addSubtract;
        // Gamma has no lower bound in the panel, and a value of 0 or below
        // would turn noise near zero into huge or infinite displacement.
        var gamma = params.gamma;
        if (gamma !== 1 && Number.isFinite(gamma)) {
            if (gamma < 0.01) gamma = 0.01;
            var sign = value < 0 ? -1 : 1;
            value = sign * Math.pow(Math.abs(value), gamma);
        }
        var range = params.max - params.min;
        if (range !== 0) value = value * range * 0.5 + (params.max + params.min) * 0.5;
        return value;
    }

    // Samples a decoded layer map at (u, v) into MAP_RGBA. Returns false when
    // the map has no data.
    function sampleMap(sample, u, v) {
        if (!sample || !sample.data) return false;
        var x = Math.floor(clamp01(u) * (sample.width - 1));
        var y = Math.floor((1 - clamp01(v)) * (sample.height - 1));
        var index = (y * sample.width + x) * 4;
        MAP_RGBA[0] = sample.data[index] / 255;
        MAP_RGBA[1] = sample.data[index + 1] / 255;
        MAP_RGBA[2] = sample.data[index + 2] / 255;
        MAP_RGBA[3] = sample.data[index + 3] / 255;
        return true;
    }

    function rand(seed) {
        return Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
    }

    function clamp01(v) {
        return v < 0 ? 0 : v > 1 ? 1 : v;
    }

    // Shared with form-fields.js, which loads after this file.
    T.formSampling = {
        rand: rand,
        clamp01: clamp01,
        hash3: hash3,
        smoothNoise: smoothNoise,
        fbm: fbm,
        sampleMap: sampleMap,
        MAP_RGBA: MAP_RGBA,
        SPHERE_OUT: SPHERE_OUT,
    };

    PZ.object3d.form.instance.prototype.gridCounts = function () {
        var base = this.properties.base;
        var t = PZ.trapcode.currentTime;
        var cx = Math.max(1, Math.round(base.particlesX.get(t)));
        var cy = Math.max(1, Math.round(base.particlesY.get(t)));
        var cz = Math.max(1, Math.round(base.particlesZ.get(t)));
        var total = cx * cy * cz;
        if (total > PZ.object3d.form.instance.maxPoints) {
            var factor = Math.cbrt(PZ.object3d.form.instance.maxPoints / total);
            cx = Math.max(1, Math.round(cx * factor));
            cy = Math.max(1, Math.round(cy * factor));
            cz = Math.max(1, Math.round(cz * factor));
            while (cx * cy * cz > PZ.object3d.form.instance.maxPoints) {
                if (cx >= cy && cx >= cz && cx > 1) cx--;
                else if (cy >= cz && cy > 1) cy--;
                else if (cz > 1) cz--;
                else break;
            }
        }
        return [cx, cy, cz];
    };
    // Everything that shapes the base lattice. Asset status is part of the
    // signature, so the lattice rebuilds once a model or mask settles.
    PZ.object3d.form.instance.prototype.baseSignature = function (counts) {
        var t = PZ.trapcode.currentTime;
        var base = this.properties.base;
        var modelValue = base.modelAsset.get(t);
        var maskValue = base.maskAsset.get(t);
        return [
            counts.join(","),
            base.baseFormType.get(t),
            base.baseFormSize.get(t).join(","),
            base.baseSizeMode.get(t),
            base.modelScale.get(t),
            modelValue, this._assets.status("model", modelValue),
            maskValue, this._assets.status("mask", maskValue),
        ].join("|");
    };
    // Asset requests for the current frame. Loads start here; the entries
    // are returned so prepare() can wait on them.
    PZ.object3d.form.instance.prototype.requestAssets = function () {
        var t = PZ.trapcode.currentTime;
        var base = this.properties.base;
        var maps = this.properties.layerMaps;
        var project = null;
        var self = this;
        function getProject() { return project || (project = T.findParent(self, PZ.project)); }
        var entries = [];
        var type = Number(base.baseFormType.get(t));
        if (type === 6) {
            var modelEntry = this._assets.request("model", base.modelAsset.get(t), function (value) {
                return T.loadGeometryPositions(getProject(), value);
            });
            if (modelEntry) entries.push(modelEntry);
        }
        if (type === 7) {
            var maskEntry = this._assets.request("mask", base.maskAsset.get(t), function (value) {
                return T.sampleImageAsset(getProject(), value, 256);
            });
            if (maskEntry) entries.push(maskEntry);
        }
        for (var i = 0; i < LAYER_MAPS.length; i++) {
            if (Number(maps[LAYER_MAPS[i][0]].get(t)) !== 1) continue;
            var layerEntry = this._assets.request("layer", maps[LAYER_MAPS[i][1]].get(t), function (value) {
                return T.sampleImageAsset(getProject(), value, 128);
            });
            if (layerEntry) entries.push(layerEntry);
        }
        var formAudio = this.properties.audio;
        if (formAudio && this.audioReactorsOn(t)) {
            var audioEntry = this._assets.request("audio", formAudio.audioLayer.get(t), function (value) {
                return T.audioAnalysis.load(getProject(), value);
            });
            if (audioEntry) entries.push(audioEntry);
        }
        return entries;
    };
    // Called when any asset settles: re-run the frame that was last shown.
    PZ.object3d.form.instance.prototype.assetSettled = function () {
        if (this._time !== undefined && this.material) this.update(this._time);
    };
    // True while at least one audio reactor is switched on.
    PZ.object3d.form.instance.prototype.audioReactorsOn = function (t) {
        var audio = this.properties.audio;
        if (!audio) return false;
        for (var i = 1; i <= 5; i++) {
            if (audio["reactor" + i] && Number(audio["reactor" + i].get(t)) === 1) return true;
        }
        return false;
    };
    PZ.object3d.form.instance.prototype.sceneRate = function () {
        var sequence = T.findParent(this, PZ.sequence);
        return sequence ? sequence.properties.rate.get(PZ.trapcode.currentTime) || 1 : 1;
    };
    // Deterministic audio level 0..1 for project frame e from the offline
    // analysis (T.audioAnalysis, decoded in prepare()). Neutral 0 while no
    // reactor is on, while no layer is picked, while the clip time falls
    // outside the media, or while the source is not decoded yet. A pure
    // function of the decoded samples and the media time: shuffled frame
    // order, scrub direction and repeated redraws all read the same level.
    PZ.object3d.form.instance.prototype.audioLevel = function (e) {
        var t = PZ.trapcode.currentTime;
        var audio = this.properties.audio;
        if (!audio || !this.audioReactorsOn(t)) return 0;
        var source = audio.audioLayer.get(t);
        if (!source) return 0;
        var media = T.audioClipTime(this, source, e, this.sceneRate());
        if (!(media >= 0)) return 0;
        var level = T.audioAnalysis.levelAt(source, media);
        if (level === null || !(level >= 0)) return 0;
        return Math.min(1, level);
    };
    // Rebuilds the particle attributes for a new grid size.
    PZ.object3d.form.instance.prototype.ensureGeometry = function (count) {
        if (!this.points) this.rebuildMaterial();
        var geometry = this.points.geometry;
        if (geometry.attributes.position && geometry.attributes.position.count === count) return;
        if (geometry.dispose) geometry.dispose();
        var fractions = new Float32Array(count);
        var pid = new Float32Array(count);
        for (var i = 0; i < count; i++) {
            fractions[i] = count > 1 ? i / (count - 1) : 0;
            pid[i] = i;
        }
        this.outPositions = new Float32Array(count * 3);
        this.sizeModArray = new Float32Array(count).fill(1);
        this.alphaModArray = new Float32Array(count).fill(1);
        this.colorArray = new Float32Array(count * 3).fill(1);
        geometry = new THREE.BufferGeometry();
        geometry.addAttribute("position", new THREE.BufferAttribute(this.outPositions, 3));
        geometry.addAttribute("fraction", new THREE.BufferAttribute(fractions, 1));
        geometry.addAttribute("pid", new THREE.BufferAttribute(pid, 1));
        geometry.addAttribute("aSizeM", new THREE.BufferAttribute(this.sizeModArray, 1));
        geometry.addAttribute("aAlphaM", new THREE.BufferAttribute(this.alphaModArray, 1));
        this.colorAttribute = new THREE.BufferAttribute(this.colorArray, 3);
        geometry.addAttribute("vcolor", this.colorAttribute);
        this.points.geometry = geometry;
        this._stringKey = null;
        this._deformKey = null;
        this._sizeModDirty = false;
        this._alphaModDirty = false;
        this._stringColorKey = null;
    };
    // Fills basePositions for the current grid and base type without per-point array allocations.
    PZ.object3d.form.instance.prototype.fillBase = function (counts) {
        var t = PZ.trapcode.currentTime;
        var base = this.properties.base;
        var nx = counts[0], ny = counts[1], nz = counts[2];
        var count = nx * ny * nz;
        var size = base.baseFormSize.get(t);
        var sx = size[0], sy = size[1], sz = size[2];
        var perAxis = base.baseSizeMode.get(t) === 0;
        var type = Number(base.baseFormType.get(t));
        if (!this.basePositions || this.basePositions.length !== count * 3) {
            this.basePositions = new Float32Array(count * 3);
        }
        this._deformKey = null;
        var positions = this.basePositions;
        if (type === 6 || type === 7) {
            var sampled = type === 6
                ? this.sampleModel(count, size, this._assets.ready("model", base.modelAsset.get(t)))
                : this.sampleMask(count, size, this._assets.ready("mask", base.maskAsset.get(t)));
            for (var m = 0; m < count; m++) {
                var sp = sampled[m];
                var m3 = m * 3;
                positions[m3] = sp ? sp[0] : 0;
                positions[m3 + 1] = sp ? sp[1] : 0;
                positions[m3 + 2] = sp ? sp[2] : 0;
            }
            return;
        }
        var totalX = nx - 1, totalY = ny - 1, totalZ = nz - 1;
        var idx = 0;
        var z, y, x;
        if (type === 1) {
            var rSphere = (sx + sy + sz) / 6;
            var stretch1 = perAxis && (sx !== sy || sy !== sz);
            var rx1 = stretch1 ? sx / 2 : rSphere, ry1 = stretch1 ? sy / 2 : rSphere, rz1 = stretch1 ? sz / 2 : rSphere;
            var golden = Math.PI * (1 + Math.sqrt(5));
            for (var i = 0; i < count; i++) {
                var phi = Math.acos(1 - (2 * (i + 0.5)) / count);
                var theta = golden * i;
                var sp1 = Math.sin(phi);
                positions[idx++] = sp1 * Math.cos(theta) * rx1;
                positions[idx++] = Math.cos(phi) * ry1;
                positions[idx++] = sp1 * Math.sin(theta) * rz1;
            }
        } else if (type === 2) {
            var rBase = (sx + sy + sz) / 6;
            var stretch2 = perAxis && (sx !== sy || sy !== sz);
            for (z = 0; z < nz; z++) {
                var w = nz > 1 ? z / totalZ : 0.5;
                var shell = 0.6 + 0.4 * w;
                var r2 = rBase * shell;
                var rx2 = stretch2 ? (sx / 2) * shell : r2;
                var ry2 = stretch2 ? (sy / 2) * shell : r2;
                var rz2 = stretch2 ? (sz / 2) * shell : r2;
                for (y = 0; y < ny; y++) {
                    var phi2 = (ny > 1 ? y / totalY : 0.5) * Math.PI;
                    var sp2 = Math.sin(phi2), cp2 = Math.cos(phi2);
                    for (x = 0; x < nx; x++) {
                        var th2 = (nx > 1 ? x / totalX : 0.5) * Math.PI * 2;
                        positions[idx++] = sp2 * Math.cos(th2) * rx2;
                        positions[idx++] = cp2 * ry2;
                        positions[idx++] = sp2 * Math.sin(th2) * rz2;
                    }
                }
            }
        } else if (type === 3) {
            var rCyl = (sx + sz) / 4;
            var rx3 = perAxis && sx !== sz ? sx / 2 : rCyl;
            var rz3 = perAxis && sx !== sz ? sz / 2 : rCyl;
            for (z = 0; z < nz; z++) {
                for (y = 0; y < ny; y++) {
                    var h3 = (ny > 1 ? y / totalY - 0.5 : 0) * sy;
                    for (x = 0; x < nx; x++) {
                        var a3 = (x / nx) * Math.PI * 2;
                        positions[idx++] = Math.cos(a3) * rx3;
                        positions[idx++] = h3;
                        positions[idx++] = Math.sin(a3) * rz3;
                    }
                }
            }
        } else if (type === 4) {
            var rCirc = (sx + sy) / 4;
            var stretch4 = perAxis && sx !== sy;
            for (z = 0; z < nz; z++) {
                var d4 = (nz > 1 ? z / totalZ - 0.5 : 0) * sz;
                for (y = 0; y < ny; y++) {
                    var a4 = (y / ny) * Math.PI * 2;
                    var ca4 = Math.cos(a4), sa4 = Math.sin(a4);
                    for (x = 0; x < nx; x++) {
                        var ring = nx > 1 ? x / totalX : 0;
                        var r4 = rCirc * ring;
                        positions[idx++] = ca4 * (stretch4 ? (sx / 2) * ring : r4);
                        positions[idx++] = sa4 * (stretch4 ? (sy / 2) * ring : r4);
                        positions[idx++] = d4;
                    }
                }
            }
        } else if (type === 5) {
            for (z = 0; z < nz; z++) {
                for (y = 0; y < ny; y++) {
                    var py5 = (totalY > 0 ? y / totalY - 0.5 : 0) * sy;
                    for (x = 0; x < nx; x++) {
                        positions[idx++] = (totalX > 0 ? x / totalX - 0.5 : 0) * sx;
                        positions[idx++] = py5;
                        positions[idx++] = 0;
                    }
                }
            }
        } else {
            for (z = 0; z < nz; z++) {
                var pz0 = (totalZ > 0 ? z / totalZ - 0.5 : 0) * sz;
                for (y = 0; y < ny; y++) {
                    var py0 = (totalY > 0 ? y / totalY - 0.5 : 0) * sy;
                    for (x = 0; x < nx; x++) {
                        positions[idx++] = (totalX > 0 ? x / totalX - 0.5 : 0) * sx;
                        positions[idx++] = py0;
                        positions[idx++] = pz0;
                    }
                }
            }
        }
    };
    PZ.object3d.form.instance.prototype.rebuildBase = function (counts, signature) {
        this.ensureGeometry(counts[0] * counts[1] * counts[2]);
        this.fillBase(counts);
        this._baseSig = signature;
    };
    PZ.object3d.form.instance.prototype.sampleModel = function (count, size, vertices) {
        var base = this.properties.base;
        var t = PZ.trapcode.currentTime;
        var points = [];
        if (!vertices || !vertices.length) {
            for (var f = 0; f < count; f++) {
                points.push([
                    (rand(f * 3) - 0.5) * size[0],
                    (rand(f * 3 + 1) - 0.5) * size[1],
                    (rand(f * 3 + 2) - 0.5) * size[2],
                ]);
            }
            return points;
        }
        var vertexCount = vertices.length / 3;
        var scale = (base.modelScale ? base.modelScale.get(t) : 100) / 100;
        for (var i = 0; i < count; i++) {
            var vi = (i * 7) % vertexCount;
            points.push([vertices[vi * 3] * scale, vertices[vi * 3 + 1] * scale, vertices[vi * 3 + 2] * scale]);
        }
        return points;
    };
    PZ.object3d.form.instance.prototype.sampleMask = function (count, size, sample) {
        var points = [];
        if (!sample) {
            for (var f = 0; f < count; f++) {
                points.push([(rand(f * 3) - 0.5) * size[0], (rand(f * 3 + 1) - 0.5) * size[1], 0]);
            }
            return points;
        }
        var attempts = 0;
        while (points.length < count && attempts < count * 20) {
            attempts++;
            var x = Math.floor(rand(points.length * 3 + attempts) * sample.width);
            var y = Math.floor(rand(points.length * 7 + attempts) * sample.height);
            var idx = (y * sample.width + x) * 4;
            if (sample.data[idx + 3] > 20) {
                var depth = sample.data[idx] / 255;
                points.push([
                    (x / sample.width - 0.5) * size[0],
                    (0.5 - y / sample.height) * size[1],
                    (depth - 0.5) * size[2],
                ]);
            }
        }
        return points;
    };
})();
