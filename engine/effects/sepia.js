import { words } from '../core/pixels.js';
import { grain, grey, level, scaleOf, soften } from './shared/filter.js';

// Shadow, middle and paper of an old print.
const TONES = [[44, 26, 16], [152, 108, 66], [246, 228, 190]];

export default {
  name: 'sepia', title: 'Sepia', group: 'colour',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a, rnd }) {
    const { w, h, px } = stage, src = words(a.d), s = scaleOf(w, h);
    const l = level(grey(a), { lo: 0.005, hi: 0.995, least: 0.6 });
    const dust = soften(grain(w * h, rnd), w, h, s / 2, 1);
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      const v = i / 255 * 2, [p, q] = v < 1 ? [TONES[0], TONES[1]] : [TONES[1], TONES[2]], t = v < 1 ? v : v - 1;
      for (let c = 0; c < 3; c++) table[i] |= p[c] + (q[c] - p[c]) * t << 8 * c;
    }
    // Old lenses lose light in the corners.
    const across = new Float64Array(w);
    for (let x = 0; x < w; x++) across[x] = ((x + 0.5) / w * 2 - 1) ** 2;
    for (let y = 0, i = 0; y < h; y++) {
      const down = ((y + 0.5) / h * 2 - 1) ** 2;
      for (let x = 0; x < w; x++, i++) {
        const far = across[x] + down, light = far > 0.6 ? 1.204 - 0.34 * far : 1;
        const v = (l[i] * light + dust[i] * 0.07 - 0.035) * 255 | 0;
        px[i] = src[i] & 0xff000000 | table[v < 0 ? 0 : v > 255 ? 255 : v];
      }
    }
  },
};
