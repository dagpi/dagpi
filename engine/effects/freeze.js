import { clamp, ease, random } from '../core/pixels.js';

const TAU = Math.PI * 2, GRID = 6;
const FULL = 0.56, CRACK = 0.78; // the block is closed; the block bursts

// Cuts the scene into crystals. Every pixel knows its crystal, how near the seam is, and how thick
// the ice lies there; every crystal knows when it freezes.
const known = new Map(); // size -> crystals; they do not depend on the picture
function crystals(s) {
  if (known.has(s)) return known.get(s);
  const made = grow(s, random(23));
  if (known.size > 3) known.clear();
  known.set(s, made);
  return made;
}

function grow(s, rnd) {
  const n = GRID * GRID, sx = new Float32Array(n), sy = new Float32Array(n), born = new Float32Array(n), tone = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    sx[k] = (k % GRID + 0.12 + 0.76 * rnd() + ((k / GRID | 0) % 2 ? 0.25 : -0.25)) / GRID * s; sy[k] = ((k / GRID | 0) + 0.12 + 0.76 * rnd()) / GRID * s;
    const x = sx[k] / s - 0.5, y = sy[k] / s - 0.5, edge = 0.5 - Math.max(Math.abs(x), Math.abs(y)), corner = 0.71 - Math.hypot(x, y);
    born[k] = clamp((edge * 0.7 + corner * 0.62) * 1.05 + (rnd() - 0.5) * 0.16);
    tone[k] = rnd() * 2 - 1;
  }
  const cell = new Uint8Array(s * s), seam = new Float32Array(s * s), thick = new Float32Array(s * s), size = s / GRID;
  for (let y = 0, i = 0; y < s; y++) for (let x = 0; x < s; x++, i++) {
    let one = 1e9, two = 1e9, best = 0;
    const gx = x / size | 0, gy = y / size | 0;
    for (let v = Math.max(0, gy - 2); v <= Math.min(GRID - 1, gy + 2); v++) for (let u = Math.max(0, gx - 2); u <= Math.min(GRID - 1, gx + 2); u++) {
      const k = v * GRID + u, dx = x + 0.5 - sx[k], dy = y + 0.5 - sy[k], q = dx * dx + dy * dy;
      if (q < one) { two = one; one = q; best = k; } else if (q < two) two = q;
    }
    cell[i] = best; seam[i] = (Math.sqrt(two) - Math.sqrt(one)) / size;
    const ex = Math.abs(x / s - 0.5) * 2, ey = Math.abs(y / s - 0.5) * 2;
    thick[i] = clamp(Math.max(ex, ey) ** 5 * 0.66 + (ex * ex * ey * ey) * 0.36);
  }
  return { cell, seam, thick, born, tone, sx, sy };
}

export default {
  name: 'freeze', title: 'Freeze', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 2.2,
  params: [],
  art: ['freeze/cap'],
  draw({ stage, a, t, i, rnd, memo }) {
    const s = stage.w, d = stage.d, { cell, seam, thick, born, tone } = crystals(s);
    const front = ease.inOut(clamp(t / FULL)) * 0.35 + clamp(t / FULL) * 0.72, gone = clamp((t - CRACK) / (1 - CRACK)), closed = t >= FULL && t < CRACK;
    const blue = clamp(t / FULL) * (1 - gone) * 0.22;
    const paint = to => {
      const age = born.map(v => (gone > 0 ? (gone * 1.25 < 1 - v ? 9 : 0) : Math.max(0, (front - v) * 7)));
      const open = age.map(v => (closed ? 0 : v <= 0 ? 9 : (1 - Math.min(1, v)) * 0.8)), veil = age.map((v, c) => 0.1 + tone[c] * 0.09 + (gone > 0 || closed ? 0 : clamp(1.6 - v * 0.45) * 0.35));
      for (let k = 0, o = 0; k < cell.length; k++, o += 4) {
        const c = cell[k], q = seam[k], alpha = to[o + 3];
        if (alpha === 0 && q < open[c]) continue;
        let r = to[o], g = to[o + 1], b = to[o + 2];
        r += (120 - r) * blue; g += (175 - g) * blue; b += (215 - b) * blue;
        // A crystal starts as a needle point and fills its cell; at the end the middle lets go first.
        if (q >= open[c]) {
          // Clear ice in the middle, frost towards the rim, white seams, fresh crystals brighter.
          const frost = clamp(veil[c] + thick[k] + (q < 0.05 ? 0.5 : q < 0.09 ? 0.2 : 0)), under = alpha / 255, lift = tone[c] * 14;
          r = 158 + (r - 158) * under; g = 208 + (g - 208) * under; b = 232 + (b - 232) * under;
          r += (232 - r) * frost + lift; g += (246 - g) * frost + lift; b += (253 - b) * frost + lift * 0.6;
          to[o + 3] = 255;
        }
        to[o] = r; to[o + 1] = g; to[o + 2] = b;
      }
    };
    if (closed) {
      // Not a muscle moves: the frozen picture is made once, then only a gleam runs across.
      d.set(memo('block', () => { const all = stage.layer(s, s); all.image(a); paint(all.d); return all.d; }));
      const glint = ((t - FULL) / (CRACK - FULL) * 2.3 - 0.35) * s;
      for (let y = 0; y < s; y++) for (const [at, wide] of [[0, 0.1], [0.2, 0.035]]) {
        const mid = glint + at * s - y * 0.55, w = wide * s;
        for (let x = Math.max(0, Math.ceil(mid - w)), end = Math.min(s - 1, mid + w); x <= end; x++) {
          const o = (y * s + x) * 4, f = (1 - Math.abs(x - mid) / w) * 0.55;
          d[o] += (255 - d[o]) * f; d[o + 1] += (255 - d[o + 1]) * f; d[o + 2] += (255 - d[o + 2]) * f;
        }
      }
    } else {
      // Shivers until the ice reaches the face.
      const cold = t < 0.42 ? Math.sin(Math.PI * clamp((t - 0.02) / 0.4)) * 0.013 : t > CRACK ? 0.01 : 0, side = i % 2 ? 1 : -1;
      stage.image(a, cold > 0 ? { x: s * (side * cold - cold), y: -s * cold, w: s * (1 + 2 * cold), h: s * (1 + 2 * cold) } : {});
      paint(d);
    }

    if (gone === 0) {
      const grow = ease.back(clamp((t - 0.08) / 0.42));
      if (grow > 0) stage.art('freeze/cap', { x: 0, y: s * -0.06 * (1 - grow), w: s, h: s * (0.2 + 0.8 * grow) });
      if (t > FULL - 0.12) stage.round(s * 0.013, s * 0.013, s * 0.974, s * 0.974, s * 0.05, { stroke: 0x1e2328, width: s * 0.026 });
      // Cold breath rolls down over the lower edge.
      const thickAir = clamp((t - 0.3) / 0.3) * clamp((CRACK + 0.02 - t) / 0.1);
      for (let k = 0; k < 7; k++) {
        const f = (t * 1.6 + rnd.at(k)) % 1, x = rnd.at(k + 10) + 0.1 * (f - 0.5) * (k % 2 ? 1 : -1), swell = Math.sin(Math.PI * f);
        stage.ellipse(s * x, s * (0.9 + 0.1 * f), s * (0.1 + 0.07 * f), s * (0.035 + 0.03 * f), { fill: 0xffffff, alpha: 0.6 * swell * thickAir });
      }
    } else {
      for (let k = 0; k < 11; k++) {
        const g = k / 11 * TAU + rnd.at(k) * 0.5, far = 0.3 + (0.22 + 0.2 * rnd.at(k + 20)) * (0.35 + gone), size = 0.1 * (1.15 - gone * 0.7) * (0.6 + 0.7 * rnd.at(k + 40)), turn = rnd.at(k + 60) * TAU + gone * 3;
        const x = 0.5 + Math.cos(g) * far * 1.1, y = 0.5 + Math.sin(g) * far + 0.25 * gone * gone, p = [];
        for (const [m, f] of [[0, 1.3], [2.2, 0.9], [4, 1]]) p.push(s * (x + Math.cos(turn + m) * size * f), s * (y + Math.sin(turn + m) * size * f));
        stage.poly(p, { fill: k % 3 ? 0xbfe3f3 : 0xffffff, stroke: 0x1e2328, width: s * 0.016, alpha: Math.min(1, 2 - 2 * gone) });
      }
    }
  },
};
