import { ease, lerp } from '../core/pixels.js';
import { arm, badge, BLUE, face, glove, GLOVES, part, RED } from './lib/people.js';

const R = 0.235;

export default {
  name: 'hug', title: 'Hug', group: 'people',
  people: 2, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 11, web: 20 }, seconds: 1.4,
  params: [],
  art: ['hug/glove', 'shared/heart'],
  draw({ stage, a, b, t, memo }) {
    const s = stage.w, near = ease.inOut(part(t, 0.06, 0.34)) - ease.inOut(part(t, 0.76, 1));
    // Two squeezes, the second one gentler.
    const squeeze = Math.sin(Math.PI * part(t, 0.32, 0.54)) + 0.6 * Math.sin(Math.PI * part(t, 0.54, 0.76));
    const lean = 0.02 * Math.sin(Math.PI * part(t, 0, 0.14));
    const heads = [memo('a', () => badge(stage, a, R * 2)), memo('b', () => badge(stage, b, R * 2, 0xf7dfa8))];
    const wrap = part(t, 0.2, 0.38) - part(t, 0.72, 0.9), around = wrap > 0.55, hand = s * 0.44;
    const y = s * (0.615 + 0.018 * squeeze), gap = lerp(0.262, 0.186, near) - 0.022 * squeeze;
    const spots = [];
    for (let k = 0; k < 2; k++) {
      const m = k ? -1 : 1; // the arm of the left person ends up on the right
      let hx, hy, rot;
      if (around) {
        // The hand comes out from behind and closes on the other one's side.
        const u = ease.out(part(wrap, 0.55, 1));
        hx = 0.5 + m * (gap + lerp(0.2, 0.16, u) - 0.02 * squeeze); hy = lerp(0.84, 0.77, u) + 0.012 * k; rot = m * 0.62;
      } else {
        const u = ease.inOut(part(wrap, 0, 0.55));
        hx = 0.5 + m * lerp(-0.05, gap + 0.12, u); hy = lerp(0.76 + 0.07 * k, 0.78, u); rot = m * lerp(-0.25, 0.1, u);
      }
      const flip = (k === 1) !== around;
      const x = s * (0.5 - m * (gap + lean));
      arm(stage, GLOVES.hug, s * hx, s * hy, hand, rot, flip, x, y + s * 0.09, k ? RED : BLUE, { reach: around ? 0.22 : 0.3, lift: around ? -s * 0.06 : 0 });
      if (!around) glove(stage, GLOVES.hug, s * hx, s * hy, hand, rot, flip);
      spots.push(hx, hy, rot, x, m * (0.17 * near - 3 * lean + 0.07 * squeeze));
    }
    const rx = s * R * (1 - 0.09 * squeeze), ry = s * R * (1 + 0.07 * squeeze);
    for (let k = 1; k >= 0; k--) face(stage, heads[k], spots[k * 5 + 3], y, rx, ry, spots[k * 5 + 4]);
    if (around) for (let k = 0; k < 2; k++) glove(stage, GLOVES.hug, s * spots[k * 5], s * spots[k * 5 + 1], hand, spots[k * 5 + 2], k === 0);

    const up = part(t, 0.4, 0.96);
    if (up > 0 && up < 1) {
      const z = s * 0.3 * Math.min(ease.back(part(up, 0, 0.3)), 1 - ease.in(part(up, 0.72, 1)));
      stage.art('shared/heart', { x: s * (0.5 + 0.025 * Math.sin(up * 7)) - z / 2, y: s * lerp(0.32, 0.13, ease.out(up)) - z / 2, w: z, rot: 0.16 * Math.sin(up * 7) });
    }
  },
};
