import { calm, grey, level, lines, scaleOf, smooth, soften } from './shared/filter.js';

const INK = [28, 26, 44], TONES = 5;

export default {
  name: 'comic', title: 'Comic', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const { w, h } = stage, k = scaleOf(w, h), out = stage.d;
    const flat = calm(a, Math.max(2, Math.round(3 * k))), d = flat.d;
    const l = level(soften(grey(flat), w, h, k, 1), { lo: 0.02, hi: 0.98, least: 0.6 }), raw = grey(a);
    const line = lines(raw, w, h, Math.max(1, k * 1.2), { from: 0.03, to: 0.075 });
    // The printer's screen: dots on a grid turned by 45 degrees, bigger in deeper shade. A dot takes
    // its size from the tone at its own centre, so it stays round. None across an outline, there
    // the screen would only fray the line.
    const step = 5.6 * k, turn = Math.SQRT1_2 / step, base = Math.ceil(h * turn), wide = base + Math.ceil(w * turn) + 1, tall = Math.ceil((w + h) * turn) + 1;
    const dots = new Float32Array(wide * tall), reach = Math.max(1, Math.round(1.8 * k));
    for (let u = 0, c = 0; u < tall; u++) for (let q = 0; q < wide; q++, c++) {
      const x = (u + q - base + 1) / turn / 2 | 0, y = (u - q + base) / turn / 2 | 0;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const m = l[y * w + x], e = l[y * w + Math.max(0, x - reach)], f = l[y * w + Math.min(w - 1, x + reach)];
      const g = l[Math.max(0, y - reach) * w + x], o = l[Math.min(h - 1, y + reach) * w + x];
      if (m >= 0.5 || m <= 0.12 || Math.max(e, f, g, o) - Math.min(e, f, g, o) > 0.24) continue;
      dots[c] = 0.42 * Math.sqrt((0.5 - m) / 0.38) + 0.08;
    }
    for (let y = 0, i = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, i++, o += 4) {
      const v = l[i], t = v * TONES, s = Math.min(TONES - 1, Math.floor(t));
      const tone = (s + 0.5 + Math.max(-0.5, Math.min(0.5, (t - s - 0.5) * 5 - (t > s + 0.5 ? 2 : -2)))) / TONES;
      const was = d[o] * 0.299 + d[o + 1] * 0.587 + d[o + 2] * 0.114, lit = 255 * (0.1 + 0.92 * tone);
      const u = (x + y) * turn, q = (x - y) * turn, mu = Math.floor(u), mq = Math.floor(q), du = u - mu - 0.5, dq = q - mq - 0.5;
      const size = v < 0.55 ? dots[mu * wide + mq + base] : 0;
      const dot = size ? smooth(0, 1, (size - Math.sqrt(du * du + dq * dq)) * step + 0.5) * 0.75 : 0;
      const ink = Math.max(line[i], dot, 1 - smooth(0.05, 0.14, v)), rest = 1 - ink;
      out[o] = (lit + (d[o] - was) * 1.45) * rest + INK[0] * ink;
      out[o + 1] = (lit + (d[o + 1] - was) * 1.45) * rest + INK[1] * ink;
      out[o + 2] = (lit + (d[o + 2] - was) * 1.45) * rest + INK[2] * ink;
      out[o + 3] = a.d[o + 3];
    }
  },
};
