import { grey, scaleOf, share, slopes, smooth, soften, strength } from './shared/filter.js';

const HOT = [255, 30, 130], COLD = [0, 190, 255];

export default {
  name: 'neon', title: 'Neon', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const { w, h } = stage, n = w * h, k = scaleOf(w, h), out = stage.d;
    const l = soften(grey(a, 0.5), w, h, k, 2), g = slopes(l, w, h), m = strength(g);
    const full = Math.max(0.035, share(m, 0.95) * 0.8), floor = Math.max(0.008, Math.min(full * 0.6, share(m, 0.6) * 1.4));
    // Two tubes: light falling one way burns pink, the other way blue. Only the crest of an edge counts.
    const hot = new Float32Array(n), cold = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const v = m[i];
      if (v <= floor) continue;
      const u = g.gx[i] / v, q = g.gy[i] / v, step = (u > 0.38 ? 1 : u < -0.38 ? -1 : 0) + (q > 0.38 ? w : q < -0.38 ? -w : 0);
      if (v < m[i + step] || v < m[i - step]) continue;
      const s = smooth(floor, full, v), side = smooth(-0.2, 0.2, u * 0.8 + q * 0.6);
      hot[i] = s * side; cold[i] = s * (1 - side);
    }
    const r = Math.max(1, Math.round(k));
    soften(hot, w, h, r, 1); soften(cold, w, h, r, 1);
    const near = 2.5 * k, hotGlow = soften(hot.slice(), w, h, near * 1.6), coldGlow = soften(cold.slice(), w, h, near * 1.6);
    const lift = (2 * r + 1) * 1.05;
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const p = Math.min(1, hot[i] * lift), c = Math.min(1, cold[i] * lift), core = Math.max(p, c) ** 3 * 0.42;
      const ph = p * 0.85 + hotGlow[i] * 3.2, ch = c * 0.85 + coldGlow[i] * 3.2, under = l[i] * 26;
      out[o] = 13 + under + HOT[0] * ph + COLD[0] * ch + 255 * core;
      out[o + 1] = 10 + under * 0.8 + HOT[1] * ph + COLD[1] * ch + 255 * core;
      out[o + 2] = 28 + under * 1.5 + HOT[2] * ph + COLD[2] * ch + 255 * core;
      out[o + 3] = 255;
    }
  },
};
