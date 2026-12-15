// OpenZoid Trapcode Suite — sketches in the designer block tiles.
/*
 * designer-tiles.js
 *
 * Each block tile of a designer window holds a small sketch of what the block
 * does, drawn from its own values on a 2D canvas. A block that changes nothing
 * yet shows an example in the muted color. A sketch is an illustration, not a render of the object:
 * it uses no WebGL context and draws again only when a value or a theme color
 * changed. Loaded after trapcode-color.js and before designer.js.
 */

var PZ = PZ || {};

(function () {
    var T = PZ.trapcode;
    var TILE_W = 128, TILE_H = 80;
    var MAP_KEYS = ["colorAlphaEnabled", "displacementEnabled", "sizeEnabled", "fractalStrengthEnabled", "disperseEnabled", "rotateEnabled"];
    var REACTOR_KEYS = [1, 2, 3, 4, 5].reduce(function (keys, i) { return keys.concat("reactor" + i, "reactor" + i + "Enabled"); }, []);

    function num(value, fallback) {
        value = Number(value);
        return Number.isFinite(value) ? value : fallback || 0;
    }

    // Eases a value into -limit..limit; `half` is where it reaches half of it.
    function soft(value, half, limit) {
        value = num(value);
        return limit * value / (Math.abs(value) + half);
    }

    function anyOn(v, keys) {
        return keys.some(function (key) { return num(v[key]) !== 0; });
    }

    function dot(ctx, x, y, radius) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0, radius), 0, Math.PI * 2);
        ctx.fill();
    }

    function path(ctx, points, close) {
        ctx.beginPath();
        points.forEach(function (p, i) { ctx[i ? "lineTo" : "moveTo"](p[0], p[1]); });
        if (close) ctx.closePath();
    }

    // A flat grid of dots around the center. `move` returns [x, y, radius].
    function dotGrid(ctx, move) {
        for (var y = -2; y <= 2; y++) for (var x = -4; x <= 4; x++) {
            var p = move(x * 11, y * 11, (y + 2) * 9 + x + 5);
            if (p) dot(ctx, p[0], p[1], p[2] === undefined ? 1.6 : p[2]);
        }
    }

    function cssColor(rgb, alpha) {
        return "rgba(" + [0, 1, 2].map(function (i) {
            return Math.round(T.clamp(num(rgb && rgb[i], 1), 0, 1) * 255);
        }).join(",") + "," + T.clamp(alpha, 0, 1) + ")";
    }

    // Dots of a base shape in -1..1, seen from slightly above.
    function shape(ctx, kind, size, columns, rows, layers) {
        var largest = Math.max(size[0], size[1], size[2]) || 1, total = columns * rows * layers;
        for (var i = 0; i < total; i++) {
            var u = columns > 1 ? (i % columns) / (columns - 1) : 0.5;
            var v = rows > 1 ? (Math.floor(i / columns) % rows) / (rows - 1) : 0.5;
            var w = layers > 1 ? Math.floor(i / columns / rows) / (layers - 1) : 0.5;
            var angle = u * Math.PI * 2, phi = v * Math.PI, p;
            if (kind === "sphere") p = [Math.sin(phi) * Math.cos(angle), Math.cos(phi), Math.sin(phi) * Math.sin(angle)];
            else if (kind === "cylinder") p = [Math.cos(angle), v * 2 - 1, Math.sin(angle)];
            else if (kind === "circle") p = [Math.cos(angle) * v, Math.sin(angle) * v, 0];
            else if (kind === "ring") p = [Math.cos(angle), 0, Math.sin(angle)];
            else if (kind === "floor") p = [u * 2 - 1, 0, v * 2 - 1];
            else p = [u * 2 - 1, v * 2 - 1, kind === "plane" ? 0 : w * 2 - 1];
            var x = p[0] * size[0] / largest, y = p[1] * size[1] / largest, z = p[2] * size[2] / largest;
            dot(ctx, (x * 0.87 + z * 0.5) * 30, (-y * 0.9 + (z * 0.87 - x * 0.5) * 0.35) * 28, 1.1 + (z * 0.87 - x * 0.5) * 0.4);
        }
    }

    function letter(ctx) {
        ctx.font = "bold 52px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("T", 0, 3);
    }

    function cube(ctx) {
        var top = [[0, -30], [27, -17], [0, -4], [-27, -17]];
        path(ctx, top, true); ctx.stroke();
        path(ctx, [[-27, -17], [-27, 15], [0, 29], [27, 15], [27, -17]]); ctx.stroke();
        path(ctx, [[0, -4], [0, 29]]); ctx.stroke();
    }

    function mapSheets(ctx, filled) {
        for (var i = 0; i < 3; i++) {
            path(ctx, [[-34, 14 - i * 14], [4, 28 - i * 14], [34, 14 - i * 14], [-4, 0 - i * 14]], true);
            ctx.globalAlpha = i < filled ? 0.55 : 0.12;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.stroke();
        }
    }

    function bars(ctx) {
        [8, 18, 30, 44, 26, 38, 52, 34, 20, 28, 14, 8].forEach(function (height, i) {
            ctx.fillRect(-46 + i * 8, 27 - height, 5, height);
        });
    }

    function ball(ctx, v, colors, on) {
        var ambient = num(v.ambient, 20) / 100, diffuse = num(v.diffuse, 80) / 100;
        var gloss = num(v.specularAmount === undefined ? v.specular : v.specularAmount) / 100;
        ctx.fillStyle = colors.back;
        dot(ctx, 0, 0, 28);
        var light = ctx.createRadialGradient(-10, -11, 2, -4, -4, 33);
        light.addColorStop(0, on ? colors.on : colors.off);
        light.addColorStop(1, colors.back);
        ctx.globalAlpha = on ? T.clamp(ambient, 0, 1) : 0.5;
        ctx.fillStyle = on ? colors.on : colors.off;
        dot(ctx, 0, 0, 28);
        ctx.globalAlpha = on ? T.clamp(diffuse, 0, 1) : 0.3;
        ctx.fillStyle = light;
        dot(ctx, 0, 0, 28);
        if (on && gloss > 0) {
            ctx.globalAlpha = T.clamp(gloss, 0.15, 1);
            ctx.fillStyle = "#fff";
            dot(ctx, -10, -11, 5);
        }
    }

    function pushedGrid(ctx, strength, radius) {
        var reach = 18 + soft(radius, 100, 22), push = soft(strength, 40, 22);
        ctx.globalAlpha = 0.5;
        ctx.beginPath(); ctx.arc(0, 0, reach, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
        dotGrid(ctx, function (x, y) {
            var length = Math.hypot(x, y), amount = length && length < reach ? push * (1 - length / reach) : 0;
            return length ? [x + x / length * amount, y + y / length * amount] : [x, y];
        });
    }

    function noisyGrid(ctx, amount, sizes) {
        dotGrid(ctx, function (x, y, i) {
            var n = Math.sin(x * 0.09 + y * 0.05) + Math.sin(y * 0.13 - x * 0.04 + 2);
            return [x + n * amount * 0.5, y + n * amount, 1.6 + Math.max(-1.1, n * sizes)];
        });
    }

    // key -> { keys: values the sketch reads, on(v): the block has an effect,
    //          example: values to draw while it has none, draw(ctx, v, colors, on) }
    var TILES = {
        base: {
            keys: ["baseFormType", "baseFormSize", "particlesX", "particlesY", "particlesZ"],
            on: function () { return true; },
            draw: function (ctx, v) {
                var type = num(v.baseFormType);
                if (type === 6) return cube(ctx);
                if (type === 7) return letter(ctx);
                function count(key, most) { return T.clamp(Math.round(num(v[key], 1)), 1, most); }
                var round = type >= 1 && type <= 4;
                shape(ctx, ["box", "sphere", "sphere", "cylinder", "circle", "plane"][type], v.baseFormSize || [1, 1, 1],
                    count(type === 4 ? "particlesY" : "particlesX", round ? 16 : 9), count(type === 4 ? "particlesX" : "particlesY", 7),
                    round ? 1 : count("particlesZ", 3));
            },
        },
        particle: {
            keys: ["size", "sizeRandom", "opacity", "opacityRandom", "color", "colorOver", "colorGradient", "sizeOverEnabled", "sizeCurve",
                "opacityOverEnabled", "opacityCurve", "sizeOverLifeEnabled", "sizeOverLife", "opacityOverLifeEnabled", "opacityOverLife"],
            on: function () { return true; },
            // Left to right: from the first particle to the last, or over life.
            draw: function (ctx, v) {
                var sizeCurve = num(v.sizeOverEnabled || v.sizeOverLifeEnabled) ? v.sizeCurve || v.sizeOverLife : null;
                var alphaCurve = num(v.opacityOverEnabled || v.opacityOverLifeEnabled) ? v.opacityCurve || v.opacityOverLife : null;
                var base = 1.5 + soft(v.size, 6, 11), tint = v.color || [1, 1, 1];
                for (var i = 0; i < 24; i++) {
                    var at = (i + 0.5) / 24, over = T.gradientColor(v.colorOver || v.colorGradient, at);
                    var radius = base * (sizeCurve ? T.curveValue(sizeCurve, at) : 1) * (1 + (T.rand(i + 4) - 0.5) * num(v.sizeRandom) / 100);
                    var alpha = over[3] * num(v.opacity, 100) / 100 * (alphaCurve ? T.curveValue(alphaCurve, at) : 1) *
                        (1 - T.rand(i + 9) * num(v.opacityRandom) / 100);
                    ctx.fillStyle = cssColor([0, 1, 2].map(function (n) { return over[n] * num(tint[n], 1); }), alpha);
                    dot(ctx, (at - 0.5) * 108, (i % 3 - 1) * 21, num(v.size) > 0 ? radius : 0);
                }
            },
        },
        shading: {
            keys: ["shading", "enabled", "ambient", "diffuse", "specularAmount"],
            on: function (v) { return anyOn(v, ["shading", "enabled"]); },
            draw: ball,
        },
        disperse: {
            keys: ["disperse", "twist", "driftX", "driftY", "spinAmplitude", "turbulenceAffectSize"],
            example: { disperse: 14 },
            on: function (v) { return anyOn(v, ["disperse", "twist", "driftX", "driftY", "spinAmplitude", "turbulenceAffectSize"]); },
            draw: function (ctx, v) {
                var spread = soft(v.disperse, 30, 16), twist = soft(v.twist, 60, 1.2);
                var dx = soft(v.driftX, 100, 20), dy = soft(v.driftY, 100, 12), spin = soft(v.spinAmplitude, 60, 8);
                dotGrid(ctx, function (x, y, i) {
                    var angle = twist * x / 44, turn = i * 1.7;
                    return [x * Math.cos(angle * 0.6) + (T.rand(i) - 0.5) * 2 * spread + dx + Math.cos(turn) * spin,
                        y * Math.cos(angle) + x * Math.sin(angle) * 0.35 + (T.rand(i + 50) - 0.5) * 2 * spread - dy + Math.sin(turn) * spin];
                });
            },
        },
        fluid: {
            keys: ["fluidMotion", "randomSwirl", "vortexStrength"],
            example: { vortexStrength: 100 },
            on: function (v) { return num(v.fluidMotion) !== 0; },
            draw: function (ctx, v) {
                var turn = soft(v.vortexStrength, 60, 3);
                for (var arm = 0; arm < 5; arm++) {
                    var points = [];
                    for (var s = 0; s <= 14; s++) {
                        var angle = arm * Math.PI * 0.4 + (1 - s / 14) * turn, radius = 4 + s * 2.4;
                        points.push([Math.cos(angle) * radius * 1.35, Math.sin(angle) * radius * 0.85]);
                    }
                    path(ctx, points); ctx.stroke();
                    dot(ctx, points[14][0], points[14][1], 2);
                }
            },
        },
        fractal: {
            keys: ["displace", "yDisplace", "zDisplace", "affectSize", "affectOpacity"],
            example: { displace: 50 },
            on: function (v) { return anyOn(v, ["displace", "yDisplace", "zDisplace", "affectSize", "affectOpacity"]); },
            draw: function (ctx, v) {
                noisyGrid(ctx, soft(num(v.displace) || num(v.yDisplace) || num(v.zDisplace), 60, 11), soft(v.affectSize, 30, 1.6));
            },
        },
        spherical: {
            keys: ["strength", "radius", "sphereEnabled", "sphere2Strength"],
            example: { strength: 60, radius: 100 },
            on: function (v) { return num(v.strength) !== 0 || num(v.sphereEnabled) !== 0 && num(v.sphere2Strength) !== 0; },
            draw: function (ctx, v) { pushedGrid(ctx, num(v.strength) || num(v.sphere2Strength), v.radius); },
        },
        kaleidospace: {
            keys: ["mirrorX", "mirrorY", "mirrorZ"],
            example: { mirrorX: 1 },
            on: function (v) { return anyOn(v, ["mirrorX", "mirrorY", "mirrorZ"]); },
            draw: function (ctx, v) {
                var depth = num(v.mirrorZ) ? [0, 5] : [0];
                (num(v.mirrorX) ? [1, -1] : [1]).forEach(function (sx) {
                    (num(v.mirrorY) ? [1, -1] : [1]).forEach(function (sy) {
                        depth.forEach(function (offset) {
                            ctx.globalAlpha = offset ? 0.4 : 1;
                            path(ctx, [[8, -8], [42, -8], [8, -30]].map(function (p) { return [p[0] * sx + offset, p[1] * sy + offset]; }), true);
                            ctx.fill();
                        });
                    });
                });
                ctx.globalAlpha = 0.5;
                path(ctx, [[0, -34], [0, 34]]); ctx.stroke();
                path(ctx, [[-50, 0], [50, 0]]); ctx.stroke();
            },
        },
        layerMaps: {
            keys: MAP_KEYS,
            on: function (v) { return anyOn(v, MAP_KEYS); },
            draw: function (ctx, v) { mapSheets(ctx, MAP_KEYS.filter(function (key) { return num(v[key]) !== 0; }).length); },
        },
        audio: {
            keys: REACTOR_KEYS,
            on: function (v) { return anyOn(v, REACTOR_KEYS); },
            draw: bars,
        },
        transform: {
            keys: ["scale", "rotationX", "rotationY", "rotationZ", "offsetX", "offsetY", "offsetZ"],
            example: { scale: 100, rotationZ: 20 },
            on: function (v) { return num(v.scale, 100) !== 100 || anyOn(v, ["rotationX", "rotationY", "rotationZ", "offsetX", "offsetY", "offsetZ"]); },
            draw: function (ctx, v) {
                ctx.globalAlpha = 0.4;
                path(ctx, [[-50, 0], [50, 0]]); ctx.stroke();
                path(ctx, [[0, -34], [0, 34]]); ctx.stroke();
                ctx.globalAlpha = 1;
                var angle = -num(v.rotationZ) * Math.PI / 180, half = 3 + soft(v.scale, 100, 26);
                var wide = half * Math.cos(num(v.rotationY) * Math.PI / 180), tall = half * Math.cos(num(v.rotationX) * Math.PI / 180);
                path(ctx, [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (p) {
                    var x = p[0] * wide, y = p[1] * tall;
                    return [x * Math.cos(angle) - y * Math.sin(angle) + soft(v.offsetX, 200, 34), x * Math.sin(angle) + y * Math.cos(angle) - soft(v.offsetY, 200, 20)];
                }), true);
                ctx.stroke();
            },
        },
        emitter: {
            keys: ["emitterType", "directionSpread", "velocity", "velocityRandom", "particlesPerSec", "burstCount"],
            on: function (v) { return num(v.particlesPerSec) > 0 || num(v.burstCount) > 0; },
            draw: function (ctx, v) {
                var type = num(v.emitterType), half = T.clamp(num(v.directionSpread), 4, 180) * Math.PI / 180, reach = soft(v.velocity, 60, 46);
                for (var i = 0; i < 34; i++) {
                    var angle = (T.rand(i + 1) * 2 - 1) * half - Math.PI / 2, age = (i % 8 + 1) / 8;
                    var far = age * reach * (1 - T.rand(i + 70) * num(v.velocityRandom) / 200);
                    dot(ctx, Math.cos(angle) * far * 1.2, Math.sin(angle) * far + (half < 1.6 ? 24 : 0), 2.2 - age * 1.2);
                }
                ctx.translate(0, half < 1.6 ? 24 : 0);
                if (type === 1) ctx.strokeRect(-9, -9, 18, 18);
                else { ctx.beginPath(); ctx.arc(0, 0, type === 2 ? 10 : 4, 0, Math.PI * 2); ctx.stroke(); }
            },
        },
        physics: {
            keys: ["enabled", "gravity", "bounceEnabled"],
            example: { gravity: -80 },
            on: function (v) { return num(v.enabled) !== 0; },
            draw: function (ctx, v) {
                var pull = soft(v.gravity, 80, 80), bounce = num(v.bounceEnabled) !== 0;
                for (var i = 0; i < 12; i++) {
                    var t = i / 11, y = 8 - 22 * t - pull * t * t;
                    if (bounce && y > 28) y = 56 - y;
                    dot(ctx, t * 96 - 48, y, 1.4 + t * 1.6);
                }
                if (bounce) { path(ctx, [[-52, 31], [52, 31]]); ctx.stroke(); }
            },
        },
        environment: {
            keys: ["windX", "windY", "turbulenceEnabled", "turbulenceAffectPosition"],
            example: { turbulenceEnabled: 1, turbulenceAffectPosition: 10 },
            on: function (v) { return anyOn(v, ["windX", "windY", "turbulenceEnabled"]); },
            draw: function (ctx, v) {
                var wave = num(v.turbulenceEnabled) ? 2 + soft(v.turbulenceAffectPosition, 30, 6) : 0;
                var angle = anyOn(v, ["windX", "windY"]) ? Math.atan2(-num(v.windY), num(v.windX)) : 0;
                ctx.rotate(angle);
                [[-18, 34], [-6, 46], [6, 40], [18, 28]].forEach(function (row, r) {
                    var points = [];
                    for (var x = -row[1]; x <= row[1]; x += 4) points.push([x, row[0] + Math.sin(x * 0.15 + r) * wave]);
                    path(ctx, points); ctx.stroke();
                    var end = points[points.length - 1];
                    path(ctx, [[end[0] + 5, end[1]], [end[0] - 2, end[1] - 4], [end[0] - 2, end[1] + 4]], true); ctx.fill();
                });
            },
        },
        geometry: {
            keys: ["geometryType", "primitiveShape", "primitiveSize"],
            on: function () { return true; },
            draw: function (ctx, v) {
                var type = num(v.geometryType), size = v.primitiveSize || [1, 1, 1], kind = num(v.primitiveShape);
                if (type === 0) mapSheets(ctx, 1);
                else if (type === 1) {
                    for (var i = 0; i < 40; i++) dot(ctx, i * 2.4 - 47, Math.sin(i * 0.5) * 20, 1.6);
                } else if (type === 2) cube(ctx);
                else if (type === 5) for (var s = -1; s <= 1; s++) { ctx.save(); ctx.translate(0, s * 18); shape(ctx, "floor", [1, 1, 1], 8, 3, 1); ctx.restore(); }
                else shape(ctx, ["box", "sphere", "cylinder", "floor", "ring"][kind], size, kind === 4 ? 24 : kind ? 12 : 5, kind === 4 ? 1 : kind ? 7 : 5, kind ? 1 : 5);
            },
        },
        effector: {
            keys: ["effectorType", "amount", "noiseAmount", "strength", "radius", "transformScale", "transformRotation", "color", "color2", "ambient", "diffuse", "specular"],
            on: function () { return true; },
            draw: function (ctx, v, colors, on) {
                var type = num(v.effectorType), amount = num(v.amount, 100) / 100;
                if (type === 0) noisyGrid(ctx, soft(num(v.noiseAmount) * amount, 60, 11), 0);
                else if (type === 1) pushedGrid(ctx, num(v.strength) * amount, v.radius);
                else if (type === 2) { shape(ctx, "box", [0.6, 0.6, 0.6], 4, 4, 3); cube(ctx); }
                else if (type === 3) TILES.transform.draw(ctx, { scale: v.transformScale, rotationX: (v.transformRotation || [])[0],
                    rotationY: (v.transformRotation || [])[1], rotationZ: (v.transformRotation || [])[2] });
                else if (type === 4) dotGrid(ctx, function (x, y) {
                    var t = (x + 44) / 88, a = v.color || [1, 1, 1], b = v.color2 || a;
                    ctx.fillStyle = cssColor([0, 1, 2].map(function (n) { return num(a[n], 1) + (num(b[n], 1) - num(a[n], 1)) * t; }), 1);
                    return [x, y, 3];
                });
                else if (type === 5) ball(ctx, v, colors, on);
                else bars(ctx);
            },
        },
        renderer: {
            keys: ["rendererType", "color", "opacity", "size"],
            on: function () { return true; },
            draw: function (ctx, v) {
                var type = num(v.rendererType), color = v.color || [1, 1, 1], alpha = type ? num(v.opacity, 80) / 100 : 1;
                var points = [[-46, 12], [-28, -20], [-12, 22], [2, -6], [20, -28], [26, 18], [46, -8]];
                var faces = [[0, 1, 2], [1, 3, 2], [1, 4, 3], [3, 5, 2], [3, 4, 5], [4, 6, 5]];
                ctx.fillStyle = ctx.strokeStyle = cssColor(color, alpha);
                if (type > 0) faces.forEach(function (face, i) {
                    if (type === 4) ctx.lineWidth = 3;
                    path(ctx, face.map(function (n) { return points[n]; }), true);
                    if (type !== 2) ctx.stroke();
                    if (type === 2 || type === 3) {
                        ctx.fillStyle = cssColor(color, alpha * (type === 2 ? 0.35 + i * 0.1 : 0.2));
                        ctx.fill();
                    }
                });
                ctx.fillStyle = cssColor(color, 1);
                if (type < 2) points.forEach(function (p) { dot(ctx, p[0], p[1], type ? 2 : 1 + num(v.size, 4) * 0.6); });
            },
        },
        common: {
            keys: ["enabled"],
            on: function (v) { return num(v.enabled) !== 0; },
            draw: function (ctx, v, colors, on) {
                ctx.beginPath();
                ctx.arc(-13, 0, 14, Math.PI / 2, Math.PI * 1.5);
                ctx.arc(13, 0, 14, -Math.PI / 2, Math.PI / 2);
                ctx.closePath(); ctx.stroke();
                dot(ctx, on ? 13 : -13, 0, 9);
            },
        },
    };
    TILES.lighting = TILES.shading;
    TILES.displace = Object.assign({}, TILES.disperse, { example: { twist: 90 } });

    function tileValues(group, spec, frame) {
        var values = {};
        spec.keys.forEach(function (key) {
            var property = group && group[key];
            if (property && typeof property.get === "function") values[key] = property.get(frame - (property.frameOffset || 0));
        });
        return values;
    }

    function drawTile(canvas, spec, values, colors) {
        var ctx = canvas.getContext && canvas.getContext("2d");
        if (!ctx) return;
        var on = spec.on(values);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(2, 0, 0, 2, TILE_W, TILE_H);
        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 1;
        ctx.fillStyle = ctx.strokeStyle = on ? colors.on : colors.off;
        spec.draw(ctx, on ? values : spec.example || values, colors, on);
        ctx.restore();
    }

    T.designerTiles = {
        // Returns the tile sketch of a block, or null for a block without one.
        create: function (key) {
            var spec = Object.prototype.hasOwnProperty.call(TILES, key) ? TILES[key] : null;
            if (!spec) return null;
            var canvas = document.createElement("canvas"), drawn = "";
            canvas.width = TILE_W * 2;
            canvas.height = TILE_H * 2;
            canvas.setAttribute("aria-hidden", "true");
            return {
                key: key,
                canvas: canvas,
                update: function (group, frame, colors) {
                    var values = tileValues(group, spec, frame), state = JSON.stringify([values, colors]);
                    if (state === drawn) return false;
                    drawn = state;
                    drawTile(canvas, spec, values, colors);
                    return true;
                },
            };
        },
        // The theme colors of the sketches: a block in use, one without an effect
        // yet, and the tile background.
        colors: function (element) {
            var style = typeof getComputedStyle === "function" ? getComputedStyle(element) : null;
            function color(name) { return style && style.getPropertyValue(name).trim() || "#888"; }
            return { on: color("--zui-value"), off: color("--zui-text-muted"), back: color("--zui-bg") };
        },
    };
})();
