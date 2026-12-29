import { grey, slopes, soften } from './shared/filter.js';

const WAYS = 9;

export default {
  name: 'hog', title: 'Gradient bars', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const { w, h } = stage, long = Math.max(w, h), out = stage.d;
    const cols = Math.max(1, Math.round(w / long * 32)), rows = Math.max(1, Math.round(h / long * 32)), cw = w / cols, ch = h / rows;
    const { gx, gy } = slopes(soften(grey(a, 0.5), w, h, long / 256, 1), w, h);
    const cells = cols * rows, bins = new Float32Array(cells * WAYS), power = new Float32Array(cells);
    for (let y = 0, i = 0; y < h; y++) {
      const r = Math.min(rows - 1, (y + 0.5) / ch | 0);
      for (let x = 0; x < w; x++, i++) {
        const u = gx[i], v = gy[i], m = Math.sqrt(u * u + v * v);
        if (m < 0.004) continue;
        // Shared between the two nearest directions, so bars turn gradually.
        const q = ((Math.atan2(v, u) / Math.PI + 1) % 1) * WAYS, lo = q | 0, f = q - lo;
        const cell = r * cols + Math.min(cols - 1, (x + 0.5) / cw | 0);
        bins[cell * WAYS + lo % WAYS] += m * (1 - f);
        bins[cell * WAYS + (lo + 1) % WAYS] += m * f;
        power[cell] += m;
      }
    }
    // Every cell is measured against its surroundings; the floor keeps plain areas and noise quiet.
    const around = soften(power.slice(), cols, rows, 2, 1);
    let top = 0;
    for (let i = 0; i < cells; i++) if (power[i] > top) top = power[i];
    // One bar per direction, drawn once and stamped into the cells. Bars lie along the edge.
    const bw = Math.ceil(cw), bh = Math.ceil(ch), half = Math.min(cw, ch) * 0.56, thick = Math.max(0.55, Math.min(cw, ch) * 0.11);
    const bars = new Float32Array(WAYS * bw * bh);
    for (let k = 0, i = 0; k < WAYS; k++) {
      const t = k / WAYS * Math.PI + Math.PI / 2, c = Math.cos(t), s = Math.sin(t);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++, i++) {
        const dx = x + 0.5 - cw / 2, dy = y + 0.5 - ch / 2, along = Math.abs(dx * c + dy * s), off = Math.abs(dy * c - dx * s);
        bars[i] = Math.max(0, Math.min(1, thick + 0.5 - off)) * Math.max(0, Math.min(1, half + 0.5 - along));
      }
    }
    stage.clear(0x0d1014);
    const share = new Float32Array(WAYS);
    for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
      const x0 = Math.round(c * cw), y0 = Math.round(r * ch), x1 = Math.min(w, x0 + bw), y1 = Math.min(h, y0 + bh);
      const base = 1 / (around[i] * 0.55 + top * 0.055 + power[i] * 0.25 + 1e-6);
      let best = 0;
      for (let k = 0; k < WAYS; k++) { share[k] = bins[i * WAYS + k] * base; if (share[k] > best) best = share[k]; }
      if (best < 0.1) best = 0;
      // The bars take the colour of the picture below them, turned up until it glows on black.
      let cr = 0, cg = 0, cb = 0, n = 0;
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
        const o = (y * w + x) * 4;
        if (a.d[o + 3] < 128) continue;
        cr += a.d[o]; cg += a.d[o + 1]; cb += a.d[o + 2]; n++;
      }
      const peak = Math.max(cr, cg, cb, 1), pale = n ? 0.35 : 1, f = n ? 255 / Math.max(peak, n * 40) : 0;
      cr = 255 * pale + cr * f * (1 - pale); cg = 255 * pale + cg * f * (1 - pale); cb = 255 * pale + cb * f * (1 - pale);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        let v = 0;
        if (best) for (let k = 0, at = (y - y0) * bw + x - x0; k < WAYS; k++) {
          // Weak directions are left out, otherwise every cell turns into a star.
          if (share[k] < best * 0.3) continue;
          const b = bars[k * bw * bh + at] * Math.min(1, share[k] * 2.1);
          if (b > v) v = b;
        }
        if (v === 0) continue;
        const o = (y * w + x) * 4;
        out[o] += (cr - out[o]) * v; out[o + 1] += (cg - out[o + 1]) * v; out[o + 2] += (cb - out[o + 2]) * v;
      }
    }
  },
};
