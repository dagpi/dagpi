import { cover } from '../core/pixels.js';

const unit = (x, y, z) => { const k = 1 / Math.sqrt(x * x + y * y + z * z); return [x * k, y * k, z * k]; };

// The bundles of thread around the ball, topmost first: the axis they are wound about, then the middle
// and half the width of the band along it. They leave the middle of the ball free, that is where faces
// are. The last one covers everything.
const BUNDLES = [
  [unit(0.72, 0.6, 0.35), 0.62, 0.16], [unit(-0.66, 0.68, 0.32), 0.5, 0.18], [unit(-0.7, 0.62, -0.36), -0.62, 0.17],
  [unit(0.62, 0.72, 0.3), -0.42, 0.2], [unit(0.98, 0.05, 0.2), 0.6, 0.22], [unit(-0.96, 0.18, 0.22), 0.62, 0.2], [unit(0.34, 0.9, 0.28), 0, 2],
];
// Two directions across each axis, to tell how far around the ball a spot is.
const ROUND = BUNDLES.map(([a]) => { const b = unit(-a[1], a[0], 0); return [...b, a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; });
const LAMP = unit(-0.45, -0.62, 0.72);
const RADIUS = 0.44, MIDDLE = 0.53, THREADS = 40; // the ball, and how many threads would fit across the picture

// Where every pixel of the ball takes its colour from, how much light it gets and how solid it is.
// The same for every picture.
function wind(s) {
  const from = new Int32Array(s * s), light = new Uint16Array(s * s), solid = new Uint8Array(s * s);
  const radius = s * RADIUS, pitch = s / THREADS, step = pitch / radius, reach = radius + 2;
  let seed = 7;
  for (let y = 0, i = 0; y < s; y++) for (let x = 0; x < s; x++, i++) {
    const u = x + 0.5 - s / 2, v = y + 0.5 - s * MIDDLE, far = Math.sqrt(u * u + v * v);
    if (far > reach) continue;
    const k = 1 / Math.max(radius, far * 1.0001), px = u * k, py = v * k, pz = Math.sqrt(1 - px * px - py * py);
    // Down through the bundles until one is met; those passed closely throw a shadow.
    let shadow = 1, n = 0, at = 0;
    for (; ; n++) {
      const [a, middle, half] = BUNDLES[n];
      at = a[0] * px + a[1] * py + a[2] * pz - middle;
      const off = Math.abs(at) - half;
      if (off < 0) break;
      if (off < 0.09) shadow = Math.min(shadow, 0.58 + off * 4.67);
    }
    const a = BUNDLES[n][0], half = BUNDLES[n][2], r = ROUND[n], row = Math.floor(at / step), t = (at / step - row) * 2 - 1; // -1 to 1 across the thread
    const high = Math.sqrt(1 - t * t * 0.96), nx = px * high + a[0] * t * 0.8, ny = py * high + a[1] * t * 0.8, nz = pz * high + a[2] * t * 0.8;
    const lit = Math.max(0, (nx * LAMP[0] + ny * LAMP[1] + nz * LAMP[2]) / Math.sqrt(nx * nx + ny * ny + nz * nz));
    // The strands a thread is twisted from.
    const turn = Math.atan2(r[0] * px + r[1] * py + r[2] * pz, r[3] * px + r[4] * py + r[5] * pz) / step * 1.15 + t * 0.62 + row * 0.37;
    const p = (turn - Math.floor(turn)) * 2 - 1, twist = 0.84 + 0.32 * Math.sqrt(1 - p * p);
    const slope = half < 1 ? 1 - 0.3 * (at / half) ** 8 : 1;
    seed = Math.imul(seed, 1103515245) + 12345 | 0;
    const wool = 0.97 + (seed >>> 16 & 255) * 0.00024;
    light[i] = Math.min(440, (0.52 + 0.98 * lit) * (0.62 + 0.38 * high) * twist * slope * shadow * wool * 256);
    // A thread has one colour across its width, the one along its middle.
    const shift = -t * pitch * 0.42, sx = Math.round(x + a[0] * shift), sy = Math.round(y + a[1] * shift);
    from[i] = (sy < 0 ? 0 : sy >= s ? s - 1 : sy) * s + (sx < 0 ? 0 : sx >= s ? s - 1 : sx);
    solid[i] = Math.max(0, Math.min(255, (radius - far + 0.5 - (1 - high) * 1.4) * 255));
  }
  return { s, from, light, solid };
}
let ball = { s: 0 };

export default {
  name: 'stringify', title: 'Yarn ball', group: 'filter',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const s = stage.w, d = cover(a, s, s).d, o = stage.d;
    if (ball.s !== s) ball = wind(s);
    const { from, light, solid } = ball;
    for (const [x0, y0, x1, y1] of [[0.2, 0.04, 0.55, 0.75], [0.93, 0.13, 0.4, 0.7]]) { // knitting needles
      const way = [x0 * s, y0 * s, x1 * s, y1 * s];
      stage.line(way, { stroke: 0x8a5a33, width: s * 0.03 }).line(way, { stroke: 0xd9a066, width: s * 0.018 });
      stage.ellipse(x0 * s, y0 * s, s * 0.032, s * 0.032, { fill: 0xe4574c, stroke: 0x8f2f2a, width: s * 0.008 });
    }
    for (let i = 0, j = 0; i < from.length; i++, j += 4) {
      const e = solid[i];
      if (e === 0) continue;
      const k = from[i] * 4, f = d[k + 3] * light[i], plain = 238 * (255 - d[k + 3]) * light[i]; // see-through parts are plain wool
      const r = (d[k] * f + plain) / 65280, g = (d[k + 1] * f + plain) / 65280, b = (d[k + 2] * f + plain * 0.92) / 65280;
      if (e === 255) { o[j] = r; o[j + 1] = g; o[j + 2] = b; o[j + 3] = 255; continue; }
      const back = o[j + 3] * (255 - e) / 255, sum = e + back, m = e / sum;
      o[j] += ((r > 255 ? 255 : r) - o[j]) * m; o[j + 1] += ((g > 255 ? 255 : g) - o[j + 1]) * m; o[j + 2] += ((b > 255 ? 255 : b) - o[j + 2]) * m; o[j + 3] = sum;
    }
  },
};
