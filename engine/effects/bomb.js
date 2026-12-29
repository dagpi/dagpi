import { clamp, ease, lerp, random } from '../core/pixels.js';

const TAU = Math.PI * 2;
const BANG = 0.47, CLEAR = 0.7, SHAKE = 0.88; // the flash, the smoke has thinned, the soot comes off
const FUSE = [372, 152, 392, 96, 446, 74, 470, 120, 474, 176]; // on the drawing's own canvas

// How black every pixel gets: patchy, thickest around the edge, so the face stays readable.
function sootMap(s, rnd) {
  const cells = 9, grid = Float32Array.from({ length: (cells + 2) ** 2 }, () => rnd()), out = new Float32Array(s * s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    let v = 0;
    for (const [f, k] of [[4, 0.6], [9, 0.4]]) {
      const gx = x / s * f, gy = y / s * f, ix = gx | 0, iy = gy | 0, a = gx - ix, b = gy - iy, u = a * a * (3 - 2 * a), w = b * b * (3 - 2 * b);
      const at = iy * (cells + 2) + ix;
      v += k * ((grid[at] * (1 - u) + grid[at + 1] * u) * (1 - w) + (grid[at + cells + 2] * (1 - u) + grid[at + cells + 3] * u) * w);
    }
    const dx = x / s - 0.5, dy = y / s - 0.5;
    out[y * s + x] = clamp(0.7 + (v - 0.5) * 1.15 + (dx * dx + dy * dy) * 0.8, 0.3, 0.94);
  }
  return out;
}

function fuse(stage, box, left) {
  const u = box.w / 512, pts = [];
  // Smooth the corner points into a curl, then keep only what has not burnt yet.
  for (let k = 0; k <= 16; k++) {
    const f = k / 16 * left * 3.999, i = Math.min(3, f | 0), g = f - i, p = j => [FUSE[Math.min(4, Math.max(0, j)) * 2], FUSE[Math.min(4, Math.max(0, j)) * 2 + 1]];
    const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    for (const j of [0, 1]) pts.push(0.5 * (2 * b[j] + (c[j] - a[j]) * g + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * g * g + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * g ** 3) * u);
  }
  for (let k = 0; k < pts.length; k += 2) { pts[k] += box.x; pts[k + 1] += box.y; }
  stage.line(pts, { stroke: 0x1e2328, width: 50 * u }).line(pts, { stroke: 0xf3ddb8, width: 22 * u });
  return [pts.at(-2), pts.at(-1)];
}

export default {
  name: 'bomb', title: 'Bomb', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 2,
  params: [],
  art: ['bomb/bomb', 'shared/impact', 'shared/puff'],
  draw({ stage, a, t, i, rnd, memo }) {
    const s = stage.w, side = i % 2 ? 1 : -1;
    const wait = clamp(t / BANG), before = t < BANG;
    // Nerves before, a cough after, and a good shake at the end.
    const nerves = before ? wait ** 2 * 0.014 : t > SHAKE ? 0.035 * (1 - (t - SHAKE) / (1 - SHAKE)) : t > CLEAR ? 0.006 : 0.03;
    const grow = nerves * 2.4 + 0.001;
    stage.image(a, { x: s * (side * nerves - grow / 2), y: s * -grow / 2, w: s * (1 + grow), h: s * (1 + grow), rot: t > SHAKE ? side * 0.05 : 0 });

    if (!before) {
      const soot = memo('soot', () => sootMap(s, random(11))), d = stage.d, much = 1 - ease.out(clamp((t - SHAKE) / (1 - SHAKE)));
      for (let k = 0, o = 0; o < d.length; k++, o += 4) {
        const m = soot[k] * much, keep = 1 - m, dust = 42 * m;
        d[o] = d[o] * keep + dust; d[o + 1] = d[o + 1] * keep + dust; d[o + 2] = d[o + 2] * keep + dust * 1.06;
      }
    }

    const puff = (x, y, r, tint, k = 0) => stage.art('shared/puff', { x: (x - r) * s, y: (y - r) * s, w: r * 2 * s, h: r * 2 * s, tint, flip: k % 2 === 1 });
    if (before || t > 0.86) {
      // Drops in at the end of the loop, so it is already waiting when the next one starts.
      const land = before ? 1 : ease.out((t - 0.86) / 0.13), beat = before ? Math.max(0, Math.sin(TAU * 6 * wait ** 1.6)) * wait * 0.09 : 0;
      const w = s * 0.46 * (1 + beat), box = { x: s * 0.765 - w / 2, y: s * (0.785 + 0.6 * (1 - land)) - w / 2, w };
      const left = 1 - 0.93 * wait;
      const draw = fuse(stage, box, before ? left : 1);
      stage.art('bomb/bomb', { x: box.x, y: box.y, w, h: w });
      if (before) {
        const r = s * (0.075 + 0.02 * side + 0.035 * wait);
        stage.art('shared/impact', { x: draw[0] - r, y: draw[1] - r, w: r * 2, h: r * 2, rot: i * 1.9 });
      }
    } else if (t < CLEAR) {
      const k = (t - BANG) / (CLEAR - BANG);
      if (k < 0.24) {
        // The flash: one bright frame and the star.
        stage.rect(0, 0, s, s, { fill: 0xfff3cf, alpha: 0.8 });
        const r = s * (0.62 + k);
        stage.art('shared/impact', { x: s * 0.56 - r, y: s * 0.56 - r, w: r * 2, h: r * 2, rot: 0.2 });
      } else {
        // The cloud swells over everything, then drifts apart from the middle outwards.
        const q = clamp((k - 0.24) / 0.76), away = ease.inOut(clamp((q - 0.1) / 0.9));
        const ring = (n, far, r, tint, turn) => {
          for (let j = 0; j < n; j++) {
            const g = turn + j / n * TAU, f = far + away * 0.44, big = r * (1 - 0.5 * away) * (0.88 + 0.24 * rnd.at(j + n * 10));
            puff(0.5 + Math.cos(g) * f, 0.5 + Math.sin(g) * f, big, tint, j);
          }
        };
        ring(8, 0.43, 0.27, [85, 96, 106, 0.62], 0.3);
        ring(6, 0.24, 0.27, [245, 185, 58, 0.55], 0.1);
        if (away < 0.45) puff(0.5, 0.5, lerp(0.34, 0.2, away), null);
      }
    }
    if (t >= CLEAR && t < SHAKE) {
      // A last little cloud leaves from the top of the head.
      const k = (t - CLEAR) / (SHAKE - CLEAR);
      puff(0.5 + 0.1 * Math.sin(k * 4), 0.15 - 0.13 * k, 0.12 + 0.05 * k, [154, 165, 173, 0.45]);
      puff(0.62 + 0.04 * k, 0.2 - 0.2 * k, 0.07 + 0.03 * k, [85, 96, 106, 0.5], 1);
    } else if (t >= SHAKE) {
      const k = (t - SHAKE) / (1 - SHAKE);
      for (let j = 0; j < 9; j++) {
        const g = rnd.at(j) * TAU, f = 0.3 + 0.3 * k + 0.1 * rnd.at(j + 20);
        stage.ellipse(s * (0.5 + Math.cos(g) * f), s * (0.5 + Math.sin(g) * f * 0.9 + 0.18 * k * k), s * (0.03 - 0.018 * k), undefined, { fill: 0x343c44 });
      }
    }
  },
};
