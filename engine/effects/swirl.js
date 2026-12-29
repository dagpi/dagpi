import { pull } from './shared/filter.js';

const TURN = 3.4; // radians in the middle at amount 1

export default {
  name: 'swirl', title: 'Swirl', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'amount', type: 'number', min: -3, max: 3, default: 1 }], // below zero turns the other way
  draw({ stage, a, p }) {
    const { w, h } = stage, n = w * h, sx = new Float32Array(n), sy = new Float32Array(n);
    const cx = w / 2, cy = h / 2, r = Math.min(w, h) * 0.56, turn = p.amount * TURN;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, far = Math.sqrt(dx * dx + dy * dy) / r;
      if (far >= 1) { sx[i] = x + 0.5; sy[i] = y + 0.5; continue; }
      const q = (1 - far) * (1 - far) * turn, c = Math.cos(q), s = Math.sin(q);
      sx[i] = cx + dx * c + dy * s;
      sy[i] = cy + dy * c - dx * s;
    }
    pull(a, stage.d, sx, sy);
  },
};
