import { clamp, ease } from '../core/pixels.js';

const TAU = Math.PI * 2;
const TURN = 0.04, LINES = 0.12, SHADE = 0.4, PAINT = 0.62, DONE = 0.88; // when the new sheet, outlines, hatching and colour begin
const PAPER = [252, 249, 241], LEAD = [52, 55, 62];

// Everything the pencil needs to know, worked out once: outlines, two layers of hatching, and the
// order in which the hand gets to every place.
function study(a, rnd) {
  const s = a.w, n = s * s, u = s / 128, grey = new Float32Array(n), raw = new Float32Array(n), d = a.d;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const k = d[o + 3] / 255;
    raw[i] = (d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11) * k + 250 * (1 - k);
  }
  // A light smoothing, so grain in a photo does not turn into outlines.
  const near = Math.max(1, Math.round(0.8 * u));
  for (let y = 0, i = 0; y < s; y++) for (let x = 0; x < s; x++, i++) {
    const l = x < near ? 0 : -near, r = x >= s - near ? 0 : near, t = y < near ? 0 : -near * s, b = y >= s - near ? 0 : near * s;
    grey[i] = (raw[i] * 4 + (raw[i + l] + raw[i + r] + raw[i + t] + raw[i + b]) * 2 + raw[i + t + l] + raw[i + t + r] + raw[i + b + l] + raw[i + b + r]) / 16;
  }
  const line = new Float32Array(n), hatch = new Float32Array(n), order = new Float32Array(n), reach = Math.max(1, Math.round(u));
  let total = 0;
  for (let y = 0, i = 0; y < s; y++) for (let x = 0; x < s; x++, i++) {
    const l = x < reach ? i : i - reach, r = x >= s - reach ? i : i + reach, t = y < reach ? i : i - reach * s, b = y >= s - reach ? i : i + reach * s;
    const gx = grey[r] - grey[l], gy = grey[b] - grey[t];
    line[i] = Math.sqrt(gx * gx + gy * gy); total += line[i];
  }
  // Quiet pictures get a more sensitive pencil.
  const waveY = Float32Array.from({ length: s }, (_, y) => 1.6 * u * Math.sin(y / u * 0.13)), waveX = Float32Array.from({ length: s }, (_, x) => 1.5 * u * Math.sin(x / u * 0.11));
  const band = Float32Array.from({ length: s * 2 }, (_, k) => 0.045 * Math.sin((k - s) / s * 17) + 0.02 * Math.sin((k - s) / s * 41 + 2));
  const mean = total / n, low = Math.max(5, mean * 0.9), high = Math.max(20, mean * 2.8);
  for (let y = 0, i = 0; y < s; y++) for (let x = 0; x < s; x++, i++) {
    const grain = 0.78 + 0.22 * ((Math.imul(x * 7919 + y * 104729, 2654435761) >>> 24) / 255);
    line[i] = clamp((line[i] - low) / (high - low)) ** 0.8 * grain;
    const dark = 1 - grey[i] / 255, p = (x + y * 0.8 + waveY[y]) / u, q = (x - y * 0.9 + waveX[x]) / u;
    const one = clamp(Math.sin(p * 1.55) * 1.6 + dark * 2.7 - 1.35), two = clamp(Math.sin(q * 1.55) * 1.6 + dark * 2.7 - 2.25);
    hatch[i] = Math.min(0.8, (one * 0.5 + two * 0.45) * grain) * (dark > 0.12 ? 1 : 0);
    // The hand works in slanted bands from the upper left to the lower right.
    order[i] = clamp((x + y) / (2 * s) + band[x - y + s]);
  }
  return { line, hatch, order };
}

export default {
  name: 'sketch', title: 'Sketch', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 2.4,
  params: [],
  art: ['sketch/pencil'],
  draw({ stage, a, t, i, rnd, memo }) {
    const s = stage.w, d = stage.d;
    if (t < TURN || t >= 0.97) { stage.clear(PAPER).image(a); return; }
    const { line, hatch, order } = memo('study', () => study(a, rnd));
    // The finished picture is pulled away downwards and a fresh sheet lies under it.
    const pull = t < LINES ? ease.in((t - TURN + 0.03) / (LINES - TURN)) : 1;
    const inked = clamp((t - TURN) / (SHADE - TURN)) * 1.12, shaded = clamp((t - SHADE + 0.04) / (PAINT - SHADE + 0.04)) * 1.12, painted = clamp((t - PAINT + 0.03) / (DONE - PAINT)) * 1.12;
    // Lines are never quite in the same place twice.
    const blank = (0xff000000 | PAPER[2] << 16 | PAPER[1] << 8 | PAPER[0]) >>> 0, px = stage.px;
    const wob = i % 2, src = a.d, settle = clamp((t - DONE) / 0.09);
    for (let y = 0, k = 0, o = 0; y < s; y++) for (let x = 0; x < s; x++, k++, o += 4) {
      const w = order[k];
      if (w >= inked) { px[k] = blank; continue; }
      const from = wob && y > 0 && x > 0 ? k - (y >> 3 & 1 ? 1 : s) : k;
      let lead = 0;
      if (w < inked) lead = line[from] * clamp((inked - w) * 14);
      if (w < shaded) lead = Math.max(lead, hatch[from] * clamp((shaded - w) * 14));
      const wash = w < painted ? clamp((painted - w) * 9) : 0, cover = wash * src[o + 3] / 255;
      let r = PAPER[0] + (src[o] - PAPER[0]) * cover, g = PAPER[1] + (src[o + 1] - PAPER[1]) * cover, b = PAPER[2] + (src[o + 2] - PAPER[2]) * cover;
      lead *= 1 - 0.72 * wash - 0.28 * settle;
      r += (LEAD[0] - r) * lead; g += (LEAD[1] - g) * lead; b += (LEAD[2] - b) * lead;
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
    }
    if (pull < 1) stage.image(a, { x: s * 0.1 * pull, y: s * 1.1 * pull, w: s, h: s, rot: 0.25 * pull });

    // The pencil scribbles along the edge of what is done.
    const stagePart = t < SHADE - 0.04 ? inked : t < PAINT - 0.03 ? shaded : painted, f = stagePart / 1.12;
    if (t > LINES - 0.03 && t < DONE) {
      const mid = clamp(f, 0.12, 0.9) * s, sweep = Math.sin(TAU * t * 7.3) * s * 0.3 * (1 - Math.abs(f - 0.5) * 1.2);
      const x = mid + sweep, y = mid - sweep, w = s * 0.42;
      stage.art('sketch/pencil', { x: x - w * 0.078, y: y - w * 0.922, w, h: w, rot: 0.12 * Math.sin(TAU * t * 7.3 + 1), cx: 0.078, cy: 0.922 });
    }
  },
};
