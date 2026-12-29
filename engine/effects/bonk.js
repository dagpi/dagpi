import { clamp, ease, lerp } from '../core/pixels.js';
import { arm, badge, BLUE, face, glove, GLOVES, part, RED, swoosh } from './lib/people.js';

const HIT = 0.25, REST = -1.3, LOW = -Math.PI; // the moment of contact, and the two ends of the swing
const GRIP = 420 / 512, HEAD = 128 / 512; // on the hammer drawing: where the hand is, where the head is

// One person: a big face and a hand from outside. Two: the second one holds the hammer.
const ALONE = { x: 0.43, r: 0.345, hammer: 0.66, up: [0.82, 0.55], down: [0.85, 0.36], shoulder: [1.2, 0.62] };
const PAIR = { x: 0.33, r: 0.285, hammer: 0.56, up: [0.73, 0.52], down: [0.7, 0.47], shoulder: [0.82, 0.8], holder: 0.18 };

// 0 at rest, 1 flat, below 0 while stretched: a glance up, the blow, then a wobble back.
function flat(t) {
  if (t < 0.2) return -0.09 * Math.sin(Math.PI * part(t, 0, 0.2));
  if (t < 0.46) return t < HIT ? part(t, 0.21, HIT) : 1 - 0.1 * part(t, HIT, 0.46);
  return 0.9 * (1 - ease.elastic(part(t, 0.46, 0.96)));
}

export default {
  name: 'bonk', title: 'Bonk', group: 'motion',
  people: 1, optional: 1,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 11, web: 20 }, seconds: 0.96,
  params: [],
  art: ['bonk/hammer', 'bonk/glove', 'shared/star', 'shared/impact', 'bonk/word'],
  draw({ stage, a, b, t, memo }) {
    const s = stage.w, now = b ? PAIR : ALONE;
    const head = memo('a', () => badge(stage, a, now.r * 2));
    const q = flat(t), rx = s * now.r * (1 + 0.24 * q), ry = s * now.r * (1 - 0.36 * q);
    const x = s * now.x, top = s * 0.985 - ry * 2;

    const back = ease.inOut(part(t, 0, 0.15)) * 0.22, blow = ease.in(part(t, 0.1, HIT)), lift = ease.inOut(part(t, 0.36, 0.72));
    const down = blow - lift, turn = lerp(REST + back * (1 - blow) * (t < HIT ? 1 : 0), LOW, down);
    const bounce = 0.05 * Math.sin(Math.PI * part(t, HIT, 0.4)) * s;
    const hx = s * lerp(now.up[0], now.down[0], down), hy = s * lerp(now.up[1], now.down[1], down) - bounce;
    const size = s * now.hammer, reach = (GRIP - HEAD) * size;

    if (t >= HIT && t < 0.4) {
      const k = s * (t < 0.33 ? 0.74 : 0.6) * now.r / 0.345;
      stage.art('shared/impact', { x: x - k / 2, y: top - k * 0.52, w: k, rot: t * 4 });
    }
    face(stage, head, x, top + ry, rx, ry);

    // Little stars go round the head, in front of it on the near side.
    const out = Math.min(ease.back(part(t, 0.38, 0.5)), 1 - ease.in(part(t, 0.86, 0.98)));
    if (out > 0.05) {
      for (let k = 0; k < 3; k++) {
        const w = t * 9 + k * 2.094, z = s * now.r * 0.44 * out * (1 + 0.2 * Math.sin(w));
        stage.art('shared/star', { x: x + Math.cos(w) * s * now.r * 0.95 - z / 2, y: top + (0.02 + 0.045 * Math.sin(w)) * s - z / 2, w: z, rot: Math.cos(w) * 0.5 });
      }
    }

    if (t > 0.2 && t < 0.36) swoosh(stage, hx, hy, reach * 1.02, REST - 0.2, lerp(REST, LOW, clamp(down)) + 0.5, size * 0.34 * (1 - part(t, HIT, 0.4)));
    const sx = s * now.shoulder[0], sy = s * now.shoulder[1], hand = size * 0.7, wrist = turn + Math.PI / 2 + 0.35 * down;
    stage.art('bonk/hammer', { x: hx - size / 2, y: hy - GRIP * size, w: size, rot: turn + Math.PI / 2, cx: 0.5, cy: GRIP });
    arm(stage, GLOVES.hold, hx, hy, hand, wrist, false, sx, sy, b ? RED : BLUE);
    if (b) {
      const r = s * now.holder, lean = 0.22 * down;
      face(stage, memo('b', () => badge(stage, b, now.holder * 2, 0xf7dfa8)), sx - r * lean, sy + r * 0.1 * down, r, r, -lean);
    }
    glove(stage, GLOVES.hold, hx, hy, hand, wrist);

    const pop = ease.back(part(t, 0.2, 0.33)) * (1 - ease.in(part(t, 0.58, 0.7)));
    if (pop > 0.3) {
      const w = s * (b ? 0.56 : 0.6) * pop;
      stage.art('bonk/word', { x: s * 0.3 - w / 2, y: s * 0.15 - w * 0.45, w, rot: -0.1 + 0.06 * Math.sin(t * 30) });
    }
  },
};
