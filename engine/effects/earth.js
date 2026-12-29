import { clamp, random } from '../core/pixels.js';
import { Stage } from '../core/stage.js';

const TAU = Math.PI * 2, TILT = -0.3, RADIUS = 0.405;
const LIGHT = [-0.5, -0.46, 0.73]; // from the upper left, towards the viewer

// Half the globe is one picture. Its right side melts into the next copy, and cut-outs sit in an ocean.
function map(a) {
  const s = a.w, soft = Math.round(s * 0.1), wide = s - soft, base = new Stage(s, s), out = new Float32Array(wide * s * 3);
  base.clear(0x2a86b8).image(a);
  for (let y = 0, q = 0; y < s; y++) for (let x = 0; x < wide; x++, q += 3) {
    const i = (y * s + x) * 4, j = i + wide * 4, k = x < soft ? (x + 0.5) / soft : 1;
    for (let c = 0; c < 3; c++) out[q + c] = base.d[i + c] * k + (k < 1 ? base.d[j + c] * (1 - k) : 0);
  }
  return { w: wide, h: s, d: out };
}

// Long wisps that leave the middle of the picture free. Repeats around the globe.
function clouds(rnd) {
  const w = 128, h = 64, out = new Float32Array(w * h), grid = new Float32Array(16 * 16);
  for (let i = 0; i < 256; i++) grid[i] = rnd();
  const noise = (x, y, m) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const at = (i, j) => grid[(j & 15) * 16 + i % m];
    return (at(ix, iy) * (1 - u) + at(ix + 1, iy) * u) * (1 - v) + (at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u) * v;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = noise(x / w * 6, y / h * 9, 6) * 0.62 + noise(x / w * 14, y / h * 17 + 5, 14) * 0.38;
    const away = clamp((Math.abs(y / h - 0.5) - 0.13) / 0.16);
    out[y * w + x] = clamp((v - 0.52) * 7) * away * 0.92;
  }
  return out;
}

// For every pixel of the disc: where it reads the maps and how it is lit. The same for every picture.
const known = new Map();
function globe(s) {
  let made = known.get(s);
  if (made) return made;
  const r = s * RADIUS, c = s / 2, reach = r * 1.12, list = [];
  const ct = Math.cos(TILT), st = Math.sin(TILT);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const px = (x + 0.5 - c) / r, py = (y + 0.5 - c) / r, q = Math.sqrt(px * px + py * py), edge = clamp((1 - q) * r + 0.5);
    if (q * r > reach) continue;
    const k = q > 0.999 ? 0.999 / q : 1, X = px * k, Y = py * k, Z = Math.sqrt(Math.max(0, 1 - X * X - Y * Y));
    const gx = X * ct + Y * st, gy = Y * ct - X * st;
    const lon = Math.atan2(gx, Z) / Math.PI, lat = Math.asin(clamp(gy, -1, 1)) / Math.PI;
    const sun = X * LIGHT[0] + Y * LIGHT[1] + Z * LIGHT[2];
    const lit = 0.2 + 0.92 * clamp(sun * 1.25 + 0.22), rim = (1 - Z) ** 3 * 0.75 * clamp(sun + 0.6), halo = clamp(1 - (q - 1) / 0.12) ** 2 * clamp(sun * 0.8 + 0.5) * 0.7;
    // Light and air together: colour * gain + a little blue.
    list.push(y * s + x, edge, lon + 0.5, lat + 0.5, lit * (1 - rim), rim, halo);
  }
  if (known.size > 3) known.clear();
  known.set(s, made = Float32Array.from(list));
  return made;
}

let weather = null;

export default {
  name: 'earth', title: 'Earth', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 2.2,
  params: [],
  draw({ stage, a, t, rnd, memo }) {
    const s = stage.w, d = stage.d;
    stage.clear(0x10161d);
    for (let k = 0; k < 40; k++) {
      const x = rnd() * s, y = rnd() * s, big = rnd(), beat = rnd();
      const glow = 0.65 + 0.35 * Math.sin(TAU * (t + beat));
      if (Math.hypot(x - s / 2, y - s / 2) < s * RADIUS) continue;
      stage.ellipse(x, y, s * (0.0055 + 0.0085 * big ** 3), undefined, { fill: big > 0.8 ? 0xf5dfae : 0xdfeaf0, alpha: glow * (0.6 + 0.4 * big) });
    }
    // The moon hangs behind the planet and nods along.
    const mx = s * (0.875 + 0.008 * Math.sin(TAU * t)), my = s * (0.135 + 0.016 * Math.cos(TAU * t)), mr = s * 0.078;
    stage.ellipse(mx, my, mr, mr, { fill: 0x6e7983 }).ellipse(mx - mr * 0.16, my - mr * 0.14, mr * 0.8, mr * 0.8, { fill: 0xc9d2d8 });
    stage.ellipse(mx - mr * 0.4, my - mr * 0.3, mr * 0.2, mr * 0.2, { fill: 0x9aa5ad }).ellipse(mx + mr * 0.12, my + mr * 0.2, mr * 0.26, mr * 0.24, { fill: 0x9aa5ad });

    const { w, h, d: tex } = memo('map', () => map(a)), sky = weather ||= clouds(random(7)), px = globe(s);
    // The face lingers at the front and the seam hurries past.
    const go = (2 - t + 0.075 * Math.sin(TAU * t)) % 1, drift = 3 - t, low = h - 1.001;
    for (let q = 0; q < px.length; q += 7) {
      const o = px[q] * 4, edge = px[q + 1];
      let r = 0, g = 0, b = 0;
      if (edge > 0) {
        const u = px[q + 2], v = px[q + 3];
        let fx = (u + go) * w - 0.5;
        if (fx < 0) fx += w;
        while (fx >= w) fx -= w; // cheaper than a remainder in this loop
        let fy = v * h - 0.5;
        fy = fy < 0 ? 0 : fy > low ? low : fy;
        const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, x0 = ix, x1 = x0 + 1 === w ? 0 : x0 + 1, y0 = iy * w, y1 = y0 + w;
        const i = (y0 + x0) * 3, j = (y0 + x1) * 3, k = (y1 + x0) * 3, l = (y1 + x1) * 3;
        const wl = ax * ay, wj = ax - wl, wk = ay - wl, wi = 1 - ax - wk;
        r = tex[i] * wi + tex[j] * wj + tex[k] * wk + tex[l] * wl;
        g = tex[i + 1] * wi + tex[j + 1] * wj + tex[k + 1] * wk + tex[l + 1] * wl;
        b = tex[i + 2] * wi + tex[j + 2] * wj + tex[k + 2] * wk + tex[l + 2] * wl;
        const cy = v * 64 - 0.5;
        if ((cy < 23.5 || cy > 39.5) && cy > 0 && cy < 63) {
          const cx = (u * 0.5 + drift) * 128, ca = cx | 0, cb = cy | 0, da = cx - ca, db = cy - cb, c0 = cb * 128 + (ca & 127), c1 = cb * 128 + (ca + 1 & 127);
          const cover = (sky[c0] * (1 - da) + sky[c1] * da) * (1 - db) + (sky[c0 + 128] * (1 - da) + sky[c1 + 128] * da) * db;
          r += (255 - r) * cover; g += (255 - g) * cover; b += (255 - b) * cover;
        }
        const gain = px[q + 4], rim = px[q + 5];
        r = r * gain + 140 * rim; g = g * gain + 203 * rim; b = b * gain + 234 * rim + 5;
      }
      if (edge < 1) {
        const m = px[q + 6], br = d[o] + (110 - d[o]) * m, bg = d[o + 1] + (185 - d[o + 1]) * m, bb = d[o + 2] + (234 - d[o + 2]) * m;
        r = br + (r - br) * edge; g = bg + (g - bg) * edge; b = bb + (b - bb) * edge;
      }
      d[o] = r; d[o + 1] = g; d[o + 2] = b;
    }
  },
};
