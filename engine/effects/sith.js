import { clamp } from '../core/pixels.js';

const SCALE = 0.78, TOP = 0.15; // the picture, seen through the opening of the hood
const EYES = [0.372, 0.628], LEVEL = 0.475; // where eyes sit in most portraits

export default {
  name: 'sith', title: 'Sith', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['sith/hood'],
  draw({ stage, a }) {
    const s = stage.w, size = Math.round(s * SCALE);
    const face = stage.layer(size, size);
    face.clear(0x55606a).image(a, { w: size, h: size });
    const d = face.d, wide = 1 / (0.085 * size), tall = 1 / (0.062 * size);
    for (let y = 0, i = 0; y < size; y++) {
      const v = y / size, low = clamp((v - 0.3) / 0.5);
      for (let x = 0; x < size; x++, i += 4) {
        const u = x / size - 0.5, side = 1 - clamp(Math.abs(u) * 2.3 - 0.2) * 0.75;
        const light = (0.2 + 0.62 * low * low * (3 - 2 * low)) * side;
        const grey = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) * 0.66 * light;
        const ex = Math.min(Math.abs(x - EYES[0] * size), Math.abs(x - EYES[1] * size)) * wide, ey = (y - LEVEL * size) * tall;
        const q = ex * ex + ey * ey;
        const glow = q < 9 ? Math.exp(-q * 0.85) * 1.1 + 0.2 / (1 + q) * (1 - q / 9) : 0, core = q < 0.5 ? 1 - q * 2 : 0;
        d[i] = d[i] * 0.5 * light + grey + 235 * glow;
        d[i + 1] = d[i + 1] * 0.5 * light + grey + 34 * glow + 150 * core;
        d[i + 2] = d[i + 2] * 0.5 * light + grey * 1.1 + 24 * glow + 90 * core;
      }
    }
    stage.clear(0xc22f1f).ellipse(s / 2, s * 0.46, s * 0.47, s * 0.47, { fill: 0x9f2719 });
    // Only an oval of it, so no corner looks out behind the hood.
    const inset = size * 0.09;
    stage.image(face, { x: (s - size) / 2 + inset, y: s * TOP, w: size - 2 * inset, h: size, crop: [inset, 0, size - 2 * inset, size], mask: 'circle' });
    stage.art('sith/hood');
  },
};
