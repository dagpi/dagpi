import { resize } from '../core/pixels.js';
import { Stage } from '../core/stage.js';

const HORIZON = 0.17, LENS = 0.72; // share of the height; focal length in picture widths
const HAZE = [140, 203, 234], SKY = [18, 96, 143];

// The tile and its halves. Cut-out pictures get a pale tile under them, all get a thin joint.
function tiles(a) {
  const s = a.w, one = new Stage(s, s), joint = Math.max(1, s * 0.022);
  one.clear(0xe8eef1).image(a);
  one.rect(0, 0, s, joint, { fill: 0x1e2328, alpha: 0.75 }).rect(0, 0, joint, s, { fill: 0x1e2328, alpha: 0.75 });
  const out = [{ w: s, d: one.d }];
  for (let w = s >> 1; w >= 2; w >>= 1) out.push(resize({ w: out.at(-1).w, h: out.at(-1).w, d: out.at(-1).d }, w, w));
  return out;
}

function sky(s) {
  const pic = new Stage(s, s), top = Math.ceil(s * HORIZON) + 1;
  for (let y = 0; y < top; y++) {
    const k = (y / top) ** 1.4;
    pic.rect(0, y, s, 1, { fill: SKY.map((c, j) => c + (HAZE[j] - c) * k) });
  }
  pic.ellipse(s * 0.5, s * HORIZON, s * 0.115, s * 0.115, { fill: 0xf5b93a });
  return pic;
}

// Adds one row of the tile to `sum`: a0 and b0 are the two source rows, with their weights.
// On its own because it is the hot loop, and small functions are compiled sooner.
function gather(sum, src, a0, b0, upper, lower, left, right, part, n) {
  for (let x = 0, q = 0; x < n; x++, q += 3) {
    const l = left[x], r = right[x], f = part[x], e = 1 - f, wa = e * upper, wb = f * upper, wc = e * lower, wd = f * lower;
    const p1 = a0 + l, p2 = a0 + r, p3 = b0 + l, p4 = b0 + r;
    sum[q] += src[p1] * wa + src[p2] * wb + src[p3] * wc + src[p4] * wd;
    sum[q + 1] += src[p1 + 1] * wa + src[p2 + 1] * wb + src[p3 + 1] * wc + src[p4 + 1] * wd;
    sum[q + 2] += src[p1 + 2] * wa + src[p2 + 2] * wb + src[p3 + 2] * wc + src[p4 + 2] * wd;
  }
}

export default {
  name: 'floor', title: 'Endless Floor', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 1,
  params: [],
  draw({ stage, a, t, memo }) {
    const s = stage.w, d = stage.d, levels = memo('tiles', () => tiles(a)), full = levels[0].w;
    stage.image(memo('sky', () => sky(s)));
    // Pushing off and gliding, with the slow sway of someone who is walking.
    const go = t - 0.09 * Math.sin(Math.PI * 4 * t) / 2, sway = Math.sin(Math.PI * 2 * t) * 0.05, bob = Math.cos(Math.PI * 4 * t) * 0.012;
    const line = s * HORIZON, high = 1 + bob;
    const left = new Int32Array(s), right = new Int32Array(s), part = new Float32Array(s), sum = new Float32Array(s * 3);
    for (let y = Math.ceil(line); y < s; y++) {
      const down = (y + 0.5 - line) / s;
      const across = high / down / s, far = LENS * high / down; // tiles per pixel, tiles to this row
      const step = across * full, tall = LENS * high / (down * down) / s * full; // texels per pixel, both ways
      const fog = Math.min(1, Math.max(0, (far - 3) / 14)) ** 0.6, keep = 1 - fog;
      // Far rows are flatter than wide: read them several times along the way.
      const taps = Math.min(3, Math.max(1, Math.round(tall / Math.max(step, 1) / 1.6)));
      const level = Math.round(Math.min(levels.length - 1, Math.max(0, Math.log2(Math.max(step, tall / taps / 1.6) / 1.15))));
      const { w, d: src } = levels[level], du = across * w;
      // Walks along the row and wraps by hand: a remainder per pixel is surprisingly slow.
      let u = (((0.5 - s / 2) * across + 0.5 + sway + 1024) % 1) * w;
      for (let x = 0; x < s; x++, u += du) {
        while (u >= w) u -= w;
        const i = u | 0;
        left[x] = i * 4; right[x] = i + 1 < w ? i * 4 + 4 : 0; part[x] = u - i;
      }
      sum.fill(0);
      for (let k = 0; k < taps; k++) {
        // Whole turns are added so that the remainder never gets a negative number.
        const v = (4096 - far - go + ((k + 0.5) / taps - 0.5) * tall / full) * w - 0.5, j = Math.floor(v);
        const a0 = j % w * w * 4, b0 = (j + 1) % w * w * 4, lower = (v - j) / taps, upper = 1 / taps - lower;
        gather(sum, src, a0, b0, upper, lower, left, right, part, s);
      }
      const fr = HAZE[0] * fog, fg = HAZE[1] * fog, fb = HAZE[2] * fog;
      for (let x = 0, q = 0, o = y * s * 4; x < s; x++, q += 3, o += 4) {
        d[o] = sum[q] * keep + fr; d[o + 1] = sum[q + 1] * keep + fg; d[o + 2] = sum[q + 2] * keep + fb; d[o + 3] = 255;
      }
    }
  },
};
