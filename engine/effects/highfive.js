import { ease, lerp } from '../core/pixels.js';
import { arm, badge, BLUE, face, glove, GLOVES, part, RED, ring } from './lib/people.js';

const HIT = 0.3, R = 0.215;

export default {
  name: 'highfive', title: 'High Five', group: 'people',
  people: 2, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 20 }, seconds: 1,
  params: [],
  art: ['highfive/glove', 'shared/impact', 'shared/spark'],
  draw({ stage, a, b, t, memo }) {
    const s = stage.w, back = ease.inOut(part(t, 0, 0.17)), swing = ease.in(part(t, 0.13, HIT)), home = ease.back(part(t, 0.46, 0.9));
    const meet = swing - home, wind = back * (1 - swing);
    const kick = ring(part(t, HIT, 1), 1.5), hop = Math.sin(Math.PI * part(t, 0.16, 0.5));
    const heads = [memo('a', () => badge(stage, a, R * 2)), memo('b', () => badge(stage, b, R * 2, 0xf7dfa8))];

    if (t >= HIT - 0.01 && t < 0.5) {
      const k = s * lerp(0.8, 0.5, part(t, HIT, 0.5));
      stage.art('shared/impact', { x: s * 0.5 - k / 2, y: s * 0.29 - k / 2, w: k, rot: 0.5 * t });
    }
    const hand = s * 0.62, spots = [];
    for (let k = 0; k < 2; k++) {
      const m = k ? -1 : 1;
      const hx = s * (0.5 - m * (lerp(0.33, 0.1, meet) + 0.05 * wind)), hy = s * (lerp(0.34, 0.27, meet) + 0.06 * wind);
      const rot = m * (lerp(-0.3, 0.2, meet) - 0.3 * wind);
      // Heads lean in with the swing and are thrown back by the clap.
      const x = s * (0.5 - m * (0.27 - 0.035 * meet + 0.03 * wind + 0.09 * kick)), y = s * (0.765 - 0.05 * hop + 0.012 * wind);
      arm(stage, GLOVES.five, hx, hy, hand, rot, k === 1, x, y - s * 0.03, k ? RED : BLUE, { reach: 0.4 });
      spots.push(hx, hy, rot, x, y, m * (0.13 * meet - 0.1 * wind - 0.5 * kick));
    }
    const flat = t >= HIT ? 1 - part(t, HIT, 0.5) : 0, r = s * R;
    for (let k = 0; k < 2; k++) face(stage, heads[k], spots[k * 6 + 3], spots[k * 6 + 4], r * (1 - 0.06 * flat), r * (1 + 0.06 * flat), spots[k * 6 + 5]);
    for (let k = 1; k >= 0; k--) glove(stage, GLOVES.five, spots[k * 6], spots[k * 6 + 1], hand, spots[k * 6 + 2], k === 1);

    const fly = part(t, HIT, 0.78);
    if (fly > 0 && fly < 0.92) {
      for (let k = 0; k < 4; k++) {
        const w = Math.PI * (1.08 + 0.28 * k), far = s * lerp(0.2, k % 3 ? 0.27 : 0.46, ease.out(fly)), z = s * 0.15 * Math.min(1, 3 * (1 - fly));
        stage.art('shared/spark', { x: s * 0.5 + Math.cos(w) * far - z / 2, y: s * 0.27 + Math.sin(w) * far * 0.75 - z / 2, w: z, rot: fly * 1.5 });
      }
    }
  },
};
