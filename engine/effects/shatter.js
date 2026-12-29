import { clamp, ease } from '../core/pixels.js';
import { settle, Stage } from '../core/stage.js';

const TAU = Math.PI * 2;
const HIT = [0.56, 0.45], FALL = 0.24, DOWN = 0.23; // where the blow lands, when it gives way, how long a shard is down
const SPOKES = 8, RINGS = [0.13, 0.31, 0.56, 1.5];

// Cuts the pane into shards around the blow: cracks run outwards, wobbling, joined by broken rings.
// Every shard keeps its own small picture, cut out once.
function cut(a, rnd) {
  const s = a.w, angle = [], shards = [];
  for (let k = 0; k < SPOKES; k++) angle.push((k + (rnd() - 0.5) * 0.55) / SPOKES * TAU + 0.35);
  const at = (k, j) => {
    const turn = angle[k % SPOKES] + (k >= SPOKES ? TAU : 0), id = (k % SPOKES) * 7 + j;
    const r = RINGS[j] * (j === 3 ? 1 : 0.66 + 0.68 * rnd.at(id)), g = turn + (j === 3 ? 0 : (rnd.at(id + 90) - 0.5) * 0.22);
    return [HIT[0] + Math.cos(g) * r, HIT[1] + Math.sin(g) * r];
  };
  const add = p => {
    // Keep what lies inside the pane.
    for (const [axis, edge, way] of [[0, 0, 1], [0, 1, -1], [1, 0, 1], [1, 1, -1]]) {
      const out = [];
      for (let i = 0; i < p.length; i++) {
        const m = p[i], n = p[(i + 1) % p.length], dm = (m[axis] - edge) * way, dn = (n[axis] - edge) * way;
        if (dm >= 0) out.push(m);
        if (dm * dn < 0) { const f = dm / (dm - dn); out.push([m[0] + (n[0] - m[0]) * f, m[1] + (n[1] - m[1]) * f]); }
      }
      p = out;
    }
    if (p.length < 3) return;
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const L = Math.max(0, Math.floor(x0 * s) - 1), T = Math.max(0, Math.floor(y0 * s) - 1), w = Math.min(s, Math.ceil(x1 * s) + 1) - L, h = Math.min(s, Math.ceil(y1 * s) + 1) - T;
    if (w < 3 || h < 3) return;
    const mask = new Stage(w, h), pic = new Stage(w, h), pts = p.flatMap(([x, y]) => [x * s - L, y * s - T]);
    mask.poly(pts, { fill: 0xffffff });
    pic.image(a, { x: -L, y: -T });
    // A bright cut edge on the lit side makes it glass.
    pic.poly(pts, { stroke: 0xffffff, width: Math.max(1.6, s * 0.018), alpha: 0.75 });
    for (let i = 3; i < pic.d.length; i += 4) pic.d[i] = pic.d[i] ? Math.min(a.d[((T + (i >> 2) / w | 0) * s + L + (i >> 2) % w) * 4 + 3], mask.d[i]) : 0;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    shards.push({ L, T, pic: settle({ w, h, d: pic.d }), w: w / s, h: h / s, x: (L + w / 2) / s, y: (T + h / 2) / s, far: Math.hypot(cx - HIT[0], cy - HIT[1]), dx: cx - HIT[0], pts: p });
  };
  for (let k = 0; k < SPOKES; k++) {
    add([HIT, at(k, 0), at(k + 1, 0)]);
    for (let j = 0; j < 3; j++) {
      const p = at(k, j), q = at(k + 1, j), r = at(k + 1, j + 1), o = at(k, j + 1);
      // Now and then a big piece breaks once more.
      if (j === 1 && rnd.at(k + 300) < 0.3) { add([p, q, r]); add([p, r, o]); } else add([p, q, r, o]);
    }
  }
  return shards;
}

export default {
  name: 'shatter', title: 'Shatter', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 2,
  params: [],
  draw({ stage, a, t, i, rnd, memo }) {
    const s = stage.w;
    if (t < 0.06 || t > 0.97) { stage.image(a); return; }
    const shards = memo('shards', () => cut(a, rnd));
    if (t < FALL) {
      // One crack, then all of them. The pane still hangs together.
      const grow = clamp((t - 0.04) / 0.15) ** 0.8, jolt = s * 0.014 * (1 - (t - 0.06) / (FALL - 0.06)) * (i % 2 ? 1 : -1);
      stage.image(a, { x: Math.round(jolt), y: Math.round(-jolt * 0.6) }); // whole pixels keep it crisp
      const cracks = [], drawn = new Set();
      for (const { pts } of shards) for (let k = 0; k < pts.length; k++) {
        const p = pts[k], q = pts[(k + 1) % pts.length], dp = Math.hypot(p[0] - HIT[0], p[1] - HIT[1]), dq = Math.hypot(q[0] - HIT[0], q[1] - HIT[1]);
        const id = Math.round((p[0] + q[0]) * 4096) * 8192 + Math.round((p[1] + q[1]) * 4096); // neighbours share their edges
        if (drawn.has(id)) continue;
        drawn.add(id);
        const [n, f, near, far] = dp < dq ? [p, q, dp, dq] : [q, p, dq, dp], reach = grow * 0.95;
        if (near >= reach || (p[0] === q[0] && (p[0] === 0 || p[0] === 1)) || (p[1] === q[1] && (p[1] === 0 || p[1] === 1))) continue;
        const m = far > reach ? (reach - near) / (far - near) : 1;
        cracks.push([n[0] * s + jolt, n[1] * s - jolt * 0.6, (n[0] + (f[0] - n[0]) * m) * s + jolt, (n[1] + (f[1] - n[1]) * m) * s - jolt * 0.6]);
      }
      for (const c of cracks) stage.line(c, { stroke: 0x1e2328, width: s * 0.017 });
      for (const c of cracks) stage.line(c, { stroke: 0xffffff, width: s * 0.008 });
      // Cracks only run where there is glass.
      const d = stage.d;
      for (let o = 3; o < d.length; o += 4) if (a.d[o] < 128) d[o] = 0;
      return;
    }
    for (let k = 0; k < shards.length; k++) {
      const p = shards[k], luck = rnd.at(k + 500), luck2 = rnd.at(k + 540);
      let x = 0, y = 0, tip = 0, turn = 0;
      // The middle lets go first and is back first, so the pane is never quite empty.
      const start = FALL + 0.02 + Math.min(0.09, p.far * 0.14) + luck * 0.08;
      if (t < start + DOWN) {
        const g = clamp((t - start) / 0.27);
        x = (p.dx * 0.5 + (luck2 - 0.5) * 0.12) * g; y = 1.75 * g * g - 0.05 * Math.sin(Math.PI * Math.min(1, g * 2.4));
        turn = (luck2 - 0.5) * 3 * g; tip = (luck - 0.35) * 3.4 * g;
        if (y > 1.15) y = 2;
      } else {
        // Running backwards: up from the floor, a little too far, and click.
        const g = clamp((t - start - DOWN) / 0.22), left = 1 - ease.out(g);
        x = (p.dx * 0.55 + (luck2 - 0.5) * 0.3) * left; y = 1.15 * left - 0.035 * Math.sin(Math.PI * g); turn = (luck2 - 0.5) * 2.6 * left; tip = (luck - 0.5) * 2.4 * left;
      }
      if (p.y + y - p.h > 1.05) continue;
      if (x === 0 && y === 0 && turn === 0) { stage.image(p.pic, { x: p.L, y: p.T }); continue; }
      // Turns in its own plane and tips over a slanted axis, with a bit of perspective.
      const c = Math.cos(turn), n = Math.sin(turn), ct = Math.cos(tip), st = Math.sin(tip), q = [];
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const px = u * p.w / 2, py = v * p.h / 2, sx = px * ct, z = 1 / (1 - px * st * 0.9);
        q.push((p.x + x + (sx * c - py * n) * z) * s, (p.y + y + (sx * n + py * c) * z) * s);
      }
      stage.quad(p.pic, q, { shade: clamp((1 - Math.abs(ct)) * 0.5) });
    }
    if (t > 0.88) {
      // Whole again: one gleam across the pane.
      const k = (t - 0.88) / 0.09, d = stage.d;
      for (let o = 0, j = 0; o < d.length; o += 4, j++) {
        const f = clamp(1 - Math.abs((j % s + (j / s | 0) * 0.5) / s - 1.5 * k) / 0.09) * 0.6;
        if (f > 0) { d[o] += (255 - d[o]) * f; d[o + 1] += (255 - d[o + 1]) * f; d[o + 2] += (255 - d[o + 2]) * f; }
      }
    }
  },
};
