const BAND = 0.72, TALL = 0.27, WORD = 0.86;

export default {
  name: 'wasted', title: 'Wasted', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['words/wasted'],
  draw({ stage, a }) {
    const s = stage.w;
    stage.image(a);
    const d = stage.d, top = (BAND - TALL / 2) * s, low = (BAND + TALL / 2) * s, soft = s * 0.05;
    for (let y = 0, i = 0; y < s; y++) {
      // The band has soft edges, like a shutter that stopped halfway.
      const k = Math.max(0, Math.min(1, Math.min(y - top, low - y) / soft + 1)), light = 0.86 * (1 - 0.8 * k);
      const v = y / s - 0.5;
      for (let x = 0; x < s; x++, i += 4) {
        const u = x / s - 0.5, g = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) * light * (1.08 - 0.9 * (u * u + v * v));
        d[i] = g; d[i + 1] = g * 1.01; d[i + 2] = g * 1.05;
        // Clear parts of a picture get the same band, so the word always has a ground.
        if (k > 0 && d[i + 3] < 255) {
          const own = d[i + 3] / 255, all = own + (1 - own) * k * 0.94;
          for (let c = 0; c < 3; c++) d[i + c] = (d[i + c] * own + 26 * (all - own)) / all;
          d[i + 3] = all * 255;
        }
      }
    }
    const w = s * WORD;
    stage.art('words/wasted', { x: (s - w) / 2, y: BAND * s - w * 0.51, w });
  },
};
