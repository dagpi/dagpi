// Tools the picture filters share. A plane is a Float32Array with one value per pixel, 0..1.
import { isOpaque, resize } from '../../core/pixels.js';
import { bytes, give, grab, ints as cells, kernel, mark, open, release, take } from '../../kernel/index.js';

// The compiled loops run in fours and may touch a few values past the end, hence PAD.
const PAD = 16;
const lift = (at, size) => bytes().slice(at, at + size).buffer;

// Lengths in the filters are written for a picture whose longer side is 256.
export const scaleOf = (w, h) => Math.max(w, h) / 256;

export const smooth = (lo, hi, v) => {
  const t = v <= lo ? 0 : v >= hi ? 1 : (v - lo) / (hi - lo);
  return t * t * (3 - 2 * t);
};

export function atMost(pic, side) {
  const k = side / Math.max(pic.w, pic.h);
  return k >= 1 ? pic : resize(pic, pic.w * k, pic.h * k);
}

// Lightness. Transparent parts read as `under`, so the outline of a cut-out counts as an edge.
export function grey(pic, under = 1) {
  const { d } = pic, n = pic.w * pic.h, x = kernel();
  if (x?.fx_grey && open(n * 8)) {
    const from = mark(), src = give(d), at = grab(n * 4);
    x.fx_grey(src, at, n, under);
    release(from);
    return new Float32Array(lift(at, n * 4));
  }
  const out = new Float32Array(n);
  for (let i = 0, k = 0; i < n; i++, k += 4) {
    const a = d[k + 3] / 255;
    out[i] = (d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114) / 255 * a + under * (1 - a);
  }
  return out;
}

let spare = new Float32Array(1 << 16);

// Box blur in place, same cost for every radius. Two passes look like a gaussian.
export function soften(p, w, h, r, passes = 2) {
  r = Math.round(r);
  if (r < 1) return p;
  const x = kernel();
  if (x?.fx_soften && p.length && open(p.length * 8 + w * 8 + PAD * 4)) {
    const from = mark(), at = give(p);
    grab(PAD);
    x.fx_soften(at, grab(p.length * 4 + PAD), grab(w * 8 + PAD * 2), w, h, Math.min(r, w + h), passes);
    release(from);
    return take(at, p);
  }
  if (spare.length < w * h) spare = new Float32Array(w * h);
  const t = spare, rx = Math.min(r, w - 1), ry = Math.min(r, h - 1), fx = 1 / (2 * rx + 1), fy = 1 / (2 * ry + 1);
  const sum = new Float64Array(w);
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++) {
      const a = y * w, z = a + w - 1;
      let s = p[a] * (rx + 1);
      for (let x = 1; x <= rx; x++) s += p[a + x];
      for (let x = 0; x < w; x++) {
        t[a + x] = s * fx;
        s += (x + rx + 1 < w ? p[a + x + rx + 1] : p[z]) - (x > rx ? p[a + x - rx] : p[a]);
      }
    }
    for (let x = 0; x < w; x++) sum[x] = t[x] * (ry + 1);
    for (let y = 1; y <= ry; y++) for (let x = 0, a = y * w; x < w; x++) sum[x] += t[a + x];
    for (let y = 0; y < h; y++) {
      const a = y * w, add = Math.min(h - 1, y + ry + 1) * w, off = Math.max(0, y - ry) * w;
      for (let x = 0; x < w; x++) {
        p[a + x] = sum[x] * fy;
        sum[x] += t[add + x] - t[off + x];
      }
    }
  }
  return p;
}

export function slopes(p, w, h) {
  const k = kernel(), size = w * h * 4;
  if (k?.fx_slopes && open(size * 3)) {
    const from = mark(), at = give(p), gx = grab(size), gy = grab(size);
    k.fx_slopes(at, gx, gy, w, h);
    release(from);
    return { gx: new Float32Array(lift(gx, size)), gy: new Float32Array(lift(gy, size)) };
  }
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const a = y * w, u = y ? a - w : a, d = y < h - 1 ? a + w : a;
    for (let x = 0; x < w; x++) {
      const l = x ? x - 1 : x, r = x < w - 1 ? x + 1 : x;
      const ul = p[u + l], ur = p[u + r], dl = p[d + l], dr = p[d + r];
      gx[a + x] = (ur + dr - ul - dl + 2 * (p[a + r] - p[a + l])) / 8;
      gy[a + x] = (dl + dr - ul - ur + 2 * (p[d + x] - p[u + x])) / 8;
    }
  }
  return { gx, gy };
}

export function strength({ gx, gy }) {
  const x = kernel(), size = gx.length * 4;
  if (x?.fx_strength && open(size * 3)) {
    const from = mark(), at = grab(size);
    x.fx_strength(give(gx), give(gy), at, gx.length);
    release(from);
    return new Float32Array(lift(at, size));
  }
  const out = new Float32Array(gx.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(gx[i] * gx[i] + gy[i] * gy[i]);
  return out;
}

// The value below which the share q of the plane lies; values are expected in 0..top.
const bins = new Uint32Array(512);
export function share(p, q, top = 1) {
  const n = p.length, k = 511 / top, x = kernel();
  if (x?.fx_share && open(n * 4)) {
    const from = mark(), i = x.fx_share(give(p), n, q, k);
    release(from);
    return i / k;
  }
  bins.fill(0);
  for (let i = 0; i < n; i++) { const v = p[i] * k; bins[v < 0 ? 0 : v > 511 ? 511 : v | 0]++; }
  let left = q * n, i = 0;
  while (i < 511 && (left -= bins[i]) > 0) i++;
  return i / k;
}

// Spreads the tones over 0..1, but never stretches a nearly flat picture into noise.
export function level(p, { lo = 0.01, hi = 0.99, least = 0.35 } = {}) {
  const x = kernel();
  if (x?.fx_level && open(p.length * 4)) {
    const from = mark(), at = give(p);
    x.fx_level(at, p.length, lo, hi, least);
    release(from);
    return take(at, p);
  }
  let a = share(p, lo), b = share(p, hi);
  if (b - a < least) { const m = (a + b) / 2; a = Math.max(0, Math.min(1 - least, m - least / 2)); b = a + least; }
  const k = 1 / (b - a);
  for (let i = 0; i < p.length; i++) { const v = (p[i] - a) * k; p[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
  return p;
}

// White noise, 0..1. Made once and read from a different place every time; the odd length keeps
// it from lining up with the rows of a picture.
const NOISE = 70001;
let noise = null;
function makeNoise() {
  const x = kernel();
  if (x?.fx_noise && open(NOISE * 4)) {
    const at = grab(NOISE * 4);
    x.fx_noise(at, NOISE);
    release(at);
    return new Float32Array(lift(at, NOISE * 4));
  }
  const out = new Float32Array(NOISE);
  for (let i = 0, s = 88172645; i < NOISE; i++) {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    out[i] = (s >>> 0) / 4294967296;
  }
  return out;
}
export function grain(n, rnd) {
  noise ??= makeNoise();
  const out = new Float32Array(n);
  let from = rnd() * NOISE | 0;
  for (let at = 0; at < n;) {
    const part = noise.subarray(from, Math.min(NOISE, from + n - at));
    out.set(part, at);
    at += part.length; from = 0;
  }
  return out;
}

// Paints out[i] with the picture's colour at (sx[i], sy[i]), in pixels, 0 being the outer edge.
export function pull(pic, out, sx, sy) {
  const { w, h, d } = pic, n = sx.length, k = kernel();
  if (k?.fx_pull && open(d.length + out.length + n * 8)) {
    const from = mark(), at = give(out);
    k.fx_pull(give(d), w, h, at, give(sx), give(sy), n);
    release(from);
    take(at, out);
    return;
  }
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    let x = sx[i] - 0.5, y = sy[i] - 0.5;
    x = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
    y = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
    const a = (y0 * w + x0) * 4, b = x0 < w - 1 ? a + 4 : a, c = y0 < h - 1 ? a + w * 4 : a, e = c + b - a;
    let ka = (1 - fx) * (1 - fy), kb = fx * (1 - fy), kc = (1 - fx) * fy, ke = fx * fy;
    const aa = d[a + 3], ab = d[b + 3], ac = d[c + 3], ae = d[e + 3];
    if ((aa & ab & ac & ae) === 255) out[o + 3] = 255;
    else {
      ka *= aa; kb *= ab; kc *= ac; ke *= ae;
      const sum = ka + kb + kc + ke;
      if (sum < 0.5) continue;
      out[o + 3] = sum;
      ka /= sum; kb /= sum; kc /= sum; ke /= sum;
    }
    out[o] = d[a] * ka + d[b] * kb + d[c] * kc + d[e] * ke;
    out[o + 1] = d[a + 1] * ka + d[b + 1] * kb + d[c + 1] * kc + d[e + 1] * ke;
    out[o + 2] = d[a + 2] * ka + d[b + 2] * kb + d[c + 2] * kc + d[e + 2] * ke;
  }
}

// The pixels as signed words, 0xAABBGGRR. Unsigned ones leave the fast integer range as soon as
// they are opaque; here a pixel is at least half opaque when it is negative.
export const ints = d => (d.byteOffset & 3 ? new Int32Array(d.slice().buffer) : new Int32Array(d.buffer, d.byteOffset, d.length >> 2));

const M = 0x00ff00ff; // two channels per word: red and blue here, green in a second word

// Kuwahara filter: every pixel takes the mean of the calmest of the four squares it is a corner
// of. Noise and texture melt away, borders stay sharp. Returns a new picture. r up to 15.
export function calm(pic, r) {
  const { w, h } = pic, k = kernel(), size = w * h * 4 + PAD, room = 257 * 8 + (w + 8) * 24;
  if (k?.fx_calm && size > PAD && r < 16 && open(size * 4 + room)) {
    const from = mark(), at = give(pic.d);
    grab(PAD);
    const px = grab(size);
    k.fx_calm(at, px, grab(size), grab(size), grab(room), w, h, r);
    release(from);
    return { w, h, d: new Uint8ClampedArray(lift(px, size - PAD)) };
  }
  const src = ints(pic.d), bw = Math.min(w, r + 1), bh = Math.min(h, r + 1), nx = w - bw + 1, ny = h - bh + 1;
  // Mean and spread of the square that starts at each spot, by running sums. The green word also
  // counts the pixels in its upper half, see-through ones are left out.
  const mean = new Int32Array(nx * ny), spread = new Float32Array(nx * ny);
  const colRB = new Int32Array(w), colG = new Int32Array(w), colQ = new Int32Array(w), part = new Float64Array(bw * bh + 1);
  for (let i = 1; i < part.length; i++) part[i] = 1 / i;
  for (let y = 0, i = 0; y < h; y++) {
    const now = y * w, old = y >= bh ? now - bh * w : -1, start = y >= bh - 1;
    let rb = 0, g = 0, q = 0;
    for (let x = 0; x < w; x++) {
      const v = src[now + x];
      let crb = colRB[x], cg = colG[x], cq = colQ[x];
      if (v < 0) {
        const a = v & 255, b = v >>> 8 & 255, c = v >>> 16 & 255;
        crb += v & M; cg += b + 65536; cq += a * a + b * b + c * c;
      }
      if (old >= 0) {
        const o = src[old + x];
        if (o < 0) {
          const a = o & 255, b = o >>> 8 & 255, c = o >>> 16 & 255;
          crb -= o & M; cg -= b + 65536; cq -= a * a + b * b + c * c;
        }
      }
      colRB[x] = crb; colG[x] = cg; colQ[x] = cq;
      if (!start) continue;
      rb += crb; g += cg; q += cq;
      if (x >= bw) { rb -= colRB[x - bw]; g -= colG[x - bw]; q -= colQ[x - bw]; }
      if (x < bw - 1) continue;
      const n = g >>> 16;
      if (n === 0) spread[i++] = 1e9;
      else {
        const f = part[n], cr = (rb & 65535) * f, cg1 = (g & 65535) * f, cb = (rb >>> 16) * f;
        spread[i] = q * f - cr * cr - cg1 * cg1 - cb * cb;
        mean[i++] = cb + 0.5 << 16 | cg1 + 0.5 << 8 | cr + 0.5;
      }
    }
  }
  const px = new Int32Array(w * h);
  for (let y = 0, o = 0; y < h; y++) {
    const up = (y < bh - 1 ? 0 : y - bh + 1) * nx, low = (y < ny ? y : ny - 1) * nx;
    for (let x = 0; x < w; x++, o++) {
      const alpha = src[o] & 0xff000000;
      if (alpha === 0) continue;
      const l = x < bw - 1 ? 0 : x - bw + 1, e = x < nx ? x : nx - 1;
      let at = up + l, least = spread[at], v = spread[up + e];
      if (v < least) { least = v; at = up + e; }
      v = spread[low + l];
      if (v < least) { least = v; at = low + l; }
      if (spread[low + e] < least) { at = low + e; least = 0; }
      px[o] = least === 1e9 ? src[o] : mean[at] | alpha;
    }
  }
  return { w, h, d: new Uint8ClampedArray(px.buffer) };
}

// The lightest possible blur, 1-2-1 both ways. Keeps alpha as it is; see-through pixels lend no colour.
export function tent(pic) {
  const k = kernel(), size = pic.w * pic.h * 4 + PAD;
  if (k?.fx_tent && size > PAD && open(size * 2 + (pic.w + 8) * 12)) {
    const from = mark(), at = give(pic.d);
    grab(PAD);
    const px = grab(size);
    k.fx_tent(at, px, grab((pic.w + 8) * 12), pic.w, pic.h);
    release(from);
    return { w: pic.w, h: pic.h, d: new Uint8ClampedArray(lift(px, size - PAD)) };
  }
  const { w, h } = pic, src = ints(pic.d), out = new Int32Array(w * h), rb = new Int32Array(w + 2), g = new Int32Array(w + 2);
  const solid = isOpaque(pic);
  for (let y = 0, i = 0; y < h; y++) {
    const u = y ? -w : 0, d = y < h - 1 ? w : 0;
    if (solid) {
      for (let x = 1; x <= w; x++, i++) {
        const a = src[i + u], b = src[i], c = src[i + d];
        rb[x] = (a & M) + 2 * (b & M) + (c & M); g[x] = (a >>> 8 & 255) + 2 * (b >>> 8 & 255) + (c >>> 8 & 255);
      }
      rb[0] = rb[1]; g[0] = g[1]; rb[w + 1] = rb[w]; g[w + 1] = g[w];
      for (let x = 1, o = i - w; x <= w; x++, o++) {
        out[o] = rb[x - 1] + 2 * rb[x] + rb[x + 1] + 0x00080008 >>> 4 & M | g[x - 1] + 2 * g[x] + g[x + 1] + 8 >> 4 << 8 | 0xff000000;
      }
      continue;
    }
    for (let x = 0; x < w; x++, i++) {
      const c = src[i], l = x ? -1 : 0, r = x < w - 1 ? 1 : 0;
      if ((c & 0xff000000) === 0) continue;
      let p = (c & M) * 4, q = (c >>> 8 & 255) * 4;
      for (let k = 0; k < 8; k++) {
        const at = k === 0 ? u : k === 1 ? d : k === 2 ? l : k === 3 ? r : k === 4 ? u + l : k === 5 ? u + r : k === 6 ? d + l : d + r, f = k < 4 ? 2 : 1;
        let v = src[i + at];
        if ((v & 0xff000000) === 0) v = c;
        p += (v & M) * f; q += (v >>> 8 & 255) * f;
      }
      out[i] = p + 0x00080008 >>> 4 & M | q + 8 >> 4 << 8 | c & 0xff000000;
    }
  }
  return { w, h, d: new Uint8ClampedArray(out.buffer) };
}

// Pencil lines where the lightness drops quickly: 0 is no line, 1 a full one. Faint texture
// and noise stay below the threshold.
export function lines(l, w, h, r, { from = 0.018, to = 0.06 } = {}) {
  const x = kernel(), size = l.length * 4 + PAD;
  if (x?.fx_lines && l.length && open(size * 4 + w * 8 + PAD * 2)) {
    const start = mark(), src = give(l);
    grab(PAD);
    const out = grab(size), whole = v => Math.min(Math.round(v), w + h);
    x.fx_lines(src, out, grab(size), grab(size), grab(w * 8 + PAD * 2), w, h, whole(r), whole(r * 3.4), from, to);
    release(start);
    return new Float32Array(lift(out, size - PAD));
  }
  const fine = soften(l.slice(), w, h, r, 1), wide = soften(l.slice(), w, h, r * 3.4, 1);
  for (let i = 0; i < l.length; i++) fine[i] = smooth(from, to, wide[i] - fine[i]);
  return fine;
}

const BITS = 4096;

// The leading colours as [red, green, blue, share] and the number of pixels that count.
function leading(d, want) {
  const x = kernel(), room = BITS * 48 + want * 72 + 64;
  if (x?.fx_settle && want <= 64 && open(d.length + room)) {
    const from = mark(), sums = grab(BITS * 32), weight = grab(BITS * 8), to = grab(want * 32), work = grab(BITS * 8 + want * 40);
    const all = x.fx_buckets(give(d), d.length >> 2, sums), m = new Float64Array(bytes().buffer), s = sums >> 3, q = weight >> 3, found = [];
    for (let k = 0; k < BITS; k++) if (m[s + k]) m[q + k] = (m[s + k] / all) ** 0.62;
    for (let n = x.fx_settle(sums, weight, all, to, want, work), i = 0, c = to >> 3; i < n; i++, c += 4) found.push([m[c], m[c + 1], m[c + 2], m[c + 3]]);
    release(from);
    return { found, all };
  }
  const count = new Float64Array(BITS), r = new Float64Array(BITS), g = new Float64Array(BITS), b = new Float64Array(BITS);
  let all = 0;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a < 128) continue;
    const k = d[i] >> 4 << 8 | d[i + 1] >> 4 << 4 | d[i + 2] >> 4;
    count[k]++; r[k] += d[i]; g[k] += d[i + 1]; b[k] += d[i + 2]; all++;
  }
  const used = [];
  for (let k = 0; k < BITS; k++) if (count[k]) { used.push(k); r[k] /= count[k]; g[k] /= count[k]; b[k] /= count[k]; }
  const far = (k, c) => {
    const m = (r[k] + c[0]) / 2, x = r[k] - c[0], y = g[k] - c[1], z = b[k] - c[2];
    return Math.sqrt((2 + m / 256) * x * x + 4 * y * y + (3 - m / 256) * z * z);
  };
  const near = new Float64Array(BITS).fill(220), found = [];
  while (found.length < want) {
    let best = -1, most = 0;
    for (const k of used) {
      if (near[k] < 34) continue;
      // Colourful spots count for more than their size, a red collar beats one more grey.
      const vivid = Math.max(r[k], g[k], b[k]) - Math.min(r[k], g[k], b[k]), v = (count[k] / all) ** 0.62 * near[k] * (0.6 + vivid / 255);
      if (v > most) { most = v; best = k; }
    }
    if (best < 0) break;
    const c = [r[best], g[best], b[best], 0];
    found.push(c);
    for (const k of used) near[k] = Math.min(near[k], far(k, c));
  }
  // Each colour settles in the middle of what it stands for, then is weighed.
  for (let round = 0; round < 3; round++) {
    const sums = found.map(() => [0, 0, 0, 0]);
    for (const k of used) {
      let at = 0, least = Infinity;
      for (let i = 0; i < found.length; i++) { const f = far(k, found[i]); if (f < least) { least = f; at = i; } }
      const s = sums[at], n = count[k];
      s[3] += n;
      if (least < 90) { s[0] += r[k] * n; s[1] += g[k] * n; s[2] += b[k] * n; s[4] = (s[4] || 0) + n; }
    }
    sums.forEach((s, i) => { if (s[4]) for (let q = 0; q < 3; q++) found[i][q] = s[q] / s[4]; found[i][3] = s[3] / all; });
  }
  return { found, all };
}

// [colour, pixels] of every colour that fills more than `least` pixels, the largest first. Only runs
// of equal pixels are counted, a photo has next to none.
function runs(d, least) {
  const x = kernel(), n = d.length >> 2, size = 4 << 32 - Math.clz32(n >> 1);
  if (x?.fx_runs && open(d.length * 1.5 + size)) {
    const from = mark(), list = grab(n * 2 + 8), found = x.fx_runs(give(d), n, list, grab(size), (size >> 2) - 1, least), out = [];
    for (let i = 0, p = list >> 2, m = cells(); i < found; i++, p += 2) out.push([m[p], m[p + 1]]);
    release(from);
    return out.sort((p, q) => q[1] - p[1]);
  }
  const exact = new Map();
  for (let i = 4, run = d[3] === 255 ? 1 : 0; i <= d.length; i += 4) {
    if (i < d.length && d[i] === d[i - 4] && d[i + 1] === d[i - 3] && d[i + 2] === d[i - 2] && d[i + 3] === 255) { run++; continue; }
    if (run > 3) { const v = d[i - 4] << 16 | d[i - 3] << 8 | d[i - 2]; exact.set(v, (exact.get(v) || 0) + run); }
    run = d[i + 3] === 255 ? 1 : 0;
  }
  return [...exact].filter(e => e[1] > least).sort((p, q) => q[1] - p[1]);
}

// The colours people would name: large areas first, but each one clearly different from the rest.
export function dominant(pic, want) {
  const { found, all } = leading(pic.d, want);
  // Flat drawings should give their exact colour, not one mixed with softened edges.
  const taken = runs(pic.d, all * 0.004);
  // In a flat drawing the mixtures along its outlines are no colours of their own.
  const flat = taken.reduce((sum, e) => sum + e[1], 0) > all * 0.8, kept = [];
  for (const c of found) {
    const hit = taken.find(([v]) => Math.abs((v >> 16) - c[0]) + Math.abs((v >> 8 & 255) - c[1]) + Math.abs((v & 255) - c[2]) < 14);
    if (hit) { c[0] = hit[0] >> 16; c[1] = hit[0] >> 8 & 255; c[2] = hit[0] & 255; }
    if (hit || !flat || c[3] > 0.03) kept.push(c);
  }
  return kept.sort((p, q) => q[3] - p[3]).map(c => ({ rgb: c.slice(0, 3).map(Math.round), share: c[3] }));
}
