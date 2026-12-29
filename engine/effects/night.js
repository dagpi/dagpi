import { grey, level, scaleOf, smooth, soften } from './shared/filter.js';

export default {
  name: 'night', title: 'Night', group: 'colour',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const { w, h } = stage, src = a.d, out = stage.d, n = w * h;
    const l = level(grey(a, 0), { least: 0.6 }), glow = new Float32Array(n);
    // Only the brightest parts keep their light, and it spreads a little into the dark.
    for (let i = 0; i < n; i++) glow[i] = smooth(0.72, 1, l[i]);
    soften(glow, w, h, 5 * scaleOf(w, h));
    // A bright sky turns dark with the rest; a small light in dark surroundings stays lit.
    const around = soften(l.slice(), w, h, 40 * scaleOf(w, h), 1);
    for (let y = 0, i = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, i++, k += 4) {
      // The moon stands above the left shoulder.
      const far = Math.hypot(x / w - 0.3, y / h - 0.12), moon = 1.12 - 0.62 * smooth(0.1, 1, far);
      const v = l[i], dim = (0.05 + 0.3 * v * v + 0.17 * v) * moon, alone = 1 - 0.85 * smooth(0.45, 0.85, around[i]);
      const lit = (glow[i] * 0.34 * moon + smooth(0.8, 1, v) * 0.3) * alone;
      const own = 0.62 * dim, m = 255 * v || 1;
      out[k] = 255 * (dim * 0.42 + lit * 0.72 + 0.01) + (src[k] - m) * own;
      out[k + 1] = 255 * (dim * 0.55 + lit * 0.85 + 0.03) + (src[k + 1] - m) * own;
      out[k + 2] = 255 * (dim * 0.98 + lit + 0.075) + (src[k + 2] - m) * own * 0.5;
      out[k + 3] = src[k + 3];
    }
  },
};
