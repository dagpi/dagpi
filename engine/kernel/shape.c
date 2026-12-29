// Outlines, strokes, ellipses and rectangles in one flat colour.
#include "stage.h"

// ---- ink ----

// m: coverage of the pixel, already times the alpha of the colour.
static u32 ink_one(u32 d, u32 m, u32 word) {
  if (m == 255) return word;
  if (m == 0) return d;
  u32 k = 255 - m;
  if (d >= SOLID) {
    u32 rb = (word & RB) * m + (d & RB) * k + HALF, g = (word >> 8 & 255) * m + (d >> 8 & 255) * k + 128;
    return ((rb + (rb >> 8 & RB)) >> 8 & RB) | ((g + (g >> 8)) & 0xff00) | SOLID;
  }
  if (d < 0x01000000) return m << 24 | (word & 0xffffff);
  f64 back = (d >> 24) * k / 255.0, a = m + back, f = 1 / a;
  i32 r = (i32)(((f64)((word & 255) * m) + (d & 255) * back) * f + 0.5), g = (i32)(((f64)((word >> 8 & 255) * m) + (d >> 8 & 255) * back) * f + 0.5);
  i32 b = (i32)(((f64)((word >> 16 & 255) * m) + (d >> 16 & 255) * back) * f + 0.5);
  return (u32)(i32)(a + 0.5) << 24 | (u32)b << 16 | (u32)g << 8 | (u32)r;
}

// Four solid pixels under one colour; lo and hi are the coverages, once per channel.
static inline v128_t ink_four(v128_t d, v128_t word, v128_t lo, v128_t hi) {
  const v128_t full = wasm_i16x8_const_splat(255);
  lo = wasm_i16x8_add(wasm_i16x8_mul(word, lo), wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(d), wasm_i16x8_sub(full, lo)));
  hi = wasm_i16x8_add(wasm_i16x8_mul(word, hi), wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(d), wasm_i16x8_sub(full, hi)));
  return wasm_u8x16_narrow_i16x8(div255(lo), div255(hi));
}

void st_ink(u32 *dst, const u8 *cov, i32 n, i32 alpha, u32 word) {
  const v128_t flat = wasm_i32x4_splat(word), wide = wasm_u16x8_extend_low_u8x16(flat), by = wasm_i16x8_splat(alpha);
  i32 i = 0;
  for (; i + 4 <= n; i += 4) {
    u32 four;
    __builtin_memcpy(&four, cov + i, 4);
    if (four == 0) continue;
    if (four == 0xffffffff && alpha == 255) { wasm_v128_store(dst + i, flat); continue; }
    v128_t m = wasm_u16x8_extend_low_u8x16(wasm_i32x4_splat(four)), d = wasm_v128_load(dst + i);
    if (alpha != 255) m = div255(wasm_i16x8_mul(m, by));
    if (all_solid(d)) wasm_v128_store(dst + i, ink_four(d, wide, wasm_i16x8_shuffle(m, m, 0, 0, 0, 0, 1, 1, 1, 1), wasm_i16x8_shuffle(m, m, 2, 2, 2, 2, 3, 3, 3, 3)));
    else {
      dst[i] = ink_one(dst[i], wasm_u16x8_extract_lane(m, 0), word);
      dst[i + 1] = ink_one(dst[i + 1], wasm_u16x8_extract_lane(m, 1), word);
      dst[i + 2] = ink_one(dst[i + 2], wasm_u16x8_extract_lane(m, 2), word);
      dst[i + 3] = ink_one(dst[i + 3], wasm_u16x8_extract_lane(m, 3), word);
    }
  }
  for (; i < n; i++) {
    u32 m = cov[i] * alpha + 128;
    dst[i] = ink_one(dst[i], (m + (m >> 8)) >> 8, word);
  }
}

void st_even(u32 *dst, i32 n, i32 alpha, u32 word) {
  const v128_t flat = wasm_i32x4_splat(word), wide = wasm_u16x8_extend_low_u8x16(flat), m = wasm_i16x8_splat(alpha);
  i32 i = 0;
  for (; i + 4 <= n; i += 4) {
    if (alpha == 255) { wasm_v128_store(dst + i, flat); continue; }
    v128_t d = wasm_v128_load(dst + i);
    if (all_solid(d)) wasm_v128_store(dst + i, ink_four(d, wide, m, m));
    else for (i32 k = i; k < i + 4; k++) dst[k] = ink_one(dst[k], alpha, word);
  }
  for (; i < n; i++) dst[i] = ink_one(dst[i], alpha, word);
}

// ---- exact area coverage for outlines ----

/** Bounds of n numbers x, y, x, y and their sum, which is not finite when one of them is not. */
API(st_extent) void st_extent(const f64 *p, i32 n, f64 *out) {
  f64 x0 = __builtin_inf(), y0 = x0, x1 = -x0, y1 = -x0, sum = 0;
  for (i32 i = 0; i < n; i += 2) {
    f64 x = p[i], y = p[i + 1];
    sum += x + y;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  out[0] = x0; out[1] = y0; out[2] = x1; out[3] = y1; out[4] = sum;
}

// Mean length of [x, t] over an edge piece whose x runs evenly from a to b.
static inline f64 reach(f64 t, f64 a, f64 b) { return t <= a ? 0 : t >= b ? t - (a + b) / 2 : (t - a) * (t - a) / (2 * (b - a)); }

// Adds the signed area to the right of one edge. Rows are differences, summed up when painted.
static void add_edge(f32 *area, f64 x0, f64 y0, f64 x1, f64 y1, i32 w, i32 h, i32 stride) {
  if (y0 == y1) return;
  f64 sign = 1;
  if (y0 > y1) { f64 t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; sign = -1; }
  if (y1 <= 0 || y0 >= h) return;
  f64 slope = (x1 - x0) / (y1 - y0);
  if (y0 < 0) { x0 -= y0 * slope; y0 = 0; }
  if (y1 > h) y1 = h;
  f64 x = x0;
  for (i32 y = (i32)floor(y0); y < y1; y++) {
    f64 part = fmin2(y + 1, y1) - fmax2(y, y0), next = x + slope * part, d = part * sign;
    f64 a = x < next ? x : next, b = x < next ? next : x;
    x = next;
    a = a < 0 ? 0 : a > w ? w : a;
    b = b < 0 ? 0 : b > w ? w : b;
    f32 *row = area + y * stride;
    i32 i = (i32)a;
    f64 before = 0, now = 0;
    if (b - a < 1e-6) {
      // Upright piece: no division by its tiny width.
      f64 f = a - i;
      row[i] += d * (1 - f);
      row[i + 1] += d * f;
      continue;
    }
    for (; i < b + 1; i++) {
      f64 after = reach(i + 1, a, b);
      row[i] += d * (after - 2 * now + before);
      before = now; now = after;
    }
  }
}

// Turns one row of differences into coverage. False when nothing is covered.
static i32 settle_row(u8 *cover, const f32 *row, i32 w) {
  f64 sum = 0;
  u32 any = 0, m = 0;
  for (i32 x = 0; x < w; x++) {
    // Between edges nothing changes. Reads into the spare columns, writes into spare bytes.
    if (!(x & 3)) while (x < w && !wasm_v128_any_true(wasm_f32x4_ne(wasm_v128_load(row + x), wasm_f32x4_const_splat(0)))) {
      u32 four = m * 0x01010101u;
      __builtin_memcpy(cover + x, &four, 4);
      x += 4;
    }
    if (x >= w) break;
    sum += row[x];
    f64 s = fabs(sum);
    any |= m = s >= 1 ? 255 : (u32)(i32)(s * 255 + 0.5);
    cover[x] = m;
  }
  return any != 0;
}

/** px: row `top` of the stage, W wide. Contours lie one after another in p, `sizes` numbers each.
 *  room: (w + 3) * h floats, then w + 8 bytes. */
API(st_outline) void st_outline(u32 *px, i32 W, i32 left, i32 top, i32 w, i32 h, const f64 *p, const i32 *sizes, i32 contours, i32 alpha, u32 word, f32 *area) {
  i32 stride = w + 3;
  u8 *cover = (u8 *)(area + stride * h);
  fill8(area, 0, stride * h * 4);
  for (; contours > 0; contours--, p += *sizes++) {
    i32 n = *sizes;
    if (n < 6) continue;
    for (i32 i = 0, j = n - 2; i < n; j = i, i += 2) add_edge(area, p[j] - left, p[j + 1] - top, p[i] - left, p[i + 1] - top, w, h, stride);
  }
  for (i32 y = 0; y < h; y++, px += W) if (settle_row(cover, area + y * stride, w)) st_ink(px + left, cover, w, alpha, word);
}

// ---- strokes: distance to the nearest segment, so joints and caps are round and even ----

typedef struct { u8 *cov; i32 *spans; i32 w, h; f64 r; i32 peak; } Pen;

static void segment(const Pen *pen, f64 ax, f64 ay, f64 bx, f64 by, f64 len) {
  f64 out = pen->r + 0.5, dx = bx - ax, dy = by - ay;
  f64 ux = len > 1e-9 ? dx / len : 1, uy = len > 1e-9 ? dy / len : 0;
  i32 top = (i32)fmax2(0, ceil(fmin2(ay, by) - out - 0.5)), end = (i32)fmin2(pen->h - 1, floor(fmax2(ay, by) + out - 0.5));
  for (i32 y = top; y <= end; y++) {
    f64 py = y + 0.5, lo = __builtin_inf(), hi = -lo;
    // Row span of the capsule: both end circles plus the band between them.
    f64 ea = out * out - (py - ay) * (py - ay), eb = out * out - (py - by) * (py - by);
    if (ea >= 0) { f64 s = sqrt(ea); lo = ax - s; hi = ax + s; }
    if (eb >= 0) { f64 s = sqrt(eb); if (bx - s < lo) lo = bx - s; if (bx + s > hi) hi = bx + s; }
    if (uy > 1e-9 || uy < -1e-9) {
      // Where the row meets the two long sides, if that lies between the ends.
      for (i32 side = -1; side <= 1; side += 2) {
        f64 sx = ax - uy * out * side, sy = ay + ux * out * side, t = (py - sy) / uy;
        if (t >= 0 && t <= len) { f64 x = sx + ux * t; if (x < lo) lo = x; if (x > hi) hi = x; }
      }
    }
    f64 first = ceil(lo - 0.5), last = floor(hi - 0.5);
    if (first < 0) first = 0;
    if (last >= pen->w) last = pen->w - 1;
    if (first > last) continue;
    i32 x0 = (i32)first, x1 = (i32)last, *span = pen->spans + y * 2;
    span[0] = imin(span[0], x0); span[1] = imax(span[1], x1);
    u8 *row = pen->cov + y * pen->w;
    f64 t = (x0 + 0.5 - ax) * ux + (py - ay) * uy, e = (py - ay) * ux - (x0 + 0.5 - ax) * uy;
    for (i32 x = x0; x <= x1; x++, t += ux, e -= uy) {
      f64 d = t < 0 ? sqrt(t * t + e * e) : t > len ? sqrt((t - len) * (t - len) + e * e) : fabs(e), k = out - d;
      if (k <= 0) continue;
      i32 m = k >= 1 ? pen->peak : (i32)(k * pen->peak + 0.5);
      if (m > row[x]) row[x] = m;
    }
  }
}

/** px: row `top` of the stage, W wide. n points in p; lens[i]: length of the piece that ends at point i.
 *  room: 2 * h integers, then w * h bytes. */
API(st_stroke) void st_stroke(u32 *px, i32 W, i32 left, i32 top, i32 w, i32 h, const f64 *p, const f64 *lens, i32 n, i32 closed, f64 r, i32 peak, i32 alpha, u32 word, i32 *room) {
  Pen pen = { (u8 *)(room + h * 2), room, w, h, r, peak };
  fill8(pen.cov, 0, w * h);
  for (i32 y = 0; y < h; y++) { room[y * 2] = w; room[y * 2 + 1] = -1; }
  if (n == 1) segment(&pen, p[0] - left, p[1] - top, p[0] - left, p[1] - top, 0);
  for (i32 i = closed && n > 2 ? 0 : 1; i < n; i++) {
    i32 j = i ? i - 1 : n - 1;
    segment(&pen, p[j * 2] - left, p[j * 2 + 1] - top, p[i * 2] - left, p[i * 2 + 1] - top, lens[i]);
  }
  for (i32 y = 0; y < h; y++, px += W) {
    i32 a = room[y * 2], b = room[y * 2 + 1];
    if (a <= b) st_ink(px + left + a, pen.cov + y * w + a, b - a + 1, alpha, word);
  }
}

// ---- ellipse and rectangle ----

/** px: row Y0 of the stage, W wide. cover: W bytes. */
API(st_ellipse) void st_ellipse(u32 *px, i32 W, i32 Y0, i32 Y1, f64 cx, f64 cy, f64 rx, f64 ry, i32 alpha, u32 word, u8 *cover) {
  f64 Ax = rx + 0.75, Ay = ry + 0.75, Bx = rx - 0.75, By = ry - 0.75, ix = 1 / rx, iy = 1 / ry;
  for (i32 Y = Y0; Y <= Y1; Y++, px += W) {
    f64 py = Y + 0.5 - cy, p = py / Ay, q = py / By;
    f64 a = Ax * sqrt(fmax2(0, 1 - p * p)), inner = 1 - q * q, b = inner > 0 ? Bx * sqrt(inner) : -1;
    f64 first = fmax2(0, ceil(cx - a - 0.5)), last = fmin2(W - 1, floor(cx + a - 0.5));
    if (first > last) continue;
    i32 lo = (i32)first, hi = (i32)last;
    i32 in_lo = b < 0 ? hi + 1 : (i32)fmax2(lo, ceil(cx - b - 0.5)), in_hi = b < 0 ? -1 : (i32)fmin2(hi, floor(cx + b - 0.5));
    f64 ey = py * iy;
    i32 full = in_hi >= in_lo;
    for (i32 X = lo; X <= hi; X++) {
      if (full && X == in_lo) { X = in_hi; continue; }
      f64 ex = (X + 0.5 - cx) * ix, f = sqrt(ex * ex + ey * ey);
      f64 k = 0.5 - (f - 1) * f / sqrt(ex * ex * ix * ix + ey * ey * iy * iy);
      cover[X] = k <= 0 ? 0 : k >= 1 ? 255 : (i32)(k * 255 + 0.5);
    }
    if (full) {
      st_ink(px + lo, cover + lo, in_lo - lo, alpha, word);
      st_even(px + in_lo, in_hi - in_lo + 1, alpha, word);
      st_ink(px + in_hi + 1, cover + in_hi + 1, hi - in_hi, alpha, word);
    } else st_ink(px + lo, cover + lo, hi - lo + 1, alpha, word);
  }
}

/** px: row floor(y) of the stage, W wide. The rectangle lies inside the stage. cover: W bytes. */
API(st_rect) void st_rect(u32 *px, i32 W, f64 x, f64 y, f64 x1, f64 y1, i32 alpha, u32 word, u8 *cover) {
  i32 X0 = (i32)x, X1 = (i32)ceil(x1), n = X1 - X0, crisp = X0 == x && X1 == x1;
  for (i32 Y = (i32)y; Y < y1; Y++, px += W) {
    f64 tall = fmin2(Y + 1, y1) - fmax2(Y, y);
    if (crisp && tall == 1) { st_even(px + X0, n, alpha, word); continue; }
    fill8(cover, (i32)(tall * 255 + 0.5), n);
    cover[0] = (i32)(tall * (fmin2(X0 + 1, x1) - x) * 255 + 0.5);
    if (n > 1) cover[n - 1] = (i32)(tall * (x1 - X1 + 1) * 255 + 0.5);
    st_ink(px + X0, cover, n, alpha, word);
  }
}
