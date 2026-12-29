import { resize } from '../core/pixels.js';

export default {
  name: 'pixel', title: 'Pixel', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'pixels', type: 'int', min: 4, max: 128, default: 32 }], // squares along the longer side
  draw({ stage, a, p }) {
    const { w, h, px } = stage, k = Math.min(1, p.pixels / Math.max(w, h));
    const small = resize(a, w * k, h * k), { d } = small;
    // A little extra colour: averaging washes small pictures out. Edges stay hard, as in a sprite.
    for (let i = 0; i < d.length; i += 4) {
      const l = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
      for (let c = i; c < i + 3; c++) d[c] = (l + (d[c] - l) * 1.15 - 128) * 1.06 + 128;
      d[i + 3] = d[i + 3] < 110 ? 0 : 255;
    }
    const src = new Uint32Array(d.buffer), at = new Int32Array(w);
    for (let x = 0; x < w; x++) at[x] = x * small.w / w | 0;
    for (let y = 0; y < h; y++) {
      const row = (y * small.h / h | 0) * small.w;
      for (let x = 0; x < w; x++) px[y * w + x] = src[row + at[x]];
    }
  },
};
