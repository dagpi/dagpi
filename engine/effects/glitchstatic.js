import { scaleOf } from './shared/filter.js';

export default {
  name: 'glitchstatic', title: 'Glitch still', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a, rnd }) {
    const { w, h } = stage, src = a.d, out = stage.d, k = scaleOf(w, h);
    const shift = new Int32Array(h), split = new Int32Array(h), burst = new Uint8Array(h), dim = new Float32Array(h).fill(1);
    const base = Math.max(1, Math.round(w * 0.016));
    split.fill(base);
    // Torn strips: some thin, some thick, always with quiet rows in between.
    for (let y = h * 0.05 | 0; y < h;) {
      const wide = rnd() < 0.3, tall = Math.max(1, Math.round(h * (wide ? 0.035 + rnd() * 0.05 : 0.008 + rnd() * 0.025)));
      const way = rnd() < 0.5 ? -1 : 1, by = Math.round(way * w * (wide ? 0.03 + rnd() * 0.06 : 0.07 + rnd() * 0.15)), more = Math.round(w * (0.012 + rnd() * 0.022));
      const kind = rnd(), eyes = y > h * 0.28 && y < h * 0.62 ? 0.45 : 1; // gentler where a face usually is
      for (let j = y; j < Math.min(h, y + tall); j++) { shift[j] = Math.round(by * eyes); split[j] = more; if (!wide && kind < 0.3) burst[j] = 1; }
      y += tall + Math.round(h * (0.04 + rnd() * 0.12));
    }
    const pitch = Math.max(2, Math.round(4 * k));
    for (let y = 0; y < h; y++) if (y % pitch === 0) dim[y] = 0.8;
    for (let y = 0, o = 0; y < h; y++) {
      const row = y * w, s = shift[y], c = split[y], f = dim[y];
      let hold = 0, noise = 0;
      for (let x = 0; x < w; x++, o += 4) {
        // Strips wrap around, as they do when a signal loses its place.
        let g = x - s; g = g < 0 ? g + w : g >= w ? g - w : g;
        let r = g + c; r = r >= w ? w - 1 : r;
        let b = g - c; b = b < 0 ? 0 : b;
        const R = (row + r) * 4, G = (row + g) * 4, B = (row + b) * 4, ar = src[R + 3], ag = src[G + 3], ab = src[B + 3];
        const alpha = Math.max(ar, ag, ab);
        if (!alpha) continue;
        let u = 0;
        if (burst[y]) {
          if (hold-- <= 0) { hold = (2 + rnd() * 9) * k; noise = rnd() < 0.55 ? 0 : (rnd() - 0.4) * 230; }
          u = noise;
        }
        out[o] = (src[R] * ar / alpha + u) * f; out[o + 1] = (src[G + 1] * ag / alpha + u) * f; out[o + 2] = (src[B + 2] * ab / alpha + u) * f;
        out[o + 3] = alpha;
      }
    }
    // Two lost blocks in the signal's own colours, near the border so the face stays free.
    const colours = [[0, 240, 230], [255, 30, 120]];
    for (let q = 0; q < 2; q++) {
      const bw = Math.round(w * (0.1 + rnd() * 0.14)), bh = Math.max(1, Math.round(h * (0.018 + rnd() * 0.02)));
      const x0 = q ? w - bw - Math.round(w * rnd() * 0.08) : Math.round(w * rnd() * 0.08), y0 = Math.round(h * (q ? 0.62 + rnd() * 0.25 : 0.1 + rnd() * 0.25));
      for (let y = y0; y < Math.min(h, y0 + bh); y++) for (let x = Math.max(0, x0); x < Math.min(w, x0 + bw); x++) {
        const o = (y * w + x) * 4;
        if (!out[o + 3]) continue;
        for (let c = 0; c < 3; c++) out[o + c] = out[o + c] * 0.2 + colours[q][c] * 0.8;
      }
    }
  },
};
