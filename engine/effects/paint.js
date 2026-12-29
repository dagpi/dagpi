import { calm, grain, ints, scaleOf, slopes, soften } from './shared/filter.js';

const A = 0xff000000 | 0;
const STRIDE = 1.7; // length of a step along the brush, two are taken to each side

// The paint's surface: dust averaged along the direction of the brush gives bristle marks.
// Works in blocks of 2 x 2 pixels, one direction each. Sums of five values, 0..1275.
function bristles(gx, gy, dust, w, h, k) {
  const hw = w + 1 >> 1, hh = h + 1 >> 1, relief = new Int32Array(w * h), rim = Math.ceil(2 * STRIDE * k) + 1;
  // Quiet areas are filled with loose curved strokes.
  const loose = new Float32Array(128), wave = new Float32Array(hw);
  for (let i = 0; i < 64; i++) { const t = 2 * (0.9 + 1.1 * (i - 32) / 31); loose[i * 2] = Math.cos(t) * 4e-5; loose[i * 2 + 1] = Math.sin(t) * 4e-5; }
  for (let u = 0; u < hw; u++) wave[u] = 31 * Math.sin(u / hw * 5 + 1);
  for (let v = 0, m = 0; v < hh; v++) {
    const down = Math.cos(v / hh * 4);
    for (let u = 0; u < hw; u++, m++) {
      const idle = (32 + wave[u] * down | 0) * 2, c = gx[m] + loose[idle], s = gy[m] + loose[idle + 1], f = c / Math.sqrt(c * c + s * s);
      // Half the angle of (c, s), turned by a quarter: the direction along the edge.
      const dx = Math.sqrt((1 - f) / 2) * (s < 0 ? k : -k) * STRIDE, dy = Math.sqrt((1 + f) / 2) * k * STRIDE;
      const near = Math.round(dy) * w + Math.round(dx), far = Math.round(dy * 2) * w + Math.round(dx * 2);
      const y1 = Math.min(h, v * 2 + 2), x1 = Math.min(w, u * 2 + 2), inside = u * 2 >= rim && v * 2 >= rim && x1 + rim <= w && y1 + rim <= h;
      for (let y = v * 2; y < y1; y++) for (let x = u * 2, i = y * w + x; x < x1; x++, i++) {
        relief[i] = inside ? dust[i] + dust[i + near] + dust[i - near] + dust[i + far] + dust[i - far] : dust[i] * 2 + 382;
      }
    }
  }
  return relief;
}

// Light from the upper left on the ridges, and each stroke loaded a bit differently.
function light(out, flat, relief, w, h, d, force) {
  const ridge = force * 210 | 0, load = force * 60 | 0;
  for (let y = 0, i = 0, o = 0; y < h; y++) {
    const low = (y + d < h ? y + d : h - 1) * w;
    for (let x = 0; x < w; x++, i++, o += 4) {
      const v = flat[i];
      if ((v & A) === 0) continue;
      const e = low + (x + d < w ? x + d : w - 1), r = v & 255, g = v >>> 8 & 255, b = v >>> 16 & 255, l = r * 77 + g * 151 + b * 28 >> 8;
      const up = (flat[e] & A) === 0 ? 0 : (relief[i] - relief[e]) * ridge + (relief[i] - 638) * load >> 10;
      out[o] = l + up + ((r - l) * 5 >> 2); out[o + 1] = l + up + ((g - l) * 5 >> 2); out[o + 2] = l + up + ((b - l) * 5 >> 2);
      out[o + 3] = v >>> 24;
    }
  }
}

export default {
  name: 'paint', title: 'Oil paint', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a, rnd }) {
    const { w, h } = stage, n = w * h, k = scaleOf(w, h), flat = ints(calm(a, Math.max(2, Math.round(3 * k))).d);
    // Grains are two pixels wide; on large pictures they are softened further.
    const fine = grain(n, rnd), dust = new Uint8Array(n);
    if (k > 1.5) soften(fine, w, h, k / 2, 1);
    for (let i = 1; i < n; i++) dust[i] = (fine[i] + fine[i - 1]) * 127.5;
    // The brush follows the shapes: along edges, not across them. Directions change slowly, every
    // second pixel is enough to find them.
    const hw = w + 1 >> 1, hh = h + 1 >> 1, tone = new Float32Array(hw * hh);
    for (let y = 0, i = 0; y < hh; y++) for (let x = 0; x < hw; x++, i++) {
      const v = flat[y * 2 * w + x * 2];
      tone[i] = (v & A) === 0 ? 1 : ((v & 255) * 0.299 + (v >>> 8 & 255) * 0.587 + (v >>> 16 & 255) * 0.114) / 255;
    }
    const { gx, gy } = slopes(tone, hw, hh);
    for (let i = 0; i < gx.length; i++) {
      const u = gx[i], v = gy[i];
      gx[i] = u * u - v * v; gy[i] = 2 * u * v;
    }
    soften(gx, hw, hh, 2.5 * k); soften(gy, hw, hh, 2.5 * k);
    light(stage.d, flat, bristles(gx, gy, dust, w, h, k), w, h, Math.max(1, Math.round(k)), k > 1.5 ? 1 : 0.62);
  },
};
