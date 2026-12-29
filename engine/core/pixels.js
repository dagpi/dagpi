// Pictures are plain objects: { w, h, d: Uint8ClampedArray }, RGBA, straight alpha.

import { bytes, give, grab, kernel, mark, open, release } from '../kernel/index.js';

export const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;

export function picture(w, h, d) {
  return { w, h, d: d || new Uint8ClampedArray(w * h * 4) };
}

// 32-bit view of the pixels, 0xAABBGGRR. Copies only when the bytes are not aligned.
export function words(d) {
  return d.byteOffset & 3
    ? new Uint32Array(d.slice().buffer, 0, d.length >> 2)
    : new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
}

export function isOpaque(pic) {
  const p = words(pic.d), n = pic.w * pic.h, x = kernel();
  if (x?.wr_opaque && n && p[0] >= 0xff000000 && open(p.byteLength)) {
    const from = mark(), yes = x.wr_opaque(give(p), n);
    release(from);
    return yes === 1;
  }
  for (let i = 0; i < n; i++) if (p[i] < 0xff000000) return false;
  return true;
}

// ---- colour ----

// 0xRRGGBB, '#rgb', '#rrggbb', '#rrggbbaa' or [r, g, b, a] -> [r, g, b, a] with a in 0..1
export function rgba(c) {
  if (typeof c === 'number') return [c >> 16 & 255, c >> 8 & 255, c & 255, 1];
  if (typeof c === 'string') {
    let s = c[0] === '#' ? c.slice(1) : c;
    if (s.length === 3 || s.length === 4) s = s.replace(/./g, '$&$&');
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s)) {
      const v = parseInt(s.slice(0, 6), 16);
      return [v >> 16, v >> 8 & 255, v & 255, s.length === 8 ? parseInt(s.slice(6), 16) / 255 : 1];
    }
  } else if (c && c.length >= 3) return [c[0], c[1], c[2], c.length > 3 ? c[3] : 1];
  throw new TypeError(`Not a colour: ${c}`);
}

export function mix(a, b, t) {
  const p = rgba(a), q = rgba(b);
  return [lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t), lerp(p[3], q[3], t)];
}

// ---- resampling ----

const tapsFor = (size, len, to) => Math.min(size, len / to > 1 ? Math.ceil(len / to) + 1 : 2);

// Weights that turn `len` source samples starting at `off` into `to` samples.
function axis(size, off, len, to) {
  const step = len / to;
  const taps = tapsFor(size, len, to);
  const first = new Int32Array(to), weight = new Float64Array(to * taps);
  for (let i = 0; i < to; i++) {
    const row = i * taps;
    if (step > 1) {
      const lo = off + i * step, hi = lo + step;
      const at = clamp(Math.floor(lo + 1e-9), 0, size - taps);
      first[i] = at;
      for (let k = 0; k < taps; k++) {
        const over = Math.min(hi, at + k + 1) - Math.max(lo, at + k);
        weight[row + k] = over > 1e-9 ? over / step : 0;
      }
    } else {
      const pos = clamp(off + (i + 0.5) * step - 0.5, 0, size - 1);
      const at = Math.min(Math.floor(pos), size - taps);
      first[i] = at;
      weight[row] = taps === 1 ? 1 : 1 - (pos - at);
      if (taps > 1) weight[row + 1] = pos - at;
    }
  }
  return { first, weight, taps };
}

// Whole-number reduction of an opaque picture: plain sums, the most common case for avatars.
function boxOpaque(src, stride, x0, y0, kx, ky, w, h, out) {
  const sum = new Int32Array(w * 3), area = kx * ky, half = area >> 1;
  for (let y = 0; y < h; y++) {
    sum.fill(0);
    for (let j = 0; j < ky; j++) {
      let s = ((y0 + y * ky + j) * stride + x0) * 4;
      for (let x = 0, q = 0; x < w; x++, q += 3) {
        let r = 0, g = 0, b = 0;
        for (let k = 0; k < kx; k++, s += 4) { r += src[s]; g += src[s + 1]; b += src[s + 2]; }
        sum[q] += r; sum[q + 1] += g; sum[q + 2] += b;
      }
    }
    for (let x = 0, q = 0, o = y * w * 4; x < w; x++, q += 3, o += 4) {
      out[o] = (sum[q] + half) / area | 0;
      out[o + 1] = (sum[q + 1] + half) / area | 0;
      out[o + 2] = (sum[q + 2] + half) / area | 0;
      out[o + 3] = 255;
    }
  }
}

function resample(pic, x, y, sw, sh, w, h) {
  const k = kernel();
  if (k?.wr_resample) {
    const tx = tapsFor(pic.w, sw, w), ty = tapsFor(pic.h, sh, h);
    const room = w * (8 * tx + 16 * ty + 36) + h * (8 * ty + 4) + 64;
    if (open(pic.d.length + w * h * 4 + room)) {
      const from = mark(), src = give(pic.d), at = grab(w * h * 4);
      k.wr_resample(src, pic.w, pic.h, x, y, sw, sh, at, w, h, tx, ty, grab(room));
      return picture(w, h, lift(from, at, w * h * 4));
    }
  }
  const out = picture(w, h), src = pic.d, o = out.d, opaque = isOpaque(pic);
  const kx = sw / w, ky = sh / h;
  if (opaque && Number.isInteger(kx) && Number.isInteger(ky) && Number.isInteger(x) && Number.isInteger(y)) {
    boxOpaque(src, pic.w, x, y, kx, ky, w, h, o);
    return out;
  }
  const ax = axis(pic.w, x, sw, w), ay = axis(pic.h, y, sh, h);
  const top = ay.first[0], rows = Math.min(pic.h, ay.first[h - 1] + ay.taps) - top;
  const tmp = new Float32Array(w * rows * 4);
  const tx = ax.taps, fx = ax.first, wx = ax.weight;
  for (let j = 0, q = 0; j < rows; j++) {
    const line = (top + j) * pic.w;
    for (let i = 0; i < w; i++, q += 4) {
      let s = (line + fx[i]) * 4, r = 0, g = 0, b = 0, a = 0;
      if (opaque) {
        for (let k = i * tx, e = k + tx; k < e; k++, s += 4) {
          const f = wx[k];
          r += src[s] * f; g += src[s + 1] * f; b += src[s + 2] * f;
        }
      } else {
        // Colour is weighted by alpha, so hidden colours never bleed into soft edges.
        for (let k = i * tx, e = k + tx; k < e; k++, s += 4) {
          const f = wx[k] * src[s + 3];
          r += src[s] * f; g += src[s + 1] * f; b += src[s + 2] * f; a += f;
        }
      }
      tmp[q] = r; tmp[q + 1] = g; tmp[q + 2] = b; tmp[q + 3] = a;
    }
  }
  const ty = ay.taps, fy = ay.first, wy = ay.weight, stride = w * 4;
  const acc = new Float64Array(stride);
  for (let j = 0, q = 0; j < h; j++) {
    acc.fill(0);
    for (let k = 0; k < ty; k++) {
      const f = wy[j * ty + k];
      if (f === 0) continue;
      const line = (fy[j] - top + k) * stride;
      for (let i = 0; i < stride; i++) acc[i] += tmp[line + i] * f;
    }
    if (opaque) {
      for (let i = 0; i < stride; i += 4, q += 4) {
        o[q] = acc[i]; o[q + 1] = acc[i + 1]; o[q + 2] = acc[i + 2]; o[q + 3] = 255;
      }
    } else {
      for (let i = 0; i < stride; i += 4, q += 4) {
        const a = acc[i + 3];
        if (a < 0.5) continue;
        o[q] = acc[i] / a; o[q + 1] = acc[i + 1] / a; o[q + 2] = acc[i + 2] / a; o[q + 3] = a;
      }
    }
  }
  return out;
}

// Copies a result out and gives the memory back.
function lift(from, at, size) {
  const d = new Uint8ClampedArray(bytes().buffer.slice(at, at + size));
  release(from);
  return d;
}

const whole = v => Math.max(1, Math.round(v));

// Area average when shrinking, bilinear when growing. Always returns a new picture.
export function resize(pic, w, h) {
  w = whole(w); h = whole(h);
  if (w === pic.w && h === pic.h) return picture(w, h, pic.d.slice());
  return resample(pic, 0, 0, pic.w, pic.h, w, h);
}

// Fills w x h, cutting whatever sticks out on both sides.
export function cover(pic, w, h) {
  w = whole(w); h = whole(h);
  if (w === pic.w && h === pic.h) return picture(w, h, pic.d.slice());
  const s = Math.min(pic.w / w, pic.h / h);
  let sw = s * w, sh = s * h, x = (pic.w - sw) / 2, y = (pic.h - sh) / 2;
  // A half pixel of centring is invisible, but whole offsets keep the fast path and sharp pixels.
  if (Number.isInteger(sw)) x = Math.floor(x);
  if (Number.isInteger(sh)) y = Math.floor(y);
  return resample(pic, x, y, sw, sh, w, h);
}

// Fits inside w x h, transparent around it.
export function contain(pic, w, h) {
  w = whole(w); h = whole(h);
  const s = Math.min(w / pic.w, h / pic.h);
  const iw = Math.min(w, whole(pic.w * s)), ih = Math.min(h, whole(pic.h * s));
  const small = resize(pic, iw, ih);
  if (iw === w && ih === h) return small;
  const out = picture(w, h), x = (w - iw) >> 1, y = (h - ih) >> 1;
  for (let j = 0; j < ih; j++) {
    out.d.set(small.d.subarray(j * iw * 4, (j + 1) * iw * 4), ((y + j) * w + x) * 4);
  }
  return out;
}

// ---- blur ----

function gauss(src, dst, w, h, kernel, reach) {
  // One pass along x that writes transposed, so the second pass is again along x.
  for (let y = 0; y < h; y++) {
    const line = y * w;
    for (let x = 0; x < w; x++) {
      const c = (line + x) * 4, k0 = kernel[0], o = (x * h + y) * 4;
      let r = src[c] * k0, g = src[c + 1] * k0, b = src[c + 2] * k0, a = src[c + 3] * k0;
      for (let k = 1; k <= reach; k++) {
        const l = (line + (x >= k ? x - k : 0)) * 4, n = (line + (x + k < w ? x + k : w - 1)) * 4, f = kernel[k];
        r += (src[l] + src[n]) * f; g += (src[l + 1] + src[n + 1]) * f;
        b += (src[l + 2] + src[n + 2]) * f; a += (src[l + 3] + src[n + 3]) * f;
      }
      dst[o] = r; dst[o + 1] = g; dst[o + 2] = b; dst[o + 3] = a;
    }
  }
}

// Gaussian blur, r is the standard deviation in pixels (same meaning as CSS blur()).
export function blur(pic, r) {
  if (!(r > 0.2)) return picture(pic.w, pic.h, pic.d.slice());
  // Wide blurs run on a reduced copy: the result is the same to the eye and many times faster.
  let shrink = 1;
  while (r / shrink >= 2 && Math.min(pic.w, pic.h) / (shrink * 2) >= 4) shrink *= 2;
  const small = shrink > 1 ? resize(pic, pic.w / shrink, pic.h / shrink) : pic;
  const { w, h, d } = small, n = w * h * 4;
  const s2 = Math.max(0.3, (r * r) / (shrink * shrink) - (shrink > 1 ? 0.25 : 0));
  const reach = Math.max(1, Math.ceil(Math.sqrt(s2) * 2.6));
  const curve = new Float64Array(reach + 1);
  let sum = 0;
  for (let k = 0; k <= reach; k++) { curve[k] = Math.exp(-k * k / (2 * s2)); sum += k ? 2 * curve[k] : curve[k]; }
  for (let k = 0; k <= reach; k++) curve[k] /= sum;
  const x = kernel(), line = 32 * (Math.max(w, h) + 2 * reach);
  if (x?.wr_blur && open(n * 9 + line + curve.length * 8)) {
    const from = mark(), at = give(d);
    x.wr_blur(at, at, w, h, give(curve), reach, grab(n * 4), grab(n * 4), grab(line));
    const out = picture(w, h, lift(from, at, n));
    return shrink > 1 ? resize(out, pic.w, pic.h) : out;
  }
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i += 4) {
    const f = d[i + 3] / 255;
    a[i] = d[i] * f; a[i + 1] = d[i + 1] * f; a[i + 2] = d[i + 2] * f; a[i + 3] = d[i + 3];
  }
  gauss(a, b, w, h, curve, reach);
  gauss(b, a, h, w, curve, reach);
  const out = picture(w, h), o = out.d;
  for (let i = 0; i < n; i += 4) {
    const v = a[i + 3];
    if (v < 0.5) continue;
    const f = 255 / v;
    o[i] = a[i] * f; o[i + 1] = a[i + 1] * f; o[i + 2] = a[i + 2] * f; o[i + 3] = v;
  }
  return shrink > 1 ? resize(out, pic.w, pic.h) : out;
}

// ---- repeatable chance ----

const scramble = h => {
  h = Math.imul(h ^ h >>> 16, 0x85ebca6b);
  h = Math.imul(h ^ h >>> 13, 0xc2b2ae35);
  return (h ^ h >>> 16) >>> 0;
};

export function hash(u8) {
  const n = u8.length, whole32 = n >> 2, x = kernel();
  if (x?.wr_hash && n > 256 && open(n)) {
    const from = mark(), h = x.wr_hash(give(u8), n) >>> 0;
    release(from);
    return h;
  }
  const w = u8.byteOffset & 3 ? null : new Uint32Array(u8.buffer, u8.byteOffset, whole32);
  let h = n | 0;
  for (let i = 0; i < whole32; i++) {
    const v = w ? w[i] : u8[i * 4] | u8[i * 4 + 1] << 8 | u8[i * 4 + 2] << 16 | u8[i * 4 + 3] << 24;
    h = Math.imul(h ^ v, 0x9e3779b1);
    h ^= h >>> 15;
  }
  for (let i = whole32 * 4; i < n; i++) h = Math.imul(h ^ u8[i], 0x01000193);
  return scramble(h);
}

// rnd() walks a fixed sequence, rnd.at(k) is always the same number for the same k.
export function random(seed) {
  let s = seed | 0;
  const rnd = () => {
    s = s + 0x6d2b79f5 | 0;
    return scramble(s) / 4294967296;
  };
  rnd.at = k => scramble(Math.imul(k + 1, 0x9e3779b1) ^ scramble(seed | 0)) / 4294967296;
  return rnd;
}

// ---- easing, all 0 -> 0 and 1 -> 1 ----

const unit = f => t => f(t <= 0 ? 0 : t >= 1 ? 1 : t);
export const ease = {
  in: unit(t => t * t * t),
  out: unit(t => 1 - (1 - t) ** 3),
  inOut: unit(t => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2)),
  // Overshoots the target by about 10%, then settles.
  back: unit(t => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2),
  bounce: unit(t => {
    const k = 7.5625;
    if (t < 1 / 2.75) return k * t * t;
    if (t < 2 / 2.75) return k * (t - 1.5 / 2.75) ** 2 + 0.75;
    if (t < 2.5 / 2.75) return k * (t - 2.25 / 2.75) ** 2 + 0.9375;
    return k * (t - 2.625 / 2.75) ** 2 + 0.984375;
  }),
  elastic: unit(t => (t === 0 || t === 1 ? t : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI) / 3) + 1)),
};
