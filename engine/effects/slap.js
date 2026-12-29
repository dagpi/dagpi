import { ease, lerp } from '../core/pixels.js';
import { arm, badge, BLUE, face, glove, GLOVES, part, streak, swoosh } from './lib/people.js';

const HIT = 0.25;
const LEFT = 0.19, RIGHT = 0.255; // radius of the one who slaps and the one who gets it

// How far the slapped face has been thrown: 0 calm, 1 furthest, a little below 0 on the way back.
function thrown(t) {
  if (t < HIT) return 0;
  if (t < 0.36) return lerp(0.45, 1, ease.out(part(t, HIT, 0.36)));
  return 1 - ease.back(part(t, 0.46, 0.9));
}

export default {
  name: 'slap', title: 'Slap', group: 'people',
  people: 2, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 11, web: 20 }, seconds: 0.96,
  params: [],
  art: ['slap/glove', 'shared/impact', 'shared/sweat', 'words/slap'],
  draw({ stage, a, b, t, memo }) {
    const s = stage.w, back = ease.inOut(part(t, 0, 0.14)), blow = ease.in(part(t, 0.12, HIT)), home = ease.inOut(part(t, 0.52, 0.94));
    const past = ease.inOut(part(t, 0.27, 0.42));
    // The arm turns about the shoulder: up at rest, further back, through the cheek, down below the
    // chin so the face stays in view, and home.
    let turn = lerp(-1.85, -2.2, back);
    turn = lerp(turn, -0.72, blow);
    turn = lerp(lerp(turn, 0.5, past), -1.85, home);
    const lean = (0.05 * blow - 0.02 * back * (1 - blow)) * (1 - home);
    const ax = s * (0.215 + lean), ay = s * 0.77, sx = ax, sy = s * 0.7;
    const long = s * (lerp(0.27, 0.3, blow * (1 - home)) - 0.02 * past * (1 - home) - 0.06 * Math.sin(Math.PI * home));
    const hx = sx + Math.cos(turn) * long, hy = sy + Math.sin(turn) * long, hand = s * 0.6, rot = turn + (0.28 * blow + 0.05 * past) * (1 - home);

    const q = thrown(t), duck = Math.sin(Math.PI * part(t, 0.06, HIT + 0.04)) * (t < HIT ? 1 : 0);
    const shock = t >= HIT ? 1 - part(t, HIT, 0.4) : 0;
    const vx = s * (0.64 + 0.1 * q + 0.012 * duck), vy = s * (0.655 - 0.03 * q), r = s * RIGHT;

    if (t > 0.17 && t < 0.4) swoosh(stage, sx, sy, long * 1.18, -2.2, turn, s * 0.17 * (1 - part(t, 0.3, 0.42)));
    // On its way back up the hand passes behind the face it hit.
    const behind = home > 0.05 && home < 0.95;
    if (behind) {
      arm(stage, GLOVES.slap, hx, hy, hand, rot, true, sx, sy, BLUE, { reach: 0.35 });
      glove(stage, GLOVES.slap, hx, hy, hand, rot, true);
    }
    face(stage, memo('b', () => badge(stage, b, RIGHT * 2, 0xf7dfa8)), vx, vy, r * (1 - 0.2 * shock), r * (1 + 0.07 * shock), 0.55 * q + 0.05 * duck);
    if (t >= HIT && t < 0.5) {
      // Streaks where the face just was.
      const far = s * 0.12 * (1 - part(t, 0.34, 0.5));
      for (let k = 0; k < 3; k++) {
        const y = vy + r * (0.42 + 0.27 * k), x = vx - Math.sqrt(Math.max(0, r * r - (y - vy) ** 2)) - s * 0.045;
        if (far > s * 0.015) streak(stage, [x, y, x - far * (1 - 0.2 * k), y - s * 0.012], s * 0.014);
      }
    }
    if (t >= HIT && t < 0.36) {
      const k = s * (t < 0.3 ? 0.42 : 0.32);
      stage.art('shared/impact', { x: s * 0.43 - k / 2, y: s * 0.55 - k / 2, w: k, rot: t * 3 });
    }
    const fly = part(t, HIT, 0.62);
    if (fly > 0 && fly < 0.95) {
      for (let k = 0; k < 2; k++) {
        const z = s * (0.12 - 0.03 * k) * Math.min(1, 4 * (1 - fly));
        stage.art('shared/sweat', { x: s * (0.76 + 0.12 * k + 0.08 * fly) - z / 2, y: s * (0.44 - 0.02 * k - (0.5 - 0.1 * k) * fly * (1 - fly) + 0.12 * fly) - z / 2, w: z, rot: 0.7 + 1.4 * fly });
      }
    }

    if (!behind) arm(stage, GLOVES.slap, hx, hy, hand, rot, true, sx, sy, BLUE, { reach: 0.35 });
    face(stage, memo('a', () => badge(stage, a, LEFT * 2)), ax, ay, s * LEFT, s * LEFT, 1.4 * lean);
    if (!behind) glove(stage, GLOVES.slap, hx, hy, hand, rot, true);

    const pop = ease.back(part(t, 0.2, 0.33)) * (1 - ease.in(part(t, 0.62, 0.74)));
    if (pop > 0.3) {
      const w = s * 0.62 * pop;
      stage.art('words/slap', { x: s * 0.665 - w / 2, y: s * 0.19 - w * 0.53, w, rot: 0.02 + 0.05 * Math.sin(t * 28) });
    }
  },
};
