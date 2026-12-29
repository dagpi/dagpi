import { clamp } from '../core/pixels.js';

// How broken the signal is: a hiccup, the big failure, an aftershock, and calm in between.
const DAMAGE = [[0.2, 0.09, 0.55], [0.5, 0.15, 1], [0.83, 0.07, 0.7]];
function damage(t) {
  let most = 0;
  for (const [at, reach, peak] of DAMAGE) most = Math.max(most, peak * clamp(1.6 * (1 - Math.abs(t - at) / reach)));
  return most;
}

export default {
  name: 'glitch', title: 'Glitch', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 1.4,
  params: [],
  draw({ stage, a, t, i, rnd }) {
    const s = stage.w, src = a.d, out = stage.d, bad = damage(t);
    if (bad < 0.05) {
      // Behaving, except for one faint line that keeps rolling down the screen.
      stage.image(a);
      const y = Math.round((t * 2 % 1) * s), end = Math.min(s, y + Math.max(1, Math.round(s / 80)));
      for (let o = y * s * 4; o < end * s * 4; o++) if ((o & 3) < 3) out[o] = out[o] * 0.72 + 58;
      return;
    }
    let salt = i * 97;
    const chance = () => rnd.at(salt++);
    // Every row gets its own sideways jump. Torn strips overwrite a gentle wave.
    const jump = new Int32Array(s), split = new Int32Array(s), shine = new Float32Array(s).fill(1);
    const apart = Math.max(1, Math.round(s * 0.045 * bad)), side = chance() < 0.5 ? -1 : 1;
    for (let y = 0; y < s; y++) {
      jump[y] = Math.round(Math.sin(y / s * 9 + i * 2.1) * s * 0.012 * bad);
      split[y] = apart * side;
    }
    const strips = Math.round(3 + 6 * bad);
    for (let k = 0; k < strips; k++) {
      const h = Math.max(2, Math.round(s * (0.02 + 0.1 * chance() ** 2))), y0 = Math.floor(chance() * (s - h));
      const far = Math.round((chance() - 0.5) * s * 0.55 * bad), wide = Math.round(side * apart * (1 + chance() * 1.5));
      const light = chance() < 0.25 ? 1.35 : 1;
      for (let y = y0; y < y0 + h; y++) { jump[y] = far; split[y] = wide; shine[y] = light; }
    }
    // The picture slips upward for a moment, like a television losing its hold.
    const roll = bad > 0.9 ? Math.round(s * (0.12 + 0.1 * chance())) : 0, line = Math.max(2, Math.round(s / 64));
    for (let y = 0; y < s; y++) {
      const row = (y + roll) % s * s, dx = jump[y], c = split[y], dark = (y / line | 0) % 2 ? 1 - 0.22 * bad : 1, f = shine[y] * dark;
      for (let x = 0, o = y * s * 4; x < s; x++, o += 4) {
        // Reading wraps around, so a torn strip never leaves a hole.
        const m = (row + (x - dx + s * 2) % s) * 4, r = (row + (x - dx - c + s * 2) % s) * 4, b = (row + (x - dx + c + s * 2) % s) * 4;
        const ar = src[r + 3], ag = src[m + 3], ab = src[b + 3], most = ar > ag ? (ar > ab ? ar : ab) : ag > ab ? ag : ab;
        if (most === 0) continue;
        const k = f / most;
        out[o] = src[r] * ar * k; out[o + 1] = src[m + 1] * ag * k; out[o + 2] = src[b + 2] * ab * k; out[o + 3] = most;
      }
    }
    // Dead blocks of pure colour.
    const colours = [0x5fbfb0, 0xc22f1f, 0xffffff, 0x1e2328];
    for (let k = 0; k < Math.round(5 * bad); k++) {
      const w = s * (0.06 + 0.22 * chance()), h = Math.max(1, Math.round(s * (0.012 + 0.03 * chance())));
      stage.rect(Math.round(chance() * (s - w)), Math.round(chance() * (s - h)), Math.round(w), h, { fill: colours[Math.floor(chance() * 4)] });
    }
  },
};
