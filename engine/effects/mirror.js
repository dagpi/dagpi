import { words } from '../core/pixels.js';

export default {
  name: 'mirror', title: 'Mirror', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'side', type: 'choice', choices: ['left', 'right'], default: 'left' }], // the half that is kept
  draw({ stage, a, p }) {
    const { w, h, px } = stage, src = words(a.d), left = p.side === 'left';
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) px[row + x] = src[row + ((x < w / 2) === left ? x : w - 1 - x)];
    }
  },
};
