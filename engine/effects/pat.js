import { lerp } from '../core/pixels.js';
import { arm, badge, BLUE, face, glove, GLOVES, part } from './lib/people.js';

const R = 0.3, SMALL = 0.185;
const STROKE = 0.62; // share of the loop the hand rests on the head
const soft = u => u * u * (3 - 2 * u);

export default {
  name: 'pat', title: 'Pat', group: 'people',
  people: 2, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 11, web: 20 }, seconds: 1.5,
  params: [],
  art: ['pat/glove'],
  draw({ stage, a, b, t, memo }) {
    const s = stage.w, r = s * R;
    // Down on the head, a slow stroke across it, then up and back in a small arc.
    const on = t < STROKE, u = soft(on ? t / STROKE : part(t, STROKE, 1)), press = on ? Math.sin(Math.PI * t / STROKE) ** 0.8 : 0;
    const slide = on ? u : 1 - u, up = on ? 0 : Math.sin(Math.PI * u);
    const ry = r * (1 - 0.075 * press), rx = r * (1 + 0.04 * press), tilt = lerp(-0.07, 0.1, slide) * (0.4 + 0.6 * press);
    const x = s * (0.35 + 0.012 * press), top = s * 0.985 - ry * 2;
    face(stage, memo('b', () => badge(stage, b, R * 2, 0xf7dfa8)), x, top + ry, rx, ry, tilt);

    const hand = s * 0.66, hx = s * lerp(0.25, 0.39, slide), hy = top - s * (0.085 + 0.11 * up - 0.02 * press) + (hx - x) ** 2 / (2 * r);
    const rot = lerp(0.02, 0.24, slide) - 0.12 * up;
    const px = s * (0.8 - 0.012 * press), py = s * (0.53 + 0.012 * press - 0.012 * up), z = s * SMALL;
    arm(stage, GLOVES.pat, hx, hy, hand, rot, false, px, py, BLUE, { reach: 0.42, width: 0.15 });
    face(stage, memo('a', () => badge(stage, a, SMALL * 2)), px, py, z, z, -0.1 - 0.06 * press);
    glove(stage, GLOVES.pat, hx, hy, hand, rot);
  },
};
