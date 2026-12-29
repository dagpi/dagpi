// GIF89a, PNG and APNG writers, plus fit(), which brings a clip under a size limit.

import { EngineError } from './error.js';
import { isOpaque, resize } from './pixels.js';
import { kernelQuantize, quantize, words } from './palette.js';
import { bytes, give, grab, ints, kernel, mark, open, release } from '../kernel/index.js';

class Bytes {
  // room: memory to start in, when it is large enough. done() copies, so it can serve again.
  constructor(size, room = null) {
    this.b = room && room.length >= size ? room : new Uint8Array(size);
    this.n = 0;
  }
  // Room for `more` bytes. Callers that write raw bytes call this first.
  ensure(more) {
    if (this.n + more <= this.b.length) return;
    const b = new Uint8Array(Math.max(this.n + more, this.b.length * 2));
    b.set(this.b.subarray(0, this.n));
    this.b = b;
  }
  u8(v) { this.ensure(1); this.b[this.n++] = v; }
  le16(v) { this.u8(v & 255); this.u8(v >> 8); }
  be16(v) { this.u8(v >> 8); this.u8(v & 255); }
  be32(v) { this.be16(v >>> 16); this.be16(v & 0xffff); }
  text(s) { for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i)); }
  put(a) { this.ensure(a.length); this.b.set(a, this.n); this.n += a.length; }
  done() { return this.b.slice(0, this.n); }
}

// Whole ticks of `unit` ms per frame. The rounding error is carried along, so
// the clip keeps its length. Falls no lower than `least` ticks.
function ticks(delays, unit, least) {
  let clock = 0, spent = 0;
  return delays.map((ms) => {
    clock += Math.max(0, ms || 0) / unit;
    const t = Math.min(65535, Math.max(least, Math.round(clock - spent)));
    spent += t;
    if (spent > clock + 1) spent = clock;
    return t;
  });
}

const bitsFor = (count) => {
  let bits = 1;
  while (1 << bits < count) bits++;
  return bits;
};

// The box of pixels that frame `cur` has to draw, written into `box` as
// x0, y0, x1, y1 (end exclusive). A pixel counts when it differs from the
// canvas, or when `next` needs it gone. Returns true in the second case.
function changes(cur, base, next, clear, w, h, box) {
  const n = w * h, x = kernel();
  if (x?.wr_changes && next === null && cur.BYTES_PER_ELEMENT === 4 && open(n * 8 + 16)) {
    // Pixels of four bytes: the same search over rows four times as wide.
    const from = mark(), told = grab(16);
    x.wr_changes(give(cur), give(base), 0, 0, w * 4, h, told);
    const [x0, y0, x1, y1] = ints().subarray(told >> 2, (told >> 2) + 4);
    box[0] = x0 >> 2; box[1] = y0; box[2] = x1 + 3 >> 2; box[3] = y1;
    release(from);
    return false;
  }
  let erase = false;
  if (next !== null) {
    for (let i = 0; i < n && !erase; i++) erase = next[i] === clear && cur[i] !== clear;
  }
  const gone = erase ? next : null;
  let i = 0, end = n - 1;
  while (i < n && !touched(cur, base, gone, clear, i)) i++;
  if (i === n) { box.fill(0); return false; }
  while (!touched(cur, base, gone, clear, end)) end--;
  const y0 = (i / w) | 0, y1 = ((end / w) | 0) + 1;
  let x0 = w, x1 = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    for (let x = 0; x < x0; x++) if (touched(cur, base, gone, clear, row + x)) { x0 = x; break; }
    for (let x = w - 1; x >= x1; x--) if (touched(cur, base, gone, clear, row + x)) { x1 = x + 1; break; }
  }
  box[0] = x0; box[1] = y0; box[2] = x1; box[3] = y1;
  return erase;
}

function touched(cur, base, gone, clear, i) {
  return cur[i] !== base[i] || (gone !== null && gone[i] === clear && cur[i] !== clear);
}

const dict = new Int32Array(16384); // key << 12 | code, 0 when empty

// LZW for the box of `cur`. Pixels equal to `base` may be written as `clear`;
// whichever of the two continues the current string is taken. base is null
// when every pixel has to be written.
function lzw(out, cur, base, clear, w, x0, y0, x1, y1, depth) {
  const CLEAR = 1 << depth, END = CLEAR + 1;
  out.ensure(((x1 - x0) * (y1 - y0) * 3 >> 1) * 1.005 + 1024 | 0);
  const b = out.b;
  let n = out.n;
  b[n++] = depth;
  let block = n++, used = 0;
  let bits = depth + 1, next = END + 1, acc = CLEAR, held = bits, string = -1;
  dict.fill(0);
  for (let y = y0; y < y1; y++) {
    for (let i = y * w + x0, end = y * w + x1; i < end; i++) {
      let k = cur[i], h = 0, e = 0;
      if (base !== null && base[i] === k && k !== clear) {
        // Try transparent first, then the colour itself.
        if (string < 0) { string = clear; continue; }
        const key = (string << 8) | clear;
        h = Math.imul(key, 0x9e3779b1) >>> 18;
        while ((e = dict[h]) !== 0 && e >>> 12 !== key) h = (h + 1) & 16383;
        if (e !== 0) { string = e & 4095; continue; }
        const own = (string << 8) | k;
        let h2 = Math.imul(own, 0x9e3779b1) >>> 18;
        while ((e = dict[h2]) !== 0 && e >>> 12 !== own) h2 = (h2 + 1) & 16383;
        if (e !== 0) { string = e & 4095; continue; }
        k = clear;
      } else {
        if (string < 0) { string = k; continue; }
        const key = (string << 8) | k;
        h = Math.imul(key, 0x9e3779b1) >>> 18;
        while ((e = dict[h]) !== 0 && e >>> 12 !== key) h = (h + 1) & 16383;
        if (e !== 0) { string = e & 4095; continue; }
      }
      acc |= string << held;
      held += bits;
      while (held > 7) {
        b[n++] = acc & 255;
        acc >>>= 8;
        held -= 8;
        if (++used === 255) { b[block] = 255; block = n++; used = 0; }
      }
      if (next < 4096) {
        dict[h] = (((string << 8) | k) << 12) | next;
        if (next === 1 << bits) bits++;
        next++;
      } else {
        acc |= CLEAR << held;
        held += bits;
        while (held > 7) {
          b[n++] = acc & 255;
          acc >>>= 8;
          held -= 8;
          if (++used === 255) { b[block] = 255; block = n++; used = 0; }
        }
        dict.fill(0);
        bits = depth + 1;
        next = END + 1;
      }
      string = k;
    }
  }
  // The decoder adds one more entry when it reads the last string, so the end
  // code can already be one bit wider.
  for (let last = 0; last < 2; last++) {
    acc |= (last ? END : string) << held;
    held += bits;
    if (last) held += 7; // flush the remainder
    while (held > 7) {
      b[n++] = acc & 255;
      acc >>>= 8;
      held -= 8;
      if (++used === 255) { b[block] = 255; block = n++; used = 0; }
    }
    if (next < 4096 && next === 1 << bits) bits++;
  }
  b[block] = used;
  if (used) b[n++] = 0;
  out.n = n;
}

// Adds a transparent entry when the palette has room for one.
function addClear(q) {
  if (q.transparent < 0 && q.count < 256) {
    q.transparent = q.count++;
    q.alpha[q.transparent] = 0;
    return true;
  }
  return false;
}

// More than one frame needs a transparent entry for the pixels that stay.
const roomFor = (clip, colours) => (clip.frames.length > 1 ? Math.min(255, colours) : colours);

/** colours counts opaque entries. */
export async function gif(clip, { colours = 255, matte = null, loop = 0, dither } = {}, env) {
  return makeGif(clip, { colours: roomFor(clip, colours), matte, dither }, loop).bytes;
}

// Reduces and writes a clip. `used` is how many colours it came to.
function makeGif(clip, options, loop) {
  const { w, h, frames: { length: total }, delays = [] } = clip, x = kernel(), size = w * h;
  // LZW never writes more than 12 bits a pixel, a length for every 255 bytes and one full table's worth of codes.
  const most = Math.ceil(total * (size * 1.51 + 1024)) + 1024;
  const q = x?.wr_gif && total ? kernelQuantize(clip, options, size + total * 4 + 1024, most) : null;
  if (!q) {
    const plain = quantize(clip, options), used = plain.count;
    return { bytes: writeGif(clip, plain, loop), used };
  }
  const used = q.count, solid = q.transparent < 0;
  if (total > 1) addClear(q);
  const cs = Int32Array.from(ticks(clip.frames.map((_, i) => delays[i] ?? 100), 10, 2));
  const n = x.wr_gif(q.spare, q.at, give(cs), total, w, h, q.transparent, solid, bitsFor(q.count), give(q.palette), loop, grab(size));
  release(q.from);
  return { bytes: bytes().slice(q.spare, q.spare + n), used };
}

// Writing a GIF never waits, so all of them can share one desk.
const DESK = 4 << 20;
let desk = null;

function writeGif({ w, h, frames: { length: total }, delays = [] }, q, loop) {
  const { frames, palette } = q;
  // Without see-through pixels in the picture nothing ever has to be erased.
  const solid = q.transparent < 0;
  if (total > 1) addClear(q);
  const clear = q.transparent;
  const depth = Math.max(2, bitsFor(q.count));
  const cs = ticks(frames.map((_, i) => delays[i] ?? 100), 10, 2);
  const out = new Bytes(2048 + w * h * Math.min(total, 8), desk);
  out.text('GIF89a');
  out.le16(w);
  out.le16(h);
  out.u8(0xf0 | (bitsFor(q.count) - 1));
  out.u8(clear < 0 ? 0 : clear);
  out.u8(0);
  out.put(palette.subarray(0, 3 << bitsFor(q.count)));
  if (total > 1) {
    out.put([0x21, 0xff, 11]);
    out.text('NETSCAPE2.0');
    out.put([3, 1]);
    out.le16(loop);
    out.u8(0);
  }

  const box = new Int32Array([0, 0, w, h]);
  let base = null, scratch = null, delayAt = 0, held = 0, erased = false;
  for (let f = 0; f < total; f++) {
    const cur = frames[f];
    const next = !solid && f + 1 < total ? frames[f + 1] : null;
    let erase = false;
    if (base) erase = changes(cur, base, next, clear, w, h, box);
    else if (next) erase = changes(cur, cur, next, clear, w, h, box);
    if (!base) box.set([0, 0, w, h]);
    const [x0, y0, x1, y1] = box;
    if (x1 <= x0 && !erased && held + cs[f] <= 65535) {
      // Nothing moved: the frame on screen stays longer.
      held += cs[f];
      out.b[delayAt] = held & 255;
      out.b[delayAt + 1] = held >> 8;
      continue;
    }
    const empty = x1 <= x0;
    const l = empty ? 0 : x0, t = empty ? 0 : y0, r = empty ? 1 : x1, b = empty ? 1 : y1;
    held = cs[f];
    out.put([0x21, 0xf9, 4, ((erase ? 2 : 1) << 2) | (clear < 0 ? 0 : 1)]);
    delayAt = out.n;
    out.le16(held);
    out.u8(clear < 0 ? 0 : clear);
    out.u8(0);
    out.u8(0x2c);
    out.le16(l);
    out.le16(t);
    out.le16(r - l);
    out.le16(b - t);
    out.u8(0);
    lzw(out, cur, clear < 0 ? null : base, clear, w, l, t, r, b, depth);
    base = cur;
    erased = erase;
    if (erase) {
      // The viewer empties this box before the next frame.
      scratch ??= new Uint8Array(w * h);
      scratch.set(cur);
      for (let y = t; y < b; y++) scratch.fill(clear, y * w + l, y * w + r);
      base = scratch;
    }
  }
  out.u8(0x3b);
  if (out.b.length <= DESK) desk = out.b;
  return out.done();
}

const CRC = new Int32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC[i] = c;
}

function chunk(out, name, fill) {
  const at = out.n;
  out.be32(0);
  out.text(name);
  fill?.();
  const end = out.n, b = out.b;
  const c = crcOf(b.subarray(at + 4, end));
  const n = end - at - 8;
  b[at] = n >>> 24; b[at + 1] = n >>> 16; b[at + 2] = n >>> 8; b[at + 3] = n;
  out.be32(~c >>> 0);
}

function crcOf(b) {
  const x = kernel();
  if (x?.wr_crc && b.length > 64 && open(b.length)) {
    const from = mark(), c = x.wr_crc(give(b), b.length);
    release(from);
    return ~c;
  }
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return c;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function header(out, w, h, depth, type) {
  out.put(SIGNATURE);
  chunk(out, 'IHDR', () => {
    out.be32(w);
    out.be32(h);
    out.put([depth, type, 0, 0, 0]);
  });
}

function paletteChunks(out, q) {
  chunk(out, 'PLTE', () => out.put(q.palette.subarray(0, q.count * 3)));
  let n = q.count;
  while (n > 0 && q.alpha[n - 1] === 255) n--;
  if (n) chunk(out, 'tRNS', () => out.put(q.alpha.subarray(0, n)));
}

const depthFor = (count) => (count <= 2 ? 1 : count <= 4 ? 2 : count <= 16 ? 4 : 8);

// Unfiltered rows of palette indexes, packed when there are few colours.
// With `base`, pixels equal to it become `clear`.
function indexRows(cur, base, clear, w, x0, y0, x1, y1, depth) {
  const stride = ((x1 - x0) * depth + 7) >> 3;
  const out = new Uint8Array((stride + 1) * (y1 - y0));
  let n = 0;
  if (depth === 8 && base === null) {
    for (let y = y0; y < y1; y++, n += stride + 1) out.set(cur.subarray(y * w + x0, y * w + x1), n + 1);
    return out;
  }
  for (let y = y0; y < y1; y++) {
    n++;
    let acc = 0, held = 0;
    for (let i = y * w + x0, end = y * w + x1; i < end; i++) {
      const c = base !== null && base[i] === cur[i] ? clear : cur[i];
      if (depth === 8) { out[n++] = c; continue; }
      acc = (acc << depth) | c;
      held += depth;
      if (held === 8) { out[n++] = acc; acc = held = 0; }
    }
    if (held) out[n++] = acc << (8 - held);
  }
  return out;
}

// Rows of RGB or RGBA with the filter that leaves the smallest numbers.
function colourRows(d, w, x0, y0, x1, y1, bpp) {
  const stride = (x1 - x0) * bpp, x = kernel(), size = (stride + 1) * (y1 - y0);
  if (x?.wr_colour_rows && open(d.length + size + stride * 6 + 256)) {
    const from = mark(), at = grab(size);
    x.wr_colour_rows(at, give(d), w, x0, y0, x1, y1, bpp, grab(stride * 6 + 256));
    release(from);
    return bytes().slice(at, at + size);
  }
  const out = new Uint8Array((stride + 1) * (y1 - y0));
  let cur = new Uint8Array(stride + bpp), up = new Uint8Array(stride + bpp);
  const tries = [0, 1, 2, 4].map((type) => ({ type, row: new Uint8Array(stride) }));
  for (let y = y0, n = 0; y < y1; y++) {
    for (let x = x0, i = (y * w + x0) * 4, j = bpp; x < x1; x++, i += 4) {
      const a = d[i + 3];
      // Hidden colour under a transparent pixel only costs bytes.
      cur[j++] = a ? d[i] : 0;
      cur[j++] = a ? d[i + 1] : 0;
      cur[j++] = a ? d[i + 2] : 0;
      if (bpp === 4) cur[j++] = a;
    }
    let best = tries[0], least = Infinity;
    for (const t of tries) {
      const sum = filterRow(t.type, cur, up, bpp, t.row);
      if (sum < least) { least = sum; best = t; }
    }
    out[n++] = best.type;
    out.set(best.row, n);
    n += stride;
    [cur, up] = [up, cur];
  }
  return out;
}

function filterRow(type, cur, up, bpp, row) {
  let sum = 0;
  for (let i = 0, j = bpp; i < row.length; i++, j++) {
    let guess = 0;
    if (type === 1) guess = cur[i];
    else if (type === 2) guess = up[j];
    else if (type === 4) {
      const a = cur[i], b = up[j], c = up[i];
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    const v = (cur[j] - guess) & 255;
    row[i] = v;
    sum += v < 128 ? v : 256 - v;
  }
  return sum;
}

function isSolid(frames) {
  for (const d of frames) {
    if (kernel()?.wr_opaque) {
      if (!isOpaque({ d, w: d.length >> 2, h: 1 })) return false;
      continue;
    }
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return false;
  }
  return true;
}

// Above 4, zlib takes twice the time to save 2 to 4 percent.
const LEVEL = 4;

/** colours: 0 writes full colour. Soft edges keep their alpha either way. */
export async function png(picture, { colours = 256, dither } = {}, env) {
  const { w, h, d } = picture;
  return writePng(picture, colours ? reduced({ w, h, frames: [d] }, { colours, dither }) : null, env);
}

// Palette and rows of a still picture.
function reduced(clip, options) {
  const { w, h } = clip, x = kernel();
  const q = x?.wr_index_rows ? kernelQuantize(clip, { ...options, soft: true }) : null;
  if (!q) return quantize(clip, { ...options, soft: true });
  const depth = depthFor(q.count), size = ((w * depth + 7 >> 3) + 1) * h;
  x.wr_index_rows(q.spare, q.at, 0, 0, w, 0, 0, w, h, depth);
  release(q.from);
  q.rows = bytes().slice(q.spare, q.spare + size);
  return q;
}

async function writePng({ w, h, d }, q, env) {
  const out = new Bytes(4096 + w * h);
  let rows;
  if (!q) {
    const bpp = isSolid([d]) ? 3 : 4;
    header(out, w, h, 8, bpp === 3 ? 2 : 6);
    rows = colourRows(d, w, 0, 0, w, h, bpp);
  } else {
    const depth = depthFor(q.count);
    header(out, w, h, depth, 3);
    paletteChunks(out, q);
    rows = q.rows ?? indexRows(q.frames[0], null, 0, w, 0, 0, w, h, depth);
  }
  const packed = await env.deflate(rows, LEVEL);
  chunk(out, 'IDAT', () => out.put(packed));
  chunk(out, 'IEND');
  return out.done();
}

/** loop: 0 is forever. colours as in png(). */
export async function apng(clip, { colours = 256, loop = 0, dither } = {}, env) {
  if (colours === 0) return writeApng(clip, null, loop, env);
  return writeApng(clip, reducedClip(clip, { colours: roomFor(clip, colours), dither }), loop, env);
}

// Palette and rows of every frame that shows something new. Writing waits between frames and the
// kernel's memory is only good until then, so all rows are taken out first.
function reducedClip(clip, options) {
  const { w, h, delays = [], frames: { length: total } } = clip, x = kernel(), size = w * h;
  const q = x?.wr_changes ? kernelQuantize(clip, { ...options, soft: true }, 512) : null;
  if (!q) return quantize(clip, { ...options, soft: true });
  q.used = q.count;
  if (total > 1) addClear(q);
  const depth = depthFor(q.count), alpha = give(q.alpha), told = grab(16), clear = q.transparent;
  q.shown = pickFrames(total, w, h, ticks(clip.frames.map((_, i) => delays[i] ?? 100), 1, 20), (f, box) => {
    x.wr_changes(q.at + f * size, q.at + (f - 1) * size, 0, clear, w, h, told);
    box.set(ints().subarray(told >> 2, (told >> 2) + 4));
  });
  for (const s of q.shown) {
    const [x0, y0, x1, y1] = s.box, cur = q.at + s.f * size, base = cur - size;
    s.over = s.f > 0 && clear >= 0 && x.wr_can_blend(cur, base, alpha, w, x0, y0, x1, y1) === 1;
    x.wr_index_rows(q.spare, cur, s.over ? base : 0, clear, w, x0, y0, x1, y1, depth);
    s.rows = bytes().slice(q.spare, q.spare + (((x1 - x0) * depth + 7 >> 3) + 1) * (y1 - y0));
  }
  release(q.from);
  return q;
}

// Which frames show anything new, and for how long. compare(f, box) finds what frame f changes.
function pickFrames(total, w, h, ms, compare) {
  const shown = [], box = new Int32Array(4);
  for (let f = 0; f < total; f++) {
    if (f === 0) { shown.push({ f, box: [0, 0, w, h], ms: ms[0] }); continue; }
    const last = shown[shown.length - 1];
    compare(f, box);
    if (box[2] <= box[0]) {
      if (last.ms + ms[f] <= 65535) { last.ms += ms[f]; continue; }
      box.set([0, 0, 1, 1]);
    }
    shown.push({ f, box: [...box], ms: ms[f] });
  }
  return shown;
}

async function writeApng(clip, q, loop, env) {
  const { w, h, delays = [] } = clip;
  const total = clip.frames.length;
  const frames = q ? q.frames ?? [] : clip.frames.map(words);
  const bpp = q || isSolid(clip.frames) ? 3 : 4;
  if (q && !q.shown && total > 1) addClear(q);
  const clear = q ? q.transparent : 0;
  const depth = q ? depthFor(q.count) : 8;
  const ms = ticks(clip.frames.map((_, i) => delays[i] ?? 100), 1, 20);

  const shown = q?.shown ?? pickFrames(total, w, h, ms, (f, box) => changes(frames[f], frames[f - 1], null, clear, w, h, box));

  const out = new Bytes(4096 + w * h * Math.min(total, 4));
  header(out, w, h, depth, q ? 3 : bpp === 3 ? 2 : 6);
  chunk(out, 'acTL', () => { out.be32(shown.length); out.be32(loop); });
  if (q) paletteChunks(out, q);
  let sequence = 0;
  for (const { f, box: [x0, y0, x1, y1], ms: delay, rows: made, over: known } of shown) {
    const cur = frames[f];
    const over = known ?? (q !== null && f > 0 && clear >= 0
      && canBlend(cur, frames[f - 1], q.alpha, w, x0, y0, x1, y1));
    const rows = made ?? (q
      ? indexRows(cur, over ? frames[f - 1] : null, clear, w, x0, y0, x1, y1, depth)
      : colourRows(clip.frames[f], w, x0, y0, x1, y1, bpp));
    chunk(out, 'fcTL', () => {
      out.be32(sequence++);
      out.be32(x1 - x0);
      out.be32(y1 - y0);
      out.be32(x0);
      out.be32(y0);
      out.be16(delay);
      out.be16(1000);
      out.u8(0);
      out.u8(over ? 1 : 0);
    });
    const packed = await env.deflate(rows, LEVEL);
    chunk(out, f ? 'fdAT' : 'IDAT', () => {
      if (f) out.be32(sequence++);
      out.put(packed);
    });
  }
  chunk(out, 'IEND');
  return out.done();
}

// Drawing over the last frame works only when every changed pixel is opaque.
function canBlend(cur, base, alpha, w, x0, y0, x1, y1) {
  for (let y = y0; y < y1; y++) {
    for (let i = y * w + x0, end = y * w + x1; i < end; i++) {
      if (cur[i] !== base[i] && alpha[cur[i]] !== 255) return false;
    }
  }
  return true;
}

const COLOUR_STEPS = [192, 128, 96, 64, 48, 32];

// Every step fit() may take, from best to smallest: fewer frames first, then
// fewer colours, then a smaller picture. `cost` is a rough share of step 0.
// On an exact canvas a smaller picture is only a blurred one, which saves
// little, so there it waits until frames and colours are nearly spent.
function ladder(count, seconds, used, exact) {
  const steps = [{ frames: count, colours: 255, scale: 1 }];
  let { frames, colours, scale } = steps[0];
  const push = () => steps.push({ frames, colours, scale });
  const thin = (rate, least) => {
    const floor = Math.min(count, Math.max(least, Math.ceil(seconds * rate)));
    while (frames > floor) { frames = Math.max(floor, Math.min(frames - 1, Math.round(frames * 0.88))); push(); }
  };
  thin(10, 8);
  for (const c of COLOUR_STEPS) if (c < used) { colours = c; push(); }
  while (!exact && scale > 0.55) { scale *= 0.93; push(); }
  thin(5, 5);
  if (used > 16) { colours = 16; push(); }
  if (exact) thin(3, 4);
  while (scale > 0.15) { scale *= 0.88; push(); }
  thin(1, 1);
  const depth = (c) => (Math.log2(Math.min(c, used)) / Math.log2(used)) ** 1.45;
  for (const s of steps) s.cost = (s.frames / count) * depth(s.colours) * s.scale ** (exact ? 0.3 : 1.9);
  return steps;
}

// Evenly spaced frames; a kept frame takes over the time of the dropped ones.
function thinned(clip, count) {
  const n = clip.frames.length;
  if (count >= n) return clip;
  const frames = [], delays = [];
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i * n) / count), to = Math.floor(((i + 1) * n) / count);
    let ms = 0;
    for (let k = from; k < to; k++) ms += clip.delays[k];
    frames.push(clip.frames[from]);
    delays.push(ms);
  }
  return { ...clip, frames, delays };
}

// A clip a little too long is sped up, at most 1.5 times. The rest is cut off.
function shortened(clip, seconds) {
  const limit = seconds * 1000;
  const length = clip.delays.reduce((a, b) => a + b, 0);
  if (!(length > limit)) return clip;
  const speed = Math.min(1.5, length / limit);
  const frames = [], delays = [];
  let left = limit;
  for (let i = 0; i < clip.frames.length && left > 1e-6; i++) {
    const ms = Math.min(left, clip.delays[i] / speed);
    frames.push(clip.frames[i]);
    delays.push(ms);
    left -= ms;
  }
  return { ...clip, frames, delays };
}

// Viewers slow down anything faster than 20 ms a frame, and the clip would run longer than it says.
// Such frames give their time to the one before them.
function steady(clip) {
  if (clip.frames.length < 2 || clip.delays.every((ms) => ms >= 20)) return clip;
  const frames = [], delays = [];
  for (let i = 0; i < clip.frames.length; i++) {
    const last = delays.length - 1, ms = clip.delays[i], ending = i === clip.frames.length - 1 && ms < 20;
    if (last >= 0 && (delays[last] < 20 - 1e-6 || ending)) { delays[last] += ms; continue; }
    frames.push(clip.frames[i]);
    delays.push(ms);
  }
  return { ...clip, frames, delays };
}

function scaled(clip, w, h) {
  if (w === clip.w && h === clip.h) return clip;
  const frames = clip.frames.map((d) => resize({ w: clip.w, h: clip.h, d }, w, h).d);
  return { ...clip, w, h, frames };
}

// Puts the clip in the middle of a transparent w x h canvas.
function padded(clip, w, h) {
  if (w === clip.w && h === clip.h) return clip;
  const left = (w - clip.w) >> 1, top = (h - clip.h) >> 1;
  const frames = clip.frames.map((d) => {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < clip.h; y++) {
      out.set(d.subarray(y * clip.w * 4, (y + 1) * clip.w * 4), ((top + y) * w + left) * 4);
    }
    return out;
  });
  return { ...clip, w, h, frames };
}

/**
 * Brings a clip under a platform's limits.
 *
 * @param limits bytes, w, h, frames, seconds: all optional
 *               type:  'gif' (default), 'apng' or 'png', also as a MIME type
 *               exact: the file must measure exactly w x h. Default for APNG,
 *                      because Discord refuses any sticker that is not 320x320
 *               square: empty edges make the file as wide as it is high
 *               matte: see gif()
 * @param rounds how many times the clip may be encoded
 * @returns { bytes, clip }
 */
export async function fit(clip, limits, { rounds = 12 } = {}, env) {
  const { bytes: most = Infinity, seconds = Infinity, matte = null } = limits;
  const kind = String(limits.type || 'gif').replace('image/', '');
  const still = kind === 'png';
  const exactSize = limits.exact ?? kind === 'apng';
  let source = still
    ? { ...clip, frames: clip.frames.slice(0, 1), delays: [0] }
    : { ...clip, delays: clip.frames.map((_, i) => clip.delays?.[i] ?? 100) };
  source = steady(shortened(source, seconds));
  source = thinned(source, limits.frames || Infinity);

  const boxW = limits.w || source.w, boxH = limits.h || source.h;
  let ratio = Math.min(boxW / source.w, boxH / source.h);
  if (!exactSize) ratio = Math.min(1, ratio);
  const fullW = Math.max(1, Math.round(source.w * ratio)), fullH = Math.max(1, Math.round(source.h * ratio));

  const attempt = async (step) => {
    let c = thinned(source, step.frames);
    if (step.scale < 1) {
      c = scaled(c, Math.max(1, Math.round(fullW * step.scale)), Math.max(1, Math.round(fullH * step.scale)));
    }
    // An exact canvas keeps its size and loses detail instead.
    if (step.scale === 1 || exactSize) c = scaled(c, fullW, fullH);
    if (exactSize) c = padded(c, boxW, boxH);
    else if (limits.square) { const side = Math.max(c.w, c.h); c = padded(c, side, side); }
    const options = { colours: step.colours, matte };
    if (kind === 'gif') return { ...makeGif(c, options, 0), clip: c };
    const q = still ? reduced(c, options) : reducedClip(c, options), used = q.used ?? q.count;
    const file = still ? await writePng({ w: c.w, h: c.h, d: c.frames[0] }, q, env) : await writeApng(c, q, 0, env);
    return { bytes: file, clip: c, used };
  };

  const top = { frames: source.frames.length, colours: 255, scale: 1 };
  let result = await attempt(top);
  if (result.bytes.length <= most) return { bytes: result.bytes, clip: result.clip };

  const length = source.delays.reduce((a, b) => a + b, 0) / 1000;
  const steps = ladder(source.frames.length, length, Math.max(2, result.used), exactSize);
  let bad = 0, good = steps.length, best = null;
  let measured = 0, size = result.bytes.length;
  for (let round = 1; round < rounds && good - bad > 1; round++) {
    // The last chance aims low; earlier ones can afford to miss.
    const aim = best ? 0.97 : round === rounds - 1 ? 0.8 : 0.93;
    const target = (steps[measured].cost * most * aim) / size;
    let i = bad + 1;
    while (i < good - 1 && steps[i].cost > target) i++;
    // The estimate has pointed at a known neighbour: halve the gap instead.
    if (best && i === good - 1 && good - bad > 3) i = (good + bad) >> 1;
    result = await attempt(steps[i]);
    measured = i;
    size = result.bytes.length;
    if (size <= most) { good = i; best = result; } else bad = i;
    if (best && best.bytes.length > most * 0.9) break;
  }
  if (!best) {
    const kb = Math.floor(most / 1024);
    throw new EngineError(422, `This result does not fit in ${kb} KB. Try a shorter clip or a simpler picture.`);
  }
  return { bytes: best.bytes, clip: best.clip };
}
