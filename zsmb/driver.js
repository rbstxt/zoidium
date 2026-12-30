"use strict";

// Plain WebGL drawing, readback and field-upload helpers for ZSMB. The driver
// owns every object it creates and restores the caller's state after render.
function create(gl, sources) {
  if (!gl || typeof gl.getParameter !== "function") throw new TypeError("createZSMB needs a WebGL rendering context");
  if (!sources || typeof sources.reconstruct !== "string") throw new Error("ZSMB is missing its reconstruction shader");
  const webgl2 = typeof gl.texImage3D === "function";
  const vertexArrayExtension = webgl2 ? null : gl.getExtension("OES_vertex_array_object");
  const ownVertexArray = webgl2 ? gl.createVertexArray() : vertexArrayExtension?.createVertexArrayOES() || null;
  const bindVertexArray = webgl2 ? value => gl.bindVertexArray(value)
    : vertexArrayExtension ? value => vertexArrayExtension.bindVertexArrayOES(value) : () => {};
  const vertexArrayBinding = webgl2 ? gl.VERTEX_ARRAY_BINDING : vertexArrayExtension?.VERTEX_ARRAY_BINDING_OES;
  const initialState = saveState();

  const vertexSource = "attribute vec2 position;varying vec2 vUv;void main(){vUv=position*0.5+0.5;gl_Position=vec4(position,0.0,1.0);}";
  const copySource = "precision highp float;varying vec2 vUv;uniform sampler2D tSource;void main(){gl_FragColor=texture2D(tSource,vUv);}";
  let quadBuffer = null, copyPass = null, reconstructPass = null, readFramebuffer = null;
  const fieldTextures = new Map();
  let atlas = null, fieldSupport = null, halfScratch = null;
  let disposed = false;

  function compile(type, source, name) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) || "unknown shader error";
      gl.deleteShader(shader);
      throw new Error("ZSMB shader " + name + " failed: " + message);
    }
    return shader;
  }

  function program(name, fragmentSource) {
    const vertexObject = compile(gl.VERTEX_SHADER, vertexSource, name + " vertex");
    const fragmentObject = compile(gl.FRAGMENT_SHADER, fragmentSource, name);
    const result = gl.createProgram();
    gl.attachShader(result, vertexObject);
    gl.attachShader(result, fragmentObject);
    gl.bindAttribLocation(result, 0, "position");
    gl.linkProgram(result);
    gl.deleteShader(vertexObject);
    gl.deleteShader(fragmentObject);
    if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(result) || "unknown link error";
      gl.deleteProgram(result);
      throw new Error("ZSMB shader " + name + " failed: " + message);
    }
    return result;
  }

  function geometry() {
    if (ownVertexArray) bindVertexArray(ownVertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    if (!ownVertexArray) {
      for (let index = 1; index < gl.getParameter(gl.MAX_VERTEX_ATTRIBS); index++) gl.disableVertexAttribArray(index);
    }
  }

  function writeState() {
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
  }

  function drawCopy(source, framebuffer, x, y, width, height) {
    gl.useProgram(copyPass.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.uniform1i(copyPass.tSource, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(x, y, width, height);
    writeState();
    geometry();
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function copy(source, output, width, height) {
    drawCopy(source, output, 0, 0, width, height);
  }

  function readTexture(texture, width, height, storage) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, readFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    try {
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error("ZSMB input textures must be readable RGBA8 textures");
      }
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, storage);
      const error = gl.getError();
      if (error !== gl.NO_ERROR) throw new Error("ZSMB input textures must be readable RGBA8 textures");
    } finally {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    }
    return storage;
  }

  function makeAtlas(width, height) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height * 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(framebuffer);
      throw new Error("ZSMB could not create its analysis target");
    }
    return { width, height, texture, framebuffer };
  }

  function reuseCached(map, key, createValue, destroyValue) {
    if (map.has(key)) {
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    }
    if (map.size >= 4) {
      const oldest = map.keys().next().value;
      destroyValue(map.get(oldest));
      map.delete(oldest);
    }
    const value = createValue();
    map.set(key, value);
    return value;
  }

  function destroyAtlas(value) {
    gl.deleteTexture(value.texture);
    gl.deleteFramebuffer(value.framebuffer);
  }

  function ensureAtlas(width, height) {
    if (atlas && atlas.width >= width && atlas.height >= height) return atlas;
    if (atlas) destroyAtlas(atlas);
    atlas = makeAtlas(width, height);
    return atlas;
  }

  // Draw the two input frames into one small atlas and read both in one call.
  function readScaledPair(current, previous, width, height, storage) {
    const target = ensureAtlas(width, height);
    drawCopy(current, target.framebuffer, 0, 0, width, height);
    drawCopy(previous, target.framebuffer, 0, height, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.readPixels(0, 0, width, height * 2, gl.RGBA, gl.UNSIGNED_BYTE, storage);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw new Error("ZSMB could not read its analysis target");
    const bytes = width * height * 4;
    return { current: storage.subarray(0, bytes), previous: storage.subarray(bytes, bytes * 2) };
  }

  function float16(value) {
    if (Number.isNaN(value)) return 0x7e00;
    const sign = value < 0 || Object.is(value, -0) ? 0x8000 : 0;
    const absolute = Math.abs(value);
    if (!Number.isFinite(absolute)) return sign | 0x7bff;
    if (absolute === 0) return sign;
    if (absolute < 6.103515625e-5) return sign | Math.min(0x3ff, Math.round(absolute / 5.9604644775390625e-8));
    if (absolute >= 65504) return sign | 0x7bff;
    let exponent = Math.floor(Math.log2(absolute));
    let mantissa = Math.round((absolute / 2 ** exponent - 1) * 1024);
    if (mantissa === 1024) { mantissa = 0; exponent += 1; }
    if (exponent + 15 >= 31) return sign | 0x7bff;
    return sign | ((exponent + 15) << 10) | mantissa;
  }

  function chooseFieldSupport() {
    const floatTexture = webgl2 || gl.getExtension("OES_texture_float");
    const floatLinear = Boolean(gl.getExtension("OES_texture_float_linear"));
    const halfTexture = webgl2 ? { HALF_FLOAT_OES: gl.HALF_FLOAT } : gl.getExtension("OES_texture_half_float");
    const halfLinear = webgl2 || Boolean(gl.getExtension("OES_texture_half_float_linear"));
    if (floatTexture && floatLinear) {
      return { kind: "float", type: gl.FLOAT, internal: webgl2 ? gl.RGBA32F : gl.RGBA, filter: gl.LINEAR };
    }
    if (halfTexture && halfLinear) {
      return { kind: "half", type: halfTexture.HALF_FLOAT_OES, internal: webgl2 ? gl.RGBA16F : gl.RGBA, filter: gl.LINEAR };
    }
    if (floatTexture) return { kind: "float", type: gl.FLOAT, internal: webgl2 ? gl.RGBA32F : gl.RGBA, filter: gl.NEAREST };
    if (halfTexture) return { kind: "half", type: halfTexture.HALF_FLOAT_OES, internal: webgl2 ? gl.RGBA16F : gl.RGBA, filter: gl.NEAREST };
    throw new Error("ZSMB needs floating-point textures for its motion field");
  }

  function halfData(data) {
    if (!halfScratch || halfScratch.length !== data.length) halfScratch = new Uint16Array(data.length);
    for (let index = 0; index < data.length; index++) halfScratch[index] = float16(data[index]);
    return halfScratch;
  }

  function uploadField(field) {
    const support = fieldSupport ||= chooseFieldSupport();
    const key = [field.width, field.height, support.kind, support.filter].join(":");
    const createTexture = () => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, support.filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, support.filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, support.internal, field.width, field.height, 0, gl.RGBA, support.type, null);
      return texture;
    };
    const texture = reuseCached(fieldTextures, key, createTexture, value => gl.deleteTexture(value));
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, field.width, field.height, gl.RGBA, support.type,
      support.kind === "half" ? halfData(field.data) : field.data);
    return { texture, width: field.width, height: field.height };
  }

  function renderBlur(current, field, output, width, height, amount) {
    gl.useProgram(reconstructPass.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, current);
    gl.uniform1i(reconstructPass.tCurrent, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, field.texture);
    gl.uniform1i(reconstructPass.tFlow, 1);
    gl.uniform2f(reconstructPass.resolution, width, height);
    gl.uniform2f(reconstructPass.levelSize, field.width, field.height);
    gl.uniform2f(reconstructPass.uvScale, 1, 1);
    gl.uniform1f(reconstructPass.strength, amount);
    gl.bindFramebuffer(gl.FRAMEBUFFER, output);
    gl.viewport(0, 0, width, height);
    writeState();
    geometry();
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function prepareState() {
    gl.getError();
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (webgl2) {
      gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
      gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.bindSampler(0, null);
      gl.bindSampler(1, null);
    }
    gl.activeTexture(gl.TEXTURE0);
  }

  function saveState() {
    const state = {
      program: gl.getParameter(gl.CURRENT_PROGRAM),
      arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
      viewport: gl.getParameter(gl.VIEWPORT),
      activeTexture: gl.getParameter(gl.ACTIVE_TEXTURE),
      blend: gl.isEnabled(gl.BLEND),
      depth: gl.isEnabled(gl.DEPTH_TEST),
      scissor: gl.isEnabled(gl.SCISSOR_TEST),
      stencil: gl.isEnabled(gl.STENCIL_TEST),
      cullFace: gl.isEnabled(gl.CULL_FACE),
      colorMask: gl.getParameter(gl.COLOR_WRITEMASK),
      packAlignment: gl.getParameter(gl.PACK_ALIGNMENT),
      unpackAlignment: gl.getParameter(gl.UNPACK_ALIGNMENT),
      unpackFlipY: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
      unpackPremultiplyAlpha: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
      textures: [],
    };
    if (webgl2) {
      state.drawFramebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      state.readFramebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      state.packRowLength = gl.getParameter(gl.PACK_ROW_LENGTH);
      state.packSkipRows = gl.getParameter(gl.PACK_SKIP_ROWS);
      state.packSkipPixels = gl.getParameter(gl.PACK_SKIP_PIXELS);
      state.unpackRowLength = gl.getParameter(gl.UNPACK_ROW_LENGTH);
      state.unpackSkipRows = gl.getParameter(gl.UNPACK_SKIP_ROWS);
      state.unpackSkipPixels = gl.getParameter(gl.UNPACK_SKIP_PIXELS);
      state.packBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
      state.unpackBuffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING);
      state.samplers = [];
    } else {
      state.framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    }
    if (ownVertexArray) state.vertexArray = gl.getParameter(vertexArrayBinding);
    else {
      state.attributes = [];
      for (let index = 0; index < gl.getParameter(gl.MAX_VERTEX_ATTRIBS); index++) {
        state.attributes.push({
          enabled: gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_ENABLED),
          buffer: gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING),
          size: gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_SIZE),
          type: gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_TYPE),
          normalized: gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_NORMALIZED),
          stride: gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_STRIDE),
          offset: gl.getVertexAttribOffset(index, gl.VERTEX_ATTRIB_ARRAY_POINTER),
        });
      }
    }
    for (let unit = 0; unit < 2; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      state.textures.push(gl.getParameter(gl.TEXTURE_BINDING_2D));
      if (webgl2) state.samplers.push(gl.getParameter(gl.SAMPLER_BINDING));
    }
    gl.activeTexture(state.activeTexture);
    return state;
  }

  function restoreState(state) {
    if (ownVertexArray) {
      bindVertexArray(state.vertexArray);
    } else {
      state.attributes.forEach((attribute, index) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, attribute.buffer);
        if (attribute.buffer) {
          gl.vertexAttribPointer(index, attribute.size, attribute.type, attribute.normalized, attribute.stride, attribute.offset);
        }
        if (attribute.enabled) gl.enableVertexAttribArray(index);
        else gl.disableVertexAttribArray(index);
      });
    }
    for (let unit = 0; unit < state.textures.length; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, state.textures[unit]);
      if (webgl2) gl.bindSampler(unit, state.samplers[unit]);
    }
    gl.activeTexture(state.activeTexture);
    if (webgl2) {
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, state.drawFramebuffer);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, state.readFramebuffer);
      gl.pixelStorei(gl.PACK_ROW_LENGTH, state.packRowLength);
      gl.pixelStorei(gl.PACK_SKIP_ROWS, state.packSkipRows);
      gl.pixelStorei(gl.PACK_SKIP_PIXELS, state.packSkipPixels);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, state.unpackRowLength);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, state.unpackSkipRows);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, state.unpackSkipPixels);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, state.packBuffer);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, state.unpackBuffer);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, state.framebuffer);
    }
    gl.pixelStorei(gl.PACK_ALIGNMENT, state.packAlignment);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, state.unpackAlignment);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, state.unpackFlipY);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, state.unpackPremultiplyAlpha);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.arrayBuffer);
    gl.useProgram(state.program);
    gl.viewport(state.viewport[0], state.viewport[1], state.viewport[2], state.viewport[3]);
    if (state.blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
    if (state.depth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
    if (state.scissor) gl.enable(gl.SCISSOR_TEST); else gl.disable(gl.SCISSOR_TEST);
    if (state.stencil) gl.enable(gl.STENCIL_TEST); else gl.disable(gl.STENCIL_TEST);
    if (state.cullFace) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
    gl.colorMask(...state.colorMask);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (atlas) destroyAtlas(atlas);
    atlas = null;
    for (const texture of fieldTextures.values()) gl.deleteTexture(texture);
    fieldTextures.clear();
    if (readFramebuffer) gl.deleteFramebuffer(readFramebuffer);
    if (quadBuffer) gl.deleteBuffer(quadBuffer);
    if (copyPass) gl.deleteProgram(copyPass.program);
    if (reconstructPass) gl.deleteProgram(reconstructPass.program);
    if (ownVertexArray) {
      if (webgl2) gl.deleteVertexArray(ownVertexArray);
      else vertexArrayExtension.deleteVertexArrayOES(ownVertexArray);
    }
    readFramebuffer = quadBuffer = copyPass = reconstructPass = null;
  }

  try {
    quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    copyPass = { program: program("copy", copySource) };
    copyPass.tSource = gl.getUniformLocation(copyPass.program, "tSource");
    reconstructPass = { program: program("reconstruct", sources.reconstruct) };
    for (const name of ["tCurrent", "tFlow", "resolution", "levelSize", "uvScale", "strength"]) {
      reconstructPass[name] = gl.getUniformLocation(reconstructPass.program, name);
    }
    fieldSupport = chooseFieldSupport();
    readFramebuffer = gl.createFramebuffer();
  } catch (error) {
    dispose();
    restoreState(initialState);
    throw error;
  }
  restoreState(initialState);

  return {
    copy,
    readTexture,
    readScaledPair,
    uploadField,
    renderBlur,
    prepareState,
    saveState,
    restoreState,
    dispose,
  };
}

module.exports = { create };
