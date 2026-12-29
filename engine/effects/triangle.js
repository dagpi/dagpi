import { resize } from '../core/pixels.js';
import { atMost, grey, share, slopes, soften, strength } from './shared/filter.js';

// Corners: strongest edges first, each keeping others away; the more detail, the closer they may come.
function corners(edge, shift, w, h, rnd, near, wide) {
  const n = w * h, order = new Uint32Array(n), start = new Uint32Array(65), rank = new Uint8Array(n);
  for (let i = 0; i < n; i++) { rank[i] = 63 - Math.min(63, (edge[i] * 56 + rnd() * 8) | 0); start[rank[i] + 1]++; }
  for (let i = 0; i < 64; i++) start[i + 1] += start[i];
  for (let i = 0; i < n; i++) order[start[rank[i]]++] = i;
  const xs = [], ys = [], taken = new Uint8Array(n);
  const put = (x, y, r) => {
    xs.push(x); ys.push(y);
    const x0 = Math.max(0, Math.ceil(x - r)), x1 = Math.min(w - 1, x + r), y1 = Math.min(h - 1, y + r);
    for (let v = Math.max(0, Math.ceil(y - r)); v <= y1; v++) for (let u = x0; u <= x1; u++) {
      if ((u - x) * (u - x) + (v - y) * (v - y) < r * r) taken[v * w + u] = 1;
    }
  };
  // The frame first, so the triangles reach the border.
  const nx = Math.max(1, Math.round(w / wide)), ny = Math.max(1, Math.round(h / wide));
  for (let i = 0; i <= nx; i++) { put(i / nx * w, 0, wide * 0.25); put(i / nx * w, h, wide * 0.25); }
  for (let i = 1; i < ny; i++) { put(0, i / ny * h, wide * 0.25); put(w, i / ny * h, wide * 0.25); }
  for (let k = 0; k < n; k++) {
    const i = order[k];
    if (taken[i]) continue;
    const r = near + (wide - near) * (1 - Math.min(1, edge[i])) ** 2.2;
    // Off the pixel grid, otherwise many corners lie on one circle.
    put(i % w + 0.47 + rnd() * 0.06 + shift[i * 2], (i / w | 0) + 0.47 + rnd() * 0.06 + shift[i * 2 + 1], r);
  }
  return { xs, ys };
}

// Leaves only the crest of every edge at full strength and finds, between the pixels, where it runs.
function crest(edge, gx, gy, w, h) {
  const out = edge.slice(), shift = new Float32Array(w * h * 2);
  for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
    const m = edge[i];
    if (m < 0.005) continue;
    const l = Math.max(Math.abs(gx[i]), Math.abs(gy[i])), u = gx[i] / l, v = gy[i] / l, step = Math.round(u) + Math.round(v) * w;
    const a = edge[i - step], b = edge[i + step], bend = a - 2 * m + b;
    if (m < a || m < b) { out[i] = m * 0.45; continue; }
    const t = bend < 0 ? 0.5 * (a - b) / bend : 0;
    shift[i * 2] = t * Math.round(u); shift[i * 2 + 1] = t * Math.round(v);
  }
  return { edge: out, shift };
}

// Delaunay triangulation, one corner at a time: triangles whose circle holds the new corner are
// opened and the hole is closed again around it.
function connect(xs, ys, size) {
  const n = xs.length, far = size * 20;
  const X = xs.concat(-far, far * 2, size / 2), Y = ys.concat(-far, -far, far * 2);
  const max = n * 2 + 8, A = new Int32Array(max), B = new Int32Array(max), C = new Int32Array(max);
  const cx = new Float64Array(max), cy = new Float64Array(max), rr = new Float64Array(max);
  let count = 0;
  const add = (a, b, c) => {
    const ax = X[a], ay = Y[a], bx = X[b] - ax, by = Y[b] - ay, dx = X[c] - ax, dy = Y[c] - ay, q = 2 * (bx * dy - by * dx);
    if (Math.abs(q) < 1e-9) return;
    const b2 = bx * bx + by * by, d2 = dx * dx + dy * dy, ux = (dy * b2 - by * d2) / q, uy = (bx * d2 - dx * b2) / q;
    A[count] = a; B[count] = b; C[count] = c;
    cx[count] = ax + ux; cy[count] = ay + uy; rr[count++] = ux * ux + uy * uy;
  };
  add(n, n + 1, n + 2);
  const from = [], to = [];
  for (let p = 0; p < n; p++) {
    const x = X[p], y = Y[p];
    from.length = to.length = 0;
    const side = (a, b) => {
      for (let k = 0; k < from.length; k++) if (from[k] === b && to[k] === a) {
        from[k] = from[from.length - 1]; to[k] = to[to.length - 1]; from.pop(); to.pop();
        return;
      }
      from.push(a); to.push(b);
    };
    for (let i = count - 1; i >= 0; i--) {
      const dx = x - cx[i], dy = y - cy[i];
      if (dx * dx + dy * dy >= rr[i]) continue;
      side(A[i], B[i]); side(B[i], C[i]); side(C[i], A[i]);
      count--;
      A[i] = A[count]; B[i] = B[count]; C[i] = C[count]; cx[i] = cx[count]; cy[i] = cy[count]; rr[i] = rr[count];
    }
    for (let k = 0; k < from.length; k++) if (count < max) add(from[k], to[k], p);
  }
  const out = [];
  for (let i = 0; i < count; i++) if (A[i] < n && B[i] < n && C[i] < n) out.push(A[i], B[i], C[i]);
  return out;
}

export default {
  name: 'triangle', title: 'Triangles', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a, rnd }) {
    const { w, h } = stage, small = atMost(a, 128), sw = small.w, sh = small.h, long = Math.max(sw, sh), size = Math.sqrt(sw * sh);
    const slope = slopes(soften(grey(small, 0.5), sw, sh, 1, 1), sw, sh), { edge, shift } = crest(strength(slope), slope.gx, slope.gy, sw, sh), full = Math.max(0.03, share(edge, 0.96));
    for (let i = 0; i < edge.length; i++) edge[i] = edge[i] < full * 0.12 ? 0 : Math.min(1, edge[i] / full);
    const { xs, ys } = corners(edge, shift, sw, sh, rnd, size * 0.019, size * 0.17), three = connect(xs, ys, long);
    // Twice the size, then halved: smooth sides without seams between neighbours.
    const W = w * 2, H = h * 2, kx = W / sw, ky = H / sh, big = new Uint32Array(W * H), src = a.d;
    for (let i = 0; i < three.length; i += 3) {
      const p = three[i], q = three[i + 1], s = three[i + 2], mx = (xs[p] + xs[q] + xs[s]) / 3 * kx, my = (ys[p] + ys[q] + ys[s]) / 3 * ky;
      let r = 0, g = 0, b = 0, alpha = 0, n = 0, colour = 0;
      for (let pass = 0; pass < 2; pass++) {
        // The colour comes from the inner part only: what lies across an edge does not muddy it.
        const f = pass ? 1 : 0.62, ax = mx + (xs[p] * kx - mx) * f, ay = my + (ys[p] * ky - my) * f, bx = mx + (xs[q] * kx - mx) * f;
        const by = my + (ys[q] * ky - my) * f, cx = mx + (xs[s] * kx - mx) * f, cy = my + (ys[s] * ky - my) * f;
        const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy) - 0.5) - 1);
        for (let y = pass ? y0 : y0 | 1; y <= y1; y += pass ? 1 : 2) {
          const v = y + 0.5;
          let lo = Infinity, hi = -Infinity;
          for (let e = 0; e < 3; e++) {
            const px = e === 0 ? ax : e === 1 ? bx : cx, py = e === 0 ? ay : e === 1 ? by : cy;
            const qx = e === 0 ? bx : e === 1 ? cx : ax, qy = e === 0 ? by : e === 1 ? cy : ay;
            if ((py <= v) === (qy <= v)) continue;
            const x = px + (qx - px) * (v - py) / (qy - py);
            if (x < lo) lo = x;
            if (x > hi) hi = x;
          }
          if (hi < lo) continue;
          const x0 = Math.max(0, Math.ceil(lo - 0.5)), x1 = Math.min(W, Math.ceil(hi - 0.5));
          if (pass) { if (x1 > x0) big.fill(colour, y * W + x0, y * W + x1); continue; }
          for (let x = x0, row = (y >> 1) * w; x < x1; x += 2) {
            const o = (row + (x >> 1)) * 4, f = src[o + 3];
            r += src[o] * f; g += src[o + 1] * f; b += src[o + 2] * f; alpha += f; n++;
          }
        }
        if (!n) {
          const o = (Math.min(h - 1, my / 2 | 0) * w + Math.min(w - 1, mx / 2 | 0)) * 4, f = src[o + 3];
          r = src[o] * f; g = src[o + 1] * f; b = src[o + 2] * f; alpha = f; n = 1;
        }
        if (alpha < n * 128) break;
        // Facets: each surface leans a little differently towards the light.
        const lit = 1 + (my - Math.min(ay, by, cy)) / (y1 - y0 + 2) * 0.1 - 0.05;
        colour = (0xff000000 | Math.min(255, b / alpha * lit) << 16 | Math.min(255, g / alpha * lit) << 8 | Math.min(255, r / alpha * lit)) >>> 0;
      }
    }
    stage.d.set(resize({ w: W, h: H, d: new Uint8ClampedArray(big.buffer) }, w, h).d);
  },
};
