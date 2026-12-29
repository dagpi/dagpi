import { contain, rgba } from './pixels.js';
import { read } from './read.js';
import { bytes, give, grab, ints, kernel, lend, mark, open, release, take } from '../kernel/index.js';

/*
 * Text in four faces with a Noto fallback, colour emoji, Arabic joining and mixed directions.
 *
 *   const text = new TextEngine(env);
 *   await text.prepare(['Hello'], { fonts: ['meme'] });   // loads outlines and pictures
 *   text.draw(stage, 'Hello', { x, y, w, h, size: 48 });  // from here on synchronous
 *
 * draw options
 *   font 'sans' | 'meme' | 'hand' | 'mono', size in pixels, upper
 *   x, y, w, h  the box. Without w, x is the left edge, centre or right edge, as `align` says,
 *               and lines may grow to the edge of the stage; h, y and `valign` work the same way.
 *               With neither x nor w the box is the whole width.
 *   align       'left' | 'center' | 'right'; right-to-left text starts on the right by default
 *   valign      'top' | 'middle' | 'bottom'
 *   fit         shrink from `size` until the text fits, then wrap, then end with an ellipsis
 *   maxLines, lineHeight (in ems), min (smallest size for fit)
 *   colour, alpha, outline, outlineWidth (pixels at `size`; shrinks along with fit)
 *   shadow      true, a colour, or { colour, x, y, blur }
 * Outlines count as part of the text: they stay inside the box too.
 */

// Blocks of 256 code points that exist in assets/glyphs, in hex.
const COVERAGE = {
  meme: '0-3 1e 20-22 fb',
  sans: '0-8 e 10 1a 1c-27 29 2b-2e 30-33 a6-a7 a9 ab-d7 fb ff',
  hand: '0-5 1e 20-22 fb',
  mono: '0-3 1e 20-22',
  jp: '4e-9f f9-fa',
  sc: '4e-9f',
};
const HAS = {};
for (const font in COVERAGE) {
  const set = HAS[font] = new Uint8Array(256);
  for (const part of COVERAGE[font].split(' ')) {
    const [a, b = a] = part.split('-').map(v => parseInt(v, 16));
    set.fill(1, a, b + 1);
  }
}

const blockName = (font, block) => `glyphs/${font}/${block.toString(16).padStart(2, '0')}.bin`;

// What an app should bundle so that Latin text never waits for a download.
export const latinGlyphs = ['meme', 'sans', 'hand', 'mono'].flatMap(font => [0x00, 0x01, 0x20].map(b => blockName(font, b)));

const FINA = 1, INIT = 2, MEDI = 3, LAM = 4, SMALL = 6, NARROW = 7, SHORT = 8;
// A larger glyph than this would cost tens of megabytes for a corner of one letter.
const MAX_CHARS = 2000, MAX_SIZE = 1024;
const PIC_ADVANCE = 1200, PIC_BOTTOM = -245;
const LINE = { meme: 1.16, sans: 1.24, hand: 1.18, mono: 1.24 };

// ---- outlines ----

const DX = [0, 0, 1, 1, 1, 2, 2, 2], DY = [1, 2, 0, 1, 2, 0, 1, 2];

let bitmapBytes = 0, generation = 0;
const BITMAP_LIMIT = 6e6;

class Glyph {
  constructor(advance, mark) {
    this.advance = advance;
    this.mark = mark;
    this.own = null;        // [class, x, y] where a combining glyph hooks on
    this.anchors = null;    // [class, x, y, ...] where combining glyphs may hook on
    this.pts = null;        // x, y, on curve
    this.ends = null;
    this.x0 = this.y0 = this.x1 = this.y1 = 0;
    this.bitmaps = null;
    this.generation = -1;
  }

  decode(u8, at, end, anchored) {
    const view = new DataView(u8.buffer, u8.byteOffset, u8.length);
    if (anchored) {
      for (let n = u8[at++]; n > 0; n--, at += 5) {
        const c = u8[at], x = view.getInt16(at + 1, true), y = view.getInt16(at + 3, true);
        if (c & 128) this.own = [c & 127, x, y];
        else (this.anchors ||= []).push(c, x, y);
      }
    }
    const x = kernel(), long = end - at;
    if (x?.tx_decode && open(long * 16 + 64)) {
      // A point takes at least half a byte and gives six; a contour takes at least one.
      const from = mark(), src = give(u8.subarray(at, end)), box = grab(24), stops = grab(long * 4), to = grab(long * 12);
      x.tx_decode(src, to, stops, box);
      const b = box >> 2, m = ints();
      this.ends = new Int32Array(m[b]);
      this.pts = new Int16Array(m[b + 1] * 3);
      if (m[b]) { this.x0 = m[b + 2] | 0; this.y0 = m[b + 3] | 0; this.x1 = m[b + 4] | 0; this.y1 = m[b + 5] | 0; }
      take(stops, this.ends);
      take(to, this.pts);
      release(from);
      return this;
    }
    return this.#decode(u8, view, at);
  }

  #decode(u8, view, at) {
    const count = () => {
      let v = 0, s = 0, b;
      do { b = u8[at++]; v |= (b & 127) << s; s += 7; } while (b & 128);
      return v;
    };
    const pts = [], ends = [];
    let x = 0, y = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let c = count(); c > 0; c--) {
      const n = count(), nibbles = at;
      at += n + 1 >> 1;
      for (let i = 0; i < n; i++) {
        const f = u8[nibbles + (i >> 1)] >> (i & 1) * 4 & 15, dx = DX[f & 7], dy = DY[f & 7];
        if (dx === 1) x += view.getInt8(at); else if (dx === 2) x += view.getInt16(at, true);
        at += dx;
        if (dy === 1) y += view.getInt8(at); else if (dy === 2) y += view.getInt16(at, true);
        at += dy;
        pts.push(x, y, f >> 3);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      ends.push(pts.length);
    }
    this.pts = new Int16Array(pts);
    this.ends = new Int32Array(ends);
    if (ends.length) { this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1; }
    return this;
  }

  // Coverage of the glyph at a pixel size, pushed right by sub / 4 pixels and grown by r pixels.
  bitmap(size, sub, r) {
    if (this.generation !== generation) {
      this.bitmaps = new Map();
      this.generation = generation;
    }
    const key = (Math.round(size * 32) * 4 + sub) * 65536 + Math.round(r * 16);
    let map = this.bitmaps.get(key);
    if (!map) {
      map = raster(this, size / 1000, sub / 4, r);
      bitmapBytes += map.a.length + 200;
      if (bitmapBytes > BITMAP_LIMIT) {
        bitmapBytes = 0;
        generation++;
      } else this.bitmaps.set(key, map);
    }
    return map;
  }
}

class Block {
  constructor(u8) {
    this.u8 = u8;
    this.at = new Map();
    this.kern = null;
    this.kernAt = 0;
    if (!u8 || u8.length < 6 || u8[0] !== 1) return;
    const n = u8[2] | u8[3] << 8;
    let body = 6 + n * 6;
    for (let i = 0, p = 6; i < n; i++, p += 6) {
      this.at.set(u8[p] | (u8[p + 1] & 15) << 8, [p, body]);
      body += u8[p + 4] | u8[p + 5] << 8;
    }
    if (body < u8.length) this.kernAt = body;
  }

  glyph(low, form) {
    const key = low | form << 8, hit = this.at.get(key);
    if (!hit || hit instanceof Glyph) return hit;
    const [p, body] = hit, u8 = this.u8, flags = u8[p + 1];
    const g = new Glyph((u8[p + 2] | u8[p + 3] << 8) << 16 >> 16, (flags & 0x80) !== 0);
    g.decode(u8, body, body + (u8[p + 4] | u8[p + 5] << 8), (flags & 0x40) !== 0);
    this.at.set(key, g);
    return g;
  }

  pair(a, b) {
    if (!this.kernAt) return 0;
    if (!this.kern) {
      const kern = this.kern = new Int8Array(128 * 128), u8 = this.u8;
      for (let p = this.kernAt; p < u8.length;) {
        const left = u8[p++] * 128;
        for (let n = u8[p++]; n > 0; n--, p += 2) kern[left + u8[p]] = u8[p + 1];
      }
    }
    return this.kern[a * 128 + b] * 2;
  }
}

// ---- rasteriser ----

let segs = new Float32Array(4096), segCount = 0;
function segment(ax, ay, bx, by) {
  if (segCount + 4 > segs.length) {
    const more = new Float32Array(segs.length * 2);
    more.set(segs);
    segs = more;
  }
  segs[segCount++] = ax; segs[segCount++] = ay; segs[segCount++] = bx; segs[segCount++] = by;
}

function curve(ax, ay, cx, cy, bx, by) {
  // The middle of a quadratic strays from its chord by a quarter of this length.
  const bend = Math.hypot(ax - 2 * cx + bx, ay - 2 * cy + by);
  const n = Math.min(24, Math.ceil(Math.sqrt(bend * 1.6)));
  let px = ax, py = ay;
  for (let i = 1; i < n; i++) {
    const t = i / n, u = 1 - t;
    const x = u * u * ax + 2 * u * t * cx + t * t * bx, y = u * u * ay + 2 * u * t * cy + t * t * by;
    segment(px, py, x, y);
    px = x; py = y;
  }
  segment(px, py, bx, by);
}

function flatten(g, k, ox, oy) {
  segCount = 0;
  const p = g.pts;
  for (let c = 0, from = 0; c < g.ends.length; from = g.ends[c++]) {
    const to = g.ends[c];
    const X = i => p[i] * k + ox, Y = i => oy - p[i + 1] * k;
    // Start on the curve, or half way between two control points.
    let sx, sy, first = from;
    if (p[from + 2]) { sx = X(from); sy = Y(from); first += 3; }
    else if (p[to - 1]) { sx = X(to - 3); sy = Y(to - 3); }
    else { sx = (X(from) + X(to - 3)) / 2; sy = (Y(from) + Y(to - 3)) / 2; }
    let px = sx, py = sy, cx = 0, cy = 0, held = false;
    for (let i = first; i < to; i += 3) {
      const x = X(i), y = Y(i);
      if (p[i + 2]) {
        if (held) curve(px, py, cx, cy, x, y); else segment(px, py, x, y);
        px = x; py = y; held = false;
      } else {
        if (held) {
          const mx = (cx + x) / 2, my = (cy + y) / 2;
          curve(px, py, cx, cy, mx, my);
          px = mx; py = my;
        }
        cx = x; cy = y; held = true;
      }
    }
    if (held) curve(px, py, cx, cy, sx, sy); else segment(px, py, sx, sy);
  }
}

let areas = new Float32Array(0), nears = new Float32Array(0);
function zeroed(buffer, n, value) {
  if (buffer.length < n) buffer = new Float32Array(Math.max(n, 16384));
  buffer.fill(value, 0, n);
  return buffer;
}

// Signed area coverage: every edge adds its height to the cell it crosses, split by how much of
// the cell lies to its right; the running sum along a row is then the winding-weighted coverage.
function sweep(w, h) {
  const a = areas = zeroed(areas, w * h, 0);
  for (let i = 0; i < segCount; i += 4) {
    let x0 = segs[i], y0 = segs[i + 1], x1 = segs[i + 2], y1 = segs[i + 3], sign = 1;
    if (y0 === y1) continue;
    if (y0 > y1) { let t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; sign = -1; }
    const slope = (x1 - x0) / (y1 - y0);
    let x = x0, y = y0;
    for (let row = Math.floor(y0); y < y1; row++) {
      const yEnd = Math.min(y1, row + 1), xEnd = yEnd === y1 ? x1 : x0 + (yEnd - y0) * slope;
      const dy = yEnd - y, line = row * w;
      let lo = x, hi = xEnd;
      if (lo > hi) { lo = xEnd; hi = x; }
      let cell = Math.floor(lo);
      if (hi <= cell + 1) {
        const right = (lo + hi) / 2 - cell, v = sign * dy;
        a[line + cell] += v * (1 - right);
        a[line + cell + 1] += v * right;
      } else {
        const per = sign * dy / (hi - lo);
        for (let from = lo; from < hi; cell++) {
          const till = Math.min(hi, cell + 1), v = (till - from) * per, right = (from + till) / 2 - cell;
          a[line + cell] += v * (1 - right);
          a[line + cell + 1] += v * right;
          from = till;
        }
      }
      x = xEnd; y = yEnd;
    }
  }
  return a;
}

// Squared distance of every pixel centre within reach to the nearest edge. Round corners follow.
function distances(w, h, reach) {
  const near = nears = zeroed(nears, w * h, 1e9);
  for (let i = 0; i < segCount; i += 4) {
    const ax = segs[i], ay = segs[i + 1], vx = segs[i + 2] - ax, vy = segs[i + 3] - ay, len = vx * vx + vy * vy;
    const per = len > 0 ? 1 / len : 0;
    const X0 = Math.max(0, Math.floor(Math.min(ax, ax + vx) - reach)), X1 = Math.min(w - 1, Math.ceil(Math.max(ax, ax + vx) + reach));
    const Y0 = Math.max(0, Math.floor(Math.min(ay, ay + vy) - reach)), Y1 = Math.min(h - 1, Math.ceil(Math.max(ay, ay + vy) + reach));
    for (let y = Y0; y <= Y1; y++) {
      const qy = y + 0.5 - ay;
      for (let x = X0, o = y * w + X0; x <= X1; x++, o++) {
        const qx = x + 0.5 - ax;
        let t = (qx * vx + qy * vy) * per;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = qx - vx * t, ey = qy - vy * t, d = ex * ex + ey * ey;
        if (d < near[o]) near[o] = d;
      }
    }
  }
  return near;
}

function raster(g, k, sub, r) {
  if (!g.ends.length) return { x: 0, y: 0, w: 0, h: 0, a: new Uint8Array(0) };
  const pad = r > 0 ? Math.ceil(r + 1) : 0;
  const left = Math.floor(g.x0 * k + sub) - pad, top = Math.floor(-g.y1 * k) - pad;
  // Two spare columns: the sweep writes one cell past the edge it is on.
  const w = Math.ceil(g.x1 * k + sub) + pad - left + 2, h = Math.ceil(-g.y0 * k) + pad - top + 1;
  const x = kernel(), n = w * h;
  if (x?.tx_raster && open(n * 9 + g.pts.length * 2 + g.ends.length * 4 + 256)) {
    const pts = lend(g.pts, g.pts), ends = lend(g.ends, g.ends), from = mark(), to = grab(n), work = grab(n * 8 + 96);
    x.tx_raster(pts, ends, g.ends.length, k, sub - left, -top, w, h, r, to, work);
    const a = take(to, new Uint8Array(n));
    release(from);
    return { x: left, y: top, w, h, a };
  }
  flatten(g, k, sub - left, -top);
  const area = sweep(w, h), near = r > 0 ? distances(w, h, r + 0.5) : null;
  const a = new Uint8Array(w * h);
  for (let y = 0, o = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++, o++) {
      sum += area[o];
      let c = sum < 0 ? -sum : sum;
      if (near !== null && c < 1 && near[o] < 1e9) {
        const grown = r + 0.5 - Math.sqrt(near[o]);
        if (grown > c) c = grown;
      }
      a[o] = c >= 1 ? 255 : c * 255 + 0.5;
    }
  }
  return { x: left, y: top, w, h, a };
}

// ---- characters ----

const EMOJI_UNIT = '(?:\\p{RI}\\p{RI}|\\p{Emoji}(?:\\p{Emoji_Modifier}|\\uFE0F)?(?:[\\u{E0020}-\\u{E007E}]+\\u{E007F})?)';
const EMOJI = new RegExp(`[0-9#*]\\uFE0F?\\u20E3|(?![0-9#*])${EMOJI_UNIT}(?:\\u200D${EMOJI_UNIT})*`, 'uy');
const DEFAULT_PICTURE = /^\p{Emoji_Presentation}/u;
const CUSTOM = /<(a?):(\w{1,64}):(\d{5,25})>/y;
const COMBINING = /^\p{M}$/u;
const LETTER = /^\p{L}$/u;
const JUNK = /[\0-\x08\x0b-\x1f\x7f-\x9f\u00ad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

const isHan = c => c >= 0x3400 && c < 0xa000 || c >= 0xf900 && c < 0xfb00;
const isArabic = c => c >= 0x600 && c < 0x900;
const isThai = c => c >= 0xe00 && c < 0xe80;
// Scripts written without spaces, where a line may end after any character.
const isDense = c => c >= 0x2e80 && c < 0x3130 || c >= 0x31a0 && c < 0xa000 || c >= 0xf900 && c < 0xfb00 || c >= 0xff00 && c < 0xffa0;
const codes = s => new Set(Array.from(s, c => c.codePointAt(0)));
const NOT_FIRST = codes('、。，．・：；？！゛゜ヽヾゝゞ々ー’”）〕］｝〉》」』】°′″℃¢％‰ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ,.!?:;)]}…%~～');
const NOT_LAST = codes('‘“（〔［｛〈《「『【￥＄£([{$¥€');
const ALEFS = codes('\u0622\u0623\u0625\u0627\u0671');
const MIRROR = {};
for (const pair of ['()', '[]', '{}', '<>', '«»', '‹›', '≤≥', '「」', '『』', '（）', '【】', '〈〉', '《》']) {
  const a = pair.codePointAt(0), b = pair.codePointAt(1);
  MIRROR[a] = b; MIRROR[b] = a;
}

// Styled letters people paste from "fancy text" pages, back to plain ones.
function unstyled(c, next) {
  if (c >= 0x1d400 && c < 0x1d800 || c >= 0xfb00 && c < 0xfb07 || c >= 0xfb50 && c < 0xfe00 || c >= 0xfe70 && c < 0xfeff) {
    return String.fromCodePoint(c).normalize('NFKC');
  }
  if (c >= 0x24b6 && c < 0x24ea && next !== 0xfe0f) return String.fromCharCode(c - 0x24b6 < 26 ? c - 0x24b6 + 65 : c - 0x24d0 + 97);
  if (next !== 0xfe0f) {
    for (const start of [0x1f130, 0x1f150, 0x1f170]) {
      if (c >= start && c < start + 26) return String.fromCharCode(c - start + 65);
    }
  }
  if (c >= 0x2100 && c < 0x2150 || c >= 0xff10 && c < 0xff5b) {
    const s = String.fromCodePoint(c).normalize('NFKC');
    if (/^[A-Za-z0-9]$/.test(s)) return s;
  }
  return null;
}

function clean(str) {
  let s = String(str ?? '');
  if (s.length > MAX_CHARS) s = s.slice(0, MAX_CHARS);
  s = s.replace(/\r\n?|\u2028|\u2029/g, '\n').replace(/\t/g, ' ').replace(JUNK, '').normalize('NFC');
  if (!/[\u2100-\u214f\u24b6-\u24e9\ufb00-\ufefe\uff10-\uff5a]|\ud83c[\udd30-\udd89]|\ud835/.test(s)) return s;
  let out = '';
  const chars = Array.from(s);
  for (let i = 0; i < chars.length; i++) {
    out += unstyled(chars[i].codePointAt(0), chars[i + 1]?.codePointAt(0)) ?? chars[i];
  }
  return out.normalize('NFC');
}

const hex = c => c.toString(16);
const sequence = s => Array.from(s, c => c.codePointAt(0)).filter(c => c !== 0xfe0f);

// One visible unit: a character with its marks, or a picture.
class Cell {
  constructor(cp) {
    this.cp = cp;
    this.marks = null;      // code points while parsing
    this.emoji = null;      // code points of an emoji sequence
    this.custom = null;     // { id, animated, name }
    this.maybe = false;     // an emoji only if no font has the character
    this.glyph = null;
    this.over = null;       // [glyph, dx, dy, ...] for the marks
    this.pic = null;
    this.font = '';
    this.advance = 0;
    this.kern = 0;          // added in front of the cell when it follows its neighbour
    this.top = 0;
    this.bottom = 0;
    this.level = 0;
    this.lamMarks = 0;      // in a lam-alef pair, how many of the marks belong to the lam
    this.space = false;
    this.breaks = false;    // a line may end after this cell
  }
}

function parse(line, upper) {
  const cells = [];
  const plain = from => {
    for (const ch of upper ? from.toUpperCase() : from) {
      const cp = ch.codePointAt(0);
      const last = cells[cells.length - 1];
      if (cp >= 0xfe00 && cp <= 0xfe0f || cp >= 0xe0000) continue;
      if (last && last.cp > 0 && COMBINING.test(ch)) {
        const limit = last.cp >= 0x590 && last.cp < 0xe80 ? 4 : 3;
        if ((last.marks ||= []).length < limit) last.marks.push(cp);
        continue;
      }
      if (cp === 0xe33) {
        // Sara am is a ring over the previous letter, under any tone mark, plus an ordinary vowel.
        if (last && isThai(last.cp)) {
          const marks = last.marks ||= [];
          const tone = marks.findIndex(m => m >= 0xe48 && m <= 0xe4c);
          marks.splice(tone < 0 ? marks.length : tone, 0, 0xe4d);
        }
        cells.push(new Cell(0xe32));
        continue;
      }
      cells.push(new Cell(cp));
    }
  };
  let from = 0;
  for (let i = 0; i < line.length;) {
    const code = line.charCodeAt(i);
    if (code === 60) {
      CUSTOM.lastIndex = i;
      const m = CUSTOM.exec(line);
      if (m) {
        plain(line.slice(from, i));
        const cell = new Cell(0);
        cell.custom = { id: m[3], animated: m[1] === 'a', name: m[2] };
        cells.push(cell);
        from = i += m[0].length;
        continue;
      }
    } else if (code >= 0xa9 || line.charCodeAt(i + 1) === 0x20e3 || line.charCodeAt(i + 1) === 0xfe0f) {
      EMOJI.lastIndex = i;
      const m = EMOJI.exec(line);
      if (m) {
        const s = m[0], cps = sequence(s);
        plain(line.slice(from, i));
        const cell = new Cell(0);
        cell.emoji = cps;
        cell.maybe = cps.length === 1 && !s.includes('\ufe0f') && !DEFAULT_PICTURE.test(s) || line.charCodeAt(i + s.length) === 0xfe0e;
        cells.push(cell);
        from = i += s.length;
        continue;
      }
    }
    i += code >= 0xd800 && code < 0xdc00 ? 2 : 1;
  }
  plain(line.slice(from));
  return cells;
}

// ---- directions (a compact reading of the Unicode bidirectional algorithm) ----

const L = 1, R = 2, EN = 3, AN = 4, AL = 5, ES = 6, ET = 7, CS = 8, ON = 9;

function direction(cell) {
  const c = cell.cp;
  if (c === 0) return ON;
  if (c >= 48 && c <= 57 || c >= 0x6f0 && c <= 0x6f9) return EN;
  if (c >= 0x660 && c <= 0x669 || c === 0x66b || c === 0x66c) return AN;
  if (c === 43 || c === 45 || c === 0x2212) return ES;
  if (c === 35 || c === 36 || c === 37 || c >= 0xa2 && c <= 0xa5 || c === 0xb0 || c === 0x66a || c === 0x2030 || c >= 0x20a0 && c < 0x20d0) return ET;
  if (c === 44 || c === 46 || c === 47 || c === 58 || c === 0xa0 || c === 0x60c) return CS;
  if (c >= 0x590 && c < 0x600 || c >= 0x7c0 && c < 0x860 || c >= 0xfb1d && c < 0xfb50) return R;
  if (isArabic(c)) return LETTER.test(String.fromCodePoint(c)) ? AL : ON;
  return LETTER.test(String.fromCodePoint(c)) ? L : ON;
}

const OPENING = codes('([{«‹「『（【〈《');

// A pair of brackets faces the way of what it holds, so "(ok)" stays whole inside Hebrew.
function brackets(cells, t, base, side) {
  const open = [], pairs = [];
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i].cp;
    if (t[i] !== ON || !MIRROR[c]) continue;
    if (OPENING.has(c)) { open.push(i); continue; }
    for (let k = open.length - 1; k >= 0; k--) {
      if (MIRROR[cells[open[k]].cp] !== c) continue;
      pairs.push([open[k], i]);
      open.length = k;
      break;
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  for (const [a, b] of pairs) {
    let same = false, other = false;
    for (let i = a + 1; i < b; i++) if (t[i] !== ON) { if (side(t[i]) === base) same = true; else other = true; }
    if (!same && !other) continue;
    let way = base;
    if (!same) {
      let i = a - 1;
      while (i >= 0 && t[i] === ON) i--;
      if (i >= 0) way = side(t[i]);
    }
    t[a] = t[b] = way;
  }
}

// Sets the level of every cell and returns whether the paragraph runs right to left.
function levels(cells) {
  const n = cells.length;
  let any = false;
  for (const c of cells) if (c.cp >= 0x590 && c.cp < 0x900 || c.cp >= 0xfb1d && c.cp < 0xfb50) { any = true; break; }
  if (!any) return false;
  const t = cells.map(direction);
  const first = t.find(v => v === L || v === R || v === AL);
  const rtl = first === R || first === AL, base = rtl ? R : L;
  let strong = base;
  for (let i = 0; i < n; i++) {
    if (t[i] === L || t[i] === R || t[i] === AL) strong = t[i];
    else if (t[i] === EN && strong === AL) t[i] = AN;
  }
  for (let i = 0; i < n; i++) if (t[i] === AL) t[i] = R;
  for (let i = 1; i < n - 1; i++) {
    if ((t[i] === ES && t[i - 1] === EN || t[i] === CS && (t[i - 1] === EN || t[i - 1] === AN)) && t[i + 1] === t[i - 1]) t[i] = t[i - 1];
  }
  for (let i = 0; i < n; i++) {
    if (t[i] !== ET) continue;
    let e = i;
    while (e < n && t[e] === ET) e++;
    const number = i > 0 && t[i - 1] === EN || e < n && t[e] === EN;
    while (i < e) t[i++] = number ? EN : ON;
    i--;
  }
  strong = base;
  for (let i = 0; i < n; i++) {
    if (t[i] >= ES) t[i] = ON;
    if (t[i] === L || t[i] === R) strong = t[i];
    else if (t[i] === EN && strong === L) t[i] = L;
  }
  const side = v => (v === L ? L : R);
  brackets(cells, t, base, side);
  for (let i = 0; i < n; i++) {
    if (t[i] !== ON) continue;
    let e = i;
    while (e < n && t[e] === ON) e++;
    const before = i > 0 ? side(t[i - 1]) : base, after = e < n ? side(t[e]) : base;
    while (i < e) t[i++] = before === after ? before : base;
    i--;
  }
  for (let i = 0; i < n; i++) {
    cells[i].level = rtl ? (t[i] === R ? 1 : 2) : t[i] === L ? 0 : t[i] === R ? 1 : 2;
  }
  return rtl;
}

// Cells of one line in the order they appear on screen.
function visual(cells, from, to) {
  const out = cells.slice(from, to);
  let high = 0, low = 99;
  for (const c of out) {
    if (c.level > high) high = c.level;
    if (c.level & 1 && c.level < low) low = c.level;
  }
  for (let level = high; level >= low && level > 0; level--) {
    for (let i = 0; i < out.length; i++) {
      if (out[i].level < level) continue;
      let e = i;
      while (e < out.length && out[e].level >= level) e++;
      for (let a = i, b = e - 1; a < b; a++, b--) { const c = out[a]; out[a] = out[b]; out[b] = c; }
      i = e;
    }
  }
  return out;
}

// ---- shared caches ----

// Resolved bytes only: a Worker may not wait on a promise that another request started.
class Shelf {
  constructor(limit) { this.limit = limit; this.used = 0; this.map = new Map(); }
  get(key) {
    const hit = this.map.get(key);
    if (hit) { this.map.delete(key); this.map.set(key, hit); }
    return hit?.value;
  }
  set(key, value, size) {
    // Two pictures may have fetched the same file at the same time.
    this.used -= this.map.get(key)?.size ?? 0;
    this.map.delete(key);
    this.map.set(key, { value, size });
    this.used += size;
    for (const [old, item] of this.map) {
      if (this.used <= this.limit || old === key) break;
      this.map.delete(old);
      this.used -= item.size;
    }
  }
}
const blockShelf = new Shelf(8e6), emojiShelf = new Shelf(4e6);

const scaledPics = new WeakMap();
function scaledTo(pic, side) {
  let sizes = scaledPics.get(pic);
  if (!sizes) scaledPics.set(pic, sizes = new Map());
  let out = sizes.get(side);
  if (!out) {
    if (sizes.size > 7) sizes.clear();
    sizes.set(side, out = contain(pic, side, side));
  }
  return out;
}

// ---- drawing ----

const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
let inkMask = new Uint8Array(0), edgeMask = new Uint8Array(0);
const emptied = (mask, n) => {
  if (mask.length < n) return new Uint8Array(n + (n >> 1));
  mask.fill(0, 0, n);
  return mask;
};

// Joined letters touch edge to edge, so ink adds up; outlines overlap, so the darker one wins.
function stamp(mask, W, H, map, x, y, add) {
  const x0 = Math.max(0, -x), x1 = Math.min(map.w, W - x), y0 = Math.max(0, -y), y1 = Math.min(map.h, H - y);
  for (let j = y0; j < y1; j++) {
    let s = j * map.w + x0, d = (y + j) * W + x + x0;
    for (let i = x0; i < x1; i++, s++, d++) {
      const a = map.a[s];
      if (a === 0) continue;
      if (add) { const v = mask[d] + a; mask[d] = v > 255 ? 255 : v; } else if (a > mask[d]) mask[d] = a;
    }
  }
}

// `cover` is a mask that will be painted solid afterwards: what lies under it can be skipped.
function ink(stage, mask, X, Y, W, H, colour, alpha, cover) {
  const [r, g, b, a = 1] = rgba(colour), k = a * alpha / 255, d = stage.d;
  if (!(k > 0)) return;
  const px = d.byteOffset & 3 ? null : new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
  const solid = px && k * 255 >= 0.999 && LITTLE ? (255 << 24 | b << 16 | g << 8 | r) >>> 0 : -1;
  const x0 = Math.max(0, -X), x1 = Math.min(W, stage.w - X), y0 = Math.max(0, -Y), y1 = Math.min(H, stage.h - Y);
  for (let y = y0; y < y1; y++) {
    let s = y * W + x0, o = ((Y + y) * stage.w + X + x0) * 4;
    for (let x = x0; x < x1; x++, s++, o += 4) {
      const m = mask[s];
      if (m === 0 || cover !== null && cover[s] === 255) continue;
      if (m === 255 && solid >= 0) { px[o >> 2] = solid; continue; }
      const c = m * k, under = d[o + 3];
      if (c >= 0.999) { d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255; continue; }
      if (under === 255) {
        d[o] += (r - d[o]) * c; d[o + 1] += (g - d[o + 1]) * c; d[o + 2] += (b - d[o + 2]) * c;
      } else {
        const rest = under / 255 * (1 - c), all = c + rest;
        d[o] = (r * c + d[o] * rest) / all; d[o + 1] = (g * c + d[o + 1] * rest) / all;
        d[o + 2] = (b * c + d[o + 2] * rest) / all; d[o + 3] = all * 255;
      }
    }
  }
}

function paste(stage, pic, X, Y, alpha) {
  const d = stage.d, p = pic.d;
  const x0 = Math.max(0, -X), x1 = Math.min(pic.w, stage.w - X), y0 = Math.max(0, -Y), y1 = Math.min(pic.h, stage.h - Y);
  for (let y = y0; y < y1; y++) {
    let s = (y * pic.w + x0) * 4, o = ((Y + y) * stage.w + X + x0) * 4;
    for (let x = x0; x < x1; x++, s += 4, o += 4) {
      const c = p[s + 3] / 255 * alpha;
      if (c === 0) continue;
      const rest = d[o + 3] / 255 * (1 - c), all = c + rest;
      d[o] = (p[s] * c + d[o] * rest) / all; d[o + 1] = (p[s + 1] * c + d[o + 1] * rest) / all;
      d[o + 2] = (p[s + 2] * c + d[o + 2] * rest) / all; d[o + 3] = all * 255;
    }
  }
}

// Two box passes each way are close enough to a soft shadow and cost the same at any radius.
function soften(mask, W, H, radius) {
  const line = new Uint8Array(Math.max(W, H));
  const pass = (start, step, n) => {
    for (let i = 0; i < n; i++) line[i] = mask[start + i * step];
    let sum = 0;
    const width = radius * 2 + 1;
    for (let i = 0; i < radius && i < n; i++) sum += line[i];
    for (let i = 0; i < n; i++) {
      if (i + radius < n) sum += line[i + radius];
      if (i > radius) sum -= line[i - radius - 1];
      mask[start + i * step] = sum / width + 0.5;
    }
  };
  for (let k = 0; k < 2; k++) {
    for (let y = 0; y < H; y++) pass(y * W, 1, W);
    for (let x = 0; x < W; x++) pass(x, W, H);
  }
}

// Masks, outline, shadow and pictures of one draw() in compiled code. False: too large, nothing done.
function compiled(stage, { spots, pics, side, size, reach, X, Y, mw, mh, drop, dx, dy, blur, colour, alpha, outline, opaque }) {
  const n = mw * mh, sw = stage.w, edged = outline !== null && reach > 0;
  if (!(n > 0) || blur > 400 || stage.d.byteOffset & 3) return false;
  // Glyphs and scaled pictures come first: making them may open the memory for itself.
  const maps = [], scaled = [];
  let room = n * 5 + (mw + mh) * 16 + spots.length * 10;
  for (const r of edged ? [0, reach] : [0]) {
    for (let i = 0; i < spots.length; i += 4) {
      const map = spots[i].bitmap(size, spots[i + 3], r);
      maps.push(map);
      room += map.a.length + 16;
    }
  }
  for (let i = 0; i < pics.length; i += 3) {
    const pic = scaledTo(pics[i], side);
    scaled.push(pic);
    room += pic.d.length + 16;
  }
  // Only the rows that change make the trip.
  const first = Math.max(0, Math.min(Y, Y + dy)), rows = Math.max(0, Math.min(stage.h, Math.max(Y, Y + dy) + mh) - first);
  const x = kernel(), band = stage.d.subarray(first * sw * 4, (first + rows) * sw * 4);
  if (!open(room + band.length)) return false;
  const at = maps.map(map => lend(map, map.a)), picAt = scaled.map(pic => lend(pic, pic.d));
  const from = mark(), d = give(band), count = spots.length >> 2, table = grab(count * 20);
  const stampAll = skip => {
    const m = ints(), mask = grab(n);
    for (let i = 0, t = table >> 2; i < count; i++, t += 5) {
      const map = maps[skip + i];
      m[t] = at[skip + i]; m[t + 1] = map.w; m[t + 2] = map.h;
      m[t + 3] = spots[i * 4 + 1] + map.x - X; m[t + 4] = spots[i * 4 + 2] + map.y - Y;
    }
    x.tx_stamp(mask, mw, mh, table, count, skip === 0);
    return mask;
  };
  const paint = (mask, px, py, c, cover) => {
    const [r, g, b, a = 1] = rgba(c), k = a * alpha / 255;
    x.tx_ink(d, sw, rows, mask, px, py - first, mw, mh, r, g, b, k, 255 << 24 | b << 16 | g << 8 | r, cover);
  };
  const fill = stampAll(0), border = edged ? stampAll(count) : 0;
  if (drop) {
    const soft = grab(n), src = border || fill;
    bytes().copyWithin(soft, src, src + n);
    for (let i = 0; i < scaled.length; i++) x.tx_shade(soft, mw, mh, picAt[i], side, pics[i * 3 + 1] - X, pics[i * 3 + 2] - Y);
    if (blur) x.tx_soften(soft, mw, mh, blur, grab(n), grab(mw * 4 + 16));
    paint(soft, X + dx, Y + dy, drop.colour ?? [0, 0, 0, 0.55], 0);
  }
  if (border) paint(border, X, Y, outline, opaque ? fill : 0);
  paint(fill, X, Y, colour, 0);
  for (let i = 0; i < scaled.length; i++) x.tx_paste(d, sw, rows, picAt[i], side, pics[i * 3 + 1], pics[i * 3 + 2] - first, alpha);
  take(d, band);
  release(from);
  return true;
}

const thai = typeof Intl === 'object' && Intl.Segmenter ? new Intl.Segmenter('th', { granularity: 'word' }) : null;

export class TextEngine {
  constructor(env) {
    this.env = env;
    this.blocks = new Map();
    this.pictures = new Map();
    this.shaped = new Map();
    this.layouts = new Map();
  }

  // Loads whatever these strings need in these fonts, in their own case and in capitals.
  async prepare(strings, { fonts = ['sans'] } = {}) {
    const jobs = [];
    for (const raw of new Set(strings)) {
      const s = clean(raw);
      for (const font of new Set(fonts)) {
        jobs.push([s, font, false]);
        if (s.toUpperCase() !== s) jobs.push([s, font, true]);
      }
    }
    for (const font of new Set(fonts)) jobs.push(['\u2026', font, false]);
    // Each round reveals which characters need the next font in line; a few rounds always suffice.
    for (let round = 0; round < 8 && jobs.length; round++) {
      const want = new Set(), left = [];
      for (const job of jobs) {
        const before = want.size;
        const shape = this.#shape(...job, want);
        if (want.size === before && !shape.waits) this.#keep(job, shape); else left.push(job);
      }
      jobs.length = 0;
      jobs.push(...left);
      await Promise.all(Array.from(want, name => this.#load(name)));
    }
  }

  /** False when the text has letters but our fonts have none of them. Call it after prepare(). */
  knows(str, font = 'sans') {
    const { letters, lost } = this.#shapeOf(str, font, false);
    return !letters || lost < letters;
  }

  measure(str, opts = {}) {
    const box = { w: opts.w ?? Infinity, h: opts.h ?? Infinity };
    const { w, h, count, size } = this.#layout(str, opts, box);
    return { w, h, lines: count, size };
  }

  draw(stage, str, opts = {}) {
    const W = stage.w, H = stage.h;
    const { align, valign = 'top', colour = 0xffffff, alpha = 1, outline = null, shadow = null } = opts;
    const [bx, bw] = span(opts.x, opts.w, W, align === 'center' ? 0.5 : align === 'right' ? 1 : 0);
    const [by, bh] = span(opts.y, opts.h, H, valign === 'middle' ? 0.5 : valign === 'bottom' ? 1 : 0);
    const plan = this.#layout(str, opts, { w: bw, h: bh });
    const { size, reach, lines } = plan, result = { w: plan.w, h: plan.h, lines: plan.count, size };
    if (!lines.length) return result;

    const k = size / 1000, top = by + (valign === 'middle' ? (bh - plan.h) / 2 : valign === 'bottom' ? bh - plan.h : 0);
    const spots = [], pics = [];
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const put = (g, x, y) => {
      if (!g.ends.length) return;
      const quarter = Math.round(x * 4), px = quarter >> 2, sub = quarter & 3;
      spots.push(g, px, y, sub);
      x0 = Math.min(x0, px + g.x0 * k); x1 = Math.max(x1, px + 1 + g.x1 * k);
      y0 = Math.min(y0, y - g.y1 * k); y1 = Math.max(y1, y - g.y0 * k);
    };
    const side = Math.max(1, Math.round(PIC_ADVANCE * k));
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const place = align || (line.rtl ? 'right' : 'left');
      const base = Math.round(top + reach + plan.ascent * size + i * plan.step * size);
      let x = bx + (place === 'center' ? (bw - line.w * k) / 2 : place === 'right' ? bw - line.w * k - reach : reach);
      for (let j = 0; j < line.cells.length; j++) {
        const c = line.cells[j];
        x += line.kerns[j] * k;
        if (c.pic) {
          const px = Math.round(x), py = Math.round(base - (PIC_BOTTOM + PIC_ADVANCE) * k);
          pics.push(c.pic, px, py);
          x0 = Math.min(x0, px); x1 = Math.max(x1, px + side); y0 = Math.min(y0, py); y1 = Math.max(y1, py + side);
        } else if (c.glyph) {
          put(c.glyph, x, base);
          if (c.over) for (let m = 0; m < c.over.length; m += 3) put(c.over[m], x + c.over[m + 1] * k, base - Math.round(c.over[m + 2] * k));
        }
        x += c.advance * k;
      }
    }
    if (x0 > x1) return result;

    const drop = shadow === null || shadow === false ? null
      : typeof shadow === 'object' && !Array.isArray(shadow) ? shadow : { colour: shadow === true ? [0, 0, 0, 0.55] : shadow };
    const blur = drop ? Math.max(0, Math.round((drop.blur ?? size * 0.08) / 2)) : 0;
    const edge = Math.ceil(reach) + 2 + blur * 2;
    // Text may be far larger than the stage while it zooms; only the visible part gets a mask.
    const keep = drop ? Math.ceil(Math.max(Math.abs(drop.x ?? 0), Math.abs(drop.y ?? size * 0.05)) + edge) : 0;
    const X = Math.max(-keep, Math.floor(x0) - edge), Y = Math.max(-keep, Math.floor(y0) - edge);
    const mw = Math.min(W + keep, Math.ceil(x1) + edge) - X, mh = Math.min(H + keep, Math.ceil(y1) + edge) - Y;
    if (mw <= 0 || mh <= 0) return result;
    const dx = drop ? Math.round(drop.x ?? 0) : 0, dy = drop ? Math.round(drop.y ?? size * 0.05) : 0;
    const opaque = (rgba(colour)[3] ?? 1) * alpha >= 1;
    if (kernel()?.tx_stamp && compiled(stage, { spots, pics, side, size, reach, X, Y, mw, mh, drop, dx, dy, blur, colour, alpha, outline, opaque })) return result;
    const n = mw * mh, fill = inkMask = emptied(inkMask, n);
    const stampAll = (mask, r) => {
      for (let i = 0; i < spots.length; i += 4) {
        const map = spots[i].bitmap(size, spots[i + 3], r);
        stamp(mask, mw, mh, map, spots[i + 1] + map.x - X, spots[i + 2] + map.y - Y, r === 0);
      }
    };
    stampAll(fill, 0);
    let border = null;
    if (outline !== null && reach > 0) stampAll(border = edgeMask = emptied(edgeMask, n), reach);
    if (drop) {
      const soft = (border || fill).slice(0, n);
      for (let i = 0; i < pics.length; i += 3) {
        const pic = scaledTo(pics[i], side), a = new Uint8Array(side * side);
        for (let q = 0; q < a.length; q++) a[q] = pic.d[q * 4 + 3];
        stamp(soft, mw, mh, { w: side, h: side, a }, pics[i + 1] - X, pics[i + 2] - Y, false);
      }
      if (blur) soften(soft, mw, mh, blur);
      ink(stage, soft, X + dx, Y + dy, mw, mh, drop.colour ?? [0, 0, 0, 0.55], alpha, null);
    }
    if (border) ink(stage, border, X, Y, mw, mh, outline, alpha, opaque ? fill : null);
    ink(stage, fill, X, Y, mw, mh, colour, alpha, null);
    for (let i = 0; i < pics.length; i += 3) paste(stage, scaledTo(pics[i], side), pics[i + 1], pics[i + 2], alpha);
    return result;
  }

  // ---- loading ----

  async #load(name) {
    if (name.startsWith('custom/')) {
      const [, id, kind] = name.split('/');
      this.pictures.set(name, await this.#picture(() => this.env.emoji?.(id, kind === 'a')));
    } else if (name.startsWith('emoji/')) {
      let pic = emojiShelf.get(name);
      if (!pic) {
        pic = await this.#picture(() => this.env.asset(name));
        if (pic) emojiShelf.set(name, pic, pic.d.length);
      }
      this.pictures.set(name, pic);
    } else {
      let block = blockShelf.get(name);
      if (!block) {
        const u8 = await this.env.asset(name);
        block = new Block(u8);
        // A failed download is not kept: the next request tries again.
        if (u8) blockShelf.set(name, block, u8.length * 3);
      }
      this.blocks.set(name, block);
    }
  }

  // An emoji that cannot be fetched or read must not cost the whole picture.
  async #picture(get) {
    try {
      const u8 = await get();
      if (!u8) return null;
      const clip = await read(u8, this.env, { max: 160, maxFrames: 1, limits: { bytes: 1 << 20, side: 1024 } });
      return { w: clip.w, h: clip.h, d: clip.frames[0] };
    } catch {
      return null;
    }
  }

  // ---- shaping ----

  #keep([str, font, upper], shape) {
    if (this.shaped.size > 200) this.shaped.clear();
    this.shaped.set(`${font}|${upper ? 1 : 0}|${str}`, shape);
  }

  #shapeOf(str, font, upper) {
    const s = clean(str), hit = this.shaped.get(`${font}|${upper ? 1 : 0}|${s}`);
    if (hit) return hit;
    const shape = this.#shape(s, font, upper, null);
    this.#keep([s, font, upper], shape);
    return shape;
  }

  // The first font in line that has the character. While preparing, an unloaded block stops the
  // search and lands in `want`, so nothing is fetched that a nearer font already covers.
  #find(cp, form, chain, want) {
    const b = cp >> 8;
    if (b > 255) return null;
    for (const font of chain) {
      if (!HAS[font][b]) continue;
      const name = blockName(font, b), block = this.blocks.get(name);
      if (!block) {
        if (want) { want.add(name); return undefined; }
        continue;
      }
      const g = block.glyph(cp & 255, form);
      if (g) { this.foundIn = font; return g; }
    }
    return null;
  }

  #shape(str, font, upper, want) {
    const kana = /[\u3040-\u30ff]/.test(str);
    const own = font === 'sans' || !HAS[font] ? ['sans'] : [font, 'sans'];
    const han = kana ? ['jp', 'sc'] : ['sc', 'jp'];
    const chainOf = cp => (isHan(cp) ? han : own);
    let waits = false, top = 0, bottom = 0, spelled = 0, lost = 0;
    const find = (cp, form) => {
      const g = this.#find(cp, form, chainOf(cp), want);
      if (g === undefined) waits = true;
      return g;
    };
    const picture = name => {
      const pic = this.pictures.get(name);
      if (pic === undefined && want) { want.add(name); waits = true; }
      return pic;
    };

    const paragraphs = str.replace(/^\s*\n|\s+$/g, '').split('\n').map(line => {
      const cells = [];
      const letters = (cp, marks) => {
        const c = new Cell(cp);
        c.marks = marks;
        cells.push(c);
      };
      const drawn = pic => {
        const c = new Cell(0);
        c.pic = pic;
        c.advance = PIC_ADVANCE;
        c.top = 930;
        c.bottom = -215;
        cells.push(c);
      };
      for (const c of parse(line, upper)) {
        if (c.custom) {
          const pic = picture(`custom/${c.custom.id}/${c.custom.animated ? 'a' : 's'}`);
          if (pic) drawn(pic);
          else if (pic === null || !want) for (const ch of `:${c.custom.name}:`) letters(ch.codePointAt(0), null);
        } else if (c.emoji) {
          const single = c.emoji[0];
          if (c.maybe) {
            const letter = find(single, 0);
            if (letter) letters(single, null);
            if (letter !== null) continue;
          }
          const pic = picture(`emoji/${c.emoji.map(hex).join('-')}.png`);
          if (pic) drawn(pic);
          else if (pic === null) this.#parts(c.emoji, picture, drawn);
        } else letters(c.cp, c.marks);
      }
      const rtl = levels(cells);
      this.#join(cells, find);
      this.#dress(cells, find);
      for (const c of cells) {
        if (!c.cp || !LETTER.test(String.fromCodePoint(c.cp))) continue;
        spelled++;
        if (!c.glyph) lost++;
      }
      const kept = cells.filter(c => c.pic || c.glyph || c.space);
      this.#breaks(kept);
      for (const c of kept) {
        if (c.top > top) top = c.top;
        if (c.bottom < bottom) bottom = c.bottom;
      }
      return { cells: kept, rtl };
    });
    const cap = find(72, 0);
    return {
      paragraphs, waits, font, letters: spelled, lost,
      top: Math.max(top, cap ? cap.y1 : 714) / 1000,
      // Lower case text keeps room for descenders, so "ace" and "agj" sit on the same line.
      bottom: Math.max(-bottom, str !== str.toUpperCase() && !upper ? 200 : 0) / 1000,
    };
  }

  // A sequence we have no picture for: draw its members, or the plain version without skin tone.
  #parts(cps, picture, drawn) {
    if (cps.length < 2) return;
    let part = [];
    const flush = () => {
      const base = part.filter(c => !(c >= 0x1f3fb && c <= 0x1f3ff) && c < 0xe0000);
      part = [];
      if (!base.length) return;
      const pic = picture(`emoji/${base.map(hex).join('-')}.png`);
      if (pic) drawn(pic);
    };
    for (const c of cps) if (c === 0x200d) flush(); else part.push(c);
    flush();
  }

  // Arabic letters pick one of four shapes; the font data itself says which letters join.
  #join(cells, find) {
    let before = null, open = false;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i], next = cells[i + 1];
      if (c.cp === 0x200d) { open = true; before = null; continue; }
      if (!isArabic(c.cp)) { before = null; open = false; continue; }
      if (c.cp === 0x644 && next && ALEFS.has(next.cp)) {
        const g = find(next.cp, open ? LAM + 1 : LAM);
        if (g) {
          if (before) this.#connect(before, find);
          c.glyph = g;
          c.font = this.foundIn;
          c.lamMarks = c.marks ? c.marks.length : 0;
          if (next.marks) c.marks = (c.marks || []).concat(next.marks);
          cells.splice(i + 1, 1);
          before = null;
          open = false;
          continue;
        }
      }
      const fina = open ? find(c.cp, FINA) : null;
      if (fina && before) this.#connect(before, find);
      c.glyph = fina || find(c.cp, 0) || null;
      c.font = this.foundIn;
      open = !!find(c.cp, INIT);
      before = open ? c : null;
      c.joined = !!fina;
      if (open && next?.cp === 0x200d) this.#connect(c, find);
    }
  }

  #connect(cell, find) {
    cell.glyph = find(cell.cp, cell.joined ? MEDI : INIT) || cell.glyph;
  }

  // Finds the remaining glyphs, sets marks on them, and measures every cell.
  #dress(cells, find) {
    let previous = null;
    for (const c of cells) {
      if (c.pic) { previous = null; continue; }
      if (c.cp === 32 || c.cp === 0xa0 || c.cp === 0x3000 || c.cp >= 0x2000 && c.cp < 0x200b || c.cp === 0x202f) {
        const g = c.cp === 0x3000 ? null : find(32, 0);
        c.space = true;
        c.advance = c.cp === 0x3000 ? 1000 : g ? g.advance : 260;
        previous = null;
        continue;
      }
      if (c.cp === 0x200c || c.cp === 0x200d) { previous = null; continue; }
      let marks = c.marks;
      if (marks && isArabic(c.cp)) {
        // Normalisation puts shadda after the vowel it carries; the vowel belongs on top.
        const rank = m => (m === 0x654 || m === 0x655 ? 0 : m === 0x651 ? 1 : 2);
        const inOrder = list => list.slice().sort((a, b) => rank(a) - rank(b));
        marks = inOrder(marks.slice(0, c.lamMarks)).concat(inOrder(marks.slice(c.lamMarks)));
      }
      const forms = isThai(c.cp) && marks ? thaiForms(c.cp, marks) : null;
      if (!c.glyph) {
        const cp = c.level & 1 && MIRROR[c.cp] || c.cp;
        c.glyph = forms?.base && find(cp, forms.base) || find(cp, 0) || null;
        c.font = this.foundIn;
      }
      const g = c.glyph;
      if (!g) { previous = null; continue; }
      c.advance = g.advance;
      if (g.mark) c.advance = Math.max(0, g.x1);
      c.top = g.y1;
      c.bottom = g.y0;
      if (marks) this.#stack(c, g, marks, forms, find);
      if (!(c.level & 1) && c.cp < 0x250) {
        const low = c.cp < 128 ? c.cp : String.fromCodePoint(c.cp).normalize('NFD').charCodeAt(0);
        if (low < 128) {
          if (previous && previous.font === c.font) {
            c.kern = this.blocks.get(blockName(c.font, 0))?.pair(previous.low, low) || 0;
          }
          previous = { font: c.font, low };
          continue;
        }
      }
      previous = null;
    }
  }

  #stack(c, base, marks, forms, find) {
    const spots = new Map(), over = [];
    if (base.anchors) for (let i = 0; i < base.anchors.length; i += 3) spots.set(base.anchors[i], [base.anchors[i + 1], base.anchors[i + 2]]);
    let top = base.y1, bottom = base.y0;
    for (let i = 0; i < marks.length; i++) {
      const m = forms?.marks[i] && find(marks[i], forms.marks[i]) || find(marks[i], 0);
      if (!m || !m.ends.length) continue;
      let dx, dy = 0;
      const slot = i < c.lamMarks ? 64 : 0, spot = m.own && spots.get(m.own[0] + slot);
      if (spot) {
        dx = spot[0] - m.own[1];
        dy = spot[1] - m.own[2];
        spots.delete(m.own[0] + slot);
      } else {
        // No attachment data: centre it, and move it only as far as needed to clear what is there.
        dx = (base.x0 + base.x1 - m.x0 - m.x1) / 2;
        if (m.y0 > 350) dy = Math.max(0, top + 45 - m.y0);
        else if (m.y1 < 120) dy = Math.min(0, bottom - 45 - m.y1);
      }
      if (m.anchors) for (let j = 0; j < m.anchors.length; j += 3) spots.set(m.anchors[j] + slot, [m.anchors[j + 1] + dx, m.anchors[j + 2] + dy]);
      top = Math.max(top, m.y1 + dy);
      bottom = Math.min(bottom, m.y0 + dy);
      over.push(m, dx, dy);
    }
    c.over = over;
    c.top = top;
    c.bottom = bottom;
  }

  #breaks(cells) {
    let ends = null;
    if (thai && cells.some(c => isThai(c.cp))) {
      let s = '';
      const at = new Map();
      cells.forEach((c, i) => {
        s += c.cp ? String.fromCodePoint(c.cp, ...(c.marks || [])) : ' ';
        at.set(s.length, i);
      });
      ends = new Set();
      for (const { index } of thai.segment(s)) if (at.has(index)) ends.add(at.get(index));
    }
    for (let i = 0; i < cells.length - 1; i++) {
      const c = cells[i], next = cells[i + 1];
      if (next.space) continue;
      if (c.space) c.breaks = c.cp !== 0xa0 && c.cp !== 0x202f;
      else if (c.cp === 45 || c.cp >= 0x2010 && c.cp <= 0x2014 && c.cp !== 0x2011 || c.cp === 47) c.breaks = i > 0 && !cells[i - 1].space && !(next.cp >= 48 && next.cp <= 57);
      else if (NOT_LAST.has(c.cp) || NOT_FIRST.has(next.cp)) c.breaks = false;
      else if (c.pic || next.pic || isDense(c.cp) || isDense(next.cp)) c.breaks = true;
      else if (ends && isThai(c.cp) && isThai(next.cp)) c.breaks = ends.has(i);
    }
  }

  // ---- layout ----

  #layout(str, opts, box) {
    const font = HAS[opts.font] && opts.font !== 'jp' && opts.font !== 'sc' ? opts.font : 'sans';
    const fit = !!opts.fit;
    const want = Math.min(MAX_SIZE, opts.size > 0 ? +opts.size : fit && box.h > 0 && box.h < Infinity ? box.h : 24);
    const width = opts.outline == null ? 0 : (opts.outlineWidth ?? want * 0.08) / want;
    const most = opts.maxLines > 0 ? Math.floor(opts.maxLines) : Infinity;
    const key = `${font}|${opts.upper ? 1 : 0}|${want}|${width}|${fit ? 1 : 0}|${opts.min}|${most}|${opts.lineHeight}|${box.w}|${box.h}|${str}`;
    let plan = this.layouts.get(key);
    if (plan) return plan;

    const shape = this.#shapeOf(str, font, opts.upper);
    const { paragraphs, top: ascent, bottom: descent } = shape;
    const tall = ascent + descent + 0.06;
    const step = opts.lineHeight ?? Math.max(LINE[font], tall);
    const heightOf = n => (n - 1) * step + ascent + descent + 2 * width;
    const room = s => (box.w / s - 2 * width) * 1000 + 0.5;
    const count = s => Math.max(1, Math.min(most, Math.floor((box.h / s + 1e-6 - heightOf(1)) / step) + 1));
    const holds = (s, words) => {
      if (heightOf(1) * s > box.h + 0.01) return false;
      const got = wrap(paragraphs, room(s), words);
      return got.whole && got.lines.length <= count(s);
    };
    // Largest size in [lo, hi] that works, or 0.
    const search = (lo, hi, words) => {
      if (holds(hi, words)) return hi;
      if (!holds(lo, words)) return 0;
      for (let i = 0; i < 9 && hi - lo > 0.2; i++) {
        const mid = (lo + hi) / 2;
        if (holds(mid, words)) lo = mid; else hi = mid;
      }
      return lo;
    };

    let size = want;
    const empty = !paragraphs.some(p => p.cells.length);
    if (fit && !empty) {
      const widest = Math.max(...paragraphs.map(p => extent(p.cells, 0, p.cells.length))) / 1000 + 2 * width;
      const flat = paragraphs.length <= most ? Math.min(want, box.w / widest, box.h / heightOf(paragraphs.length)) : 0;
      if (flat >= want * 0.6) size = flat;
      else {
        const min = Math.min(want, opts.min ?? Math.max(10, want * 0.3)), half = Math.max(min, want * 0.45);
        size = Math.max(flat >= min ? flat : 0, search(half, want, true));
        // Below about half size it is kinder to cut one endless word than to shrink all the others.
        if (!size) size = search(min, Math.max(min, want * 0.7), false) || min;
        else if (size < half) size = Math.max(size, search(min, half, true));
      }
    }

    const limit = room(size), fits = count(size);
    let lines = empty ? [] : wrap(paragraphs, limit, false).lines;
    if (lines.length > fits) {
      const last = lines[fits - 1], para = last.para;
      const dots = this.#shapeOf('\u2026', font, false).paragraphs[0].cells;
      lines = lines.slice(0, fits);
      // The last line takes all it can hold, not only the words that wrapped onto it.
      let to = para.cells.length;
      const spare = limit - (dots[0]?.advance || 0);
      while (to > last.from && (extent(para.cells, last.from, to) > spare || para.cells[to - 1].space)) to--;
      const cells = para.cells.slice(last.from, to);
      for (const d of dots) {
        const c = Object.assign(new Cell(d.cp), d);
        c.level = para.rtl ? 1 : 0;
        cells.push(c);
      }
      lines[fits - 1] = { para: { cells, rtl: para.rtl }, from: 0, to: cells.length };
    }
    let w = 0;
    lines = lines.map(({ para, from, to }) => {
      const cells = visual(para.cells, from, to);
      const kerns = cells.map((c, i) => (i > 0 && c.kern && cells[i - 1] === para.cells[para.cells.indexOf(c, from) - 1] ? c.kern : 0));
      const wide = extent(para.cells, from, to);
      w = Math.max(w, wide);
      return { cells, kerns, w: wide, rtl: para.rtl };
    });
    plan = {
      lines, size, ascent, step, reach: width * size, count: lines.length,
      w: lines.length ? (w / 1000 + 2 * width) * size : 0,
      h: lines.length ? heightOf(lines.length) * size : 0,
    };
    if (this.layouts.size > 100) this.layouts.clear();
    this.layouts.set(key, plan);
    return plan;
  }
}

// Start and length of the box along one axis when parts of it are left out.
function span(at, length, whole, pull) {
  if (length != null) return [at ?? 0, length];
  if (at == null) return [0, whole];
  const size = Math.max(0, pull === 0 ? whole - at : pull === 1 ? at : 2 * Math.min(at, whole - at));
  return [at - size * pull, size];
}

// Low vowels shorten some letters; tall letters push marks aside; tone marks above a vowel are smaller.
function thaiForms(cp, marks) {
  const below = m => m >= 0xe38 && m <= 0xe3a, tone = m => m >= 0xe48 && m <= 0xe4c;
  const aside = cp === 0xe1b || cp === 0xe1d || cp === 0xe1f;
  const cut = cp === 0xe0e || cp === 0xe0f || cp === 0xe24 || cp === 0xe26;
  const low = marks.some(below), high = marks.some(m => !below(m));
  let stacked = false;
  return {
    base: low && (cut || cp === 0xe0d || cp === 0xe10) || high && cp === 0xe2c ? SHORT : 0,
    marks: marks.map(m => {
      if (below(m)) return cut ? SMALL : 0;
      const form = stacked && tone(m) ? SMALL : aside ? NARROW : 0;
      stacked = true;
      return form;
    }),
  };
}

function extent(cells, from, to) {
  let w = 0;
  for (let i = from; i < to; i++) w += cells[i].advance + (i > from ? cells[i].kern : 0);
  return w;
}

// Greedy lines. `whole` is false when a word had to be cut or one character is wider than the box.
function wrap(paragraphs, limit, words) {
  const lines = [];
  let whole = true;
  const push = (para, from, to) => {
    while (to > from && para.cells[to - 1].space) to--;
    lines.push({ para, from, to });
  };
  for (const para of paragraphs) {
    const cells = para.cells;
    let from = 0, w = 0, rest = -1;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (i === from && c.space && lines.length && lines[lines.length - 1].para === para) { from = i + 1; continue; }
      const add = c.advance + (i > from ? c.kern : 0);
      if (w + add > limit && !c.space) {
        if (i === from) {
          whole = false;
        } else {
          let cut = rest;
          if (cut <= from) {
            if (words) return { lines, whole: false };
            cut = i;
          }
          push(para, from, cut);
          from = cut;
          i = cut - 1;
          w = 0;
          rest = -1;
          continue;
        }
      }
      w += add;
      if (c.breaks) rest = i + 1;
    }
    push(para, from, cells.length);
  }
  return { lines, whole };
}
