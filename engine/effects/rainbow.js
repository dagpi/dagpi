import { grey, smooth } from './shared/filter.js';

export default {
  name: 'rainbow', title: 'Rainbow', group: 'colour',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 256, web: 256 }, frames: { api: 12, web: 24 }, seconds: 1.8,
  params: [],
  draw({ stage, a, t, memo }) {
    const { w, h } = stage, src = a.d, out = stage.d;
    const l = memo('light', () => grey(a, 0));
    // A full turn that hurries and lingers. The colour circle is walked with lightness kept.
    const turn = Math.PI * 2 * t + 0.35 * Math.sin(Math.PI * 4 * t), c = Math.cos(turn), s = Math.sin(turn);
    const wave = memo('wave', () => {
      // Grey pictures have no hue to turn, so a soft band of colour crosses them on the diagonal.
      const list = new Float32Array((w + h) * 2);
      for (let k = 0; k < w + h; k++) { const q = k / (w + h) * Math.PI * 2; list[k * 2] = Math.cos(q); list[k * 2 + 1] = Math.sin(q); }
      return list;
    });
    for (let y = 0, i = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, i++, k += 4) {
      const v = l[i] * 255, u0 = (src[k + 2] - v) * 0.6, v0 = (src[k] - v) * 0.8, flat = 1 - smooth(8, 70, Math.abs(u0) + Math.abs(v0));
      const room = 62 * flat * (1 - Math.abs(l[i] - 0.5) * 1.3), q = (x + y) * 2;
      const p0 = u0 * 1.1 + wave[q] * room, q0 = v0 * 1.1 + wave[q + 1] * room;
      const p = p0 * c - q0 * s, r = p0 * s + q0 * c;
      out[k] = v + r * 1.25;
      out[k + 1] = v - 0.32 * p - 0.64 * r;
      out[k + 2] = v + p * 1.67;
      out[k + 3] = src[k + 3];
    }
  },
};
