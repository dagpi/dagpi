// Pictures on the stage: reduced copies, sampling, masks, compositing, perspective.
// Rows are worked on whole, in buffers a few pixels longer than needed: loops that take four pixels
// at a time may write past the end of a row but never past the buffer.
#include "stage.h"

// ---- reduced copies ----

typedef struct Level {
  struct Level *next;
  i32 key, w, h;
  u32 *p;       // premultiplied
  i32 *margins; // first and last filled column of every row, made when first needed
} Level;

typedef struct {
  i32 w, h;
  u32 *src;
  i32 solid;
  Level *first;
} Pic;

static void *bump(u8 **top, u32 size) {
  u8 *at = *top;
  *top = (u8 *)(((u32)at + size + 15) & ~15u);
  return at;
}

// Sampling always reads a pixel and its right neighbour, so one pixel wide pictures are doubled.
static Level *add(Pic *pic, i32 key, i32 w, i32 h, u32 *p, u8 **top) {
  if (w == 1) {
    u32 *q = bump(top, h * 8);
    for (i32 y = 0; y < h; y++) q[y * 2] = q[y * 2 + 1] = p[y];
    p = q; w = 2;
  }
  Level *l = bump(top, sizeof(Level));
  *l = (Level){ pic->first, key, w, h, p, 0 };
  pic->first = l;
  return l;
}

static Level *base(Pic *pic, u8 **top) {
  const u32 *src = pic->src;
  i32 n = pic->w * pic->h, i = 0;
  for (; i + 4 <= n; i += 4) if (!all_solid(wasm_v128_load(src + i))) break;
  while (i < n && src[i] >= SOLID) i++;
  pic->solid = i >= n;
  if (pic->solid) return add(pic, 0, pic->w, pic->h, pic->src, top);
  u32 *p = bump(top, n * 4 + 16);
  // Alpha is multiplied by 255, which leaves it as it is. Reads up to three pixels too many.
  const v128_t own = wasm_i16x8_const(0, 0, 0, 255, 0, 0, 0, 255);
  for (i = 0; i < n; i += 4) {
    v128_t v = wasm_v128_load(src + i), lo = wasm_u16x8_extend_low_u8x16(v), hi = wasm_u16x8_extend_high_u8x16(v);
    lo = div255(wasm_i16x8_mul(lo, wasm_v128_or(alphas(lo), own)));
    hi = div255(wasm_i16x8_mul(hi, wasm_v128_or(alphas(hi), own)));
    wasm_v128_store(p + i, wasm_u8x16_narrow_i16x8(lo, hi));
  }
  return add(pic, 0, pic->w, pic->h, p, top);
}

static Level *halve(Pic *pic, i32 key, const Level *from, i32 alongX, i32 alongY, u8 **top) {
  i32 sw = from->w, w = alongX ? (sw + 1) >> 1 : sw, h = alongY ? (from->h + 1) >> 1 : from->h;
  u32 *p = bump(top, w * h * 4), *o = p;
  const v128_t rb = wasm_u32x4_const_splat(RB), two = wasm_u32x4_const_splat(0x00020002);
  for (i32 y = 0; y < h; y++) {
    i32 y0 = alongY ? y * 2 : y, y1 = alongY && y0 + 1 < from->h ? y0 + 1 : y0, x = 0;
    const u32 *a = from->p + y0 * sw, *b = from->p + y1 * sw;
    for (; x + 4 <= w && (alongX ? x * 2 + 8 <= sw : 1); x += 4, o += 4) {
      v128_t i, j, k, l;
      if (alongX) {
        v128_t q = wasm_v128_load(a + x * 2), r = wasm_v128_load(a + x * 2 + 4);
        i = wasm_i32x4_shuffle(q, r, 0, 2, 4, 6); j = wasm_i32x4_shuffle(q, r, 1, 3, 5, 7);
        q = wasm_v128_load(b + x * 2); r = wasm_v128_load(b + x * 2 + 4);
        k = wasm_i32x4_shuffle(q, r, 0, 2, 4, 6); l = wasm_i32x4_shuffle(q, r, 1, 3, 5, 7);
      } else { i = j = wasm_v128_load(a + x); k = l = wasm_v128_load(b + x); }
#define SUM(f) wasm_v128_and(wasm_u32x4_shr(wasm_i32x4_add(wasm_i32x4_add(wasm_i32x4_add(f(i), f(j)), wasm_i32x4_add(f(k), f(l))), two), 2), rb)
#define LOW(v) wasm_v128_and(v, rb)
#define HIGH(v) wasm_v128_and(wasm_u32x4_shr(v, 8), rb)
      wasm_v128_store(o, wasm_v128_or(SUM(LOW), wasm_i32x4_shl(SUM(HIGH), 8)));
    }
    for (; x < w; x++) {
      i32 x0 = alongX ? x * 2 : x, x1 = alongX && x0 + 1 < sw ? x0 + 1 : x0;
      u32 i = a[x0], j = a[x1], k = b[x0], l = b[x1];
      u32 r = ((i & RB) + (j & RB) + (k & RB) + (l & RB) + 0x00020002) >> 2 & RB;
      u32 g = ((i >> 8 & RB) + (j >> 8 & RB) + (k >> 8 & RB) + (l >> 8 & RB) + 0x00020002) >> 2 & RB;
      *o++ = g << 8 | r;
    }
  }
  return add(pic, key, w, h, p, top);
}

static Level *level(Pic *pic, i32 lx, i32 ly, u8 **top) {
  i32 key = lx * 16 + ly;
  for (Level *l = pic->first; l; l = l->next) if (l->key == key) return l;
  if (key == 0) return base(pic, top);
  i32 x = lx >= ly, y = ly >= lx;
  return halve(pic, key, level(pic, lx - x, ly - y, top), x, y, top);
}

static void margins(Level *l, u8 **top) {
  if (l->margins) return;
  i32 w = l->w, *out = l->margins = bump(top, l->h * 8);
  for (i32 y = 0; y < l->h; y++) {
    const u32 *p = l->p + y * w;
    i32 a = 0, b = w - 1;
    while (a + 4 <= w && !wasm_v128_any_true(wasm_v128_load(p + a))) a += 4;
    while (a < w && p[a] == 0) a++;
    if (a < w) {
      while (b - 3 > a && !wasm_v128_any_true(wasm_v128_load(p + b - 3))) b -= 4;
      while (b > a && p[b] == 0) b--;
    }
    out[y * 2] = a;
    out[y * 2 + 1] = a < w ? b : -1;
  }
}

// Has the picture halved lx times across and ly times down. New copies go to `top`; returns where they end.
API(st_level) u8 *st_level(Pic *pic, i32 w, i32 h, u32 *src, i32 lx, i32 ly, u8 *top) {
  pic->w = w; pic->h = h; pic->src = src;
  Level *l = level(pic, lx, ly, &top);
  if (!pic->solid) margins(l, &top);
  return top;
}

// ---- sampling, 16.16 fixed point ----

// s + (t - s) * f / 256 on every channel, f in 0..256, given per widened channel.
static inline v128_t between(v128_t s, v128_t t, v128_t flo, v128_t fhi) {
  const v128_t one = wasm_i16x8_const_splat(256), half = wasm_i16x8_const_splat(128);
  v128_t lo = wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(s), wasm_i16x8_sub(one, flo)), wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(t), flo));
  v128_t hi = wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(s), wasm_i16x8_sub(one, fhi)), wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(t), fhi));
  return wasm_u8x16_narrow_i16x8(wasm_u16x8_shr(wasm_i16x8_add(lo, half), 8), wasm_u16x8_shr(wasm_i16x8_add(hi, half), 8));
}
#define SPREAD_LOW(f) wasm_i8x16_shuffle(f, f, 0, 1, 0, 1, 0, 1, 0, 1, 4, 5, 4, 5, 4, 5, 4, 5)
#define SPREAD_HIGH(f) wasm_i8x16_shuffle(f, f, 8, 9, 8, 9, 8, 9, 8, 9, 12, 13, 12, 13, 12, 13, 12, 13)

// Four pixels and their right neighbours, blended by f.
static inline v128_t across(const u32 *p, i32 a, i32 b, i32 c, i32 d, v128_t flo, v128_t fhi) {
  v128_t q = wasm_v128_load64_lane(p + b, wasm_v128_load64_zero(p + a), 1), r = wasm_v128_load64_lane(p + d, wasm_v128_load64_zero(p + c), 1);
  return between(wasm_i32x4_shuffle(q, r, 0, 2, 4, 6), wasm_i32x4_shuffle(q, r, 1, 3, 5, 7), flo, fhi);
}

// Four free positions. Outside the picture the nearest edge is read, so any number is safe.
static inline v128_t free4(const Level *l, v128_t u, v128_t v) {
  const v128_t low = wasm_i32x4_const_splat(255), zero = wasm_i32x4_const_splat(0);
  v128_t edge = wasm_i32x4_splat(l->w - 1), x = wasm_i32x4_shr(u, 16), f = wasm_v128_and(wasm_i32x4_shr(u, 8), low);
  v128_t past = wasm_i32x4_ge(x, edge), before = wasm_i32x4_shr(u, 31);
  x = wasm_v128_andnot(wasm_v128_bitselect(wasm_i32x4_sub(edge, wasm_i32x4_const_splat(1)), x, past), before);
  f = wasm_v128_andnot(wasm_v128_bitselect(wasm_i32x4_const_splat(256), f, past), before);
  v = wasm_i32x4_min(wasm_i32x4_max(v, zero), wasm_i32x4_splat((l->h - 1) * 65536));
  v128_t g = wasm_v128_and(wasm_i32x4_shr(v, 8), low), wide = wasm_i32x4_splat(l->w);
  v128_t a = wasm_i32x4_add(wasm_i32x4_mul(wasm_i32x4_shr(v, 16), wide), x);
  v128_t b = wasm_i32x4_add(a, wasm_v128_and(wasm_i32x4_ne(g, zero), wide));
  v128_t flo = SPREAD_LOW(f), fhi = SPREAD_HIGH(f);
#define FOUR(v) wasm_i32x4_extract_lane(v, 0), wasm_i32x4_extract_lane(v, 1), wasm_i32x4_extract_lane(v, 2), wasm_i32x4_extract_lane(v, 3)
  v128_t s = across(l->p, FOUR(a), flo, fhi);
  if (!wasm_v128_any_true(g)) return s;
  return between(s, across(l->p, FOUR(b), flo, fhi), SPREAD_LOW(g), SPREAD_HIGH(g));
}

static void slanted(u32 *out, i32 n, const Level *l, f64 u, f64 v, f64 du, f64 dv) {
  i32 uu = toi32(u), vv = toi32(v), su = toi32(jsround(du)), sv = toi32(jsround(dv));
  v128_t U = wasm_i32x4_make(uu, uu + su, uu + 2 * su, uu + 3 * su), V = wasm_i32x4_make(vv, vv + sv, vv + 2 * sv, vv + 3 * sv);
  v128_t dU = wasm_i32x4_splat(su * 4), dV = wasm_i32x4_splat(sv * 4);
  for (i32 i = 0; i < n; i += 4, U = wasm_i32x4_add(U, dU), V = wasm_i32x4_add(V, dV)) wasm_v128_store(out + i, free4(l, U, V));
}

// Where a row seen in perspective reads the picture. The sums run on one by one, as they would round
// differently otherwise; the divisions go two at a time.
static void perspective(i32 *u, i32 *v, i32 n, const Level *l, f64 nu, f64 nv, f64 nw, f64 A, f64 D, f64 G, f64 ku, f64 kv, f64 ou, f64 ov) {
  const v128_t zero = wasm_f64x2_const_splat(0), one = wasm_f64x2_const_splat(1);
  v128_t mu = wasm_f64x2_splat(l->w * 65536.0), mv = wasm_f64x2_splat(l->h * 65536.0);
  for (i32 i = 0; i < n; i += 2) {
    f64 pu = nu, pv = nv, pw = nw;
    nu += A; nv += D; nw += G;
    v128_t z = wasm_f64x2_div(one, wasm_f64x2_make(pw, nw));
    v128_t s = wasm_f64x2_add(wasm_f64x2_mul(wasm_f64x2_mul(wasm_f64x2_make(pu, nu), z), wasm_f64x2_splat(ku)), wasm_f64x2_splat(ou));
    v128_t t = wasm_f64x2_add(wasm_f64x2_mul(wasm_f64x2_mul(wasm_f64x2_make(pv, nv), z), wasm_f64x2_splat(kv)), wasm_f64x2_splat(ov));
    nu += A; nv += D; nw += G;
    s = wasm_v128_and(wasm_v128_bitselect(s, mu, wasm_f64x2_lt(s, mu)), wasm_f64x2_gt(s, zero));
    t = wasm_v128_and(wasm_v128_bitselect(t, mv, wasm_f64x2_lt(t, mv)), wasm_f64x2_gt(t, zero));
    wasm_v128_store64_lane(u + i, wasm_i32x4_trunc_sat_f64x2_zero(s), 0);
    wasm_v128_store64_lane(v + i, wasm_i32x4_trunc_sat_f64x2_zero(t), 0);
  }
}

static void freely(u32 *out, i32 n, const Level *l, const i32 *u, const i32 *v) {
  for (i32 i = 0; i < n; i += 4) wasm_v128_store(out + i, free4(l, wasm_v128_load(u + i), wasm_v128_load(v + i)));
}

// Columns and fractions for the rows of a straight picture; n already counts the spare ones.
static void columns(i32 *at, i32 *part, i32 n, f64 u, f64 du, i32 w) {
  f64 last = (w - 1) * 65536;
  for (i32 i = 0; i < n; i++) {
    f64 c = u + i * du;
    i32 k = (i32)(c < 0 ? 0 : c > last ? last : c), x = k >> 16, f = k >> 8 & 255;
    if (x == w - 1) { x = w - 2; f = 256; }
    at[i] = x; part[i] = f;
  }
}

static void straight(u32 *out, i32 n, const Level *l, f64 v, const i32 *at, const i32 *part, u32 *line) {
  f64 end = (l->h - 1) * 65536;
  i32 k = (i32)(v < 0 ? 0 : v > end ? end : v), f = k >> 8 & 255, w = l->w;
  const u32 *from = l->p + (k >> 16) * w;
  if (f) {
    // Blend the two source rows first; the columns then share the work.
    i32 p = at[0], q = at[n - 1], hi = imax(p, q) + 1;
    v128_t part = wasm_i16x8_splat(f);
    for (i32 x = imin(p, q); x <= hi; x += 4) wasm_v128_store(line + x, between(wasm_v128_load(from + x), wasm_v128_load(from + w + x), part, part));
    from = line;
  }
  for (i32 i = 0; i < n; i += 4) {
    v128_t r = wasm_v128_load(part + i);
    wasm_v128_store(out + i, across(from, at[i], at[i + 1], at[i + 2], at[i + 3], SPREAD_LOW(r), SPREAD_HIGH(r)));
  }
}

// ---- compositing ----

// Premultiplied pixel over a straight one that is not solid.
static u32 over_soft(u32 d, u32 s) {
  i32 sa = s >> 24, da = d >> 24;
  if (da == 0) {
    f64 f = 255.0 / sa;
    return (u32)sa << 24 | (u32)(i32)((s >> 16 & 255) * f + 0.5) << 16 | (u32)(i32)((s >> 8 & 255) * f + 0.5) << 8 | (u32)(i32)((s & 255) * f + 0.5);
  }
  f64 k = da * (255 - sa) / 255.0, a = sa + k, f = 1 / a;
  f64 r = ((f64)((s & 255) * 255) + (d & 255) * k) * f, g = ((f64)((s >> 8 & 255) * 255) + (d >> 8 & 255) * k) * f;
  f64 b = ((f64)((s >> 16 & 255) * 255) + (d >> 16 & 255) * k) * f;
  return (u32)(i32)(a + 0.5) << 24 | (u32)imin(255, (i32)(b + 0.5)) << 16 | (u32)imin(255, (i32)(g + 0.5)) << 8 | (u32)imin(255, (i32)(r + 0.5));
}

static inline u32 over_one(u32 d, u32 s) {
  u32 sa = s >> 24;
  if (sa == 255) return s;
  if (sa == 0) return d;
  if (d >= SOLID) return s + fade(d, 255 - sa);
  return over_soft(d, s);
}

static void over(u32 *dst, const u32 *src, i32 n) {
  i32 i = 0;
  const v128_t full = wasm_i16x8_const_splat(255);
  for (; i + 4 <= n; i += 4) {
    v128_t s = wasm_v128_load(src + i);
    if (all_solid(s)) { wasm_v128_store(dst + i, s); continue; }
    if (!wasm_v128_any_true(s)) continue;
    v128_t d = wasm_v128_load(dst + i);
    if (all_solid(d)) {
      // No channel is above its alpha, so the sum stays within a byte.
      v128_t lo = wasm_i16x8_sub(full, alphas(wasm_u16x8_extend_low_u8x16(s))), hi = wasm_i16x8_sub(full, alphas(wasm_u16x8_extend_high_u8x16(s)));
      lo = div255(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(d), lo));
      hi = div255(wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(d), hi));
      wasm_v128_store(dst + i, wasm_i8x16_add(s, wasm_u8x16_narrow_i16x8(lo, hi)));
    } else for (i32 k = i; k < i + 4; k++) dst[k] = over_one(dst[k], src[k]);
  }
  for (; i < n; i++) dst[i] = over_one(dst[i], src[i]);
}

// Fades a row by one number per channel: `ag` for alpha, `rb` for the colours.
static void fade_row(u32 *row, i32 n, i32 colour, i32 alpha) {
  v128_t m = wasm_i16x8_make(colour, colour, colour, alpha, colour, colour, colour, alpha);
  for (i32 i = 0; i < n; i += 4) {
    v128_t v = wasm_v128_load(row + i);
    v128_t lo = div255(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(v), m)), hi = div255(wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(v), m));
    wasm_v128_store(row + i, wasm_u8x16_narrow_i16x8(lo, hi));
  }
}

static void fade_by_row(u32 *row, i32 n, const u32 *mask) {
  for (i32 i = 0; i < n; i += 4) {
    v128_t v = wasm_v128_load(row + i), m = wasm_v128_load(mask + i);
    v128_t lo = div255(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(v), alphas(wasm_u16x8_extend_low_u8x16(m))));
    v128_t hi = div255(wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(v), alphas(wasm_u16x8_extend_high_u8x16(m))));
    wasm_v128_store(row + i, wasm_u8x16_narrow_i16x8(lo, hi));
  }
}

static void tint_row(u32 *row, i32 n, i32 k, u32 word) {
  v128_t c = wasm_u16x8_extend_low_u8x16(wasm_i32x4_splat(word)), own = wasm_i16x8_splat(255 - k), other = wasm_i16x8_splat(k);
  for (i32 i = 0; i < n; i += 4) {
    v128_t v = wasm_v128_load(row + i), lo = wasm_u16x8_extend_low_u8x16(v), hi = wasm_u16x8_extend_high_u8x16(v);
    lo = div255(wasm_i16x8_add(wasm_i16x8_mul(lo, own), wasm_i16x8_mul(div255(wasm_i16x8_mul(c, alphas(lo))), other)));
    hi = div255(wasm_i16x8_add(wasm_i16x8_mul(hi, own), wasm_i16x8_mul(div255(wasm_i16x8_mul(c, alphas(hi))), other)));
    wasm_v128_store(row + i, wasm_u8x16_narrow_i16x8(lo, hi));
  }
}

// ---- a picture in a box ----

// Where a row runs through the box: column X is at (bx + X * cos, by - X * sin).
typedef struct { f64 bx, by, cos, sin, w, h; } Path;
// Columns to draw, and those that need no closer look. Numbers beyond the stage are fine.
typedef struct { f64 lo, hi, in_lo, in_hi; } Span;

static void span_box(Span *s, const Path *p) {
  for (i32 k = 0; k < 2; k++) {
    f64 at = k ? p->by : p->bx, d = k ? -p->sin : p->cos, size = k ? p->h : p->w;
    if (d > 1e-9 || d < -1e-9) {
      f64 a = (-0.5 - at) / d, b = (size + 0.5 - at) / d, c = (0.5 - at) / d, e = (size - 0.5 - at) / d;
      s->lo = fmax2(s->lo, ceil(fmin2(a, b))); s->hi = fmin2(s->hi, floor(fmax2(a, b)));
      s->in_lo = fmax2(s->in_lo, ceil(fmin2(c, e))); s->in_hi = fmin2(s->in_hi, floor(fmax2(c, e)));
      if (size < 1) s->in_hi = -1;
    } else {
      if (at <= -0.5 || at >= size + 0.5) s->hi = -1;
      if (at < 0.5 || at > size - 0.5) s->in_hi = -1;
    }
  }
}

// Along a row the ellipse equation is a parabola: only its two ends need a closer look.
static void span_circle(Span *s, const Path *w, f64 near, f64 far) {
  f64 rx = w->w / 2, ry = w->h / 2;
  f64 p = w->bx / rx - 1, q = w->by / ry - 1, dx = w->cos / rx, dy = -w->sin / ry;
  f64 a2 = dx * dx + dy * dy, a1 = p * dx + q * dy, a0 = p * p + q * q;
  f64 outer = a1 * a1 - a2 * (a0 - far), inner = a1 * a1 - a2 * (a0 - near);
  if (outer <= 0) { s->hi = s->lo - 1; return; }
  f64 o = sqrt(outer);
  s->lo = fmax2(s->lo, ceil((-a1 - o) / a2)); s->hi = fmin2(s->hi, floor((-a1 + o) / a2));
  s->in_lo = 1; s->in_hi = 0;
  if (inner > 0 && near > 0) { f64 e = sqrt(inner); s->in_lo = ceil((-a1 - e) / a2); s->in_hi = floor((-a1 + e) / a2); }
}

// Leaves out columns that would only read the empty margins of the picture.
static void span_filled(Span *s, const Path *w, const Level *l, f64 ku, f64 kv, f64 u0, f64 v0) {
  f64 va = (w->by - s->lo * w->sin) * kv + v0, vb = (w->by - s->hi * w->sin) * kv + v0, last = l->h - 1;
  i32 y0 = (i32)fmax2(0, fmin2(last, floor(fmin2(va, vb) / 65536)));
  i32 y1 = (i32)fmax2(0, fmin2(last, floor(fmax2(va, vb) / 65536) + 1));
  i32 left = l->w, right = -1;
  for (i32 y = y0; y <= y1; y++) { left = imin(left, l->margins[y * 2]); right = imax(right, l->margins[y * 2 + 1]); }
  if (right < 0) { s->hi = s->lo - 1; return; }
  f64 du = w->cos * ku, from = w->bx * ku + u0;
  f64 p = ((left - 1) * 65536.0 - from) / du, q = ((right + 1) * 65536.0 - from) / du;
  if (left > 0) { if (du > 1) s->lo = fmax2(s->lo, floor(p)); else if (du < -1) s->hi = fmin2(s->hi, ceil(p)); }
  if (right < l->w - 1) { if (du > 1) s->hi = fmin2(s->hi, ceil(q)); else if (du < -1) s->lo = fmax2(s->lo, floor(q)); }
}

static inline u32 cut(u32 s, f64 k) { return k <= 0 ? 0 : k < 1 ? fade(s, (i32)(k * 255 + 0.5)) : s; }

static void edge_circle(u32 *row, i32 lo, i32 hi, i32 in_lo, i32 in_hi, const Path *w) {
  f64 rx = w->w / 2, ry = w->h / 2;
  for (i32 X = lo; X <= hi; X++) {
    if (X >= in_lo && X <= in_hi) { X = in_hi; continue; }
    u32 *at = row + X - lo;
    if (*at == 0) continue;
    // Distance to the ellipse, by the slope of its equation.
    f64 ex = (w->bx + X * w->cos - rx) / rx, ey = (w->by - X * w->sin - ry) / ry, f = sqrt(ex * ex + ey * ey);
    f64 g = sqrt(ex * ex / (rx * rx) + ey * ey / (ry * ry)) / f;
    *at = cut(*at, 0.5 - (f - 1) / g);
  }
}

static void edge_round(u32 *row, i32 lo, i32 hi, const Path *w) {
  f64 rx = w->w / 2, ry = w->h / 2, corner = fmin2(w->w, w->h) * 0.18;
  for (i32 X = lo; X <= hi; X++) {
    u32 *at = row + X - lo;
    if (*at == 0) continue;
    f64 ex = fabs(w->bx + X * w->cos - rx) - rx + corner, ey = fabs(w->by - X * w->sin - ry) - ry + corner;
    *at = cut(*at, 0.5 + corner - (ex > 0 && ey > 0 ? sqrt(ex * ex + ey * ey) : fmax2(ex, ey)));
  }
}

static void edge_box(u32 *row, i32 lo, i32 hi, i32 in_lo, i32 in_hi, const Path *w) {
  for (i32 X = lo; X <= hi; X++) {
    if (X >= in_lo && X <= in_hi) { X = in_hi; continue; }
    f64 px = w->bx + X * w->cos, py = w->by - X * w->sin;
    f64 ex = fmin2(px + 0.5, w->w) - fmax2(px - 0.5, 0), ey = fmin2(py + 0.5, w->h) - fmax2(py - 0.5, 0);
    u32 *at = row + X - lo;
    *at = ex <= 0 || ey <= 0 ? 0 : fade(*at, (i32)(ex * ey * 255 + 0.5));
  }
}

/** px: row Y0 of the stage, W wide. shape: 0 box, 1 circle, 2 round corners. mask: 0 or a picture.
 *  tint: -1 or the strength of `word`. room: 4 * (X1 - X0 + 9) + width of the picture + 8 words. */
API(st_image) void st_image(u32 *px, i32 W, i32 X0, i32 X1, i32 Y0, i32 Y1, f64 x, f64 y, f64 w, f64 h, f64 cos, f64 sin, f64 ox, f64 oy,
  Pic *pic, i32 lx, i32 ly, f64 ku, f64 kv, f64 u0, f64 v0, i32 upright, i32 shape, f64 near, f64 far,
  Pic *mask, i32 ax, i32 ay, f64 mu, f64 mv, i32 tint, u32 word, i32 strength, u32 *room) {
  const Level *src = level(pic, lx, ly, 0), *alpha = mask ? level(mask, ax, ay, 0) : 0;
  i32 most = X1 - X0 + 9;
  u32 *row = room, *second = row + most, *line = second + most * 3;
  i32 *at = (i32 *)second + most, *part = at + most;
  f64 Px = x + ox, Py = y + oy;
  Path way = { 0, 0, cos, sin, w, h };
  Span all = { X0, X1, X0, X1 };
  // An upright picture reads the same columns on every row.
  if (upright) {
    all.lo = fmax2(X0, floor(x)); all.hi = fmin2(X1, ceil(x + w) - 1);
    if (all.lo > all.hi) return;
    columns(at, part, (i32)(all.hi - all.lo) + 4, jsround((all.lo + 0.5 - x) * ku + u0), ku, src->w);
    all.in_lo = fmax2(all.lo, ceil(x)); all.in_hi = fmin2(all.hi, floor(x + w) - 1);
  }
  for (i32 Y = Y0; Y <= Y1; Y++, px += W) {
    f64 dy = Y + 0.5 - Py;
    way.bx = (0.5 - Px) * cos + dy * sin + ox; way.by = (Px - 0.5) * sin + dy * cos + oy;
    Span s = all;
    if (!upright) span_box(&s, &way);
    else {
      if (way.by <= -0.5 || way.by >= h + 0.5) continue;
      if (way.by < 0.5 || way.by > h - 0.5) s.in_hi = -1;
    }
    if (shape == 1) span_circle(&s, &way, near, far);
    if (!pic->solid && s.lo <= s.hi) span_filled(&s, &way, src, ku, kv, u0, v0);
    if (s.lo > s.hi) continue;
    i32 lo = (i32)s.lo, hi = (i32)s.hi, in_lo = (i32)s.in_lo, in_hi = (i32)s.in_hi, n = hi - lo + 1;
    f64 bu = way.bx + lo * cos, bv = way.by - lo * sin;
    if (upright) {
      i32 skip = lo - (i32)all.lo;
      straight(row, n, src, jsround(way.by * kv + v0), at + skip, part + skip, line);
    } else slanted(row, n, src, bu * ku + u0, bv * kv + v0, cos * ku, -sin * kv);
    if (shape == 1) edge_circle(row, lo, hi, in_lo, in_hi, &way);
    else if (shape) edge_round(row, lo, hi, &way);
    else if (in_lo > lo || in_hi < hi) edge_box(row, lo, hi, in_lo, in_hi, &way);
    if (alpha) {
      slanted(second, n, alpha, bu * mu - 32768, bv * mv - 32768, cos * mu, -sin * mv);
      fade_by_row(row, n, second);
    }
    if (tint >= 0) tint_row(row, n, tint, word);
    if (strength < 255) fade_row(row, n, strength, strength);
    over(px + lo, row, n);
  }
}

// ---- a picture pixel for pixel ----

/** Both addresses are those of the first pixel; W and sw are the widths of the stage and the picture. */
API(st_copy) void st_copy(u32 *dst, i32 W, const u32 *src, i32 sw, i32 n, i32 rows) {
  for (; rows > 0; rows--, dst += W, src += sw) {
    for (i32 i = 0; i < n; i++) {
      if (i + 4 <= n) {
        v128_t v = wasm_v128_load(src + i);
        if (all_solid(v)) { wasm_v128_store(dst + i, v); i += 3; continue; }
      }
      u32 v = src[i], d = dst[i];
      if (v >= SOLID) dst[i] = v;
      else if (v >= 0x01000000) dst[i] = d < 0x01000000 ? v : over_soft(d, fade(v | SOLID, v >> 24));
    }
  }
}

// ---- perspective ----

// Math.max, which passes on what is not a number: a row through the horizon then uses the full picture.
static inline f64 jsmax(f64 a, f64 b) { return a != a ? a : a > b ? a : b; }

static i32 steps(f64 scale, f64 size) {
  i32 l = 0;
  while (scale > 1.4142135623730951 && size > 1) { scale /= 2; size /= 2; l++; }
  return l;
}

/** m: the nine numbers that lead from the stage to the unit square. side: a, b, c for every side, the
 *  inward distance being a * x + b * y + c. room: 3 * (X1 - X0 + 9) words. New copies of the picture
 *  go to `top`; returns where they end. */
API(st_warp) u8 *st_warp(u32 *px, i32 W, i32 X0, i32 X1, i32 Y0, i32 Y1, const f64 *m, const f64 *side, i32 sides,
  f64 qx, f64 qy, f64 qw, f64 qh, i32 light, i32 alpha, Pic *pic, u32 *row, u8 *top) {
  f64 A = m[0], B = m[1], C = m[2], D = m[3], E = m[4], F = m[5], G = m[6], H = m[7], I = m[8];
  i32 most = X1 - X0 + 9, *at_u = (i32 *)row + most, *at_v = at_u + most, flat = fabs(G) < 1e-12 && fabs(H) < 1e-12;
  for (i32 y = Y0; y <= Y1; y++, px += W) {
    f64 py = y + 0.5, first = X0, last = X1, in_first = X0, in_last = X1;
    // Sides reach half a pixel further out than drawn, so neighbours never show a seam.
    for (i32 k = 0; k < sides * 3; k += 3) {
      f64 a = side[k], e = side[k + 1] * py + side[k + 2] + a * 0.5;
      if (a > 1e-9) { first = fmax2(first, ceil((-1 - e) / a)); in_first = fmax2(in_first, ceil(-e / a)); }
      else if (a < -1e-9) { last = fmin2(last, floor((-1 - e) / a)); in_last = fmin2(in_last, floor(-e / a)); }
      else if (e <= -1) { last = -1; break; }
      else if (e < 0) in_last = -1;
    }
    if (last < first) continue;
    i32 lo = (i32)first, hi = (i32)last, in_lo = (i32)in_first, in_hi = (i32)in_last, count = hi - lo + 1;
    // How many picture pixels one step covers here decides which reduced copy is read.
    f64 mid = ((lo + hi) >> 1) + 0.5, w = 1 / (G * mid + H * py + I), u = (A * mid + B * py + C) * w, v = (D * mid + E * py + F) * w;
    f64 su = jsmax(fabs(A - u * G), fabs(B - u * H)) * fabs(w) * qw, sv = jsmax(fabs(D - v * G), fabs(E - v * H)) * fabs(w) * qh;
    i32 lx = steps(su, pic->w), ly = steps(sv, pic->h);
    const Level *src = level(pic, lx, ly, &top);
    f64 kx = 65536.0 / (1 << lx), ky = 65536.0 / (1 << ly);
    f64 ku = qw * kx, kv = qh * ky, ou = qx * kx - 32768, ov = qy * ky - 32768, x = lo + 0.5;
    f64 nu = A * x + B * py + C, nv = D * x + E * py + F;
    if (flat) slanted(row, count, src, nu / I * ku + ou, nv / I * kv + ov, A / I * ku, D / I * kv);
    else {
      perspective(at_u, at_v, count, src, nu, nv, G * x + H * py + I, A, D, G, ku, kv, ou, ov);
      freely(row, count, src, at_u, at_v);
    }
    if (light < 255) fade_row(row, count, light, 255);
    if (in_lo > lo || in_hi < hi) {
      for (i32 X = lo; X <= hi; X++) {
        if (X >= in_lo && X <= in_hi) { X = in_hi; continue; }
        f64 c = 1;
        for (i32 k = 0; k < sides * 3; k += 3) c = fmin2(c, side[k] * (X + 0.5) + side[k + 1] * py + side[k + 2] + 1);
        row[X - lo] = cut(row[X - lo], c);
      }
    }
    if (alpha < 255) fade_row(row, count, alpha, alpha);
    over(px + lo, row, count);
  }
  return top;
}
