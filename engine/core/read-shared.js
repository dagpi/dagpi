import { EngineError } from './error.js';
import { bytes as memory, give, grab, kernel, mark, open, release } from '../kernel/index.js';

// Kept frames may hold at most this many bytes, whatever the caller asks for.
const KEEP_BYTES = 96 * 1024 * 1024;
// Pixels decoded for one animation. Tiny files can describe billions of them.
const workPixels = side => side > 1024 ? 400e6 : 100e6;
export const MAX_FRAMES = 10000;

export const damaged = kind =>
  new EngineError(422, `This ${kind} file is damaged or cut off. Save the image again and retry.`, { type: 'value_error.image' });

export const tooLarge = message => new EngineError(413, message, { type: 'value_error.image' });

export function checkSide(w, h, side, kind) {
  if (!(w > 0 && h > 0)) throw damaged(kind);
  if (w > side || h > side) {
    throw tooLarge(`This image is ${w} x ${h} pixels. The limit is ${side} pixels per side. Send a smaller copy.`);
  }
}

export function fitSize(w, h, max) {
  const long = Math.max(w, h);
  if (!(long > max)) return { w, h };
  const k = Math.max(1, Math.floor(max)) / long;
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

// What the compiled average needs besides its input and output.
export const shrinkRoom = ow => ow * 56 + 64;

// A finished picture out of the kernel's memory.
export const lift = (at, size) => new Uint8ClampedArray(memory().buffer.slice(at, at + size));

// Hot loops across the readers work on one row or block per call: V8 compiles a small function
// called often much sooner than one long loop.
function rowOpaque(px, i, end) {
  let all = -1;
  for (; i < end; i++) all &= px[i];
  return all >>> 24 === 255;
}

// Area average, fed one RGBA row at a time so a decoder never has to hold the full picture.
// `realW` and `realH` are the picture's size in source pixels times `unit`: a scaled JPEG can end
// in the middle of a pixel. Weights stay whole numbers.
export class Shrink {
  constructor(w, h, ow, oh, unit = 1, realW = w, realH = h) {
    // Never narrower than the output, so an output pixel always reaches past its first source pixel.
    const across = Math.max(realW, ow * unit), down = Math.max(realH, oh * unit);
    this.w = w; this.h = h; this.ow = ow; this.oh = oh;
    this.wide = ow * unit; this.tall = oh * unit;
    this.across = across; this.down = down;
    this.first = new Int32Array(ow + 1);
    this.part = new Int32Array(ow + 1);
    for (let i = 0; i <= ow; i++) {
      this.first[i] = Math.floor(i * across / this.wide);
      this.part[i] = (i * across) % this.wide;
    }
    this.line = new Float64Array(ow * 4);
    this.acc = new Float64Array(ow * 4);
    this.begin(false);
  }

  begin(opaque) {
    this.opaque = opaque;
    this.out = new Uint8ClampedArray(this.ow * this.oh * 4);
    this.at = 0;
    this.left = this.down;
    this.acc.fill(0);
  }

  row(src, off) {
    if (this.at >= this.out.length) return;
    if (this.opaque) this.sumOpaque(src, off); else this.sumAlpha(src, off);
    const { tall } = this;
    if (this.left > tall) {
      this.add(tall);
      this.left -= tall;
    } else {
      const over = tall - this.left;
      this.add(this.left);
      this.emit();
      this.left = this.down - over;
      if (over) this.add(over);
    }
  }

  sumOpaque(src, off) {
    const { ow, wide, first, part, line } = this;
    for (let i = 0, o = 0; i < ow; i++, o += 4) {
      const a = first[i], b = first[i + 1], wa = wide - part[i], wb = part[i + 1];
      let p = off + a * 4, r = 0, g = 0, bl = 0;
      const r0 = src[p], g0 = src[p + 1], b0 = src[p + 2];
      p += 4;
      for (let x = a + 1; x < b; x++, p += 4) { r += src[p]; g += src[p + 1]; bl += src[p + 2]; }
      r = r * wide + r0 * wa; g = g * wide + g0 * wa; bl = bl * wide + b0 * wa;
      if (wb) { r += src[p] * wb; g += src[p + 1] * wb; bl += src[p + 2] * wb; }
      line[o] = r; line[o + 1] = g; line[o + 2] = bl;
    }
  }

  // Colour is weighted by alpha, otherwise hidden colours leak into soft edges.
  sumAlpha(src, off) {
    const { ow, wide, first, part, line } = this;
    for (let i = 0, o = 0; i < ow; i++, o += 4) {
      const a = first[i], b = first[i + 1], wa = wide - part[i], wb = part[i + 1];
      let p = off + a * 4, r = 0, g = 0, bl = 0, al = 0;
      const a0 = src[p + 3], r0 = src[p] * a0, g0 = src[p + 1] * a0, b0 = src[p + 2] * a0;
      p += 4;
      for (let x = a + 1; x < b; x++, p += 4) {
        const v = src[p + 3];
        r += src[p] * v; g += src[p + 1] * v; bl += src[p + 2] * v; al += v;
      }
      r = r * wide + r0 * wa; g = g * wide + g0 * wa; bl = bl * wide + b0 * wa; al = al * wide + a0 * wa;
      if (wb) {
        const v = src[p + 3] * wb;
        r += src[p] * v; g += src[p + 1] * v; bl += src[p + 2] * v; al += v;
      }
      line[o] = r; line[o + 1] = g; line[o + 2] = bl; line[o + 3] = al;
    }
  }

  add(weight) {
    const { acc, line } = this;
    for (let i = 0; i < acc.length; i++) acc[i] += line[i] * weight;
  }

  emit() {
    const { acc, out } = this, k = 1 / (this.across * this.down);
    let o = this.at;
    if (this.opaque) {
      for (let i = 0; i < acc.length; i += 4, o += 4) {
        out[o] = acc[i] * k; out[o + 1] = acc[i + 1] * k; out[o + 2] = acc[i + 2] * k; out[o + 3] = 255;
      }
    } else {
      for (let i = 0; i < acc.length; i += 4, o += 4) {
        const a = acc[i + 3];
        if (a > 0) {
          out[o] = acc[i] / a; out[o + 1] = acc[i + 1] / a; out[o + 2] = acc[i + 2] / a; out[o + 3] = a * k;
        }
      }
    }
    this.at = o;
    acc.fill(0);
  }

  whole(d) {
    const { w, h, ow, oh } = this, x = kernel();
    if (x?.rd_shrink && w < 65536 && open(d.length + ow * oh * 4 + shrinkRoom(ow))) {
      const from = mark(), out = grab(ow * oh * 4);
      x.rd_shrink(give(d), w, h, ow, oh, grab(shrinkRoom(ow)), out);
      release(from);
      return lift(out, ow * oh * 4);
    }
    const px = new Int32Array(d.buffer, d.byteOffset, w * h);
    let y = 0;
    while (y < h && rowOpaque(px, y * w, y * w + w)) y++;
    this.begin(y === h);
    for (y = 0; y < h; y++) this.row(d, y * w * 4);
    return this.out;
  }
}

export const KEEP = 0, CLEAR = 1, RESTORE = 2;

// Shared by GIF and APNG. A step is { x, y, w, h, dispose, opaque, delay }, already inside the canvas.
// `draw(step, px, bytes)` paints it. Steps nobody will see are neither decoded nor copied.
// `compiled`, for a reader that never waits: { room, begin } where begin() returns the same draw for a
// canvas in the kernel's memory.
export async function play(w, h, steps, { max, maxMoving = max, maxFrames, side }, draw, compiled = null) {
  const size = fitSize(w, h, steps.length > 1 ? maxMoving : max);
  const room = Math.floor(KEEP_BYTES / (size.w * size.h * 4));
  const total = steps.length;
  const count = Math.max(1, Math.min(total, Math.floor(maxFrames), room));

  const picked = new Uint8Array(total);
  const delays = new Array(count);
  let last = 0;
  for (let k = 0; k < count; k++) {
    const from = Math.floor(k * total / count), to = Math.floor((k + 1) * total / count);
    picked[from] = 1;
    last = from;
    let sum = 0;
    for (let i = from; i < to; i++) sum += steps[i].delay;
    delays[k] = sum;
  }

  // Backwards: which steps still matter to a picked one.
  const paint = new Uint8Array(total), carry = new Uint8Array(total);
  let wanted = false, work = 0;
  for (let i = last; i >= 0; i--) {
    const s = steps[i], full = s.w === w && s.h === h;
    carry[i] = wanted ? 1 : 0;
    const see = picked[i] === 1 || (wanted && s.dispose === KEEP);
    if (see) { paint[i] = 1; work += s.work ?? s.w * s.h; }
    wanted = (wanted && s.dispose !== KEEP && !(s.dispose === CLEAR && full)) || (see && !(s.opaque && full));
  }
  if (work > workPixels(side)) throw tooLarge('This animation is too long to process. Send a shorter or smaller copy.');

  if (compiled) {
    const area = w * h * 4, small = size.w * size.h * 4, resized = size.w !== w || size.h !== h, x = kernel();
    if (w < 65536 && open(compiled.room + area * 2 + (resized ? small + shrinkRoom(size.w) : 0))) {
      const top = mark();
      try {
        const px = grab(area), saved = grab(area), out = resized ? grab(small) : px, desk = resized ? grab(shrinkRoom(size.w)) : 0;
        const paintStep = compiled.begin(), frames = [];
        x.rd_box(px, w, 0, 0, w, h, 0, 2);
        for (let i = 0; i <= last; i++) {
          const s = steps[i], undo = paint[i] === 1 && carry[i] === 1 && s.dispose === RESTORE;
          if (undo) x.rd_box(px, w, s.x, s.y, s.w, s.h, saved, 0);
          if (paint[i]) paintStep(s, px);
          if (picked[i]) {
            if (resized) x.rd_shrink(px, w, h, size.w, size.h, desk, out);
            frames.push(lift(out, small));
          }
          if (undo) x.rd_box(px, w, s.x, s.y, s.w, s.h, saved, 1);
          else if (s.dispose === CLEAR && carry[i]) x.rd_box(px, w, s.x, s.y, s.w, s.h, 0, 2);
        }
        return { w: size.w, h: size.h, frames, delays };
      } finally { release(top); }
    }
  }

  const bytes = new Uint8ClampedArray(w * h * 4), px = new Int32Array(bytes.buffer);
  const shrink = size.w === w && size.h === h ? null : new Shrink(w, h, size.w, size.h);
  const frames = [];
  let saved = null;
  for (let i = 0; i <= last; i++) {
    const s = steps[i];
    const undo = paint[i] === 1 && carry[i] === 1 && s.dispose === RESTORE;
    if (undo) {
      if (saved === null || saved.length < s.w * s.h) saved = new Int32Array(s.w * s.h);
      for (let y = 0, o = 0; y < s.h; y++) {
        for (let p = (s.y + y) * w + s.x, e = p + s.w; p < e;) saved[o++] = px[p++];
      }
    }
    if (paint[i]) {
      const wait = draw(s, px, bytes);
      if (wait) await wait;
    }
    if (picked[i]) frames.push(shrink ? shrink.whole(bytes) : i === last ? bytes : new Uint8ClampedArray(bytes));
    if (i === last) break;
    if (undo) {
      for (let y = 0, o = 0; y < s.h; y++) {
        for (let p = (s.y + y) * w + s.x, e = p + s.w; p < e;) px[p++] = saved[o++];
      }
    } else if (s.dispose === CLEAR && carry[i]) {
      for (let y = 0; y < s.h; y++) {
        const p = (s.y + y) * w + s.x;
        px.fill(0, p, p + s.w);
      }
    }
  }
  return { w: size.w, h: size.h, frames, delays };
}
