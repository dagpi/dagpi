import { settle } from '../../core/stage.js';

// Shared by the scenes with people: round avatars, gloves, and rubber arms between them.

export const INK = 0x1e2328, BLUE = 0x12608f, RED = 0xc22f1f, PAPER = 0xbfe3f3;

// 0 before a, 1 after b, straight in between.
export const part = (t, a, b) => (t <= a ? 0 : t >= b ? 1 : (t - a) / (b - a));

// A swing that dies out: starts at 0, `turns` full waves, ends at 0.
export const ring = (u, turns) => (u <= 0 || u >= 1 ? 0 : Math.sin(u * turns * 2 * Math.PI) * (1 - u) ** 2);

/**
 * The avatar as a round badge with an ink rim. The paper behind it keeps cut-out pictures readable
 * and hides the arms that start underneath. `share`: badge diameter as part of the stage.
 */
export function badge(stage, pic, share, back = PAPER) {
  const n = pic.w, s = stage.layer(n, n), rim = Math.max(1 / share, 0.019 * n / share), r = n / 2;
  s.ellipse(r, r, r - rim / 2, r - rim / 2, { fill: back });
  s.image(pic, { x: rim / 2, y: rim / 2, w: n - rim, h: n - rim, mask: 'circle' });
  s.ellipse(r, r, r - rim / 2 - 0.5, r - rim / 2 - 0.5, { stroke: INK, width: rim });
  return settle({ w: n, h: n, d: s.d });
}

export function face(stage, pic, x, y, rx, ry = rx, rot = 0) {
  // A turn nobody can see would only cost the slower, slanted way of reading the picture.
  stage.image(pic, { x: x - rx, y: y - ry, w: rx * 2, h: ry * 2, rot: Math.abs(rot) < 0.012 ? 0 : rot });
}

// Where each glove is held (px, py), where its cuff is (ux, uy) and which way the arm leaves it.
export const GLOVES = {
  hold: { art: 'bonk/glove', px: 0.453, py: 0.45, ux: 0.71, uy: 0.6, out: 0.58 },
  slap: { art: 'slap/glove', px: 0.4, py: 0.5, ux: 0.665, uy: 0.51, out: -0.06 },
  five: { art: 'highfive/glove', px: 0.25, py: 0.36, ux: 0.155, uy: 0.65, out: 2.05 },
  hug: { art: 'hug/glove', px: 0.63, py: 0.76, ux: 0.38, uy: 0.75, out: 3.02 },
  pat: { art: 'pat/glove', px: 0.42, py: 0.6, ux: 0.785, uy: 0.34, out: -1.2 },
};

export function glove(stage, g, x, y, size, rot = 0, flip = false) {
  const px = flip ? 1 - g.px : g.px;
  stage.art(g.art, { x: x - px * size, y: y - g.py * size, w: size, h: size, rot, cx: px, cy: g.py, flip });
}

// A sleeve from a shoulder to the cuff of a glove placed with the same numbers. Draw it first.
export function arm(stage, g, x, y, size, rot, flip, sx, sy, colour, { reach = 0.5, lift = 0, width = 0.17 } = {}) {
  const m = flip ? -1 : 1, dx = (g.ux - g.px) * size * m, dy = (g.uy - g.py) * size;
  const c = Math.cos(rot), s = Math.sin(rot), cx = x + dx * c - dy * s, cy = y + dx * s + dy * c;
  const a = (flip ? Math.PI - g.out : g.out) + rot, far = Math.hypot(sx - cx, sy - cy) * reach;
  const ax = cx + Math.cos(a) * far, ay = cy + Math.sin(a) * far, bx = (sx + ax) / 2, by = (sy + ay) / 2 - lift;
  const points = new Array(20);
  for (let i = 0; i <= 9; i++) {
    const u = i / 9, v = 1 - u, k0 = v * v * v, k1 = 3 * v * v * u, k2 = 3 * v * u * u, k3 = u * u * u;
    points[i * 2] = cx * k0 + ax * k1 + bx * k2 + sx * k3;
    points[i * 2 + 1] = cy * k0 + ay * k1 + by * k2 + sy * k3;
  }
  stage.line(points, { stroke: INK, width: size * (width + 0.027) });
  stage.line(points, { stroke: colour, width: size * (width - 0.027) });
}

// White streaks with an ink edge: they show on light and dark chats alike.
export function streak(stage, points, width) {
  stage.line(points, { stroke: INK, width: width * 2.3 });
  stage.line(points, { stroke: 0xffffff, width });
}

// The crescent something leaves behind on its way round (cx, cy), thin at the old end.
export function swoosh(stage, cx, cy, r, from, to, thick) {
  const out = [], inner = [], n = 10;
  for (let i = 0; i <= n; i++) {
    const u = i / n, a = from + (to - from) * u, w = thick * u * (1 - u * 0.25) / 2;
    out.push(cx + Math.cos(a) * (r + w), cy + Math.sin(a) * (r + w));
    inner.unshift(cx + Math.cos(a) * (r - w), cy + Math.sin(a) * (r - w));
  }
  stage.poly(out.concat(inner), { fill: 0xffffff, stroke: INK, width: stage.w * 0.014 });
}
