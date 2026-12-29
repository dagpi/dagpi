// The pixel loops of core/text.js.
#include "kernel.h"

// ---- outlines ----

static u32 number(const u8 **at) {
  u32 v = 0, s = 0, b;
  do { b = *(*at)++; v |= (b & 127) << s; s += 7; } while (b & 128);
  return v;
}

static inline i32 step(const u8 **at, u32 way) {
  const u8 *p = *at;
  if (way == 1) { *at = p + 1; return (i8)p[0]; }
  if (way == 2) { *at = p + 2; return (i16)(p[0] | p[1] << 8); }
  return 0;
}

// box: contours, points, x0, y0, x1, y1
API(tx_decode) void tx_decode(const u8 *at, i16 *pts, i32 *ends, i32 *box) {
  static const u8 DX[8] = { 0, 0, 1, 1, 1, 2, 2, 2 }, DY[8] = { 1, 2, 0, 1, 2, 0, 1, 2 };
  const i16 *first = pts;
  i32 x = 0, y = 0, x0 = 1000000000, y0 = x0, x1 = -x0, y1 = -x0;
  u32 contours = number(&at);
  for (u32 c = 0; c < contours; c++) {
    u32 n = number(&at);
    const u8 *nibbles = at;
    at += (n + 1) >> 1;
    for (u32 i = 0; i < n; i++) {
      u32 f = nibbles[i >> 1] >> (i & 1) * 4 & 15;
      x += step(&at, DX[f & 7]);
      y += step(&at, DY[f & 7]);
      *pts++ = x; *pts++ = y; *pts++ = f >> 3;
      x0 = imin(x0, x); x1 = imax(x1, x);
      y0 = imin(y0, y); y1 = imax(y1, y);
    }
    ends[c] = pts - first;
  }
  box[0] = contours; box[1] = (pts - first) / 3;
  box[2] = x0; box[3] = y0; box[4] = x1; box[5] = y1;
}

// ---- rasteriser ----

static struct { f32 *area, *near; i32 w, h; f64 reach; } out;

static __attribute__((noinline)) void sweep(f64 x0, f64 y0, f64 x1, f64 y1) {
  f32 *a = out.area;
  f64 sign = 1, t;
  if (y0 == y1) return;
  if (y0 > y1) { t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; sign = -1; }
  f64 slope = (x1 - x0) / (y1 - y0), x = x0, y = y0;
  for (i32 row = (i32)floor(y0); y < y1; row++) {
    f64 yEnd = fmin2(y1, row + 1), xEnd = yEnd == y1 ? x1 : x0 + (yEnd - y0) * slope;
    f64 dy = yEnd - y, lo = x, hi = xEnd;
    if (lo > hi) { lo = xEnd; hi = x; }
    i32 cell = (i32)floor(lo);
    f32 *p = a + row * out.w + cell;
    if (hi <= cell + 1) {
      f64 right = (lo + hi) / 2 - cell, v = sign * dy;
      p[0] = p[0] + v * (1 - right);
      p[1] = p[1] + v * right;
    } else {
      f64 per = sign * dy / (hi - lo);
      for (f64 from = lo; from < hi; cell++, p++) {
        f64 till = fmin2(hi, cell + 1), v = (till - from) * per, right = (from + till) / 2 - cell;
        p[0] = p[0] + v * (1 - right);
        p[1] = p[1] + v * right;
        from = till;
      }
    }
    x = xEnd; y = yEnd;
  }
}

static __attribute__((noinline)) void distances(f64 ax, f64 ay, f64 bx, f64 by) {
  f64 vx = bx - ax, vy = by - ay, len = vx * vx + vy * vy, per = len > 0 ? 1 / len : 0, reach = out.reach;
  i32 X0 = imax(0, (i32)floor(fmin2(ax, ax + vx) - reach)), X1 = imin(out.w - 1, (i32)ceil(fmax2(ax, ax + vx) + reach));
  i32 Y0 = imax(0, (i32)floor(fmin2(ay, ay + vy) - reach)), Y1 = imin(out.h - 1, (i32)ceil(fmax2(ay, ay + vy) + reach));
  // The last pair may take in one pixel past X1. Inside the picture that is a true distance. Past the
  // right edge it lands on the next row, but from there every edge is too far away to matter.
  const v128_t zero = wasm_f64x2_const_splat(0), one = wasm_f64x2_const_splat(1), two = wasm_f64x2_const_splat(2);
  const v128_t VX = wasm_f64x2_splat(vx), VY = wasm_f64x2_splat(vy), PER = wasm_f64x2_splat(per), AX = wasm_f64x2_splat(ax);
  for (i32 y = Y0; y <= Y1; y++) {
    f64 qy = y + 0.5 - ay;
    const v128_t QY = wasm_f64x2_splat(qy), QV = wasm_f64x2_splat(qy * vy);
    v128_t at = wasm_f64x2_make(X0 + 0.5, X0 + 1.5);
    f32 *near = out.near + y * out.w + X0;
    for (i32 x = X0; x <= X1; x += 2, near += 2, at = wasm_f64x2_add(at, two)) {
      v128_t qx = wasm_f64x2_sub(at, AX);
      v128_t t = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_mul(qx, VX), QV), PER);
      t = wasm_f64x2_pmin(one, wasm_f64x2_pmax(zero, t));
      v128_t ex = wasm_f64x2_sub(qx, wasm_f64x2_mul(VX, t)), ey = wasm_f64x2_sub(QY, wasm_f64x2_mul(VY, t));
      v128_t d = wasm_f64x2_add(wasm_f64x2_mul(ex, ex), wasm_f64x2_mul(ey, ey));
      v128_t old = wasm_f64x2_promote_low_f32x4(wasm_v128_load64_zero(near));
      wasm_v128_store64_lane(near, wasm_f32x4_demote_f64x2_zero(wasm_f64x2_pmin(old, d)), 0);
    }
  }
}

static inline void segment(f64 ax, f64 ay, f64 bx, f64 by) {
  // JavaScript keeps segments in a Float32Array.
  f32 x0 = ax, y0 = ay, x1 = bx, y1 = by;
  sweep(x0, y0, x1, y1);
  if (out.near) distances(x0, y0, x1, y1);
}

// Math.hypot as V8 does it.
static f64 hypot2(f64 a, f64 b) {
  a = fabs(a); b = fabs(b);
  f64 most = fmax2(a, b);
  if (most == 0) return 0;
  a /= most; b /= most;
  f64 sum = a * a, more = b * b, all = sum + more;
  return sqrt(all) * most;
}

static __attribute__((noinline)) void curve(f64 ax, f64 ay, f64 cx, f64 cy, f64 bx, f64 by) {
  f64 bend = hypot2(ax - 2 * cx + bx, ay - 2 * cy + by);
  i32 n = (i32)fmin2(24, ceil(sqrt(bend * 1.6)));
  f64 px = ax, py = ay;
  for (i32 i = 1; i < n; i++) {
    f64 t = (f64)i / n, u = 1 - t;
    f64 x = u * u * ax + 2 * u * t * cx + t * t * bx, y = u * u * ay + 2 * u * t * cy + t * t * by;
    segment(px, py, x, y);
    px = x; py = y;
  }
  segment(px, py, bx, by);
}

static void flatten(const i16 *p, const i32 *ends, i32 contours, f64 k, f64 ox, f64 oy) {
#define PX(i) (p[i] * k + ox)
#define PY(i) (oy - p[(i) + 1] * k)
  for (i32 c = 0, from = 0; c < contours; from = ends[c++]) {
    i32 to = ends[c], first = from;
    f64 sx, sy;
    if (to == from) continue;
    if (p[from + 2]) { sx = PX(from); sy = PY(from); first += 3; }
    else if (p[to - 1]) { sx = PX(to - 3); sy = PY(to - 3); }
    else { sx = (PX(from) + PX(to - 3)) / 2; sy = (PY(from) + PY(to - 3)) / 2; }
    f64 px = sx, py = sy, cx = 0, cy = 0;
    i32 held = 0;
    for (i32 i = first; i < to; i += 3) {
      f64 x = PX(i), y = PY(i);
      if (p[i + 2]) {
        if (held) curve(px, py, cx, cy, x, y); else segment(px, py, x, y);
        px = x; py = y; held = 0;
      } else {
        if (held) {
          f64 mx = (cx + x) / 2, my = (cy + y) / 2;
          curve(px, py, cx, cy, mx, my);
          px = mx; py = my;
        }
        cx = x; cy = y; held = 1;
      }
    }
    if (held) curve(px, py, cx, cy, sx, sy); else segment(px, py, sx, sy);
  }
}

// work: 8 bytes a pixel and 96 more
API(tx_raster) void tx_raster(const i16 *pts, const i32 *ends, i32 contours, f64 k, f64 ox, f64 oy, i32 w, i32 h, f64 r, u8 *a, f32 *work) {
  i32 n = w * h;
  // Rounding may put an edge a hair outside the first cell, hence the room in front.
  fill8(work, 0, (n + 12) * 4);
  out.area = work + 4; out.near = 0; out.w = w; out.h = h; out.reach = r + 0.5;
  if (r > 0) {
    out.near = work + n + 12;
    for (i32 i = 0; i < n; i++) out.near[i] = 1e9f;
  }
  flatten(pts, ends, contours, k, ox, oy);
  const f32 *area = out.area, *near = out.near;
  for (i32 y = 0; y < h; y++) {
    f64 sum = 0;
    for (i32 x = 0; x < w; x++, a++) {
      sum += *area++;
      f64 c = fabs(sum);
      if (near) {
        f64 d = *near++;
        if (c < 1 && d < 1e9) c = fmax2(c, r + 0.5 - sqrt(d));
      }
      *a = c >= 1 ? 255 : (u8)(c * 255 + 0.5);
    }
  }
}

// ---- masks ----

typedef struct { const u8 *a; i32 w, h, x, y; } Spot;

// Clears the mask first.
API(tx_stamp) void tx_stamp(u8 *mask, i32 W, i32 H, const Spot *spot, i32 count, i32 add) {
  fill8(mask, 0, W * H);
  for (; count > 0; count--, spot++) {
    i32 x0 = imax(0, -spot->x), x1 = imin(spot->w, W - spot->x), y0 = imax(0, -spot->y), y1 = imin(spot->h, H - spot->y);
    for (i32 j = y0; j < y1; j++) {
      const u8 *s = spot->a + j * spot->w;
      u8 *d = mask + (spot->y + j) * W + spot->x;
      i32 i = x0;
      if (add) {
        for (; i + 16 <= x1; i += 16) wasm_v128_store(d + i, wasm_u8x16_add_sat(wasm_v128_load(d + i), wasm_v128_load(s + i)));
        for (; i < x1; i++) d[i] = imin(255, d[i] + s[i]);
      } else {
        for (; i + 16 <= x1; i += 16) wasm_v128_store(d + i, wasm_u8x16_max(wasm_v128_load(d + i), wasm_v128_load(s + i)));
        for (; i < x1; i++) d[i] = imax(d[i], s[i]);
      }
    }
  }
}

// The outline of a picture, for its shadow.
API(tx_shade) void tx_shade(u8 *mask, i32 W, i32 H, const u8 *pic, i32 side, i32 x, i32 y) {
  i32 x0 = imax(0, -x), x1 = imin(side, W - x), y0 = imax(0, -y), y1 = imin(side, H - y);
  for (i32 j = y0; j < y1; j++) {
    const u8 *s = pic + j * side * 4 + 3;
    u8 *d = mask + (y + j) * W + x;
    for (i32 i = x0; i < x1; i++) d[i] = imax(d[i], s[i * 4]);
  }
}

// JavaScript computes sum / width + 0.5 in doubles. The width is odd, so the exact value is never
// closer than 1 / (2 * width) to a whole number: single precision lands on the same side up to a
// width of 801, which is where JavaScript stops calling.
static void across(u8 *mask, const u8 *line, i32 n, i32 radius, f32 per) {
  i32 sum = 0;
  for (i32 i = 0; i < radius && i < n; i++) sum += line[i];
  for (i32 i = 0; i < n; i++) {
    if (i + radius < n) sum += line[i + radius];
    if (i > radius) sum -= line[i - radius - 1];
    mask[i] = (u8)(sum * per + 0.5f);
  }
}

static void shift(i32 *sums, const u8 *plus, const u8 *minus, i32 W) {
  if (plus) for (i32 x = 0; x < W; x++) sums[x] += plus[x];
  if (minus) for (i32 x = 0; x < W; x++) sums[x] -= minus[x];
}

// copy: as large as the mask; sums: a number for every column
API(tx_soften) void tx_soften(u8 *mask, i32 W, i32 H, i32 radius, u8 *copy, i32 *sums) {
  f32 per = 1.0f / (radius * 2 + 1);
  for (i32 k = 0; k < 2; k++) {
    copy8(copy, mask, W * H);
    for (i32 y = 0; y < H; y++) across(mask + y * W, copy + y * W, W, radius, per);
    copy8(copy, mask, W * H);
    fill8(sums, 0, W * 4);
    for (i32 y = 0; y < radius && y < H; y++) shift(sums, copy + y * W, 0, W);
    for (i32 y = 0; y < H; y++) {
      shift(sums, y + radius < H ? copy + (y + radius) * W : 0, y > radius ? copy + (y - radius - 1) * W : 0, W);
      u8 *to = mask + y * W;
      for (i32 x = 0; x < W; x++) to[x] = (u8)(sums[x] * per + 0.5f);
    }
  }
}

// ---- painting ----

typedef struct { v128_t rg, ba; } Four;

static inline Four spread(const u8 *p) {
  v128_t v = wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(p)));
  return (Four){ wasm_f64x2_convert_low_i32x4(v), wasm_f64x2_convert_low_i32x4(wasm_i32x4_shuffle(v, v, 2, 3, 2, 3)) };
}

// clamp8 for four numbers at once.
static inline void store4(u8 *p, v128_t rg, v128_t ba) {
  rg = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(rg));
  ba = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(ba));
  v128_t v = wasm_i16x8_narrow_i32x4(wasm_i32x4_shuffle(rg, ba, 0, 1, 4, 5), rg);
  wasm_v128_store32_lane(p, wasm_u8x16_narrow_i16x8(v, v), 0);
}

// A colour at strength c over whatever is there, which may be see-through.
static inline void over(u8 *d, Four colour, f64 c) {
  f64 rest = d[3] / 255.0 * (1 - c), all = c + rest;
  const v128_t C = wasm_f64x2_splat(c), REST = wasm_f64x2_splat(rest), ALL = wasm_f64x2_splat(all);
  Four was = spread(d);
  v128_t rg = wasm_f64x2_div(wasm_f64x2_add(wasm_f64x2_mul(colour.rg, C), wasm_f64x2_mul(was.rg, REST)), ALL);
  v128_t ba = wasm_f64x2_div(wasm_f64x2_add(wasm_f64x2_mul(colour.ba, C), wasm_f64x2_mul(was.ba, REST)), ALL);
  store4(d, rg, wasm_f64x2_replace_lane(ba, 1, all * 255));
}

API(tx_ink) void tx_ink(u8 *stage, i32 w, i32 h, const u8 *mask, i32 X, i32 Y, i32 W, i32 H, f64 r, f64 g, f64 b, f64 k, u32 solid, const u8 *cover) {
  if (!(k > 0)) return;
  const Four colour = { wasm_f64x2_make(r, g), wasm_f64x2_make(b, 255) };
  i32 x0 = imax(0, -X), x1 = imin(W, w - X), y0 = imax(0, -Y), y1 = imin(H, h - Y);
  for (i32 y = y0; y < y1; y++) {
    const u8 *s = mask + y * W, *over8 = cover ? cover + y * W : 0;
    u8 *row = stage + ((Y + y) * w + X) * 4;
    for (i32 x = x0; x < x1; x++) {
      if (x + 16 <= x1) {
        v128_t some = wasm_v128_load(s + x);
        if (over8) some = wasm_v128_andnot(some, wasm_i8x16_eq(wasm_v128_load(over8 + x), wasm_i8x16_const_splat(-1)));
        if (!wasm_v128_any_true(some)) { x += 15; continue; }
      }
      i32 m = s[x];
      if (m == 0 || (over8 && over8[x] == 255)) continue;
      u8 *d = row + x * 4;
      f64 c = m * k;
      if (c >= 0.999) { if (m == 255) *(u32 *)d = solid; else store4(d, colour.rg, colour.ba); continue; }
      if (d[3] == 255) {
        const v128_t C = wasm_f64x2_splat(c);
        Four was = spread(d);
        store4(d, wasm_f64x2_add(was.rg, wasm_f64x2_mul(wasm_f64x2_sub(colour.rg, was.rg), C)),
          wasm_f64x2_add(was.ba, wasm_f64x2_mul(wasm_f64x2_sub(colour.ba, was.ba), C)));
      } else over(d, colour, c);
    }
  }
}

API(tx_paste) void tx_paste(u8 *stage, i32 w, i32 h, const u8 *pic, i32 side, i32 X, i32 Y, f64 alpha) {
  i32 x0 = imax(0, -X), x1 = imin(side, w - X), y0 = imax(0, -Y), y1 = imin(side, h - Y);
  for (i32 y = y0; y < y1; y++) {
    const u8 *p = pic + (y * side + x0) * 4;
    u8 *d = stage + ((Y + y) * w + X + x0) * 4;
    for (i32 x = x0; x < x1; x++, p += 4, d += 4) {
      f64 c = p[3] / 255.0 * alpha;
      if (c != 0) over(d, spread(p), c);
    }
  }
}
