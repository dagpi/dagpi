import { resize } from '../core/pixels.js';
import { smooth } from './shared/filter.js';

const GROUT = [58, 62, 68];

export default {
  name: 'mosiac', title: 'Mosaic', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'pixels', type: 'int', min: 4, max: 64, default: 16 }], // tile size in a picture of 512
  draw({ stage, a, p, rnd }) {
    const { w, h } = stage, out = stage.d;
    const across = Math.max(2, Math.min(w / 4, Math.round(w / Math.max(w, h) * 512 / p.pixels)));
    const cols = Math.round(across), rows = Math.max(1, Math.round(cols * h / w)), cw = w / cols, ch = h / rows;
    const tile = resize(a, cols, rows).d, side = Math.min(cw, ch), soft = Math.max(0.5, side * 0.05);
    // Hand laid: every tile is turned, cut and tilted towards the light a little differently.
    const lay = new Float32Array(cols * rows * 5);
    for (let i = 0; i < cols * rows; i++) {
      const o = i * 5, turn = (rnd() - 0.5) * 0.2;
      lay[o] = Math.cos(turn); lay[o + 1] = Math.sin(turn);
      lay[o + 2] = 0.44 + (rnd() - 0.5) * 0.045;
      lay[o + 3] = (rnd() - 0.5) * 26; // brightness of this piece of glass
      lay[o + 4] = rnd();
    }
    for (let y = 0, o = 0; y < h; y++) {
      const r = Math.min(rows - 1, (y + 0.5) / ch | 0), dy = (y + 0.5) / ch - r - 0.5;
      for (let x = 0; x < w; x++, o += 4) {
        const c = Math.min(cols - 1, (x + 0.5) / cw | 0), dx = (x + 0.5) / cw - c - 0.5, i = r * cols + c, t = i * 4, l = i * 5;
        if (tile[t + 3] < 100) continue;
        const u = dx * lay[l] + dy * lay[l + 1], v = dy * lay[l] - dx * lay[l + 1], half = lay[l + 2];
        const au = u < 0 ? -u : u, av = v < 0 ? -v : v, edge = (half - (au > av ? au : av)) * side;
        const on = edge <= -0.5 ? 0 : edge >= 0.5 ? 1 : edge + 0.5;
        // A bevel lit from the upper left, and a small gleam on the glass.
        const rim = 1 - smooth(0, side * 0.16 + soft, edge), way = au > av ? (u < 0 ? 1 : -1) : (v < 0 ? 1 : -1);
        const gu = u + 0.2, gv = v + 0.12 + lay[l + 4] * 0.12, gleam = Math.exp(-(gu * gu + gv * gv * 3) * 30);
        const add = lay[l + 3] + way * rim * 26 + gleam * 34 - (u + v) * 10;
        for (let k = 0; k < 3; k++) {
          const m = tile[t + k];
          out[o + k] = GROUT[k] + (m + add * (add > 0 ? 1 : 0.4 + m / 425) - GROUT[k]) * on;
        }
        out[o + 3] = 255;
      }
    }
  },
};
