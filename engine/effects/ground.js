import { clamp, ease, lerp } from '../core/pixels.js';

const TAU = Math.PI * 2, SOIL = 0.855, TALL = 0.63; // where the ground starts, height of the picture

// How far the picture is out of the soil, 0 to a little over 1.
function height(t) {
  if (t < 0.4) return 1;
  if (t < 0.56) { const k = (t - 0.4) / 0.16; return 1 + 0.07 * Math.sin(Math.PI * Math.min(1, k * 2.2)) - 1.07 * ease.in(k); }
  if (t < 0.64) return -0.07;
  if (t < 0.76) return lerp(-0.07, 0.4, ease.out((t - 0.64) / 0.12)); // a look around first
  return lerp(0.4, 1, ease.back((t - 0.76) / 0.2));
}

// The empty strip above the head of a cut-out, so the seedling stands on the hair and not on air.
function crown(a) {
  const x0 = Math.floor(a.w * 0.44), x1 = Math.ceil(a.w * 0.56), most = a.h * 0.6;
  for (let y = 0; y < most; y++) for (let x = x0; x < x1; x++) if (a.d[(y * a.w + x) * 4 + 3] > 127) return y / a.h;
  return 0;
}

export default {
  name: 'ground', title: 'Ground', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 2.4,
  params: [],
  art: ['ground/back', 'ground/front', 'ground/heap', 'ground/sprout'],
  draw({ stage, a, t, i, rnd, memo }) {
    const s = stage.w, h = height(t), quick = (height(Math.min(0.999, t + 0.02)) - height(Math.max(0, t - 0.02))) / 0.04;
    stage.art('ground/back');
    // Speed stretches it, and the sway dies down like a plant that has just been let go.
    const pull = clamp(quick * 0.012, -0.06, 0.08), since = t > 0.8 ? t - 0.8 : t + 0.2, up = clamp(h * 1.5 - 0.5);
    const sway = 0.15 * Math.sin(TAU * since * 3.33) * Math.exp(-since * 2.1) * up * clamp((0.56 - (t > 0.8 ? 0 : t)) * 8);
    const w = s * TALL * (1 - pull), tall = s * TALL * (1 + pull), out = clamp(h, 0, 1.2) * tall;
    const foot = s * SOIL, cos = Math.cos(sway), sin = Math.sin(sway);
    if (h > 0.02) {
      const share = Math.min(1, out / tall), shown = tall * share, lift = out - shown;
      stage.image(a, { x: s / 2 - w / 2, y: foot - shown - lift, w, h: shown, crop: [0, 0, a.w, a.h * share], rot: sway, cx: 0.5, cy: 1 });
    }
    // The seedling rides on the head and lags behind it.
    const top = Math.max(0, out - tall * memo('crown', () => crown(a))), size = s * 0.25, bend = sway * 1.9 + (t > 0.56 && t < 0.76 ? 0.14 * (i % 2 ? 1 : -1) : 0);
    if (h > -0.05) {
      const x = s / 2 + sin * top, y = foot - cos * top + s * 0.02;
      stage.art('ground/sprout', { x: x - size / 2, y: y - size * 0.977, w: size, h: size, rot: bend, cx: 0.5, cy: 0.977 });
    }

    // The heap trembles while something pushes from below.
    const push = t > 0.54 && t < 0.8 ? 1 : 0, shiver = push && h < 0.6 ? s * 0.012 * (i % 2 ? 1 : -1) : 0, fat = 1 + 0.35 * push * clamp(1.2 - Math.abs(t - 0.66) * 7);
    const flat = 512 / 470;
    stage.art('ground/heap', { x: shiver, y: s * 0.93 - s * fat * (1 / flat), w: s, h: s * fat });
    stage.art('ground/front', { y: s * 0.02 });

    for (const [start, n] of [[0.52, 6], [0.64, 8], [0.76, 9]]) {
      const k = (t - start) / 0.17;
      if (k <= 0 || k >= 1) continue;
      for (let j = 0; j < n; j++) {
        if (start > 0.7 && Math.abs(j - (n - 1) / 2) < 2) continue;
        const v = rnd.at(j + start * 1000), way = (j + 0.5) / n * 2 - 1, x = 0.5 + Math.sign(way) * 0.12 + way * (0.16 + 0.26 * k * (0.6 + v)), y = SOIL - 0.02 - (0.22 + 0.2 * v) * 4 * k * (1 - k) * (1 - 0.4 * Math.abs(way));
        stage.ellipse(s * x, s * y, s * (0.014 + 0.016 * v), s * (0.012 + 0.013 * v), { fill: 0x7a4b2b, stroke: 0x1e2328, width: s * 0.013 });
      }
    }
  },
};
