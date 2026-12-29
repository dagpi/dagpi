import { grain, grey, level, lines, scaleOf, smooth, soften } from './shared/filter.js';

const PAPER = [241, 236, 225], COAL = [34, 32, 33];

export default {
  name: 'charcoal', title: 'Charcoal', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a, rnd }) {
    const { w, h } = stage, n = w * h, k = scaleOf(w, h), out = stage.d;
    const l = level(soften(grey(a), w, h, k), { lo: 0.02, hi: 0.96, least: 0.5 });
    const bold = lines(l, w, h, Math.max(1, 1.5 * k), { from: 0.012, to: 0.1 });
    // The tooth of the paper, and the same noise dragged along the direction of the hand.
    const tooth = soften(grain(n, rnd), w, h, k / 2, 1), drag = new Float32Array(n);
    const reach = Math.max(3, Math.round(9 * k)), hold = 1 - 1 / reach;
    for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) {
      // Slightly steeper than 45 degrees, or the strokes look ruled.
      const i = y * w + x, from = y < h - 1 ? i + w - (x > 0 && y % 4 ? 1 : 0) : i;
      drag[i] = y < h - 1 ? drag[from] * hold + tooth[i] * (1 - hold) : tooth[i];
    }
    const spread = 0.29 / Math.sqrt(reach * 2);
    for (let y = 0, i = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, i++, o += 4) {
      const shade = 1 - l[i], rough = tooth[i] - 0.5, stroke = (drag[i] - 0.5) / spread * 0.13;
      // Pressure decides how much of the tooth is filled; bare paper shows through light shade.
      let v = smooth(0.18, 0.95, shade * 0.86 + stroke * (0.35 + shade) + rough * 0.42) * 0.86;
      const edge = smooth(0.1, 0.75, bold[i] + rough * 0.7) * 0.95;
      v = 1 - (1 - v) * (1 - edge);
      // The drawing stops unevenly short of the sheet's border.
      const rim = Math.min(x, y, w - 1 - x, h - 1 - y) / k;
      v = v * smooth(1.5, 7, rim + stroke * 14) + rough * 0.05;
      out[o] = PAPER[0] + (COAL[0] - PAPER[0]) * v;
      out[o + 1] = PAPER[1] + (COAL[1] - PAPER[1]) * v;
      out[o + 2] = PAPER[2] + (COAL[2] - PAPER[2]) * v;
      out[o + 3] = 255;
    }
  },
};
