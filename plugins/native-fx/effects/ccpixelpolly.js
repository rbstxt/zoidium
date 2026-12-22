"use strict";

// Algorithm adapted from EffectCraft (MIT OR Apache-2.0).
//
// CC Pixel Polly: the layer breaks into a grid of polygons/squares that fly
// apart under force and gravity with spin. Motion is analytic in time
// (position = f(time since start), no simulation history), so random-order
// evaluation gives identical pixels. Pieces render as one merged triangle
// mesh in a single draw call (bounded piece count); the vertex data is
// recomputed deterministically from the properties and the frame each
// render. Before the start time the input passes through exactly.

var pollyEffect = this;

var pollyMath = (function loadPollyMath() {
  var getAsset = pollyEffect && pollyEffect._zoidiumGetAsset;
  var apis = typeof ZoidiumPluginApis !== "undefined" ? ZoidiumPluginApis : null;
  var createRequire = apis && apis.modules && apis.modules.createRequire;
  if (typeof getAsset !== "function" || typeof createRequire !== "function") {
    throw new Error("CC Pixel Polly needs its bundle math (this._zoidiumGetAsset and ZoidiumPluginApis.modules.createRequire).");
  }
  var loader = createRequire(getAsset, { root: "./plugins/native-fx/", scope: {} });
  return loader("./effects/fxtrans-math.js");
})();

var POLLY_MAX_PIECES = 8192;

var POLLY_VERT = [
  "varying vec2 vLuv;",
  "varying vec2 vCuv;",
  "varying float vShade;",
  "attribute vec2 aCenter;",
  "attribute float aShade;",
  "void main() {",
  "  vLuv = uv;",
  "  vCuv = aCenter;",
  "  vShade = aShade;",
  "  gl_Position = vec4(position.xy, 0.0, 1.0);",
  "}",
].join("\n");

var POLLY_FRAG = [
  "precision highp float;",
  "uniform sampler2D tDiffuse;",
  "uniform vec2 uvScale;",
  "uniform float flatMode;",
  "varying vec2 vLuv;",
  "varying vec2 vCuv;",
  "varying float vShade;",
  "void main() {",
  "  if (vLuv.x < 0.0 || vLuv.x > 1.0 || vLuv.y < 0.0 || vLuv.y > 1.0) {",
  "    gl_FragColor = vec4(0.0);",
  "    return;",
  "  }",
  "  if (flatMode > 0.5) {",
  "    if (vCuv.x < 0.0 || vCuv.x > 1.0 || vCuv.y < 0.0 || vCuv.y > 1.0) {",
  "      gl_FragColor = vec4(0.0);",
  "      return;",
  "    }",
  "    vec4 c = texture2D(tDiffuse, vCuv * uvScale);",
  "    if (c.a <= 0.0001) {",
  "      gl_FragColor = vec4(0.0);",
  "      return;",
  "    }",
  "    gl_FragColor = vec4(c.rgb / c.a * vShade * c.a, c.a);",
  "  } else {",
  "    vec4 texel = texture2D(tDiffuse, vLuv * uvScale);",
  "    gl_FragColor = vec4(texel.rgb * vShade, texel.a);",
  "  }",
  "}",
].join("\n");

function pollyNumber(value, fallback) {
  var number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

(function buildPolly() {
  var effect = pollyEffect;

  effect.defaultName = "CC Pixel Polly";
  effect.propertyDefinitions = {
    enabled: {
      dynamic: true,
      name: "Enabled",
      type: PZ.property.type.OPTION,
      value: 1,
      items: "off;on",
    },
    force: {
      dynamic: true,
      name: "Force",
      type: PZ.property.type.NUMBER,
      value: 100,
      max: 1000,
      min: -1000,
      step: 1,
      decimals: 1,
    },
    gravity: {
      dynamic: true,
      name: "Gravity",
      type: PZ.property.type.NUMBER,
      value: 1,
      max: 20,
      min: -20,
      step: 0.05,
      decimals: 2,
    },
    spinning: {
      dynamic: true,
      name: "Spinning",
      type: PZ.property.type.NUMBER,
      value: 0,
      max: 720,
      min: -720,
      step: 1,
      decimals: 1,
    },
    forceCenter: {
      dynamic: true,
      group: true,
      objects: [
        {
          dynamic: true,
          name: "Force Center.X",
          type: PZ.property.type.NUMBER,
          value: 0.5,
          min: 0,
          max: 1,
          step: 0.01,
          decimals: 3,
        },
        {
          dynamic: true,
          name: "Force Center.Y",
          type: PZ.property.type.NUMBER,
          value: 0.5,
          min: 0,
          max: 1,
          step: 0.01,
          decimals: 3,
        },
      ],
      name: "Force Center",
      type: PZ.property.type.VECTOR2,
    },
    directionRandomness: {
      dynamic: true,
      name: "Direction Randomness",
      type: PZ.property.type.NUMBER,
      value: 10,
      max: 100,
      min: 0,
      step: 1,
      decimals: 0,
    },
    speedRandomness: {
      dynamic: true,
      name: "Speed Randomness",
      type: PZ.property.type.NUMBER,
      value: 10,
      max: 100,
      min: 0,
      step: 1,
      decimals: 0,
    },
    gridSpacing: {
      dynamic: true,
      name: "Grid Spacing",
      type: PZ.property.type.NUMBER,
      value: 10,
      max: 500,
      min: 1,
      step: 1,
      decimals: 0,
    },
    object: {
      dynamic: true,
      name: "Object",
      type: PZ.property.type.OPTION,
      value: 0,
      items: "Polygon;Textured Polygon;Square;Textured Square",
    },
    enableDepthSort: {
      dynamic: true,
      name: "Enable Depth Sort",
      type: PZ.property.type.OPTION,
      value: 1,
      items: "off;on",
    },
    startTime: {
      dynamic: true,
      name: "Start Time (sec)",
      type: PZ.property.type.NUMBER,
      value: 0,
      max: 1000,
      min: -1000,
      step: 0.1,
      decimals: 2,
    },
    randomSeed: {
      dynamic: true,
      name: "Random Seed",
      type: PZ.property.type.NUMBER,
      value: 1,
      max: 10000,
      min: 0,
      step: 1,
      decimals: 0,
    },
  };
  effect.properties.addAll(effect.propertyDefinitions, effect);

  effect.pollyFps = function pollyFps() {
    try {
      var rate = effect.parentProject.sequence.properties.rate.get();
      var fps = Number(rate);
      if (Number.isFinite(fps) && fps > 0) return fps;
    } catch (_error) {
      // Fall through to the default below.
    }
    return 30;
  };

  effect.pollyRebuild = function pollyRebuild(layerW, layerH) {
    var spacing = Math.max(1, Math.round(pollyNumber(effect.cachedSpacing, 10)));
    var object = Math.max(0, Math.min(3, Math.round(pollyNumber(effect.cachedObject, 0))));
    if (effect.pollyGeometry &&
      effect.pollyLayerW === layerW &&
      effect.pollyLayerH === layerH &&
      effect.pollySpacingValue === spacing &&
      effect.pollyObjectValue === object) return;
    var signature = layerW + "x" + layerH + ":" + spacing + ":" + object;
    var plan = pollyMath.pollyPlan({
      layerWidth: layerW,
      layerHeight: layerH,
      force: 0,
      gravity: 0,
      spinning: 0,
      forceCenter: [0, 0],
      directionRandomness: 0,
      speedRandomness: 0,
      gridSpacing: spacing,
      object: object,
      enableDepthSort: false,
      randomSeed: 0,
      t: 0,
      maxPieces: POLLY_MAX_PIECES,
    });
    var pieces = plan.pieces;
    var tri = object <= 1;
    var vertsPer = tri ? 3 : 4;
    var vertCount = pieces.length * vertsPer;
    var positions = new Float32Array(vertCount * 2);
    var uvs = new Float32Array(vertCount * 2);
    var centers = new Float32Array(vertCount * 2);
    var shades = new Float32Array(vertCount);
    var indexCount = pieces.length * (tri ? 3 : 6);
    var index = new Uint16Array(indexCount);
    for (var p = 0; p < pieces.length; p++) {
      var piece = pieces[p];
      for (var v = 0; v < vertsPer; v++) {
        var corner = piece.poly[v];
        var vi = p * vertsPer + v;
        uvs[vi * 2] = corner[0] / layerW;
        uvs[vi * 2 + 1] = 1 - corner[1] / layerH;
        centers[vi * 2] = piece.center[0] / layerW;
        centers[vi * 2 + 1] = 1 - piece.center[1] / layerH;
      }
    }
    if (effect.pollyGeometry) effect.pollyGeometry.dispose();
    var geometry = new THREE.BufferGeometry();
    var positionAttr = new THREE.BufferAttribute(positions, 2);
    var shadeAttr = new THREE.BufferAttribute(shades, 1);
    if (typeof positionAttr.setUsage === "function" && THREE.DynamicDrawUsage) {
      positionAttr.setUsage(THREE.DynamicDrawUsage);
      shadeAttr.setUsage(THREE.DynamicDrawUsage);
    } else if (typeof positionAttr.setDynamic === "function") {
      positionAttr.setDynamic(true);
      shadeAttr.setDynamic(true);
    }
    geometry.addAttribute("position", positionAttr);
    geometry.addAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.addAttribute("aCenter", new THREE.BufferAttribute(centers, 2));
    geometry.addAttribute("aShade", shadeAttr);
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    effect.pollyMesh.geometry = geometry;
    effect.pollyGeometry = geometry;
    effect.pollySignature = signature;
    effect.pollyLayerW = layerW;
    effect.pollyLayerH = layerH;
    effect.pollySpacingValue = spacing;
    effect.pollyObjectValue = object;
    effect.pollyPieces = pieces;
    effect.pollyTri = tri;
  };

  effect.pollyRebuildMotion = function pollyRebuildMotion(layerW, layerH) {
    var pieces = effect.pollyPieces;
    var fcf = effect.cachedForceCenterFrac;
    var keyFcX = fcf ? fcf[0] : 0.5;
    var keyFcY = fcf ? fcf[1] : 0.5;
    var cached = effect.pollyMotion;
    if (cached &&
      cached.signature === effect.pollySignature &&
      cached.force === effect.cachedForce &&
      cached.forceCenterX === keyFcX &&
      cached.forceCenterY === keyFcY &&
      cached.directionRandomness === effect.cachedDirRand &&
      cached.speedRandomness === effect.cachedSpdRand &&
      cached.depthSort === effect.cachedDepthSort &&
      cached.seed === effect.cachedSeed) return;

    var count = pieces.length;
    var buffers = effect.pollyMotionBuffers;
    if (!buffers || buffers.signature !== effect.pollySignature || buffers.count !== count) {
      buffers = effect.pollyMotionBuffers = {
        signature: effect.pollySignature,
        count: count,
        angles: new Float64Array(count),
        speeds: new Float64Array(count),
        vzs: new Float64Array(count),
        axisX: new Float64Array(count),
        axisY: new Float64Array(count),
        axisZ: new Float64Array(count),
        spinRandom: new Float64Array(count),
        order: new Array(count),
      };
    }
    var angles = buffers.angles;
    var speeds = buffers.speeds;
    var vzs = buffers.vzs;
    var axisX = buffers.axisX;
    var axisY = buffers.axisY;
    var axisZ = buffers.axisZ;
    var spinRandom = buffers.spinRandom;
    var order = buffers.order;
    var seed = Math.imul(Math.trunc(pollyNumber(effect.cachedSeed, 0)) | 0, 0x632be5ab);
    var force = pollyNumber(effect.cachedForce, 0);
    var dirRand = pollyNumber(effect.cachedDirRand, 0) / 100;
    var spdRand = pollyNumber(effect.cachedSpdRand, 0) / 100;
    var fcx = keyFcX * layerW;
    var fcy = keyFcY * layerH;
    var maxd = Math.max(layerW, layerH);
    for (var i = 0; i < count; i++) {
      var piece = pieces[i];
      var n = piece.index;
      var dx = piece.center[0] - fcx;
      var dy = piece.center[1] - fcy;
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (!(dist > 1e-6)) dist = 1e-6;
      angles[n] = Math.atan2(dy, dx) + dirRand * Math.PI * pollyMath.hsigned(n, 1, seed);
      speeds[n] = (force / 100) * 0.6 * maxd / (1 + dist / (0.5 * maxd)) *
        (1 + spdRand * pollyMath.hsigned(n, 2, seed));
      vzs[n] = -speeds[n] * 0.5 * pollyMath.h01(n, 3, seed);
      var ax = pollyMath.hsigned(n, 4, seed);
      var ay = pollyMath.hsigned(n, 5, seed);
      var az = pollyMath.hsigned(n, 6, seed);
      var axisLen = Math.sqrt(ax * ax + ay * ay + az * az);
      if (axisLen > 1e-12) {
        axisX[n] = ax / axisLen;
        axisY[n] = ay / axisLen;
        axisZ[n] = az / axisLen;
      } else {
        axisX[n] = 0;
        axisY[n] = 0;
        axisZ[n] = 0;
      }
      spinRandom[n] = Math.PI * pollyMath.h01(n, 7, seed);
      order[i] = n;
    }
    if (effect.cachedDepthSort) {
      order.sort(function (a, b) {
        if (vzs[a] !== vzs[b]) return vzs[a] - vzs[b];
        return a - b;
      });
    }
    var geometry = effect.pollyGeometry;
    if (geometry) {
      var tri = effect.pollyTri;
      var vertsPer = tri ? 3 : 4;
      var index = geometry.index.array;
      for (var oi = 0; oi < count; oi++) {
        var base = order[oi] * vertsPer;
        var io = oi * (tri ? 3 : 6);
        if (tri) {
          index[io] = base;
          index[io + 1] = base + 2;
          index[io + 2] = base + 1;
        } else {
          index[io] = base;
          index[io + 1] = base + 2;
          index[io + 2] = base + 1;
          index[io + 3] = base;
          index[io + 4] = base + 3;
          index[io + 5] = base + 2;
        }
      }
      geometry.index.needsUpdate = true;
    }
    effect.pollyMotion = {
      signature: effect.pollySignature,
      force: effect.cachedForce,
      forceCenterX: keyFcX,
      forceCenterY: keyFcY,
      directionRandomness: effect.cachedDirRand,
      speedRandomness: effect.cachedSpdRand,
      depthSort: effect.cachedDepthSort,
      seed: effect.cachedSeed,
      angles: angles,
      speeds: speeds,
      vzs: vzs,
      axisX: axisX,
      axisY: axisY,
      axisZ: axisZ,
      spinRandom: spinRandom,
      order: order,
    };
  };

  effect.pollyDraw = function pollyDraw(layerW, layerH, t) {
    effect.pollyRebuildMotion(layerW, layerH);
    var vertsPer = effect.pollyTri ? 3 : 4;
    var pieces = effect.pollyPieces;
    var motion = effect.pollyMotion;
    var gravity = pollyNumber(effect.cachedGravity, 0);
    var spin = pollyNumber(effect.cachedSpinning, 0) * Math.PI / 180;
    var d = Math.max(2 * Math.max(layerW, layerH), 1);
    var ox = layerW / 2;
    var oy = layerH / 2;
    var positions = effect.pollyGeometry.attributes.position.array;
    var shades = effect.pollyGeometry.attributes.aShade.array;
    var ordered = motion.order;
    for (var o = 0; o < ordered.length; o++) {
      var n = ordered[o];
      var piece = pieces[n];
      var speed = motion.speeds[n];
      var posX = piece.center[0] + Math.cos(motion.angles[n]) * speed * t;
      var posY = piece.center[1] + Math.sin(motion.angles[n]) * speed * t +
        0.25 * gravity * layerH * t * t;
      var posZ = motion.vzs[n] * t;
      var ax = motion.axisX[n];
      var ay = motion.axisY[n];
      var az = motion.axisZ[n];
      var angle = t * (motion.spinRandom[n] + spin);
      var r00 = 1, r01 = 0, r02 = 0;
      var r10 = 0, r11 = 1, r12 = 0;
      var r20 = 0, r21 = 0, r22 = 1;
      if (ax !== 0 || ay !== 0 || az !== 0) {
        var c = Math.cos(angle);
        var sn = Math.sin(angle);
        var tc = 1 - c;
        r00 = tc * ax * ax + c;
        r01 = tc * ax * ay - sn * az;
        r02 = tc * ax * az + sn * ay;
        r10 = tc * ax * ay + sn * az;
        r11 = tc * ay * ay + c;
        r12 = tc * ay * az - sn * ax;
        r20 = tc * ax * az - sn * ay;
        r21 = tc * ay * az + sn * ax;
        r22 = tc * az * az + c;
      }
      var shade = 0.35 + 0.65 * r22;
      if (!(shade > 0)) shade = 0;
      var base = piece.index * vertsPer;
      for (var v = 0; v < vertsPer; v++) {
        var corner = piece.poly[v];
        var cdx = corner[0] - piece.center[0];
        var cdy = corner[1] - piece.center[1];
        var px = r00 * cdx + r01 * cdy + posX;
        var py = r10 * cdx + r11 * cdy + posY;
        var pz = r20 * cdx + r21 * cdy + posZ;
        var scale = d / Math.max(d * 0.05, d - pz);
        var projectedX = ox + (px - ox) * scale;
        var projectedY = oy + (py - oy) * scale;
        var vi = base + v;
        positions[vi * 2] = (projectedX / layerW) * 2 - 1;
        positions[vi * 2 + 1] = 1 - (projectedY / layerH) * 2;
        shades[vi] = shade;
      }
    }
    effect.pollyGeometry.attributes.position.needsUpdate = true;
    effect.pollyGeometry.attributes.aShade.needsUpdate = true;
  };

  effect.pollySpacing = function pollySpacing() {
    return Math.max(1, Math.round(pollyNumber(effect.cachedSpacing, 10)));
  };

  effect.zoidiumClipClock = true;
  effect.load = async function load(data) {
    effect.pollyMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { type: "t", value: null },
        uvScale: { type: "v2", value: new THREE.Vector2(1, 1) },
        flatMode: { type: "f", value: 1 },
      },
      vertexShader: POLLY_VERT,
      fragmentShader: POLLY_FRAG,
      transparent: true,
      premultipliedAlpha: true,
      depthTest: false,
      depthWrite: false,
    });
    // A piece that spins past 90 degrees shows its darker back.
    effect.pollyMaterial.side = THREE.DoubleSide;
    effect.pollyMaterial.blending = THREE.CustomBlending;
    effect.pollyMaterial.blendSrc = THREE.OneFactor;
    effect.pollyMaterial.blendDst = THREE.OneMinusSrcAlphaFactor;
    effect.pollyScene = new THREE.Scene();
    effect.pollyCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    effect.pollyMesh = new THREE.Mesh(new THREE.BufferGeometry(), effect.pollyMaterial);
    effect.pollyMesh.frustumCulled = false;
    effect.pollyScene.add(effect.pollyMesh);
    effect.pollyGeometry = null;
    effect.pollySignature = "";
    effect.pollyPieces = [];
    effect.pollyMotion = null;
    effect.pollyMotionBuffers = null;

    effect.pass = {
      enabled: true,
      uniforms: { uvScale: { value: new THREE.Vector2(1, 1) } },
      needsSwap: true,
      clear: false,
      renderToScreen: false,
      render: function renderPolly(renderer, writeBuffer, readBuffer) {
        var resolution = effect.cachedResolution || [readBuffer.width, readBuffer.height];
        var layerW = Math.max(1, Math.round(resolution[0]));
        var layerH = Math.max(1, Math.round(resolution[1]));
        var fps = effect.pollyFps();
        var start = pollyNumber(effect.cachedStart, 0);
        var frame = pollyNumber(effect.cachedFrame, 0);
        var t = frame / fps - start;
        if (!(t > 0)) {
          effect.pollyCopy = effect.pollyCopy || ZoidiumPluginApis.gl.createCopyPass(THREE);
          effect.pollyCopy.uniforms.tDiffuse.value = readBuffer.texture;
          if (effect.pollyCopy.uniforms.uvScale) effect.pollyCopy.uniforms.uvScale.value.set(1, 1);
          if (effect.pollyCopy.uniforms.uvOffset) effect.pollyCopy.uniforms.uvOffset.value.set(0, 0);
          effect.pollyCopy.render(renderer, writeBuffer, readBuffer, false);
          return;
        }
        effect.pollyRebuild(layerW, layerH);
        effect.pollyMaterial.uniforms.tDiffuse.value = readBuffer.texture;
        effect.pollyMaterial.uniforms.uvScale.value.copy(effect.pass.uniforms.uvScale.value);
        var object = Math.round(pollyNumber(effect.cachedObject, 0));
        effect.pollyMaterial.uniforms.flatMode.value = object === 1 || object === 3 ? 0 : 1;
        effect.pollyDraw(layerW, layerH, t);
        renderer.setClearColor(0x000000, 0);
        renderer.clearTarget(writeBuffer, true, true, true);
        renderer.render(effect.pollyScene, effect.pollyCamera, writeBuffer, false);
      },
    };
    effect.properties.load(data && data.properties);
  };

  effect.toJSON = function toJSON() {
    return { type: effect.type, properties: effect.properties };
  };

  effect.unload = function unload() {
    if (effect.pollyMesh && effect.pollyMesh.geometry) effect.pollyMesh.geometry.dispose();
    effect.pollyGeometry = null;
    if (effect.pollyMaterial) effect.pollyMaterial.dispose();
    if (effect.pollyCopy) {
      effect.pollyCopy.material.dispose();
      effect.pollyCopy.quad.geometry.dispose();
    }
    effect.pollyCopy = null;
    effect.pollyMotion = null;
    effect.pollyMotionBuffers = null;
  };

  effect.update = function update(frame) {
    if (!effect.pass) return;
    effect.cachedFrame = (Number(frame) || 0) + (effect.properties.zoidiumClockOffset || 0);
    effect.cachedForce = pollyNumber(effect.properties.force.get(frame), 100);
    effect.cachedGravity = pollyNumber(effect.properties.gravity.get(frame), 1);
    effect.cachedSpinning = pollyNumber(effect.properties.spinning.get(frame), 0);
    var fc = effect.properties.forceCenter.get(frame);
    var fcCache = effect.cachedForceCenterFrac;
    if (!fcCache) fcCache = effect.cachedForceCenterFrac = [0.5, 0.5];
    fcCache[0] = pollyNumber(fc[0], 0.5);
    fcCache[1] = pollyNumber(fc[1], 0.5);
    effect.cachedDirRand = pollyNumber(effect.properties.directionRandomness.get(frame), 10);
    effect.cachedSpdRand = pollyNumber(effect.properties.speedRandomness.get(frame), 10);
    effect.cachedSpacing = pollyNumber(effect.properties.gridSpacing.get(frame), 10);
    effect.cachedObject = pollyNumber(effect.properties.object.get(frame), 0);
    effect.cachedDepthSort = pollyNumber(effect.properties.enableDepthSort.get(frame), 1) === 1;
    effect.cachedStart = pollyNumber(effect.properties.startTime.get(frame), 0);
    effect.cachedSeed = pollyNumber(effect.properties.randomSeed.get(frame), 1);
    effect.pass.enabled = Number(effect.properties.enabled.get(frame)) === 1;
  };

  effect.resize = function resize() {
    if (effect.parentLayer && effect.parentLayer.properties) {
      effect.cachedResolution = effect.parentLayer.properties.resolution.get();
    }
  };
})();
