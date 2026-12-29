import { clamp, picture, resize } from '../core/pixels.js';
import { settle } from '../core/stage.js';

const TAU = Math.PI * 2, POOL = 0.83, SLANT = -0.16;

// Drops on the glass: across, down, size. The three that run come last.
const BEADS = [[0.09, 0.2, 0.034], [0.27, 0.09, 0.024], [0.9, 0.12, 0.038], [0.74, 0.06, 0.021], [0.06, 0.55, 0.026], [0.94, 0.5, 0.029], [0.14, 0.72, 0.035], [0.84, 0.72, 0.024]];
const RUNS = [[0.17, 0.042, 0, 0.09], [0.86, 0.046, 0.45, -0.07], [0.68, 0.032, 0.72, 0.04]];

// Stick and slip: hangs, gives way, hangs again.
const slide = f => f - 0.105 * Math.sin(TAU * 1.5 * f * 1.3333) + 0.03 * Math.sin(TAU * 4 * f);

export default {
  name: 'rain', title: 'Rain', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 1.4,
  params: [],
  draw({ stage, a, t, rnd, memo }) {
    const s = stage.w, line = Math.round(s * POOL);
    // A grey day: less colour, less light. Cut-outs stand in front of the clouds.
    const wet = memo('wet', () => {
      const pic = stage.layer(s, s), d = pic.d;
      for (let y = 0; y < s; y++) { const k = y / s; pic.rect(0, y, s, 1, { fill: [84 + 40 * k, 100 + 42 * k, 114 + 42 * k] }); }
      pic.image(a);
      for (let i = 0; i < d.length; i += 4) {
        const g = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
        d[i] = (d[i] * 0.74 + g * 0.26) * 0.74 + 6; d[i + 1] = (d[i + 1] * 0.74 + g * 0.26) * 0.77 + 12; d[i + 2] = (d[i + 2] * 0.74 + g * 0.26) * 0.84 + 22;
      }
      return pic;
    });
    const lens = memo('lens', () => settle(resize(picture(s, line, wet.d.slice(0, s * line * 4)), 40, 34)));
    stage.d.set(wet.d);

    // The puddle mirrors the picture, broken by a wave that runs through it.
    const src = wet.d, out = stage.d;
    for (let y = line; y < s; y++) {
      const deep = (y - line) / (s - line), from = Math.max(0, Math.round(line - 1 - (y - line) * 1.9)) * s;
      const bend = Math.sin(TAU * (deep * 2.2 - t * 2)) * s * (0.008 + 0.018 * deep), dim = 0.62 - 0.1 * deep, glow = 0.5 + 0.5 * Math.sin(TAU * (deep * 3 - t * 2) + 1);
      for (let x = 0, o = y * s * 4; x < s; x++, o += 4) {
        const m = (from + clamp(Math.round(x + bend), 0, s - 1)) * 4;
        out[o] = src[m] * dim + 24 + 14 * glow; out[o + 1] = src[m + 1] * dim + 46 + 18 * glow; out[o + 2] = src[m + 2] * dim + 66 + 20 * glow;
      }
    }
    stage.rect(0, line - s * 0.006, s, s * 0.012, { fill: 0xd6eaf4, alpha: 0.7 });

    // Rings where drops land. Each one is born, widens and thins out within the loop.
    for (let k = 0; k < 7; k++) {
      const f = (t * 2 + rnd.at(k)) % 1, x = (k + 0.2 + 0.6 * rnd.at(k + 10)) / 7, y = POOL + 0.045 + 0.1 * rnd.at(k + 20), r = 0.015 + 0.07 * f;
      stage.ellipse(s * x, s * y, s * r, s * r * 0.3, { stroke: 0xeaf5fa, width: s * 0.01 * (1.2 - f), alpha: 0.95 * (1 - f) });
      if (f < 0.35) for (const side of [-1, 1]) stage.ellipse(s * (x + side * (0.012 + f * 0.09)), s * (y - 0.13 * f * (1 - f * 1.6) * 2.4), s * 0.007, undefined, { fill: 0xeaf5fa });
    }

    // Far rain is thin and slow, near rain long and quick. All of it falls whole rounds per loop.
    for (let k = 0; k < 36; k++) {
      const near = k % 3 === 0, turns = near ? 4 : 3, f = (t * turns + rnd.at(k + 40)) % 1, long = near ? 0.17 : 0.1;
      const y = -long + f * (near ? 1.15 : POOL + 0.16), x = (rnd.at(k + 90) * 1.3 - 0.05) + SLANT * y;
      const end = Math.min(y + long, near ? 1.2 : POOL + 0.03);
      if (end <= y) continue;
      stage.line([s * x, s * y, s * (x + SLANT * (end - y)), s * end], { stroke: near ? 0xe6f3fa : 0xb9d3e0, width: s * (near ? 0.0125 : 0.0085), alpha: near ? 0.8 : 0.6 });
    }

    // Drops on the window: a tiny upside-down picture, dark below, a light on top.
    const bead = (x, y, r, tall) => {
      const w = r * s * 2, h = w * tall;
      stage.ellipse(s * x, s * y + h * 0.05, w * 0.57, h * 0.57, { fill: 0x24323c, alpha: 0.55 });
      stage.image(lens, { x: s * x - w / 2, y: s * y - h / 2, w, h, flip: 'hv', mask: 'circle', tint: [230, 243, 250, 0.3] });
      stage.ellipse(s * x - w * 0.17, s * y - h * 0.24, Math.max(0.7, w * 0.13), undefined, { fill: 0xffffff });
    };
    for (const [x, y, r] of BEADS) bead(x, y, r, 1.12);
    for (const [x, r, start, drift] of RUNS) {
      const f = (t + start) % 1, y = slide(f) * 1.4 - 0.14, path = [];
      for (let k = 0; k <= 6; k++) { const v = y - 0.36 * k / 6; path.push(s * (x + drift * 0.25 * Math.sin(v * 7)), s * v); }
      stage.line(path, { stroke: 0xe6f3fa, width: s * r * 1.05, alpha: 0.2 }).line(path.slice(0, 8), { stroke: 0xe6f3fa, width: s * r * 0.7, alpha: 0.25 });
      bead(x + drift * 0.25 * Math.sin(y * 7), y, r, 1.35);
    }
  },
};
