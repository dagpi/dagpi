import { atMost, grey, pull, slopes, soften, strength } from './shared/filter.js';

// Seam carving: again and again the least noticed line from top to bottom is taken out.
// Works on where pixels came from, not on colours. The arrays keep their row length w.
function carve(cost, fromX, fromY, w, h, count) {
  const sum = new Float32Array(w * h), seam = new Int32Array(h);
  let now = w;
  for (; count > 0 && now > 2; count--, now--) {
    for (let x = 0; x < now; x++) sum[x] = cost[x];
    for (let y = 1; y < h; y++) {
      const row = y * w;
      let left = Infinity, mid = sum[row - w];
      for (let x = 0; x < now; x++) {
        const right = x + 1 < now ? sum[row - w + x + 1] : Infinity;
        let least = mid < left ? mid : left;
        if (right < least) least = right;
        sum[row + x] = cost[row + x] + least;
        left = mid; mid = right;
      }
    }
    let at = 0;
    const last = (h - 1) * w;
    for (let x = 1; x < now; x++) if (sum[last + x] < sum[last + at]) at = x;
    for (let y = h - 1; y >= 0; y--) {
      seam[y] = at;
      if (!y) break;
      const up = (y - 1) * w, mid = sum[up + at], left = at ? sum[up + at - 1] : Infinity, right = at + 1 < now ? sum[up + at + 1] : Infinity;
      if (left < mid && left <= right) at--; else if (right < mid) at++;
    }
    for (let y = 0; y < h; y++) {
      const a = y * w + seam[y], end = y * w + now;
      cost.copyWithin(a, a + 1, end); fromX.copyWithin(a, a + 1, end); fromY.copyWithin(a, a + 1, end);
      // Neighbours of a removed line cost a bit more, so the next one goes somewhere else.
      if (a < end - 1) cost[a] += 0.012;
      if (a > y * w) cost[a - 1] += 0.012;
    }
  }
  return now;
}

function turned(p, w, h, now) {
  const out = new Float32Array(now * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < now; x++) out[x * h + y] = p[y * w + x];
  return out;
}

export default {
  name: 'magik', title: 'Magik', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const { w, h } = stage, small = atMost(a, 84), sw = small.w, sh = small.h, n = sw * sh;
    let cost = strength(slopes(soften(grey(small, 0.5), sw, sh, 1, 1), sw, sh)), fx = new Float32Array(n), fy = new Float32Array(n);
    for (let y = 0, i = 0; y < sh; y++) for (let x = 0; x < sw; x++, i++) { fx[i] = (x + 0.5) / sw; fy[i] = (y + 0.5) / sh; }
    const cw = carve(cost, fx, fy, sw, sh, Math.round(sw * 0.5));
    cost = turned(cost, sw, sh, cw); fx = turned(fx, sw, sh, cw); fy = turned(fy, sw, sh, cw);
    const ch = carve(cost, fx, fy, sh, cw, Math.round(sh * 0.5));
    // Back to columns and rows, softened so the picture flows instead of tearing.
    fx = soften(turned(fx, sh, cw, ch), cw, ch, 1, 1); fy = soften(turned(fy, sh, cw, ch), cw, ch, 1, 1);
    const sx = new Float32Array(w * h), sy = new Float32Array(w * h);
    for (let y = 0, i = 0; y < h; y++) {
      const v = Math.max(0, Math.min(ch - 1, (y + 0.5) * ch / h - 0.5)), r = Math.min(ch - 2 < 0 ? 0 : ch - 2, v | 0), g = v - r, down = ch > 1 ? cw : 0;
      for (let x = 0; x < w; x++, i++) {
        const u = Math.max(0, Math.min(cw - 1, (x + 0.5) * cw / w - 0.5)), c = Math.min(cw - 2 < 0 ? 0 : cw - 2, u | 0), f = u - c, j = r * cw + c, e = cw > 1 ? 1 : 0;
        sx[i] = ((fx[j] * (1 - f) + fx[j + e] * f) * (1 - g) + (fx[j + down] * (1 - f) + fx[j + down + e] * f) * g) * w;
        sy[i] = ((fy[j] * (1 - f) + fy[j + e] * f) * (1 - g) + (fy[j + down] * (1 - f) + fy[j + down + e] * f) * g) * h;
      }
    }
    pull(a, stage.d, sx, sy);
  },
};
