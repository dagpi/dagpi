import { calm, grey, scaleOf, share, tent } from './shared/filter.js';

export default {
  name: 'poster', title: 'Poster', group: 'colour',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const { w, h } = stage, k = scaleOf(w, h);
    const l = grey(a), lo = Math.min(0.35, share(l, 0.02)) * 255, hi = Math.max(0.65, share(l, 0.98)) * 255;
    let flat = tent(calm(a, Math.max(2, Math.round(3 * k))));
    if (k > 1.5) flat = tent(flat);
    const d = flat.d, out = stage.d;
    // Four tones per channel. The steps are a few values wide, which keeps the borders smooth.
    const curve = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 3, s = Math.min(2, Math.floor(t));
      curve[v] = 85 * (s + Math.max(0, Math.min(1, (t - s - 0.5) * 5 + 0.5)));
    }
    for (let i = 0; i < out.length; i += 4) {
      out[i] = curve[d[i]];
      out[i + 1] = curve[d[i + 1]];
      out[i + 2] = curve[d[i + 2]];
      out[i + 3] = a.d[i + 3];
    }
  },
};
