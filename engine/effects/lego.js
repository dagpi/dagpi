import { resize } from '../core/pixels.js';
import { smooth } from './shared/filter.js';

// Studs along the longer side. Small results get fewer: a stud needs about ten pixels to be seen.
// Long pictures get more, there the face is small.
const studs = (w, h) => {
  const long = Math.max(w, h), slim = Math.sqrt(long / Math.min(w, h));
  return Math.max(24, Math.min(32, long / 10.7)) * Math.min(1.6, slim);
};

export default {
  name: 'lego', title: 'Bricks', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a, rnd }) {
    const { w, h } = stage, out = stage.d, k = studs(w, h) / Math.max(w, h);
    const cols = Math.max(1, Math.round(w * k)), rows = Math.max(1, Math.round(h * k)), cw = w / cols, ch = h / rows;
    const tile = resize(a, cols, rows).d, n = cols * rows, side = Math.min(cw, ch);
    // Plastic comes in clear colours.
    for (let i = 0; i < n * 4; i += 4) {
      const l = tile[i] * 0.3 + tile[i + 1] * 0.59 + tile[i + 2] * 0.11;
      for (let c = i; c < i + 3; c++) tile[c] = l + (tile[c] - l) * 1.25;
    }
    // Neighbours of nearly the same colour become one longer brick, at most four studs. Rows of
    // bricks start at different places, as in a wall.
    const joined = new Uint8Array(n);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols;) {
      const most = 2 + (rnd() * 3 | 0), at = (r * cols + c) * 4;
      let run = 1;
      while (run < most && c + run < cols && tile[at + 3] > 127 && tile[at + run * 4 + 3] > 127
        && Math.abs(tile[at] - tile[at + run * 4]) + Math.abs(tile[at + 1] - tile[at + run * 4 + 1]) + Math.abs(tile[at + 2] - tile[at + run * 4 + 2]) < 60) run++;
      for (let q = 0; q < 3; q++) {
        let sum = 0;
        for (let i = 0; i < run; i++) sum += tile[at + i * 4 + q];
        for (let i = 0; i < run; i++) tile[at + i * 4 + q] = sum / run;
      }
      for (let i = 0; i < run - 1; i++) joined[r * cols + c + i] = 1;
      c += run;
    }
    const R = 0.34, px = 1 / side;
    for (let y = 0, o = 0; y < h; y++) {
      const r = Math.min(rows - 1, (y + 0.5) / ch | 0), v = (y + 0.5) / ch - r;
      for (let x = 0; x < w; x++, o += 4) {
        const c = Math.min(cols - 1, (x + 0.5) / cw | 0), u = (x + 0.5) / cw - c, i = r * cols + c, t = i * 4;
        if (tile[t + 3] < 128) continue;
        const dx = u - 0.5, dy = v - 0.5, d = Math.sqrt(dx * dx + dy * dy);
        // The seam around the brick: light edge above and to the left, dark one below and to the right.
        const left = c && joined[i - 1] ? 1 : u, right = joined[i] ? 1 : 1 - u;
        let s = 22 * (1 - smooth(0, 1.5 * px, Math.min(left, v))) - 88 * (1 - smooth(0.1 * px, 1.3 * px, Math.min(right, 1 - v)));
        // The stud is flat on top. Its wall catches the light above and throws a shadow below.
        const over = smooth(R - px * 0.6, R + px * 0.6, d), way = d > 0 ? -(dx + dy) / d * Math.SQRT1_2 : 0;
        const sx = dx - 0.085, sy = dy - 0.085;
        s -= 62 * over * (1 - smooth(R - 0.02, R + 0.07, Math.sqrt(sx * sx + sy * sy)));
        const wall = (1 - over) * smooth(R - 1.7 * px, R - 0.5 * px, d);
        s += (1 - over) * 10 + wall * (way > 0 ? way * 85 : way * 42);
        for (let q = 0; q < 3; q++) {
          const m = tile[t + q];
          // Black plastic still shines, white still has shade.
          out[o + q] = m + (s > 0 ? s * (0.55 + (255 - m) / 560) : s * (0.3 + m / 330));
        }
        out[o + 3] = 255;
      }
    }
  },
};
