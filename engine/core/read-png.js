import { CLEAR, KEEP, MAX_FRAMES, RESTORE, Shrink, checkSide, damaged, fitSize, lift, play, shrinkRoom, tooLarge } from './read-shared.js';
import { give, grab, kernel, mark, open, release, take } from '../kernel/index.js';

const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
const CHANNELS = [1, 0, 3, 1, 2, 0, 4];
const DEPTHS = [[1, 2, 4, 8, 16], [], [8, 16], [1, 2, 4, 8], [8, 16], [], [8, 16]];

const u32 = (u8, p) => (u8[p] << 24 | u8[p + 1] << 16 | u8[p + 2] << 8 | u8[p + 3]) >>> 0;
const u16 = (u8, p) => u8[p] << 8 | u8[p + 1];
const tagAt = (u8, p) => String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]);

export function pngSize(u8) {
  if (u8.length < 33 || tagAt(u8, 12) !== 'IHDR') throw damaged('PNG');
  return { w: u32(u8, 16), h: u32(u8, 20) };
}

function scan(u8) {
  const { w, h } = pngSize(u8);
  const depth = u8[24], type = u8[25], woven = u8[28];
  if (type > 6 || !DEPTHS[type].includes(depth) || u8[26] || u8[27] || woven > 1) throw damaged('PNG');
  const bits = CHANNELS[type] * depth;
  const png = { w, h, depth, type, woven, bits, step: Math.max(1, bits >> 3), table: null, r: -1, g: -1, b: -1, clear: false, still: [], steps: [] };
  let pal = -1, count = 0, trns = -1, extra = 0, animated = false, frame = null;
  for (let p = 33; p + 8 <= u8.length;) {
    const size = u32(u8, p), tag = tagAt(u8, p + 4), at = p + 8, end = at + size;
    if (end > u8.length) {
      // A cut-off animation still has whole frames; a cut-off picture fails in inflate.
      if (tag === 'IDAT') png.still.push([at, u8.length]);
      if (tag === 'IDAT' || tag === 'fdAT') { if (frame) png.steps.pop(); frame = null; }
      break;
    }
    if (tag === 'PLTE') { pal = at; count = Math.min(256, Math.floor(size / 3)); }
    else if (tag === 'tRNS') { trns = at; extra = size; }
    else if (tag === 'acTL') animated ||= png.still.length === 0; // after the picture it does not count
    else if (tag === 'fcTL' && animated && size >= 26) {
      if (png.steps.length === MAX_FRAMES) throw tooLarge('This PNG has too many frames. Send a shorter copy.');
      frame = { w: u32(u8, at + 4), h: u32(u8, at + 8), x: u32(u8, at + 12), y: u32(u8, at + 16), dispose: KEEP, opaque: false, delay: 0, parts: [], over: u8[at + 25] === 1 };
      if (!frame.w || !frame.h || frame.x + frame.w > w || frame.y + frame.h > h) throw damaged('PNG');
      // The frame that the main picture belongs to covers everything.
      if (png.still.length === 0 && (frame.w !== w || frame.h !== h)) throw damaged('PNG');
      const den = u16(u8, at + 22) || 100, ms = Math.round(u16(u8, at + 20) * 1000 / den), kind = u8[at + 24];
      frame.delay = ms <= 10 ? 100 : ms; // browsers slow these down the same way
      frame.dispose = kind === 1 || (kind === 2 && png.steps.length === 0) ? CLEAR : kind === 2 ? RESTORE : KEEP;
      png.steps.push(frame);
    } else if (tag === 'IDAT') {
      png.still.push([at, end]);
      if (frame) frame.parts.push([at, end]);
    } else if (tag === 'fdAT' && frame && size > 4) frame.parts.push([at + 4, end]);
    else if (tag === 'IEND') break;
    p = end + 4;
  }

  if (type === 3 || (type === 0 && depth <= 8)) {
    // Small grey samples go through the same lookup as palette colours.
    const table = png.table = new Int32Array(256).fill(-0x1000000), top = (1 << depth) - 1;
    if (type === 3) {
      if (count === 0) throw damaged('PNG');
      for (let i = 0; i < count; i++) {
        const a = trns >= 0 && i < extra ? u8[trns + i] : 255, q = pal + i * 3;
        table[i] = a << 24 | u8[q + 2] << 16 | u8[q + 1] << 8 | u8[q];
      }
      png.clear = trns >= 0;
    } else {
      for (let i = 0; i <= top; i++) table[i] = -0x1000000 | Math.round(i * 255 / top) * 0x10101;
      if (trns >= 0 && extra >= 2) { table[u16(u8, trns) & top] &= 0xffffff; png.clear = true; }
    }
  } else if (type === 0 && trns >= 0 && extra >= 2) {
    png.r = u16(u8, trns); png.clear = true;
  } else if (type === 2 && trns >= 0 && extra >= 6) {
    const top = (1 << depth) - 1;
    png.r = u16(u8, trns) & top; png.g = u16(u8, trns + 2) & top; png.b = u16(u8, trns + 4) & top; png.clear = true;
  } else if (type >= 4) png.clear = true;
  for (const s of png.steps) s.opaque = !s.over || !png.clear;
  return png;
}

const rowBytes = (png, w) => Math.ceil(w * png.bits / 8);

function rawSize(png, w, h) {
  if (!png.woven) return (rowBytes(png, w) + 1) * h;
  let sum = 0;
  for (const [x, y, dx, dy] of ADAM7) {
    const pw = Math.ceil((w - x) / dx), ph = Math.ceil((h - y) / dy);
    if (pw > 0 && ph > 0) sum += (rowBytes(png, pw) + 1) * ph;
  }
  return sum;
}

async function inflate(u8, parts, size, env) {
  let packed;
  if (parts.length === 1) packed = u8.subarray(parts[0][0], parts[0][1]);
  else {
    let n = 0;
    for (const [a, b] of parts) n += b - a;
    if (n === 0) throw damaged('PNG');
    packed = new Uint8Array(n);
    n = 0;
    for (const [a, b] of parts) { packed.set(u8.subarray(a, b), n); n += b - a; }
  }
  let raw;
  // The second argument lets env.inflate stop a zip bomb early; a few files carry stray bytes at the end.
  try { raw = await env.inflate(packed, size + 1024); } catch { throw damaged('PNG'); }
  if (!raw || raw.length < size) throw damaged('PNG');
  return raw;
}

// In place. `at` is the first row's filter byte.
function unfilter(raw, at, bytes, rows, bpp) {
  for (let y = 0; y < rows; y++) {
    const kind = raw[at], start = at + 1, end = start + bytes, head = Math.min(start + bpp, end);
    const up = start - bytes - 1;
    let i = start, j = up;
    if (kind === 1) {
      for (i = head; i < end; i++) raw[i] += raw[i - bpp];
    } else if (kind === 2) {
      if (y > 0) for (; i < end; i++, j++) raw[i] += raw[j];
    } else if (kind === 3) {
      if (y > 0) {
        for (; i < head; i++, j++) raw[i] += raw[j] >> 1;
        for (; i < end; i++, j++) raw[i] += raw[i - bpp] + raw[j] >> 1;
      } else for (i = head; i < end; i++) raw[i] += raw[i - bpp] >> 1;
    } else if (kind === 4) {
      if (y > 0) {
        for (; i < head; i++, j++) raw[i] += raw[j];
        for (; i < end; i++, j++) {
          const a = raw[i - bpp], b = raw[j], c = raw[j - bpp];
          const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - c - c);
          raw[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
      } else for (i = head; i < end; i++) raw[i] += raw[i - bpp];
    } else if (kind !== 0) throw damaged('PNG');
    at = end;
  }
  return at;
}

// One row of samples to RGBA. `to` and `gap` count pixels; gap > 1 only for Adam7.
function expand(png, raw, p, w, px, to, gap) {
  const { type, depth, table, r: kr, g: kg, b: kb } = png;
  if (table !== null) {
    if (depth === 8) for (let i = 0; i < w; i++, to += gap) px[to] = table[raw[p + i]];
    else {
      const mask = (1 << depth) - 1, top = 8 - depth;
      for (let i = 0, bit = 0; i < w; i++, bit += depth, to += gap) px[to] = table[raw[p + (bit >> 3)] >> top - (bit & 7) & mask];
    }
  } else if (type === 6) {
    if (depth === 8) for (let i = 0; i < w; i++, p += 4, to += gap) px[to] = raw[p + 3] << 24 | raw[p + 2] << 16 | raw[p + 1] << 8 | raw[p];
    else for (let i = 0; i < w; i++, p += 8, to += gap) px[to] = raw[p + 6] << 24 | raw[p + 4] << 16 | raw[p + 2] << 8 | raw[p];
  } else if (type === 2) {
    if (depth === 8) {
      if (kr < 0) for (let i = 0; i < w; i++, p += 3, to += gap) px[to] = -0x1000000 | raw[p + 2] << 16 | raw[p + 1] << 8 | raw[p];
      else {
        const key = kb << 16 | kg << 8 | kr;
        for (let i = 0; i < w; i++, p += 3, to += gap) {
          const c = raw[p + 2] << 16 | raw[p + 1] << 8 | raw[p];
          px[to] = c === key ? c : c | -0x1000000;
        }
      }
    } else {
      for (let i = 0; i < w; i++, p += 6, to += gap) {
        const c = raw[p + 4] << 16 | raw[p + 2] << 8 | raw[p];
        px[to] = u16(raw, p) === kr && u16(raw, p + 2) === kg && u16(raw, p + 4) === kb ? c : c | -0x1000000;
      }
    }
  } else if (type === 4) {
    const wide = depth >> 3;
    for (let i = 0; i < w; i++, p += 2 * wide, to += gap) px[to] = raw[p + wide] << 24 | raw[p] * 0x10101;
  } else {
    for (let i = 0; i < w; i++, p += 2, to += gap) {
      const c = raw[p] * 0x10101;
      px[to] = u16(raw, p) === kr ? c : c | -0x1000000;
    }
  }
}

function paint(png, raw, w, h, px, base, stride) {
  if (!png.woven) {
    const bytes = rowBytes(png, w);
    unfilter(raw, 0, bytes, h, png.step);
    for (let y = 0; y < h; y++) expand(png, raw, y * (bytes + 1) + 1, w, px, base + y * stride, 1);
    return;
  }
  let at = 0;
  for (const [x, y, dx, dy] of ADAM7) {
    const pw = Math.ceil((w - x) / dx), ph = Math.ceil((h - y) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const bytes = rowBytes(png, pw), end = unfilter(raw, at, bytes, ph, png.step);
    for (let r = 0; r < ph; r++) expand(png, raw, at + r * (bytes + 1) + 1, pw, px, base + (y + r * dy) * stride + x, dx);
    at = end;
  }
}

function blend(top, w, h, px, bytes, base, stride) {
  const src = new Uint8Array(top.buffer);
  for (let y = 0; y < h; y++) {
    let s = y * w, p = base + y * stride;
    for (let x = 0; x < w; x++, s++, p++) {
      const c = top[s], a = c >>> 24, under = px[p] >>> 24;
      if (a === 0) continue;
      if (a === 255 || under === 0) { px[p] = c; continue; }
      const rest = under * (255 - a), sum = a * 255 + rest, i = s * 4, o = p * 4;
      bytes[o] = (src[i] * a * 255 + bytes[o] * rest) / sum;
      bytes[o + 1] = (src[i + 1] * a * 255 + bytes[o + 1] * rest) / sum;
      bytes[o + 2] = (src[i + 2] * a * 255 + bytes[o + 2] * rest) / sum;
      bytes[o + 3] = sum / 255;
    }
  }
}

// The compiled way from unpacked rows to a picture. `canvas` is given for a frame of an animation, which
// is painted at `base`. Returns null when it has to be done in JavaScript.
function compiled(png, raw, w, h, size, canvas = null, base = 0, stride = w, soft = false) {
  const x = kernel(), rows = rawSize(png, w, h), resized = size.w !== w || size.h !== h;
  const streamed = resized && !canvas && !png.woven; // row by row, never the whole picture
  const target = canvas ? canvas.byteLength : streamed ? w * 4 : w * h * 4, small = size.w * size.h * 4;
  if (!x?.rd_png || w > 65535 || !open(rows + 1200 + target + (soft ? w * h * 4 : 0) + (resized ? small + shrinkRoom(size.w) : 0))) return null;
  const from = mark();
  try {
    const data = give(raw.subarray(0, rows)), table = png.table ? give(png.table) : 0;
    const { type, depth, r, g, b } = png, damage = () => { throw damaged('PNG'); };
    if (canvas) {
      const px = give(canvas), to = px + base * 4, layer = soft ? grab(w * h * 4) : to;
      x.rd_png(data, w, h, type, depth, png.woven, table, r, g, b, layer, soft ? w : stride) || damage();
      if (soft) x.rd_blend(layer, w, h, to, stride);
      return take(px, canvas);
    }
    if (!streamed) {
      const px = grab(target);
      x.rd_png(data, w, h, type, depth, png.woven, table, r, g, b, px, w) || damage();
      if (!resized) return lift(px, target);
      const out = grab(small);
      x.rd_shrink(px, w, h, size.w, size.h, grab(shrinkRoom(size.w)), out);
      return lift(out, small);
    }
    const line = grab(target), out = grab(small);
    x.rd_png_small(data, w, h, type, depth, table, r, g, b, !png.clear, line, size.w, size.h, grab(shrinkRoom(size.w)), out) || damage();
    return lift(out, small);
  } finally { release(from); }
}

export async function readPng(u8, env, opts) {
  const png = scan(u8), { w, h } = png;
  const steps = png.steps.filter(s => s.parts.length > 0);
  if (steps.length > 0) {
    let layer = null;
    return play(w, h, steps, opts, async (s, px, bytes) => {
      const raw = await inflate(u8, s.parts, rawSize(png, s.w, s.h), env), base = s.y * w + s.x;
      if (compiled(png, raw, s.w, s.h, s, px, base, w, !s.opaque)) return;
      if (s.opaque) return paint(png, raw, s.w, s.h, px, base, w);
      if (layer === null || layer.length < s.w * s.h) layer = new Int32Array(s.w * s.h);
      paint(png, raw, s.w, s.h, layer, 0, s.w);
      blend(layer, s.w, s.h, px, bytes, base, w);
    });
  }

  const raw = await inflate(u8, png.still, rawSize(png, w, h), env);
  const size = fitSize(w, h, opts.max);
  let d = compiled(png, raw, w, h, size);
  if (d) return { w: size.w, h: size.h, frames: [d], delays: [100] };
  if (size.w === w && size.h === h) {
    d = new Uint8ClampedArray(w * h * 4);
    paint(png, raw, w, h, new Int32Array(d.buffer), 0, w);
  } else {
    const shrink = new Shrink(w, h, size.w, size.h);
    if (png.woven) {
      const px = new Int32Array(w * h);
      paint(png, raw, w, h, px, 0, w);
      d = shrink.whole(new Uint8ClampedArray(px.buffer));
    } else {
      const line = new Int32Array(w), view = new Uint8Array(line.buffer), bytes = rowBytes(png, w);
      unfilter(raw, 0, bytes, h, png.step);
      shrink.begin(!png.clear);
      for (let y = 0; y < h; y++) {
        expand(png, raw, y * (bytes + 1) + 1, w, line, 0, 1);
        shrink.row(view, 0);
      }
      d = shrink.out;
    }
  }
  return { w: size.w, h: size.h, frames: [d], delays: [100] };
}
