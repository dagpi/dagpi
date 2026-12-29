import { settle } from '../core/stage.js';

const JOLT = [0.4, 1, 0.7, 1, 0.55, 0.9, 1, 0.5, 0.85, 1, 0.6, 0.75]; // never the same force twice running

export default {
  name: 'triggered', title: 'Triggered', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 8, web: 12 }, seconds: 0.4,
  params: [],
  art: ['words/triggered'],
  draw({ stage, a, i, rnd, memo }) {
    const s = stage.w, force = JOLT[i % JOLT.length];
    // Opposite sides on odd and even frames read as shaking, plain chance would only tremble.
    const at = k => (i % 2 ? 1 : -1) * (0.5 + 0.5 * rnd.at(i * 97 + k)) * force, any = k => (rnd.at(i * 97 + k) * 2 - 1) * force;
    const red = memo('red', () => {
      const pic = stage.layer(a.w, a.h), d = pic.d;
      d.set(a.d);
      for (let j = 0; j < d.length; j += 4) {
        const g = (d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11) * 0.4;
        d[j] = d[j] * 0.45 + g + 88; d[j + 1] = d[j + 1] * 0.42 + g * 0.45; d[j + 2] = d[j + 2] * 0.4 + g * 0.4;
      }
      return settle(pic);
    });
    const w = s * (1.14 + 0.05 * force), x = (s - w) / 2 + at(1) * s * 0.045, y = (s - w) * 0.55 + any(2) * s * 0.045;
    stage.image(red, { x, y, w, h: w });
    stage.image(red, { x: x + at(4) * s * 0.05, y: y + any(5) * s * 0.02, w, h: w, alpha: 0.4 });

    const top = s * 0.79 + any(6) * s * 0.014, tilt = any(7) * s * 0.018;
    stage.poly([-2, top - tilt, s * 0.5, top - s * 0.012, s + 2, top + tilt, s + 2, s + 2, -2, s + 2], { fill: 0xc22f1f, stroke: 0x1e2328, width: s * 0.022 });
    const t = s * 0.96;
    stage.art('words/triggered', { x: (s - t) / 2 + at(8) * s * 0.018, y: s * 0.9 - t * 0.5 + any(9) * s * 0.014, w: t, rot: any(10) * 0.025 });
  },
};
