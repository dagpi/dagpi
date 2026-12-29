import { scaleOf, share, tent } from './shared/filter.js';

export default {
  name: 'sobel', title: 'Sobel edges', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const { w, h } = stage, n = w * h, k = scaleOf(w, h), out = stage.d;
    stage.clear(0x000000).image(k > 1.5 ? tent(tent(a)) : tent(a));
    const plane = new Float32Array(n * 3), src = out.slice(), reach = Math.max(1, Math.round(k * 0.75)), top = new Float32Array(n);
    const least = (0.012 * 1020) ** 2;
    for (let y = 0, i = 0; y < h; y++) {
      const u = Math.max(0, y - reach) * w, m = y * w, d = Math.min(h - 1, y + reach) * w;
      for (let x = 0; x < w; x++, i++) {
        const l = x < reach ? 0 : x - reach, r = x + reach < w ? x + reach : w - 1;
        let ul = (u + l) * 4, uc = (u + x) * 4, ur = (u + r) * 4, ml = (m + l) * 4, mr = (m + r) * 4, dl = (d + l) * 4, dc = (d + x) * 4, dr = (d + r) * 4;
        let most = 0;
        for (let c = i * 3; c < i * 3 + 3; c++) {
          const a0 = src[ul++], a2 = src[ur++], c0 = src[dl++], c2 = src[dr++];
          const across = a2 + c2 - a0 - c0 + 2 * (src[mr++] - src[ml++]), down = c0 + c2 - a0 - a2 + 2 * (src[dc++] - src[uc++]);
          const e = across * across + down * down;
          if (e < least) continue;
          const v = Math.sqrt(e) / 1020;
          plane[c] = v;
          if (v > most) most = v;
        }
        top[i] = most;
      }
    }
    // Lines are scaled to the strongest edges; what is left of the noise falls under the floor.
    const full = Math.max(0.12, share(top, 0.97)), floor = Math.max(0.012, Math.min(0.06, share(top, 0.5) * 1.3));
    const curve = new Float32Array(257);
    for (let i = 0; i < 257; i++) curve[i] = 255 * (i / 256) ** 0.8;
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const v = top[i];
      if (v <= floor) { out[o] = out[o + 1] = out[o + 2] = 0; continue; }
      const f = curve[v >= full ? 256 : (v - floor) / (full - floor) * 256 | 0] / v;
      // Edges between two greys would all be white; a push away from grey keeps them coloured.
      const r = plane[i * 3], g = plane[i * 3 + 1], b = plane[i * 3 + 2], low = Math.min(r, g, b) * 0.55, up = f * v / (v - low);
      out[o] = (r - low) * up; out[o + 1] = (g - low) * up; out[o + 2] = (b - low) * up;
    }
  },
};
