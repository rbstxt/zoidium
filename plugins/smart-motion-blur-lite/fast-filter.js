"use strict";

// Generate a row filter for each kernel. Each lane accumulates in tap order
// in double precision, then rounds once when it writes the output.
function create(kernels) {
  if (typeof WebAssembly === "undefined") return null;
  const u = n => n < 128 ? [n] : [128 | (n & 127), ...u(n >>> 7)];
  const section = (id, a) => [id, ...u(a.length), ...a];
  const str = s => [s.length, ...Array.from(s, c => c.charCodeAt(0))];
  const int = 0x7f, double = 0x7c, vector = 0x7b;
  const simd = (...args) => [0xfd, ...u(args[0]), ...args.slice(1)];
  function compile(pair) {
    const bodies = kernels.map(kernel => {
      // Arguments: destination, end, table of source pointers.
      const code = [], emit = (...args) => code.push(...args);
      const get = n => emit(0x20, n), set = n => emit(0x21, n);
      const taps = kernel.length, weight = 3 + taps;
      kernel.forEach((value, k) => {
        get(2); emit(0x28, 2, k * 4); set(3 + k);
        emit(0x44, ...new Uint8Array(new Float64Array([value]).buffer));
        if (pair) emit(...simd(20));
        set(weight + k);
      });
      emit(0x03, 0x40);
      for (let offset = 0; offset < 16; offset += pair ? 8 : 4) {
        get(0);
        for (let k = 0; k < taps; k++) {
          get(3 + k);
          if (pair) emit(...simd(93, 2, offset), ...simd(95));
          else emit(0x2a, 2, offset, 0xbb);
          get(weight + k);
          if (pair) emit(...simd(242));
          else emit(0xa2);
          if (k) emit(...(pair ? simd(240) : [0xa0]));
        }
        if (pair) emit(...simd(94), ...simd(91, 2, offset, 0));
        else emit(0xb6, 0x38, 2, offset);
      }
      for (let k = 0; k <= taps; k++) {
        const ptr = k ? 2 + k : 0;
        get(ptr); emit(0x41, 16, 0x6a); set(ptr);
      }
      get(0); get(1); emit(0x49, 0x0d, 0, 0x0b, 0x0b);
      return [2, taps, int, taps, pair ? vector : double, ...code];
    });
    const n = bodies.length;
    const binary = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0,
      ...section(1, [1, 0x60, 3, int, int, int, 0]), ...section(3, [n, ...bodies.map(() => 0)]),
      ...section(5, [1, 0, 1]),
      ...section(7, [n + 1, ...kernels.flatMap((k, j) => [...str("run" + k.length), 0, j]), ...str("memory"), 2, 0]),
      ...section(10, [n, ...bodies.flatMap(body => [...u(body.length), ...body])])]);
    return new WebAssembly.Instance(new WebAssembly.Module(binary)).exports;
  }
  let wasm;
  try { wasm = compile(true); } catch (_error) {
    try { wasm = compile(false); } catch (_error) { return null; }
  }
  const { memory } = wasm;
  return function filter(a, w, h, kernel, channels, result) {
    const row = w * channels, radius = kernel.length >> 1, pad = radius * channels;
    // Keep only the rows used by the vertical filter. The padded stride
    // lets the final four-wide write extend past an odd row without aliasing.
    const stride = (row + 3) & ~3, temp = 32 + stride + 2 * pad, out = temp + kernel.length * stride;
    const bytes = (out + stride) * 4;
    if (bytes > memory.buffer.byteLength) memory.grow(Math.ceil((bytes - memory.buffer.byteLength) / 65536));
    const data = new Float32Array(memory.buffer), pointers = new Int32Array(memory.buffer, 0, 32);
    const run = wasm["run" + kernel.length];
    for (let k = 0; k < kernel.length; k++) pointers[k] = (32 + k * channels) * 4;
    const output = data.subarray(out, out + row);
    for (let y = 0; y < h + radius; y++) {
      if (y < h) {
        const start = y * row;
        data.set(a.subarray(start, start + row), 32 + pad);
        for (let k = 0; k < pad; k++) {
          data[32 + k] = a[start + k % channels];
          data[32 + pad + row + k] = a[start + row - channels + k % channels];
        }
        const dest = temp + (y % kernel.length) * stride;
        run(dest * 4, (dest + row) * 4, 0);
      }
      if (y < radius) continue;
      for (let k = 0; k < kernel.length; k++) {
        const src = Math.max(0, Math.min(h - 1, y + k - 2 * radius));
        pointers[16 + k] = (temp + (src % kernel.length) * stride) * 4;
      }
      run(out * 4, (out + row) * 4, 64);
      result.set(output, (y - radius) * row);
    }
    return result;
  };
}
module.exports = { create };
