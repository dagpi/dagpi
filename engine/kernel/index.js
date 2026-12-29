// The heavy loops in WebAssembly, compiled from the C files next to this one by build/kernel.mjs.
// Freshly started JavaScript is slow for its first dozen pictures, and on a server most pictures are
// among the first dozen. Compiled code is not. Every loop also exists in JavaScript and gives the same
// bytes, so the engine works where start() was never called or a picture is too large for this memory.
//
// How a loop is moved:
//   const x = kernel();
//   if (x?.name && open(bytes)) {        // bytes: everything this call will grab, give and lend
//     const from = mark(), at = give(array);
//     x.name(at, ...);
//     take(at, array);
//     release(from);                     // keeps what was lent, so lend first and grab afterwards
//     return;
//   }
//   ...the same in JavaScript
//
// Addresses are good until the next open() or await. Views from bytes() and ints() are good until the
// next open().

const ROOM = 40 << 20; // more than this is left to JavaScript
let x = null, first = 0, top = 0, epoch = 0, u8 = null, u32 = null;

const look = () => {
  u8 = new Uint8Array(x.memory.buffer);
  u32 = new Uint32Array(x.memory.buffer);
};

/** module: a WebAssembly.Module made from kernel.wasm. */
export function start(module) {
  x = new WebAssembly.Instance(module, {}).exports;
  first = top = x.__heap_base.value + 15 & ~15;
  epoch++;
  look();
}
export function stop() { x = null; }

/** The compiled functions, or null. */
export const kernel = () => x;

/** Makes room for one call. False: too much, use JavaScript. */
export function open(size) {
  size += 256; // for the gaps between blocks
  if (size > ROOM) return false;
  if (top + size > first + ROOM) { top = first; epoch++; }
  const missing = top + size - u8.length;
  if (missing > 0) {
    try { x.memory.grow(Math.ceil(missing / 65536)); } catch { return false; }
    look();
  }
  return true;
}

/** A block of memory, not cleared. Starts at a multiple of 16. */
export function grab(size) {
  const at = top;
  top = at + size + 15 & ~15;
  return at;
}
export const mark = () => top;
export const release = to => { top = to; };

export const bytes = () => u8;
export const ints = () => u32;

const raw = a => (a instanceof Uint8Array ? a : new Uint8Array(a.buffer, a.byteOffset, a.byteLength));

/** Copies a typed array in. */
export function give(array) {
  const at = grab(array.byteLength);
  u8.set(raw(array), at);
  return at;
}

/** Copies a typed array in once and finds it there again. `holder` is any object that belongs to it. */
export function lend(holder, array) {
  if (holder.lentAt !== epoch) {
    holder.lentTo = give(array);
    holder.lentAt = epoch;
  }
  return holder.lentTo;
}

/** Fills a typed array from an address. */
export function take(at, array) {
  raw(array).set(u8.subarray(at, at + array.byteLength));
  return array;
}
