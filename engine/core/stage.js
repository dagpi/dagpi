import { bytes, give, grab, ints, kernel, lend, mark, open, release } from '../kernel/index.js';
import { rgba, words } from './pixels.js';

// Everything is composited as premultiplied 0xAABBGGRR words, two channels per multiply.
// The stage itself keeps straight alpha, the form files and effects use.
const RB = 0x00ff00ff, AG = 0xff00ff00, HALF = 0x00800080;

// ---- small helpers ----

function finite(name, ...v) {
  for (const x of v) if (!Number.isFinite(x)) throw new TypeError(`${name}: ${x} is not a usable number`);
}

let rowA = new Uint32Array(1024), rowB = new Uint32Array(1024), lineBuf = new Uint32Array(1024);
let colAt = new Int32Array(1024), colFr = new Int32Array(1024), atU = new Int32Array(1024), atV = new Int32Array(1024);
let cover = new Uint8Array(1024);
let area = new Float32Array(4096);
let ink = new Uint8Array(4096);
// `area` and `ink` are clean between two calls, unless the host stopped one of them in the middle.
let halfway = false;
function begin() {
  if (halfway) { area.fill(0); ink.fill(0); }
  halfway = true;
}

function reserve(n) {
  if (n <= rowA.length) return;
  n = n * 1.5 | 0;
  rowA = new Uint32Array(n); rowB = new Uint32Array(n);
  colAt = new Int32Array(n); colFr = new Int32Array(n); atU = new Int32Array(n); atV = new Int32Array(n);
  cover = new Uint8Array(n);
}

// Exact v * m / 255 on all four channels, m in 0..255.
function fade(v, m) {
  let rb = Math.imul(v & RB, m) + HALF | 0;
  let ag = Math.imul(v >>> 8 & RB, m) + HALF | 0;
  rb = rb + (rb >>> 8 & RB) >>> 8 & RB;
  ag = ag + (ag >>> 8 & RB) & AG;
  return (rb | ag) >>> 0;
}

// ---- the compiled loops ----

// The same drawing by kernel/stage.c and shape.c. The stage stays in JavaScript memory because effects
// write to it directly; a call borrows the rows it touches. Coordinates beyond this limit are left to
// JavaScript, where numbers do not run out.
const FAR = 1e7;

let view = null;
const floats = () => {
  const { buffer } = bytes();
  if (view?.buffer !== buffer) view = new Float64Array(buffer);
  return view;
};

// Rows y0 to y1 of the stage.
function borrow(stage, y0, y1) {
  const rows = stage.px.subarray(y0 * stage.w, (y1 + 1) * stage.w), at = grab(rows.byteLength);
  ints().set(rows, at >> 2);
  return { rows, at };
}
const giveBack = ({ rows, at }) => rows.set(ints().subarray(at >> 2, (at >> 2) + rows.length));
const rowsSize = (stage, y0, y1) => (y1 - y0 + 1) * stage.w * 4 + 64;

// Pic in stage.c, before anything is known about the picture.
const UNSEEN = new Int32Array(5);

// Settled pictures and their reduced copies stay in the kernel's memory. Call this before grabbing
// anything that is to be released, and for settled pictures first.
function reduced(x, pic, lx, ly) {
  const cache = kept.get(pic), src = cache ? lend(pic, pic.d) : give(pic.d), at = cache ? lend(cache, UNSEEN) : give(UNSEEN);
  const from = mark();
  grab(x.st_level(at, pic.w, pic.h, src, lx, ly, from) - from);
  return at;
}

// Memory for a picture and its copies: a chain of halvings, or every combination of them.
const chainSize = (pic, l) => pic.w * pic.h * (l ? 12 : 8) + (pic.w + pic.h + 40) * (l + 4) * 4;
const allSize = pic => {
  const sum = n => { let all = 8; for (; n > 1; n = n + 1 >> 1) all += n; return all; };
  return pic.w * pic.h * 4 + sum(pic.w) * sum(pic.h) * 4 + 256 * 64;
};
const fits = pic => pic.w < 32768 && pic.h < 32768;

// ---- reduced copies ----

// Pictures that will not change any more keep their reduced copies between frames.
const kept = new WeakMap();
export function settle(pic) {
  if (!kept.has(pic)) kept.set(pic, new Map());
  return pic;
}

function base(pic) {
  const src = words(pic.d), w = pic.w, h = pic.h, n = w * h;
  let i = 0;
  while (i < n && src[i] >= 0xff000000) i++;
  let p = src, solid = true;
  if (i < n) {
    solid = false;
    p = new Uint32Array(n);
    p.set(src.subarray(0, i));
    for (; i < n; i++) {
      const v = src[i], a = v >>> 24;
      if (a === 255) p[i] = v;
      else if (a !== 0) {
        let rb = Math.imul(v & RB, a) + HALF | 0;
        let g = (v >>> 8 & 255) * a + 128;
        rb = rb + (rb >>> 8 & RB) >>> 8 & RB;
        g = g + (g >>> 8) & 0xff00;
        p[i] = (a << 24 | rb | g) >>> 0;
      }
    }
  }
  return wide({ w, h, p, solid });
}

// Sampling always reads a pixel and its right neighbour, so one pixel wide pictures are doubled.
function wide(level) {
  if (level.w > 1) return level;
  const p = new Uint32Array(level.h * 2);
  for (let y = 0; y < level.h; y++) p[y * 2] = p[y * 2 + 1] = level.p[y];
  return { w: 2, h: level.h, p, solid: level.solid };
}

function halve(from, alongX, alongY) {
  const w = alongX ? from.w + 1 >> 1 : from.w, h = alongY ? from.h + 1 >> 1 : from.h;
  const src = from.p, sw = from.w, p = new Uint32Array(w * h);
  for (let y = 0, o = 0; y < h; y++) {
    const y0 = alongY ? y * 2 : y, y1 = alongY && y0 + 1 < from.h ? y0 + 1 : y0;
    const a = y0 * sw, b = y1 * sw;
    for (let x = 0; x < w; x++, o++) {
      const x0 = alongX ? x * 2 : x, x1 = alongX && x0 + 1 < sw ? x0 + 1 : x0;
      const i = src[a + x0], j = src[a + x1], k = src[b + x0], l = src[b + x1];
      const rb = (i & RB) + (j & RB) + (k & RB) + (l & RB) + 0x00020002 >>> 2 & RB;
      const ag = (i >>> 8 & RB) + (j >>> 8 & RB) + (k >>> 8 & RB) + (l >>> 8 & RB) + 0x00020002 >>> 2 & RB;
      p[o] = (ag << 8 | rb) >>> 0;
    }
  }
  return wide({ w, h, p, solid: from.solid });
}

// Halved lx times across and ly times down. The axes are separate: a squashed avatar is only
// softened in the direction it is squashed in.
function levelOf(cache, pic, lx, ly) {
  const key = lx * 16 + ly;
  let level = cache.get(key);
  if (!level) {
    if (lx === 0 && ly === 0) level = base(pic);
    else if (lx > ly) level = halve(levelOf(cache, pic, lx - 1, ly), true, false);
    else if (ly > lx) level = halve(levelOf(cache, pic, lx, ly - 1), false, true);
    else level = halve(levelOf(cache, pic, lx - 1, ly - 1), true, true);
    cache.set(key, level);
  }
  return level;
}

// First and last column of every row that is not empty. Drawings are mostly margin, so skipping it pays.
function marginsOf(level) {
  if (level.margins) return level.margins;
  const { w, h, p } = level, out = level.margins = new Int32Array(h * 2);
  for (let y = 0; y < h; y++) {
    let a = y * w, b = a + w - 1;
    while (a <= b && p[a] === 0) a++;
    while (b > a && p[b] === 0) b--;
    out[y * 2] = a <= b ? a - y * w : w;
    out[y * 2 + 1] = a <= b ? b - y * w : -1;
  }
  return out;
}

const steps = (scale, size) => {
  let l = 0;
  while (scale > Math.SQRT2 && size > 1) { scale /= 2; size /= 2; l++; }
  return l;
};

const cacheOf = pic => kept.get(pic) || new Map();

// ---- sampling, 16.16 fixed point ----

// Between two words the loops below compute s + (t - s) * f / 256 on two channels at once. A negative
// difference borrows from the channel above and gives it back when s is added.

// A straight row: v is constant, columns come from colAt / colFr, starting at `first`.
function sampleStraight(out, n, src, v, first) {
  const w = src.w, h = src.h, p = src.p;
  const top = (h - 1) * 65536;
  if (v < 0) v = 0; else if (v > top) v = top;
  const y = v >> 16, f = v >> 8 & 255, a = y * w;
  let from = p, at = a;
  if (f !== 0) {
    // Blend the two source rows first; the columns then share the work.
    const b = a + w, l = colAt[first], r = colAt[first + n - 1];
    const lo = l < r ? l : r, hi = (l < r ? r : l) + 1;
    if (lineBuf.length < w) lineBuf = new Uint32Array(w * 2);
    const line = lineBuf;
    for (let x = lo; x <= hi; x++) {
      const s = p[a + x], t = p[b + x];
      if (s === t) { line[x] = s; continue; }
      const s0 = s & RB, s1 = s >>> 8 & RB;
      const rb = (Math.imul((t & RB) - s0, f) + HALF >> 8) + s0 & RB;
      const ag = Math.imul((t >>> 8 & RB) - s1, f) + HALF + (s1 << 8) & AG;
      line[x] = (rb | ag) >>> 0;
    }
    from = line; at = 0;
  }
  for (let i = 0; i < n; i++) {
    const c = at + colAt[first + i], r = colFr[first + i], s = from[c], t = from[c + 1];
    if (r === 0 || s === t) { out[i] = s; continue; }
    const s0 = s & RB, s1 = s >>> 8 & RB;
    const rb = (Math.imul((t & RB) - s0, r) + HALF >> 8) + s0 & RB;
    const ag = Math.imul((t >>> 8 & RB) - s1, r) + HALF + (s1 << 8) & AG;
    out[i] = (rb | ag) >>> 0;
  }
}

function columns(n, u, du, w) {
  const last = (w - 1) * 65536;
  for (let i = 0; i < n; i++) {
    let c = u + i * du;
    c = c < 0 ? 0 : c > last ? last : c;
    let x = c >> 16, f = c >> 8 & 255;
    if (x === w - 1) { x = w - 2; f = 256; }
    colAt[i] = x; colFr[i] = f;
  }
}

// Any other row: column i reads the picture at (atU[i], atV[i]). The body is written out in place
// because words above 2^31 are costly to pass between functions.
function sampleAt(out, n, src) {
  const p = src.p, w = src.w, edge = w - 1, last = (src.h - 1) * 65536;
  for (let i = 0; i < n; i++) {
    const u = atU[i];
    let v = atV[i], x = u >> 16, f = u >> 8 & 255;
    if (u < 0) { x = 0; f = 0; } else if (x >= edge) { x = edge - 1; f = 256; }
    if (v < 0) v = 0; else if (v > last) v = last;
    const g = v >> 8 & 255, a = (v >> 16) * w + x, b = g === 0 ? a : a + w;
    const s = p[a], t = p[a + 1], k = p[b], l = p[b + 1];
    // Inside flat areas and empty margins all four agree.
    if (s === t && k === l && s === k) { out[i] = s; continue; }
    const s0 = s & RB, s1 = s >>> 8 & RB, k0 = k & RB, k1 = k >>> 8 & RB;
    const rb0 = (Math.imul((t & RB) - s0, f) + HALF >> 8) + s0 & RB;
    const ag0 = (Math.imul((t >>> 8 & RB) - s1, f) + HALF >> 8) + s1 & RB;
    const rb1 = (Math.imul((l & RB) - k0, f) + HALF >> 8) + k0 & RB;
    const ag1 = (Math.imul((l >>> 8 & RB) - k1, f) + HALF >> 8) + k1 & RB;
    const rb = (Math.imul(rb1 - rb0, g) + HALF >> 8) + rb0 & RB;
    const ag = Math.imul(ag1 - ag0, g) + HALF + (ag0 << 8) & AG;
    out[i] = (rb | ag) >>> 0;
  }
}

// The same along a straight slanted line. Whole-number steps drift less than 1/100 pixel over a row.
function sampleSlanted(out, n, src, u, v, du, dv) {
  const p = src.p, w = src.w, edge = w - 1, last = (src.h - 1) * 65536;
  let uu = u | 0, vv = v | 0;
  const su = Math.round(du) | 0, sv = Math.round(dv) | 0;
  for (let i = 0; i < n; i++, uu = uu + su | 0, vv = vv + sv | 0) {
    let x = uu >> 16, f = uu >> 8 & 255, y = vv >> 16, g = vv >> 8 & 255;
    if (uu < 0) { x = 0; f = 0; } else if (x >= edge) { x = edge - 1; f = 256; }
    if (vv < 0) { y = 0; g = 0; } else if (vv > last) { y = last >> 16; g = 0; }
    const a = y * w + x, b = g === 0 ? a : a + w;
    const s = p[a], t = p[a + 1], k = p[b], l = p[b + 1];
    if (s === t && k === l && s === k) { out[i] = s; continue; }
    const s0 = s & RB, s1 = s >>> 8 & RB, k0 = k & RB, k1 = k >>> 8 & RB;
    const rb0 = (Math.imul((t & RB) - s0, f) + HALF >> 8) + s0 & RB;
    const ag0 = (Math.imul((t >>> 8 & RB) - s1, f) + HALF >> 8) + s1 & RB;
    const rb1 = (Math.imul((l & RB) - k0, f) + HALF >> 8) + k0 & RB;
    const ag1 = (Math.imul((l >>> 8 & RB) - k1, f) + HALF >> 8) + k1 & RB;
    const rb = (Math.imul(rb1 - rb0, g) + HALF >> 8) + rb0 & RB;
    const ag = Math.imul(ag1 - ag0, g) + HALF + (ag0 << 8) & AG;
    out[i] = (rb | ag) >>> 0;
  }
}

// ---- compositing ----

const inv255 = new Float64Array(256);
for (let a = 1; a < 256; a++) inv255[a] = 255 / a;

// Premultiplied pixel over a straight one, for the cases the row loops do not handle inline.
function overSoft(d, s) {
  const sa = s >>> 24, da = d >>> 24;
  if (da === 0) {
    const f = inv255[sa];
    return (sa << 24 | (s >>> 16 & 255) * f + 0.5 << 16 | (s >>> 8 & 255) * f + 0.5 << 8 | (s & 255) * f + 0.5) >>> 0;
  }
  const back = da * (255 - sa) / 255, a = sa + back, f = 1 / a, k = back;
  const r = ((s & 255) * 255 + (d & 255) * k) * f, g = ((s >>> 8 & 255) * 255 + (d >>> 8 & 255) * k) * f;
  const b = ((s >>> 16 & 255) * 255 + (d >>> 16 & 255) * k) * f;
  return ((a + 0.5 | 0) << 24 | Math.min(255, b + 0.5 | 0) << 16 | Math.min(255, g + 0.5 | 0) << 8 | Math.min(255, r + 0.5 | 0)) >>> 0;
}

function overRow(dst, at, src, n, from = 0) {
  for (let i = from; i < n; i++, at++) {
    const s = src[i];
    if (s >= 0xff000000) { dst[at] = s; continue; }
    if (s === 0) continue;
    const sa = s >>> 24;
    if (sa === 0) continue;
    const d = dst[at];
    if (d >= 0xff000000) {
      const m = 255 - sa;
      let rb = Math.imul(d & RB, m) + HALF | 0, g = (d >>> 8 & 255) * m + 128;
      rb = rb + (rb >>> 8 & RB) >>> 8 & RB;
      g = g + (g >>> 8) & 0xff00;
      dst[at] = ((s & RB) + rb | (s & 0xff00) + g | 0xff000000) >>> 0;
    } else dst[at] = overSoft(d, s);
  }
}

// One flat colour through a row of coverage values.
function inkRow(dst, at, cov, from, n, c) {
  const { rb: crb, g: cg, a: ca, word } = c;
  for (let i = 0; i < n; i++, at++) {
    const m = cov[from + i];
    if (m === 0) continue;
    let sa = m;
    if (ca !== 255) { sa = ca * m + 128; sa = sa + (sa >> 8) >> 8; }
    if (sa === 255) { dst[at] = word; continue; }
    if (sa === 0) continue;
    const d = dst[at], k = 255 - sa;
    if (d >= 0xff000000) {
      let rb = Math.imul(crb, sa) + Math.imul(d & RB, k) + HALF | 0, g = cg * sa + (d >>> 8 & 255) * k + 128;
      rb = rb + (rb >>> 8 & RB) >>> 8 & RB;
      g = g + (g >>> 8) & 0xff00;
      dst[at] = (rb | g | 0xff000000) >>> 0;
    } else if (d < 0x01000000) dst[at] = (sa << 24 | word & 0xffffff) >>> 0;
    else {
      const da = d >>> 24, back = da * k / 255, a = sa + back, f = 1 / a;
      const r = ((crb & 255) * sa + (d & 255) * back) * f + 0.5 | 0, g = (cg * sa + (d >>> 8 & 255) * back) * f + 0.5 | 0;
      const b = ((crb >> 16) * sa + (d >>> 16 & 255) * back) * f + 0.5 | 0;
      dst[at] = ((a + 0.5 | 0) << 24 | b << 16 | g << 8 | r) >>> 0;
    }
  }
}

function paint(colour, alpha) {
  const [r, g, b, a] = rgba(colour);
  const k = Math.round(Math.max(0, Math.min(1, a * alpha)) * 255);
  const R = Math.round(r) & 255, G = Math.round(g) & 255, B = Math.round(b) & 255;
  return { rb: B << 16 | R, g: G, a: k, word: (0xff000000 | B << 16 | G << 8 | R) >>> 0 };
}

const solidLine = new Uint8Array(4096).fill(255);
function fillSpan(dst, at, n, c) {
  if (n <= 0) return;
  if (c.a === 255) dst.fill(c.word, at, at + n);
  else for (let i = 0; i < n; i += 4096) inkRow(dst, at + i, solidLine, 0, Math.min(4096, n - i), c);
}

// ---- exact area coverage for outlines ----

// Mean length of [x, t] over an edge piece whose x runs evenly from a to b.
const reachOf = (t, a, b) => (t <= a ? 0 : t >= b ? t - (a + b) / 2 : (t - a) * (t - a) / (2 * (b - a)));

// Adds the signed area to the right of one edge. Rows are differences, summed up when painted.
function addEdge(x0, y0, x1, y1, w, h, stride) {
  if (y0 === y1) return;
  let sign = 1;
  if (y0 > y1) { let t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; sign = -1; }
  if (y1 <= 0 || y0 >= h) return;
  const slope = (x1 - x0) / (y1 - y0);
  if (y0 < 0) { x0 -= y0 * slope; y0 = 0; }
  if (y1 > h) y1 = h;
  let x = x0;
  for (let y = Math.floor(y0); y < y1; y++) {
    const part = Math.min(y + 1, y1) - Math.max(y, y0), next = x + slope * part, d = part * sign;
    let a = x < next ? x : next, b = x < next ? next : x;
    x = next;
    a = a < 0 ? 0 : a > w ? w : a;
    b = b < 0 ? 0 : b > w ? w : b;
    const row = y * stride;
    let i = Math.floor(a), before = 0, now = 0;
    if (b - a < 1e-6) {
      // Upright piece: no division by its tiny width.
      const f = a - i;
      area[row + i] += d * (1 - f);
      area[row + i + 1] += d * f;
      continue;
    }
    for (; i < b + 1; i++) {
      const after = reachOf(i + 1, a, b);
      area[row + i] += d * (after - 2 * now + before);
      before = now; now = after;
    }
  }
}

// Numbers to the kernel, one list after another.
function givePoints(lists) {
  let n = 0;
  for (const p of lists) n += p.length;
  const at = grab(n * 8), f = floats();
  n = at >> 3;
  for (const p of lists) { f.set(p, n); n += p.length; }
  return at;
}
const listsSize = lists => lists.reduce((n, p) => n + p.length * 8 + 16, 64);

// The part of the stage that shapes with these points can touch, or null. Fails on useless numbers.
function extent(x, stage, points, n, reach, name) {
  const at = grab(40);
  x.st_extent(points, n, at);
  const [x0, y0, x1, y1, sum] = floats().subarray(at >> 3, (at >> 3) + 5);
  finite(name, sum, reach);
  if (Math.max(-x0, -y0, x1, y1, reach) > FAR) return null;
  const left = Math.max(0, Math.floor(x0 - reach)), top = Math.max(0, Math.floor(y0 - reach));
  return { left, top, w: Math.min(stage.w, Math.ceil(x1 + reach)) - left, h: Math.min(stage.h, Math.ceil(y1 + reach)) - top };
}

function outlineByKernel(x, stage, contours, c) {
  const from = mark(), points = givePoints(contours), sizes = give(Int32Array.from(contours, p => p.length));
  const n = contours.reduce((all, p) => all + p.length, 0), b = extent(x, stage, points, n, 0, 'shape');
  if (b && b.w > 0 && b.h > 0 && c.a) {
    const part = borrow(stage, b.top, b.top + b.h - 1);
    x.st_outline(part.at, stage.w, b.left, b.top, b.w, b.h, points, sizes, contours.length, c.a, c.word, grab((b.w + 3) * b.h * 4 + b.w + 8));
    giveBack(part);
  }
  release(from);
  return b !== null;
}

function fillOutline(stage, contours, c) {
  const x = kernel();
  if (x?.st_outline && open(stage.w * stage.h * 8 + stage.h * 12 + stage.w + listsSize(contours) + contours.length * 4 + 256)
    && outlineByKernel(x, stage, contours, c)) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sum = 0;
  for (const p of contours) {
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i], y = p[i + 1];
      sum += x + y;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  finite('shape', sum);
  const left = Math.max(0, Math.floor(x0)), top = Math.max(0, Math.floor(y0));
  const w = Math.min(stage.w, Math.ceil(x1)) - left, h = Math.min(stage.h, Math.ceil(y1)) - top;
  if (w <= 0 || h <= 0 || c.a === 0) return;
  const stride = w + 3;
  if (area.length < stride * h) area = new Float32Array(stride * h * 1.5 | 0);
  begin();
  for (const p of contours) {
    const n = p.length;
    if (n < 6) continue;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      addEdge(p[j] - left, p[j + 1] - top, p[i] - left, p[i + 1] - top, w, h, stride);
    }
  }
  reserve(w);
  const dst = stage.px;
  for (let y = 0; y < h; y++) {
    const row = y * stride, at = (top + y) * stage.w + left;
    let sum = 0, any = 0;
    for (let x = 0; x < w; x++) {
      sum += area[row + x];
      const s = sum < 0 ? -sum : sum;
      any |= cover[x] = s >= 1 ? 255 : s * 255 + 0.5 | 0;
    }
    area.fill(0, row, row + stride);
    if (any) inkRow(dst, at, cover, 0, w, c);
  }
  halfway = false;
}

function arc(out, cx, cy, rx, ry, from, sweep) {
  const n = Math.max(2, Math.ceil(Math.abs(sweep) * Math.sqrt(Math.max(rx, ry, 1)) * 1.8));
  for (let i = 0; i <= n; i++) {
    const t = from + sweep * i / n;
    out.push(cx + Math.cos(t) * rx, cy + Math.sin(t) * ry);
  }
}

function oval(cx, cy, rx, ry) {
  const out = [];
  arc(out, cx, cy, rx, ry, 0, Math.PI * 2);
  out.length -= 2;
  return out;
}

function box(x, y, w, h, r) {
  if (!(r > 0)) return [x, y, x + w, y, x + w, y + h, x, y + h];
  r = Math.min(r, w / 2, h / 2);
  const q = Math.PI / 2, out = [];
  arc(out, x + w - r, y + r, r, r, -q, q);
  arc(out, x + w - r, y + h - r, r, r, 0, q);
  arc(out, x + r, y + h - r, r, r, q, q);
  arc(out, x + r, y + r, r, r, 2 * q, q);
  return out;
}

const reversed = p => {
  const out = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
};

// ---- strokes: distance to the nearest segment, so joints and caps are round and even ----

function strokeSegment(cov, stride, w, h, ax, ay, bx, by, r, peak, spans) {
  const out = r + 0.5, dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
  const ux = len > 1e-9 ? dx / len : 1, uy = len > 1e-9 ? dy / len : 0;
  const top = Math.max(0, Math.ceil(Math.min(ay, by) - out - 0.5)), end = Math.min(h - 1, Math.floor(Math.max(ay, by) + out - 0.5));
  for (let y = top; y <= end; y++) {
    const py = y + 0.5;
    // Row span of the capsule: both end circles plus the band between them.
    let lo = Infinity, hi = -Infinity;
    const ea = out * out - (py - ay) * (py - ay), eb = out * out - (py - by) * (py - by);
    if (ea >= 0) { const s = Math.sqrt(ea); lo = ax - s; hi = ax + s; }
    if (eb >= 0) { const s = Math.sqrt(eb); if (bx - s < lo) lo = bx - s; if (bx + s > hi) hi = bx + s; }
    if (uy > 1e-9 || uy < -1e-9) {
      // Where the row meets the two long sides, if that lies between the ends.
      for (let side = -1; side <= 1; side += 2) {
        const sx = ax - uy * out * side, sy = ay + ux * out * side, t = (py - sy) / uy;
        if (t >= 0 && t <= len) { const x = sx + ux * t; if (x < lo) lo = x; if (x > hi) hi = x; }
      }
    }
    let x0 = Math.ceil(lo - 0.5), x1 = Math.floor(hi - 0.5);
    if (x0 < 0) x0 = 0;
    if (x1 >= w) x1 = w - 1;
    if (x0 > x1) continue;
    if (x0 < spans[y * 2]) spans[y * 2] = x0;
    if (x1 > spans[y * 2 + 1]) spans[y * 2 + 1] = x1;
    const row = y * stride;
    let t = (x0 + 0.5 - ax) * ux + (py - ay) * uy, e = (py - ay) * ux - (x0 + 0.5 - ax) * uy;
    for (let x = x0; x <= x1; x++, t += ux, e -= uy) {
      let d;
      if (t < 0) d = Math.sqrt(t * t + e * e);
      else if (t > len) d = Math.sqrt((t - len) * (t - len) + e * e);
      else d = e < 0 ? -e : e;
      const k = out - d;
      if (k <= 0) continue;
      const m = k >= 1 ? peak : k * peak + 0.5 | 0;
      if (m > cov[row + x]) cov[row + x] = m;
    }
  }
}

function strokeByKernel(x, stage, p, n, closed, r, peak, c) {
  const from = mark(), points = givePoints([p]), b = extent(x, stage, points, n * 2, r + 1, 'line');
  if (b && b.w > 0 && b.h > 0) {
    const { left, top, w, h } = b, lens = grab(n * 8), f = floats();
    for (let i = 0, j = n - 1; i < n; j = i++) {
      f[(lens >> 3) + i] = Math.hypot(p[i * 2] - left - (p[j * 2] - left), p[i * 2 + 1] - top - (p[j * 2 + 1] - top));
    }
    const part = borrow(stage, top, top + h - 1);
    x.st_stroke(part.at, stage.w, left, top, w, h, points, lens, n, closed, r, peak, c.a, c.word, grab(h * 8 + w * h));
    giveBack(part);
  }
  release(from);
  return b !== null;
}

let spanBuf = new Int32Array(1024);

function stroke(stage, p, closed, width, c) {
  const n = p.length >> 1;
  if (n === 0 || !(width > 0) || c.a === 0) return;
  // Lines thinner than a pixel get fainter instead of broken.
  const r = Math.max(1, width) / 2, peak = Math.round(255 * Math.min(1, width)), kern = kernel();
  if (kern?.st_stroke && open(stage.w * stage.h * 5 + stage.h * 8 + p.length * 12 + 512) && strokeByKernel(kern, stage, p, n, closed, r, peak, c)) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sum = 0;
  for (let i = 0; i < n * 2; i += 2) {
    const x = p[i], y = p[i + 1];
    sum += x + y;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  finite('line', sum, r);
  const left = Math.max(0, Math.floor(x0 - r - 1)), top = Math.max(0, Math.floor(y0 - r - 1));
  const w = Math.min(stage.w, Math.ceil(x1 + r + 1)) - left, h = Math.min(stage.h, Math.ceil(y1 + r + 1)) - top;
  if (w <= 0 || h <= 0) return;
  if (ink.length < w * h) ink = new Uint8Array(w * h * 1.5 | 0);
  if (spanBuf.length < h * 2) spanBuf = new Int32Array(h * 3);
  begin();
  for (let y = 0; y < h; y++) { spanBuf[y * 2] = w; spanBuf[y * 2 + 1] = -1; }
  if (n === 1) strokeSegment(ink, w, w, h, p[0] - left, p[1] - top, p[0] - left, p[1] - top, r, peak, spanBuf);
  for (let i = closed && n > 2 ? 0 : 1; i < n; i++) {
    const j = i ? i - 1 : n - 1;
    strokeSegment(ink, w, w, h, p[j * 2] - left, p[j * 2 + 1] - top, p[i * 2] - left, p[i * 2 + 1] - top, r, peak, spanBuf);
  }
  for (let y = 0; y < h; y++) {
    const a = spanBuf[y * 2], b = spanBuf[y * 2 + 1];
    if (b < a) continue;
    const row = y * w;
    inkRow(stage.px, (top + y) * stage.w + left + a, ink, row + a, b - a + 1, c);
    ink.fill(0, row + a, row + b + 1);
  }
  halfway = false;
}

// ---- perspective ----

// Coefficients of the map from stage to unit square. Null when the corners do not make a plane view.
function unproject(q) {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = q;
  const ax = x1 - x2, ay = y1 - y2, bx = x3 - x2, by = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const det = ax * by - bx * ay;
  if (Math.abs(det) < 1e-6) return null;
  const g = (sx * by - bx * sy) / det, h = (ax * sy - sx * ay) / det;
  if (1 + g <= 1e-4 || 1 + h <= 1e-4 || 1 + g + h <= 1e-4) return null;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  return [e - y0 * h, x0 * h - b, b * y0 - x0 * e, y0 * g - d, a - x0 * g, x0 * d - a * y0, d * h - e * g, b * g - a * h, a * e - b * d];
}

// The same for a triangle whose corners sit at (0,0), (1,1) and either (1,0) or (0,1).
function unshear(x0, y0, x1, y1, x2, y2, first) {
  // first: corners are (0,0) (1,0) (1,1); otherwise (0,0) (1,1) (0,1)
  const ux = first ? x1 - x0 : x1 - x2, uy = first ? y1 - y0 : y1 - y2;
  const vx = first ? x2 - x1 : x2 - x0, vy = first ? y2 - y1 : y2 - y0;
  const det = ux * vy - vx * uy;
  if (Math.abs(det) < 1e-9) return null;
  return [vy, -vx, vx * y0 - vy * x0, -uy, ux, uy * x0 - ux * y0, 0, 0, det];
}

function warpByKernel(x, stage, pic, crop, X0, X1, Y0, Y1, side, m, light, alpha) {
  const from = mark(), at = reduced(x, pic, 0, 0), room = grab(allSize(pic)), part = borrow(stage, Y0, Y1);
  const end = x.st_warp(part.at, stage.w, X0, X1, Y0, Y1, givePoints([m]), givePoints([side]), side.length / 3,
    crop[0], crop[1], crop[2], crop[3], light, alpha, at, grab((X1 - X0 + 9) * 12), room);
  giveBack(part);
  release(kept.has(pic) ? end : from);
}

function warp(stage, pic, crop, pts, m, shade, alpha) {
  const n = pts.length / 2, W = stage.w;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, twice = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const x = pts[i * 2], y = pts[i * 2 + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    twice += pts[j * 2] * y - x * pts[j * 2 + 1];
  }
  if (Math.abs(twice) < 1e-6) return;
  const X0 = Math.max(0, Math.ceil(x0 - 1)), X1 = Math.min(W - 1, Math.floor(x1));
  const Y0 = Math.max(0, Math.ceil(y0 - 1)), Y1 = Math.min(stage.h - 1, Math.floor(y1));
  if (X0 > X1 || Y0 > Y1) return;
  // Inward distance to every side, as a * x + b * y + c.
  const side = [];
  const turn = twice > 0 ? 1 : -1;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ex = pts[i * 2] - pts[j * 2], ey = pts[i * 2 + 1] - pts[j * 2 + 1], l = Math.hypot(ex, ey);
    if (l < 1e-6) continue;
    const a = -ey / l * turn, b = ex / l * turn;
    side.push(a, b, -(a * pts[j * 2] + b * pts[j * 2 + 1]));
  }
  const x = kernel(), light = Math.round((1 - shade) * 255), fadeBy = Math.round(alpha * 255);
  if (x?.st_warp && fits(pic) && Math.max(-x0, -y0, x1, y1, ...crop) < FAR && open(chainSize(pic, 0) + allSize(pic) + rowsSize(stage, Y0, Y1) + stage.w * 12 + 512)) {
    warpByKernel(x, stage, pic, crop, X0, X1, Y0, Y1, side, m, light, fadeBy);
    return;
  }
  warpRows(stage, pic, crop, X0, X1, Y0, Y1, side, m, light, fadeBy);
}

function warpRows(stage, pic, crop, X0, X1, Y0, Y1, side, m, light, fadeBy) {
  const W = stage.w, cache = cacheOf(pic);
  reserve(X1 - X0 + 1);
  let [A, B, C, D, E, F, G, H, I] = m;
  const flat = Math.abs(G) < 1e-12 && Math.abs(H) < 1e-12;
  const [qx, qy, qw, qh] = crop;
  for (let y = Y0; y <= Y1; y++) {
    const py = y + 0.5;
    let lo = X0, hi = X1, inLo = X0, inHi = X1;
    // Sides reach half a pixel further out than drawn, so neighbours never show a seam.
    for (let k = 0; k < side.length; k += 3) {
      const a = side[k], e = side[k + 1] * py + side[k + 2] + a * 0.5;
      if (a > 1e-9) { lo = Math.max(lo, Math.ceil((-1 - e) / a)); inLo = Math.max(inLo, Math.ceil(-e / a)); }
      else if (a < -1e-9) { hi = Math.min(hi, Math.floor((-1 - e) / a)); inHi = Math.min(inHi, Math.floor(-e / a)); }
      else if (e <= -1) { hi = -1; break; }
      else if (e < 0) inHi = -1;
    }
    const count = hi - lo + 1;
    if (count <= 0) continue;
    // How many picture pixels one step covers here decides which reduced copy is read.
    const mid = Math.max(lo, Math.min(hi, (lo + hi) >> 1)) + 0.5;
    const w = 1 / (G * mid + H * py + I), u = (A * mid + B * py + C) * w, v = (D * mid + E * py + F) * w;
    const su = Math.max(Math.abs(A - u * G), Math.abs(B - u * H)) * Math.abs(w) * qw;
    const sv = Math.max(Math.abs(D - v * G), Math.abs(E - v * H)) * Math.abs(w) * qh;
    const lx = steps(su, pic.w), ly = steps(sv, pic.h), src = levelOf(cache, pic, lx, ly);
    const kx = 65536 / (1 << lx), ky = 65536 / (1 << ly);
    const ku = qw * kx, kv = qh * ky, ou = qx * kx - 32768, ov = qy * ky - 32768;
    if (flat) {
      const px = lo + 0.5;
      sampleSlanted(rowA, count, src, (A * px + B * py + C) / I * ku + ou, (D * px + E * py + F) / I * kv + ov, A / I * ku, D / I * kv);
    } else {
      const mu = src.w * 65536, mv = src.h * 65536;
      let px = lo + 0.5, nu = A * px + B * py + C, nv = D * px + E * py + F, nw = G * px + H * py + I;
      for (let i = 0; i < count; i++, nu += A, nv += D, nw += G) {
        const z = 1 / nw;
        const s = nu * z * ku + ou, t = nv * z * kv + ov;
        atU[i] = s > 0 ? s < mu ? s : mu : 0;
        atV[i] = t > 0 ? t < mv ? t : mv : 0;
      }
      sampleAt(rowA, count, src);
    }
    if (light < 255) {
      for (let i = 0; i < count; i++) { const s = rowA[i]; rowA[i] = (fade(s, light) & 0xffffff | s & 0xff000000) >>> 0; }
    }
    if (inLo > lo || inHi < hi) {
      for (let i = 0; i < count; i++) {
        const x = lo + i;
        if (x >= inLo && x <= inHi) { i = inHi - lo; continue; }
        let c = 1;
        for (let k = 0; k < side.length; k += 3) c = Math.min(c, side[k] * (x + 0.5) + side[k + 1] * py + side[k + 2] + 1);
        rowA[i] = c <= 0 ? 0 : fade(rowA[i], c * 255 + 0.5 | 0);
      }
    }
    if (fadeBy < 255) for (let i = 0; i < count; i++) rowA[i] = fade(rowA[i], fadeBy);
    overRow(stage.px, y * W + lo, rowA, count);
  }
}

// ---- the stage ----

const pairs = p => (typeof p[0] === 'number' || p.length === 0 ? p : Array.from(p).flat());

export class Stage {
  // buffer: memory of an older stage to use again, when it has the right size.
  constructor(w, h, { art = null, text = null, buffer = null } = {}) {
    this.w = Math.max(1, Math.round(w));
    this.h = Math.max(1, Math.round(h));
    const bytes = this.w * this.h * 4;
    if (buffer && buffer.byteLength === bytes) this.d = new Uint8ClampedArray(buffer).fill(0);
    else this.d = new Uint8ClampedArray(bytes);
    this.px = new Uint32Array(this.d.buffer); // same pixels as 0xAABBGGRR
    this.drawings = art;
    this.writer = text;
  }

  clear(colour = null) {
    if (colour === null) this.px.fill(0);
    else {
      const c = paint(colour, 1);
      this.px.fill(c.a === 0 ? 0 : (c.a << 24 | c.word & 0xffffff) >>> 0);
    }
    return this;
  }

  layer(w = this.w, h = this.h) {
    return new Stage(w, h, { art: this.drawings, text: this.writer });
  }

  /**
   * x, y: top left corner of the unrotated box. w, h: its size, the picture's own by default;
   * with only one of them the proportions stay. rot turns clockwise around (cx, cy), given as a
   * fraction of the box. flip: true or 'h' mirrors left to right, 'v' top to bottom, 'hv' both.
   * mask: 'circle', 'round' or a picture whose alpha is stretched over the box.
   * tint: colour pulled over the picture; its alpha is the strength, 1 leaves a silhouette.
   * crop: [x, y, w, h] part of the picture to use.
   */
  image(pic, { x = 0, y = 0, w, h, rot = 0, cx = 0.5, cy = 0.5, flip = false, alpha = 1, mask = null, tint = null, crop = null } = {}) {
    let [qx, qy, qw, qh] = crop || [0, 0, pic.w, pic.h];
    if (w == null) w = h == null ? qw : qw * h / qh;
    if (h == null) h = qh * w / qw;
    finite('image', x, y, w, h, rot, cx, cy, alpha, qx, qy, qw, qh);
    const strength = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    if (!(w > 1e-3) || !(h > 1e-3) || strength === 0) return this;
    if (pic.d.buffer === this.d.buffer) pic = { w: pic.w, h: pic.h, d: pic.d.slice() };

    if (!mask && !tint && !flip && rot === 0 && strength === 255 && w === qw && h === qh
      && Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(qx) && Number.isInteger(qy)
      && Number.isInteger(w) && Number.isInteger(h)) {
      this.#copy(pic, x, y, qx, qy, w, h);
      return this;
    }

    const W = this.w, cos = rot ? Math.cos(rot) : 1, sin = rot ? Math.sin(rot) : 0;
    const ox = cx * w, oy = cy * h, Px = x + ox, Py = y + oy;
    // Bounds of the turned box.
    const l = -ox, r = w - ox, t = -oy, b = h - oy;
    const xs = [l * cos - t * sin, r * cos - t * sin, l * cos - b * sin, r * cos - b * sin];
    const ys = [l * sin + t * cos, r * sin + t * cos, l * sin + b * cos, r * sin + b * cos];
    const X0 = Math.max(0, Math.floor(Px + Math.min(...xs) - 0.5)), X1 = Math.min(W - 1, Math.ceil(Px + Math.max(...xs)));
    const Y0 = Math.max(0, Math.floor(Py + Math.min(...ys) - 0.5)), Y1 = Math.min(this.h - 1, Math.ceil(Py + Math.max(...ys)));
    if (X0 > X1 || Y0 > Y1) return this;

    const mirrorX = flip === true || flip === 'h' || flip === 'hv', mirrorY = flip === 'v' || flip === 'hv';
    const lx = steps(qw / w, pic.w), ly = steps(qh / h, pic.h);
    const fx = 65536 / (1 << lx), fy = 65536 / (1 << ly);
    const ku = (mirrorX ? -1 : 1) * qw / w * fx, kv = (mirrorY ? -1 : 1) * qh / h * fy;
    const u0 = (qx + (mirrorX ? qw : 0)) * fx - 32768, v0 = (qy + (mirrorY ? qh : 0)) * fy - 32768;

    let shape = 0, stencil = null, ax = 0, ay = 0, mu = 0, mv = 0;
    if (mask === 'circle') shape = 1;
    else if (mask === 'round') shape = 2;
    else if (mask) {
      stencil = mask;
      ax = steps(mask.w / w, mask.w); ay = steps(mask.h / h, mask.h);
      mu = mask.w / w * 65536 / (1 << ax); mv = mask.h / h * 65536 / (1 << ay);
    }
    const small = Math.min(w / 2, h / 2);
    const near = Math.max(0, 1 - 1.5 / small) ** 2, far = (1 + 1.5 / small) ** 2;
    const c = tint ? paint(tint, 1) : null, kern = kernel();
    if (kern?.st_image && fits(pic) && (!stencil || fits(stencil)) && Math.max(Math.abs(x), Math.abs(y), w, h, Math.abs(ox), Math.abs(oy), Math.abs(qx), Math.abs(qy), qw, qh) < FAR
      && open(chainSize(pic, lx + ly) + (stencil ? chainSize(stencil, ax + ay) : 0) + rowsSize(this, Y0, Y1) + (X1 - X0 + 9) * 16 + pic.w * 4 + 256)) {
      let at = kept.has(pic) ? reduced(kern, pic, lx, ly) : 0, over = stencil && kept.has(stencil) ? reduced(kern, stencil, ax, ay) : 0;
      const from = mark();
      if (!at) at = reduced(kern, pic, lx, ly);
      if (stencil && !over) over = reduced(kern, stencil, ax, ay);
      const part = borrow(this, Y0, Y1);
      kern.st_image(part.at, W, X0, X1, Y0, Y1, x, y, w, h, cos, sin, ox, oy, at, lx, ly, ku, kv, u0, v0, rot === 0, shape, near, far,
        over, ax, ay, mu, mv, c ? c.a : -1, c ? c.word : 0, strength, grab((X1 - X0 + 9) * 16 + pic.w * 4 + 36));
      giveBack(part);
      release(from);
      return this;
    }
    return this.#rows({ pic, stencil, X0, X1, Y0, Y1, x, y, w, h, rot, cos, sin, ox, oy, Px, Py, lx, ly, ku, kv, u0, v0, shape, near, far, ax, ay, mu, mv, c, strength });
  }

  // Apart from image() so that a server, which has the kernel, never has to compile it.
  #rows({ pic, stencil, X0, X1, Y0, Y1, x, y, w, h, rot, cos, sin, ox, oy, Px, Py, lx, ly, ku, kv, u0, v0, shape, near, far, ax, ay, mu, mv, c, strength }) {
    const W = this.w, rx = w / 2, ry = h / 2, corner = Math.min(w, h) * 0.18;
    reserve(X1 - X0 + 1);
    const src = levelOf(cacheOf(pic), pic, lx, ly), alphaSrc = stencil && levelOf(cacheOf(stencil), stencil, ax, ay);
    const opaque = src.solid && shape !== 2 && !alphaSrc && strength === 255;
    const straight = rot === 0, margins = src.solid ? null : marginsOf(src);

    // A straight picture reads the same columns on every row.
    let sLo = X0, sHi = X1;
    if (straight) {
      sLo = Math.max(X0, Math.floor(x)); sHi = Math.min(X1, Math.ceil(x + w) - 1);
      if (sLo > sHi) return this;
      columns(sHi - sLo + 1, Math.round((sLo + 0.5 - x) * ku + u0), ku, src.w);
    }

    for (let Y = Y0; Y <= Y1; Y++) {
      const dy = Y + 0.5 - Py;
      // Position inside the box: starts at (bx, by) for column 0, moves by (cos, -sin).
      const bx = (0.5 - Px) * cos + dy * sin + ox, by = (Px - 0.5) * sin + dy * cos + oy;
      let lo = sLo, hi = sHi, inLo, inHi;
      if (straight) {
        if (by <= -0.5 || by >= h + 0.5) continue;
        inLo = Math.max(lo, Math.ceil(x)); inHi = Math.min(hi, Math.floor(x + w) - 1);
        if (by < 0.5 || by > h - 0.5) inHi = -1;
      } else {
        const s = this.#span(bx, by, cos, sin, w, h, X0, X1);
        lo = s[0]; hi = s[1]; inLo = s[2]; inHi = s[3];
      }
      if (shape === 1) {
        // Along a row the ellipse equation is a parabola: only its two ends need a closer look.
        const p = bx / rx - 1, q = by / ry - 1, dx = cos / rx, dy = -sin / ry;
        const a2 = dx * dx + dy * dy, a1 = p * dx + q * dy, a0 = p * p + q * q;
        const outer = a1 * a1 - a2 * (a0 - far), inner = a1 * a1 - a2 * (a0 - near);
        if (outer <= 0) continue;
        const o = Math.sqrt(outer);
        lo = Math.max(lo, Math.ceil((-a1 - o) / a2)); hi = Math.min(hi, Math.floor((-a1 + o) / a2));
        inLo = 1; inHi = 0;
        if (inner > 0 && near > 0) { const e = Math.sqrt(inner); inLo = Math.ceil((-a1 - e) / a2); inHi = Math.floor((-a1 + e) / a2); }
      }
      if (margins !== null && lo <= hi) {
        // Which source rows does this row cross, and between which columns are they filled?
        const va = (by - lo * sin) * kv + v0, vb = (by - hi * sin) * kv + v0, last = src.h - 1;
        const y0 = Math.max(0, Math.min(last, Math.floor(Math.min(va, vb) / 65536)));
        const y1 = Math.max(0, Math.min(last, Math.floor(Math.max(va, vb) / 65536) + 1));
        let left = src.w, right = -1;
        for (let y = y0; y <= y1; y++) {
          if (margins[y * 2] < left) left = margins[y * 2];
          if (margins[y * 2 + 1] > right) right = margins[y * 2 + 1];
        }
        if (right < 0) continue;
        const du = cos * ku, from = bx * ku + u0;
        const p = ((left - 1) * 65536 - from) / du, q = ((right + 1) * 65536 - from) / du;
        if (left > 0) { if (du > 1) lo = Math.max(lo, Math.floor(p)); else if (du < -1) hi = Math.min(hi, Math.ceil(p)); }
        if (right < src.w - 1) { if (du > 1) hi = Math.min(hi, Math.ceil(q)); else if (du < -1) lo = Math.max(lo, Math.floor(q)); }
      }
      const n = hi - lo + 1;
      if (n <= 0) continue;
      const row = rowA;
      if (straight) sampleStraight(row, n, src, Math.round(by * kv + v0), lo - sLo);
      else sampleSlanted(row, n, src, (bx + lo * cos) * ku + u0, (by - lo * sin) * kv + v0, cos * ku, -sin * kv);

      if (shape) {
        for (let i = 0; i < n; i++) {
          const X = lo + i, s = row[i];
          if (shape === 1 && X >= inLo && X <= inHi) { i = inHi - lo; continue; }
          if (s === 0) continue;
          const px = bx + X * cos - rx, py = by - X * sin - ry;
          let k;
          if (shape === 1) {
            // Distance to the ellipse, by the slope of its equation.
            const ex = px / rx, ey = py / ry, q = ex * ex + ey * ey;
            const f = Math.sqrt(q), g = Math.sqrt(ex * ex / (rx * rx) + ey * ey / (ry * ry)) / f;
            k = 0.5 - (f - 1) / g;
          } else {
            const ex = Math.abs(px) - rx + corner, ey = Math.abs(py) - ry + corner;
            k = 0.5 + corner - (ex > 0 && ey > 0 ? Math.sqrt(ex * ex + ey * ey) : Math.max(ex, ey));
          }
          if (k <= 0) row[i] = 0;
          else if (k < 1) row[i] = fade(s, k * 255 + 0.5 | 0);
        }
      } else if (inLo > lo || inHi < hi) {
        for (let i = 0; i < n; i++) {
          const X = lo + i;
          if (X >= inLo && X <= inHi) { i = inHi - lo; continue; }
          const px = bx + X * cos, py = by - X * sin;
          const ex = Math.min(px + 0.5, w) - Math.max(px - 0.5, 0), ey = Math.min(py + 0.5, h) - Math.max(py - 0.5, 0);
          row[i] = ex <= 0 || ey <= 0 ? 0 : fade(row[i], ex * ey * 255 + 0.5 | 0);
        }
      }
      if (alphaSrc) {
        sampleSlanted(rowB, n, alphaSrc, (bx + lo * cos) * mu - 32768, (by - lo * sin) * mv - 32768, cos * mu, -sin * mv);
        for (let i = 0; i < n; i++) if (row[i] !== 0) row[i] = fade(row[i], rowB[i] >>> 24);
      }
      if (c) {
        const k = c.a, m = 255 - k;
        for (let i = 0; i < n; i++) {
          const s = row[i];
          if (s === 0) continue;
          // One rounding for both parts, so a channel can never pass its alpha and spill over.
          const o = fade(c.word, s >>> 24);
          let rb = Math.imul(s & RB, m) + Math.imul(o & RB, k) + HALF | 0, g = (s >>> 8 & 255) * m + (o >>> 8 & 255) * k + 128;
          rb = rb + (rb >>> 8 & RB) >>> 8 & RB;
          g = g + (g >>> 8) & 0xff00;
          row[i] = (rb | g | s & 0xff000000) >>> 0;
        }
      }
      if (strength < 255) for (let i = 0; i < n; i++) row[i] = fade(row[i], strength);
      const at = Y * W, a = Math.max(lo, inLo), b = Math.min(hi, inHi) + 1;
      if (opaque && b - a > 24) {
        // The inside of a solid picture simply replaces what was there.
        overRow(this.px, at + lo, row, a - lo);
        this.px.set(row.subarray(a - lo, b - lo), at + a);
        overRow(this.px, at + b, row, n, b - lo);
      } else overRow(this.px, at + lo, row, n);
    }
    return this;
  }

  // Columns of one row that touch a turned box, and those that lie fully inside it.
  #span(bx, by, cos, sin, w, h, X0, X1) {
    let lo = X0, hi = X1, inLo = X0, inHi = X1;
    for (let k = 0; k < 2; k++) {
      const p = k ? by : bx, d = k ? -sin : cos, size = k ? h : w;
      if (d > 1e-9 || d < -1e-9) {
        const a = (-0.5 - p) / d, b = (size + 0.5 - p) / d, c = (0.5 - p) / d, e = (size - 0.5 - p) / d;
        lo = Math.max(lo, Math.ceil(Math.min(a, b))); hi = Math.min(hi, Math.floor(Math.max(a, b)));
        inLo = Math.max(inLo, Math.ceil(Math.min(c, e))); inHi = Math.min(inHi, Math.floor(Math.max(c, e)));
        if (size < 1) inHi = -1;
      } else {
        if (p <= -0.5 || p >= size + 0.5) hi = -1;
        if (p < 0.5 || p > size - 0.5) inHi = -1;
      }
    }
    return [lo, hi, inLo, inHi];
  }

  #copy(pic, x, y, qx, qy, w, h) {
    const src = words(pic.d), sw = pic.w, dst = this.px, W = this.w;
    const x0 = Math.max(0, x, x - qx), x1 = Math.min(W, x + w, x - qx + sw);
    const y0 = Math.max(0, y, y - qy), y1 = Math.min(this.h, y + h, y - qy + pic.h), k = kernel();
    if (x0 >= x1 || y0 >= y1) return;
    if (k?.st_copy && open(pic.d.length + rowsSize(this, y0, y1 - 1))) {
      const own = kept.has(pic), from = own ? 0 : mark(), all = own ? lend(pic, pic.d) : give(pic.d), after = own ? mark() : from;
      const part = borrow(this, y0, y1 - 1);
      k.st_copy(part.at + x0 * 4, W, all + ((y0 - y + qy) * sw + x0 - x + qx) * 4, sw, x1 - x0, y1 - y0);
      giveBack(part);
      release(after);
      return;
    }
    for (let Y = y0; Y < y1; Y++) {
      let s = (Y - y + qy) * sw + x0 - x + qx;
      for (let at = Y * W + x0, end = Y * W + x1; at < end; at++, s++) {
        const v = src[s];
        if (v >= 0xff000000) dst[at] = v;
        else if (v >= 0x01000000) {
          const d = dst[at], a = v >>> 24;
          dst[at] = d < 0x01000000 ? v : overSoft(d, fade((v | 0xff000000) >>> 0, a));
        }
      }
    }
  }

  // Corners in order: top left, top right, bottom right, bottom left of the picture.
  quad(pic, corners, { shade = 0, alpha = 1, crop = null } = {}) {
    const q = pairs(corners);
    finite('quad', q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7], shade, alpha);
    if (pic.d.buffer === this.d.buffer) pic = { w: pic.w, h: pic.h, d: pic.d.slice() };
    shade = Math.max(0, Math.min(1, shade)); alpha = Math.max(0, Math.min(1, alpha));
    if (alpha === 0) return this;
    const part = crop || [0, 0, pic.w, pic.h], m = unproject(q);
    if (m) warp(this, pic, part, q, m, shade, alpha);
    else {
      // Corners that coincide or fold in: two flat triangles instead of a plane.
      const a = unshear(q[0], q[1], q[2], q[3], q[4], q[5], true), b = unshear(q[0], q[1], q[4], q[5], q[6], q[7], false);
      if (a) warp(this, pic, part, [q[0], q[1], q[2], q[3], q[4], q[5]], a, shade, alpha);
      if (b) warp(this, pic, part, [q[0], q[1], q[4], q[5], q[6], q[7]], b, shade, alpha);
    }
    return this;
  }

  // A drawing from art-src. Its box is the full 512 canvas, stretched over the stage by default.
  art(name, { x = 0, y = 0, w, h, rot = 0, cx = 0.5, cy = 0.5, flip = false, alpha = 1, tint = null } = {}) {
    const a = this.drawings && this.drawings.get(name);
    if (!a) throw new Error(`Drawing "${name}" is not loaded: list it under art in the effect file`);
    if (w == null && h == null) { w = this.w; h = this.h; } else if (w == null) w = h; else if (h == null) h = w;
    if (!a.pic) return this; // an empty drawing
    const mx = flip === true || flip === 'h' || flip === 'hv', my = flip === 'v' || flip === 'hv';
    const ax = mx ? 1 - a.x - a.w : a.x, ay = my ? 1 - a.y - a.h : a.y;
    return this.image(a.pic, {
      x: x + ax * w, y: y + ay * h, w: a.w * w, h: a.h * h,
      rot, cx: (cx - ax) / a.w, cy: (cy - ay) / a.h, flip, alpha, tint,
    });
  }

  rect(x, y, w, h, { fill = null, stroke: edge = null, width = 1, alpha = 1 } = {}) {
    finite('rect', x, y, w, h);
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    if (fill != null) this.#rect(x, y, w, h, paint(fill, alpha));
    if (edge != null) this.#ring(x, y, w, h, 0, width, paint(edge, alpha));
    return this;
  }

  #rect(x, y, w, h, c) {
    const x1 = Math.min(this.w, x + w), y1 = Math.min(this.h, y + h);
    x = Math.max(0, x); y = Math.max(0, y);
    if (!(x1 > x && y1 > y) || c.a === 0) return;
    const X0 = Math.floor(x), X1 = Math.ceil(x1), n = X1 - X0, crisp = X0 === x && X1 === x1, k = kernel();
    // Whole rows of a solid colour are fastest as they are.
    const plain = crisp && c.a === 255 && Number.isInteger(y) && Number.isInteger(y1), last = Math.ceil(y1) - 1;
    if (!plain && k?.st_rect && open(rowsSize(this, Math.floor(y), last) + this.w)) {
      const from = mark(), part = borrow(this, Math.floor(y), last);
      k.st_rect(part.at, this.w, x, y, x1, y1, c.a, c.word, grab(this.w));
      giveBack(part);
      release(from);
      return;
    }
    reserve(n);
    for (let Y = Math.floor(y); Y < y1; Y++) {
      const tall = Math.min(Y + 1, y1) - Math.max(Y, y), at = Y * this.w + X0;
      if (crisp && tall === 1) { fillSpan(this.px, at, n, c); continue; }
      cover.fill(tall * 255 + 0.5 | 0, 0, n);
      cover[0] = tall * (Math.min(X0 + 1, x1) - x) * 255 + 0.5 | 0;
      if (n > 1) cover[n - 1] = tall * (x1 - X1 + 1) * 255 + 0.5 | 0;
      inkRow(this.px, at, cover, 0, n, c);
    }
  }

  #ring(x, y, w, h, r, width, c) {
    const k = width / 2;
    if (!(width > 0)) return;
    const outer = box(x - k, y - k, w + width, h + width, r > 0 ? r + k : 0);
    if (w <= width || h <= width) fillOutline(this, [outer], c);
    else fillOutline(this, [outer, reversed(box(x + k, y + k, w - width, h - width, r - k))], c);
  }

  round(x, y, w, h, r, { fill = null, stroke: edge = null, width = 1, alpha = 1 } = {}) {
    finite('round', x, y, w, h, r);
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    r = Math.min(r, w / 2, h / 2);
    if (fill != null) fillOutline(this, [box(x, y, w, h, r)], paint(fill, alpha));
    if (edge != null) this.#ring(x, y, w, h, r, width, paint(edge, alpha));
    return this;
  }

  ellipse(cx, cy, rx, ry = rx, { fill = null, stroke: edge = null, width = 1, alpha = 1 } = {}) {
    finite('ellipse', cx, cy, rx, ry);
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (fill != null && rx > 0 && ry > 0) {
      const c = paint(fill, alpha), small = Math.min(rx, ry);
      if (small < 1.5 || Math.max(rx, ry) > small * 4) fillOutline(this, [oval(cx, cy, rx, ry)], c);
      else this.#ellipse(cx, cy, rx, ry, c);
    }
    if (edge != null && width > 0) {
      const k = width / 2, c = paint(edge, alpha), outer = oval(cx, cy, rx + k, ry + k);
      fillOutline(this, rx > k && ry > k ? [outer, reversed(oval(cx, cy, rx - k, ry - k))] : [outer], c);
    }
    return this;
  }

  #ellipse(cx, cy, rx, ry, c) {
    if (c.a === 0) return;
    const Ax = rx + 0.75, Ay = ry + 0.75, Bx = rx - 0.75, By = ry - 0.75;
    const Y0 = Math.max(0, Math.ceil(cy - Ay - 0.5)), Y1 = Math.min(this.h - 1, Math.floor(cy + Ay - 0.5)), k = kernel();
    if (Y0 > Y1) return;
    if (k?.st_ellipse && Math.max(Math.abs(cx), Math.abs(cy), rx, ry) < FAR && open(rowsSize(this, Y0, Y1) + this.w)) {
      const from = mark(), part = borrow(this, Y0, Y1);
      k.st_ellipse(part.at, this.w, Y0, Y1, cx, cy, rx, ry, c.a, c.word, grab(this.w));
      giveBack(part);
      release(from);
      return;
    }
    reserve(this.w);
    const ix = 1 / rx, iy = 1 / ry;
    for (let Y = Y0; Y <= Y1; Y++) {
      const py = Y + 0.5 - cy, a = Ax * Math.sqrt(Math.max(0, 1 - (py / Ay) ** 2)), inner = 1 - (py / By) ** 2;
      const b = inner > 0 ? Bx * Math.sqrt(inner) : -1;
      const lo = Math.max(0, Math.ceil(cx - a - 0.5)), hi = Math.min(this.w - 1, Math.floor(cx + a - 0.5));
      if (lo > hi) continue;
      const inLo = b < 0 ? hi + 1 : Math.max(lo, Math.ceil(cx - b - 0.5)), inHi = b < 0 ? -1 : Math.min(hi, Math.floor(cx + b - 0.5));
      const ey = py * iy, full = inHi >= inLo, row = Y * this.w;
      for (let X = lo; X <= hi; X++) {
        if (full && X === inLo) { X = inHi; continue; }
        const ex = (X + 0.5 - cx) * ix, f = Math.sqrt(ex * ex + ey * ey);
        const k = 0.5 - (f - 1) * f / Math.sqrt(ex * ex * ix * ix + ey * ey * iy * iy);
        cover[X] = k <= 0 ? 0 : k >= 1 ? 255 : k * 255 + 0.5 | 0;
      }
      if (full) {
        inkRow(this.px, row + lo, cover, lo, inLo - lo, c);
        fillSpan(this.px, row + inLo, inHi - inLo + 1, c);
        inkRow(this.px, row + inHi + 1, cover, inHi + 1, hi - inHi, c);
      } else inkRow(this.px, row + lo, cover, lo, hi - lo + 1, c);
    }
  }

  // points: [x0, y0, x1, y1, ...]. Round ends and joints.
  line(points, { stroke: edge = null, fill = null, width = 1, alpha = 1 } = {}) {
    const colour = edge ?? fill;
    if (colour != null) stroke(this, pairs(points), false, width, paint(colour, alpha));
    return this;
  }

  poly(points, { fill = null, stroke: edge = null, width = 1, alpha = 1 } = {}) {
    const p = pairs(points);
    if (fill != null && p.length >= 6) fillOutline(this, [p], paint(fill, alpha));
    if (edge != null) stroke(this, p, true, width, paint(edge, alpha));
    return this;
  }

  text(str, opts = {}) {
    return this.#pen().draw(this, str, opts);
  }

  measure(str, opts = {}) {
    return this.#pen().measure(str, opts);
  }

  #pen() {
    if (!this.writer) throw new Error('No text is prepared: use a text parameter or list the words under words in the effect file');
    return this.writer;
  }
}
