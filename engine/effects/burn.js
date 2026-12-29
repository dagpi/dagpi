import { blur, clamp, random, words } from '../core/pixels.js';
import { Stage } from '../core/stage.js';

const TAU = Math.PI * 2;
const INK = 0x5a1408, RED = 0xe2481c, ORANGE = 0xf5943a, PALE = 0xffe08a;

// Ragged edges, and fire that comes from below: the lower edge is reached first and the top last.
const known = new Map(); // size -> map; the same for every picture
function ragged(s) {
  let out = known.get(s);
  if (out) return out;
  const n = 14, rnd = random(5), grid = Float32Array.from({ length: (n + 2) ** 2 }, () => rnd());
  out = new Float32Array(s * s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    let v = 0;
    for (const [f, k] of [[7, 0.65], [14, 0.35]]) {
      const gx = x / s * f, gy = y / s * f, ix = gx | 0, iy = gy | 0, p = gx - ix, q = gy - iy, at = iy * (n + 2) + ix;
      v += k * ((grid[at] * (1 - p) + grid[at + 1] * p) * (1 - q) + (grid[at + n + 2] * (1 - p) + grid[at + n + 3] * p) * q);
    }
    out[y * s + x] = (v - 0.5) * 0.42 - 0.24 * (y / s) + 0.17;
  }
  if (known.size > 3) known.clear();
  known.set(s, out);
  return out;
}

// How deep every pixel lies inside the picture, measured from the picture's own outline.
function depthMap(a) {
  // The outline only has to be soft, so a quarter of the size is plenty.
  const s = a.w, small = Math.ceil(s / 4), m = Math.ceil(small * 0.25), pad = new Stage(small + m * 2, small + m * 2);
  pad.image(a, { x: m, y: m, w: small, h: small });
  const { w, d } = blur(pad, small * 0.1), out = ragged(s).slice(), step = small / s;
  for (let y = 0, k = 0; y < s; y++) {
    const fy = (y + 0.5) * step + m - 0.5, sy = fy | 0, q = fy - sy, row = sy * w * 4 + 3;
    for (let x = 0; x < s; x++, k++) {
      const fx = (x + 0.5) * step + m - 0.5, sx = fx | 0, p = fx - sx, i = row + sx * 4, j = i + w * 4;
      out[k] += ((d[i] * (1 - p) + d[i + 4] * p) * (1 - q) + (d[j] * (1 - p) + d[j + 4] * p) * q) / 127.5 - 1;
    }
  }
  return out;
}

// The picture lit by the fire below it.
function warmed(a) {
  const s = a.w, d = a.d.slice();
  for (let y = Math.floor(s * 0.28); y < s; y++) {
    const warm = clamp(y / s * 1.5 - 0.42) * 0.55;
    for (let o = y * s * 4, end = o + s * 4; o < end; o += 4) {
      d[o] += (255 - d[o]) * warm * 0.55; d[o + 1] += (150 - d[o + 1]) * warm * 0.4; d[o + 2] *= 1 - warm * 0.6;
    }
  }
  return d;
}

// One tongue of fire: a leaf with a tip that swings. `slim` shrinks it for the inner colours,
// `sides` says whether it stands on the ground or floats.
const STEPS = 7;
const outline = from => Float32Array.from({ length: STEPS + 1 }, (_, k) => Math.sin(Math.PI * (from + (1 - from) * k / STEPS)) ** 0.9 * (1 - k / STEPS * 0.1));
const ROOTED = outline(0.32), LOOSE = outline(0.06);
function tongue(x, base, w, h, lean, slim, sides) {
  const p = [], W = w * slim, H = h * (slim < 1 ? slim * 0.88 : 1), tip = lean * H;
  for (let k = 0; k <= STEPS; k++) { const f = k / STEPS; p.push(x - W * sides[k] + tip * f * f, base - H * f); }
  for (let k = STEPS - 1; k >= 0; k--) { const f = k / STEPS; p.push(x + W * sides[k] + tip * f * f, base - H * f); }
  return p;
}

export default {
  name: 'burn', title: 'Burn', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 1.2,
  params: [],
  draw({ stage, a, t, rnd, memo }) {
    const s = stage.w, d = stage.d, depth = memo('depth', () => depthMap(a));
    // The fire takes a slow breath in and a quick one out; everything follows it.
    const surge = t < 0.68 ? (1 - Math.cos(Math.PI * t / 0.68)) / 2 : (1 + Math.cos(Math.PI * (t - 0.68) / 0.32)) / 2;
    const eaten = 0.02 + 0.15 * surge, char = 0.4 + 0.12 * surge;
    const from = memo('warm', () => words(warmed(a))), to = stage.px;
    // The last rows are always behind the fire.
    for (let k = 0, o = 0, end = Math.ceil(s * 0.97) * s; k < end; k++, o += 4) {
      const e = depth[k] - eaten, v = from[k];
      if (e <= 0) continue;
      if (e >= char) { to[k] = v; continue; }
      const alpha = v >>> 24;
      if (alpha === 0) continue;
      if (e < 0.05) {
        // Glowing rim, black crust, then brown paper.
        const h = e / 0.05;
        d[o] = 255; d[o + 1] = 214 - 130 * h; d[o + 2] = 90 - 70 * h;
      } else {
        const h = (e - 0.05) / (char - 0.05), keep = h * h;
        d[o] = 32 + ((v & 255) * (0.75 + 0.25 * h) - 32) * keep; d[o + 1] = 20 + ((v >>> 8 & 255) * (0.5 + 0.5 * h) - 20) * keep; d[o + 2] = 15 + ((v >>> 16 & 255) * (0.35 + 0.65 * h) - 15) * keep;
      }
      d[o + 3] = alpha;
    }

    const fire = [];
    for (let k = 0; k < 9; k++) {
      const x = (k + 0.5) / 9 + (rnd.at(k) - 0.5) * 0.05, out = Math.abs(x - 0.5) * 2;
      const beat = 0.5 + 0.5 * Math.sin(TAU * ((k % 3 === 0 ? 3 : 2) * t + rnd.at(k + 30)));
      // Low in the middle and tall at the sides: the face stays free.
      const h = (0.13 + 0.25 * out ** 1.6) * (0.75 + 0.5 * surge) * (0.62 + 0.62 * beat) + 0.05;
      fire.push([x, 1.03, 0.078 + 0.012 * beat, h + 0.03, (0.5 - x) * 0.25 + 0.3 * Math.sin(TAU * (2 * t + rnd.at(k + 60))), ROOTED]);
    }
    // Scraps that tear off and shrink on their way up along the sides.
    for (let k = 0; k < 5; k++) {
      const f = (t * (k % 2 ? 1 : 2) + rnd.at(k + 90)) % 1, x = k % 2 ? 0.95 - 0.1 * rnd.at(k + 95) : 0.05 + 0.1 * rnd.at(k + 95);
      const size = Math.sin(Math.PI * Math.min(1, f * 1.1 + 0.12)) * 0.04;
      if (size > 0.008) fire.push([x + 0.03 * Math.sin(TAU * f + k), 0.86 - 0.62 * f, size, size * 3.2, 0.35 * Math.sin(TAU * (t + k / 6)), LOOSE]);
    }
    const shape = (f, slim) => tongue(f[0] * s, f[1] * s, f[2] * s, f[3] * s, f[4], slim, f[5]);
    // The dark line is a slightly bigger flame underneath, much cheaper than a stroke.
    for (const f of fire) stage.poly(tongue(f[0] * s, (f[1] + 0.012) * s, (f[2] + 0.014) * s, (f[3] + 0.05) * s, f[4], 1, f[5]), { fill: INK });
    for (const f of fire) stage.poly(shape(f, 1), { fill: RED });
    for (const f of fire) if (f[2] > 0.05) stage.poly(shape(f, 0.72), { fill: ORANGE });
    for (const f of fire) stage.poly(shape(f, 0.42), { fill: PALE });

    for (let k = 0; k < 10; k++) {
      const f = (t * (k % 3 ? 1 : 2) + rnd.at(k + 120)) % 1, x = rnd.at(k + 140) + 0.05 * Math.sin(TAU * f + k), r = 0.013 * (1 - f) + 0.004;
      stage.ellipse(x * s, (0.92 - 0.95 * f) * s, r * s, undefined, { fill: f < 0.5 ? PALE : ORANGE });
    }
  },
};
