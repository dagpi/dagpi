// The pixel loops of effects/shared/filter.js. Planes hold one f32 per pixel. Loops that run in fours
// may read and write up to three values past the end of a block, so blocks are given 16 bytes more.
#include "kernel.h"

#define F2(v) wasm_f64x2_splat(v)
#define ADD wasm_f64x2_add
#define SUB wasm_f64x2_sub
#define MUL wasm_f64x2_mul

static inline v128_t two(const f32 *p) { return wasm_f64x2_promote_low_f32x4(wasm_v128_load64_zero(p)); }
static inline v128_t high(v128_t v) { return wasm_i64x2_shuffle(v, v, 1, 1); }
static inline v128_t join(v128_t a, v128_t b) {
  return wasm_i64x2_shuffle(wasm_f32x4_demote_f64x2_zero(a), wasm_f32x4_demote_f64x2_zero(b), 0, 2);
}

// ---- box blur ----

static inline v128_t pair(const f32 *a, const f32 *b, i32 x) {
  return wasm_f64x2_promote_low_f32x4(wasm_v128_load32_lane(b + x, wasm_v128_load32_zero(a + x), 1));
}

// Four rows at once. When rows run out the last one is simply done again.
static __attribute__((noinline)) void blur_rows(const f32 *p, f32 *t, i32 w, i32 h, i32 r) {
  const v128_t f = F2(1.0 / (2 * r + 1)), r1 = F2(r + 1);
  for (i32 y = 0; y < h; y += 4) {
    const i32 a = y * w, b = imin(y + 1, h - 1) * w, c = imin(y + 2, h - 1) * w, d = imin(y + 3, h - 1) * w;
    const f32 *pa = p + a, *pb = p + b, *pc = p + c, *pd = p + d;
    f32 *ta = t + a, *tb = t + b, *tc = t + c, *td = t + d;
    v128_t s = MUL(pair(pa, pb, 0), r1), z = MUL(pair(pc, pd, 0), r1);
    for (i32 x = 1; x <= r; x++) { s = ADD(s, pair(pa, pb, x)); z = ADD(z, pair(pc, pd, x)); }
    for (i32 x = 0; x < w; x++) {
      const i32 in = imin(x + r + 1, w - 1), off = imax(x - r, 0);
      const v128_t o = join(MUL(s, f), MUL(z, f));
      wasm_v128_store32_lane(ta + x, o, 0);
      wasm_v128_store32_lane(tb + x, o, 1);
      wasm_v128_store32_lane(tc + x, o, 2);
      wasm_v128_store32_lane(td + x, o, 3);
      s = ADD(s, SUB(pair(pa, pb, in), pair(pa, pb, off)));
      z = ADD(z, SUB(pair(pc, pd, in), pair(pc, pd, off)));
    }
  }
}

static __attribute__((noinline)) void blur_columns(const f32 *t, f32 *p, f64 *sum, i32 w, i32 h, i32 r) {
  const v128_t f = F2(1.0 / (2 * r + 1)), r1 = F2(r + 1);
  for (i32 x = 0; x < w; x += 2) wasm_v128_store(sum + x, MUL(two(t + x), r1));
  for (i32 y = 1; y <= r; y++) {
    const f32 *a = t + y * w;
    for (i32 x = 0; x < w; x += 2) wasm_v128_store(sum + x, ADD(wasm_v128_load(sum + x), two(a + x)));
  }
  for (i32 y = 0; y < h; y++, p += w) {
    const f32 *in = t + imin(h - 1, y + r + 1) * w, *off = t + imax(0, y - r) * w;
    for (i32 x = 0; x < w; x += 4) {
      const v128_t s = wasm_v128_load(sum + x), z = wasm_v128_load(sum + x + 2);
      wasm_v128_store(p + x, join(MUL(s, f), MUL(z, f)));
      wasm_v128_store(sum + x, ADD(s, SUB(two(in + x), two(off + x))));
      wasm_v128_store(sum + x + 2, ADD(z, SUB(two(in + x + 2), two(off + x + 2))));
    }
  }
}

// t: like p. sum: w + 4 doubles
API(fx_soften) void fx_soften(f32 *p, f32 *t, f64 *sum, i32 w, i32 h, i32 r, i32 passes) {
  for (; passes > 0; passes--) {
    blur_rows(p, t, w, h, imin(r, w - 1));
    blur_columns(t, p, sum, w, h, imin(r, h - 1));
  }
}

static void softened(const f32 *l, f32 *to, f32 *t, f64 *sum, i32 w, i32 h, i32 r) {
  if (r < 1) { copy8(to, l, w * h * 4); return; }
  blur_rows(l, t, w, h, imin(r, w - 1));
  blur_columns(t, to, sum, w, h, imin(r, h - 1));
}

API(fx_lines) void fx_lines(const f32 *l, f32 *fine, f32 *wide, f32 *t, f64 *sum, i32 w, i32 h, i32 r, i32 far, f64 from, f64 to) {
  softened(l, fine, t, sum, w, h, r);
  softened(l, wide, t, sum, w, h, far);
  const v128_t lo = F2(from), hi = F2(to), span = F2(to - from), none = F2(0), one = F2(1), k2 = F2(2), k3 = F2(3);
  for (i32 i = 0, n = w * h; i < n; i += 2) {
    const v128_t v = SUB(two(wide + i), two(fine + i));
    v128_t s = wasm_v128_bitselect(one, wasm_f64x2_div(SUB(v, lo), span), wasm_f64x2_ge(v, hi));
    s = wasm_v128_bitselect(none, s, wasm_f64x2_le(v, lo));
    s = MUL(MUL(s, s), SUB(k3, MUL(k2, s)));
    wasm_v128_store64_lane(fine + i, wasm_f32x4_demote_f64x2_zero(s), 0);
  }
}

// ---- planes ----

API(fx_grey) void fx_grey(const u32 *src, f32 *out, i32 n, f64 under) {
  const v128_t low = wasm_i32x4_const_splat(255), full = F2(255), one = F2(1), U = F2(under);
  const v128_t kr = F2(0.299), kg = F2(0.587), kb = F2(0.114);
  for (i32 i = 0; i < n; i += 4) {
    const v128_t v = wasm_v128_load(src + i);
    v128_t r = wasm_v128_and(v, low), g = wasm_v128_and(wasm_u32x4_shr(v, 8), low), b = wasm_v128_and(wasm_u32x4_shr(v, 16), low);
    v128_t a = wasm_u32x4_shr(v, 24), got[2];
    const i32 solid = wasm_i32x4_all_true(wasm_i32x4_eq(a, low));
    for (i32 k = 0; k < 2; k++) {
      v128_t s = ADD(MUL(wasm_f64x2_convert_low_i32x4(r), kr), MUL(wasm_f64x2_convert_low_i32x4(g), kg));
      s = wasm_f64x2_div(ADD(s, MUL(wasm_f64x2_convert_low_i32x4(b), kb)), full);
      if (!solid) {
        const v128_t q = wasm_f64x2_div(wasm_f64x2_convert_low_i32x4(a), full);
        s = ADD(MUL(s, q), MUL(U, SUB(one, q)));
      }
      got[k] = s;
      r = high(r); g = high(g); b = high(b); a = high(a);
    }
    wasm_v128_store(out + i, join(got[0], got[1]));
  }
}

API(fx_slopes) void fx_slopes(const f32 *p, f32 *gx, f32 *gy, i32 w, i32 h) {
  const v128_t k2 = F2(2), eighth = F2(0.125);
  for (i32 y = 0; y < h; y++, gx += w, gy += w) {
    const f32 *m = p + y * w, *u = y ? m - w : m, *d = y < h - 1 ? m + w : m;
    for (i32 x = 0; x < w;) {
      if (x && x + 2 < w) {
        const v128_t ul = two(u + x - 1), ur = two(u + x + 1), dl = two(d + x - 1), dr = two(d + x + 1);
        const v128_t across = ADD(SUB(SUB(ADD(ur, dr), ul), dl), MUL(k2, SUB(two(m + x + 1), two(m + x - 1))));
        const v128_t down = ADD(SUB(SUB(ADD(dl, dr), ul), ur), MUL(k2, SUB(two(d + x), two(u + x))));
        wasm_v128_store64_lane(gx + x, wasm_f32x4_demote_f64x2_zero(MUL(across, eighth)), 0);
        wasm_v128_store64_lane(gy + x, wasm_f32x4_demote_f64x2_zero(MUL(down, eighth)), 0);
        x += 2;
        continue;
      }
      const i32 l = x ? x - 1 : x, r = x < w - 1 ? x + 1 : x;
      const f64 ul = u[l], ur = u[r], dl = d[l], dr = d[r];
      gx[x] = (ur + dr - ul - dl + 2 * ((f64)m[r] - m[l])) / 8;
      gy[x] = (dl + dr - ul - ur + 2 * ((f64)d[x] - u[x])) / 8;
      x++;
    }
  }
}

API(fx_strength) void fx_strength(const f32 *gx, const f32 *gy, f32 *out, i32 n) {
  for (i32 i = 0; i < n; i += 2) {
    const v128_t x = two(gx + i), y = two(gy + i);
    wasm_v128_store64_lane(out + i, wasm_f32x4_demote_f64x2_zero(wasm_f64x2_sqrt(ADD(MUL(x, x), MUL(y, y)))), 0);
  }
}

// ---- tones ----

static u32 bins[512];

static void histogram(const f32 *p, i32 n, f64 k) {
  const v128_t K = F2(k), none = F2(0), most = F2(511);
  fill8(bins, 0, sizeof bins);
  i32 i = 0;
  for (; i + 2 <= n; i += 2) {
    const v128_t at = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_pmin(wasm_f64x2_pmax(MUL(two(p + i), K), none), most));
    bins[wasm_i32x4_extract_lane(at, 0)]++;
    bins[wasm_i32x4_extract_lane(at, 1)]++;
  }
  if (i < n) { const f64 v = p[i] * k; bins[v < 0 ? 0 : v > 511 ? 511 : (i32)v]++; }
}

static i32 below(f64 left) {
  i32 i = 0;
  while (i < 511 && (left -= bins[i]) > 0) i++;
  return i;
}

API(fx_share) i32 fx_share(const f32 *p, i32 n, f64 q, f64 k) {
  histogram(p, n, k);
  return below(q * n);
}

API(fx_level) void fx_level(f32 *p, i32 n, f64 lo, f64 hi, f64 least) {
  histogram(p, n, 511);
  f64 a = below(lo * n) / 511.0, b = below(hi * n) / 511.0;
  if (b - a < least) { const f64 m = (a + b) / 2; a = fmax2(0, fmin2(1 - least, m - least / 2)); b = a + least; }
  const v128_t A = F2(a), K = F2(1 / (b - a)), none = F2(0), one = F2(1);
  for (i32 i = 0; i < n; i += 2) {
    const v128_t v = wasm_f64x2_pmin(wasm_f64x2_pmax(MUL(SUB(two(p + i), A), K), none), one);
    wasm_v128_store64_lane(p + i, wasm_f32x4_demote_f64x2_zero(v), 0);
  }
}

API(fx_noise) void fx_noise(f32 *out, i32 n) {
  u32 s = 88172645;
  for (i32 i = 0; i < n; i++) {
    s ^= s << 13; s ^= s >> 17; s ^= s << 5;
    out[i] = s / 4294967296.0;
  }
}

// ---- pictures ----

static inline v128_t wide(const u8 *p) { return wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(p))); }

API(fx_pull) void fx_pull(const u8 *d, i32 w, i32 h, u8 *out, const f32 *sx, const f32 *sy, i32 n) {
  const v128_t most = wasm_f64x2_make(w - 1, h - 1), none = F2(0), half = F2(0.5), one = F2(1);
  for (i32 i = 0; i < n; i++, out += 4) {
    const v128_t spot = wasm_f64x2_promote_low_f32x4(wasm_v128_load32_lane(sy + i, wasm_v128_load32_zero(sx + i), 1));
    const v128_t at = wasm_f64x2_pmin(wasm_f64x2_pmax(SUB(spot, half), none), most), cell = wasm_i32x4_trunc_sat_f64x2_zero(at);
    const v128_t f = SUB(at, wasm_f64x2_convert_low_i32x4(cell)), g = SUB(one, f);
    const i32 x0 = wasm_i32x4_extract_lane(cell, 0), y0 = wasm_i32x4_extract_lane(cell, 1);
    const u8 *a = d + (y0 * w + x0) * 4, *b = a + (x0 < w - 1) * 4, *c = a + (y0 < h - 1) * w * 4, *e = c + (b - a);
    // Left and right share of the upper row, then of the lower one.
    const v128_t across = wasm_i64x2_shuffle(g, f, 0, 2), top = MUL(across, wasm_i64x2_shuffle(g, g, 1, 1)), low = MUL(across, high(f));
    v128_t KA = wasm_i64x2_shuffle(top, top, 0, 0), KB = high(top), KC = wasm_i64x2_shuffle(low, low, 0, 0), KE = high(low);
    i32 alpha = 255;
    if ((a[3] & b[3] & c[3] & e[3]) != 255) {
      KA = MUL(KA, F2(a[3])); KB = MUL(KB, F2(b[3])); KC = MUL(KC, F2(c[3])); KE = MUL(KE, F2(e[3]));
      const v128_t sum = ADD(ADD(ADD(KA, KB), KC), KE);
      const f64 seen = wasm_f64x2_extract_lane(sum, 0);
      if (seen < 0.5) continue;
      alpha = clamp8(seen);
      KA = wasm_f64x2_div(KA, sum); KB = wasm_f64x2_div(KB, sum); KC = wasm_f64x2_div(KC, sum); KE = wasm_f64x2_div(KE, sum);
    }
    const v128_t A = wide(a), B = wide(b), C = wide(c), E = wide(e);
#define SUM(part) ADD(ADD(ADD(MUL(part(A), KA), MUL(part(B), KB)), MUL(part(C), KC)), MUL(part(E), KE))
#define BLUE(v) wasm_f64x2_convert_low_i32x4(high(v))
    // Added to 2^52 a small number is rounded, halves to even, and lies in the lowest bits.
    const v128_t rg = ADD(SUM(wasm_f64x2_convert_low_i32x4), F2(4503599627370496.0)), blue = ADD(SUM(BLUE), F2(4503599627370496.0));
    v128_t all = wasm_i32x4_replace_lane(wasm_i32x4_shuffle(rg, blue, 0, 2, 4, 4), 3, alpha);
    all = wasm_i16x8_narrow_i32x4(all, all);
    wasm_v128_store32_lane(out, wasm_u8x16_narrow_i16x8(all, all), 0);
  }
}

#define M 0x00ff00ffu
#define ALPHA 0xff000000u

// Running sums of every column over the last bh rows. As in JavaScript: red and blue share a word,
// green shares one with the number of pixels, squares have their own.
static __attribute__((noinline)) void calm_columns(const u32 *now, const u32 *old, u32 *rb, u32 *g, u32 *q, i32 w) {
  const v128_t m = wasm_i32x4_const_splat(M), low = wasm_i32x4_const_splat(255), unit = wasm_i32x4_const_splat(65536);
  for (i32 x = 0; x < w; x += 4) {
    v128_t RB = wasm_v128_load(rb + x), G = wasm_v128_load(g + x), Q = wasm_v128_load(q + x);
    for (i32 k = 0; k < 2; k++) {
      const u32 *src = k ? old : now;
      if (!src) break;
      v128_t v = wasm_v128_load(src + x);
      const v128_t seen = wasm_i32x4_shr(v, 31);
      v = wasm_v128_and(v, seen);
      const v128_t c = wasm_v128_and(v, m), b = wasm_v128_and(wasm_u32x4_shr(v, 8), low);
      const v128_t one = wasm_v128_or(b, wasm_v128_and(unit, seen));
      const v128_t cc = wasm_i32x4_dot_i16x8(c, c), sq = wasm_i32x4_add(cc, wasm_i32x4_dot_i16x8(b, b));
      if (k) { RB = wasm_i32x4_sub(RB, c); G = wasm_i32x4_sub(G, one); Q = wasm_i32x4_sub(Q, sq); }
      else { RB = wasm_i32x4_add(RB, c); G = wasm_i32x4_add(G, one); Q = wasm_i32x4_add(Q, sq); }
    }
    wasm_v128_store(rb + x, RB); wasm_v128_store(g + x, G); wasm_v128_store(q + x, Q);
  }
}

// Mean and spread of nx squares, bw wide, from the column sums.
static __attribute__((noinline)) void calm_squares(const u32 *rb, const u32 *g, const u32 *q, u32 *part, const f64 *over, i32 bw, i32 nx, u32 *mean, f32 *spread) {
  u32 *red = part, *green = red + nx + 4, *square = green + nx + 4;
  u32 a = 0, b = 0, c = 0;
  for (i32 x = 0; x < bw - 1; x++) { a += rb[x]; b += g[x]; c += q[x]; }
  for (i32 i = 0; i < nx; i++) {
    a += rb[i + bw - 1]; b += g[i + bw - 1]; c += q[i + bw - 1];
    red[i] = a; green[i] = b; square[i] = c;
    a -= rb[i]; b -= g[i]; c -= q[i];
  }
  const v128_t low = wasm_i32x4_const_splat(65535), half = F2(0.5);
  for (i32 i = 0; i < nx; i += 2) {
    const v128_t RB = wasm_v128_load64_zero(red + i), G = wasm_v128_load64_zero(green + i), Q = wasm_v128_load64_zero(square + i);
    const u32 n0 = green[i] >> 16, n1 = i + 1 < nx ? green[i + 1] >> 16 : 0;
    const v128_t f = wasm_f64x2_make(over[n0], over[n1]);
    const v128_t r = MUL(wasm_f64x2_convert_low_i32x4(wasm_v128_and(RB, low)), f);
    const v128_t k = MUL(wasm_f64x2_convert_low_i32x4(wasm_v128_and(G, low)), f);
    const v128_t u = MUL(wasm_f64x2_convert_low_i32x4(wasm_u32x4_shr(RB, 16)), f);
    const v128_t s = SUB(SUB(SUB(MUL(wasm_f64x2_convert_low_i32x4(Q), f), MUL(r, r)), MUL(k, k)), MUL(u, u));
    wasm_v128_store64_lane(spread + i, wasm_f32x4_demote_f64x2_zero(s), 0);
    v128_t c = wasm_i32x4_trunc_sat_f64x2_zero(ADD(r, half));
    c = wasm_v128_or(c, wasm_i32x4_shl(wasm_i32x4_trunc_sat_f64x2_zero(ADD(k, half)), 8));
    c = wasm_v128_or(c, wasm_i32x4_shl(wasm_i32x4_trunc_sat_f64x2_zero(ADD(u, half)), 16));
    wasm_v128_store64_lane(mean + i, c, 0);
    if (!n0) spread[i] = 1e9f;
    if (!n1) spread[i + 1] = 1e9f; // when there is no such square, the next row writes over it
  }
}

static __attribute__((noinline)) void calm_choose(const u32 *src, u32 *px, const u32 *mean, const f32 *spread, i32 w, i32 bw, i32 nx, i32 up, i32 low) {
  const v128_t none = wasm_f32x4_const_splat(1e9f), alpha = wasm_i32x4_const_splat((i32)ALPHA);
  for (i32 x = 0; x < w;) {
    const i32 l = imax(0, x - bw + 1), e = imin(x, nx - 1);
    if (x >= bw - 1 && x + 4 <= nx) {
      const i32 at[4] = { up + l, up + e, low + l, low + e };
      v128_t least = wasm_v128_load(spread + at[0]), c = wasm_v128_load(mean + at[0]);
      for (i32 k = 1; k < 4; k++) {
        const v128_t v = wasm_v128_load(spread + at[k]), less = wasm_f32x4_lt(v, least);
        least = wasm_v128_bitselect(v, least, less);
        c = wasm_v128_bitselect(wasm_v128_load(mean + at[k]), c, less);
      }
      const v128_t s = wasm_v128_load(src + x), a = wasm_v128_and(s, alpha);
      c = wasm_v128_bitselect(s, wasm_v128_or(c, a), wasm_f32x4_eq(least, none));
      wasm_v128_store(px + x, wasm_v128_andnot(c, wasm_i32x4_eq(a, wasm_i32x4_const_splat(0))));
      x += 4;
      continue;
    }
    i32 at = up + l;
    if (spread[up + e] < spread[at]) at = up + e;
    if (spread[low + l] < spread[at]) at = low + l;
    if (spread[low + e] < spread[at]) at = low + e;
    const u32 a = src[x] & ALPHA;
    px[x] = !a ? 0 : spread[at] == 1e9f ? src[x] : mean[at] | a;
    x++;
  }
}

// mean and spread: a word for each of the nx * ny squares. work: 257 doubles and 6 rows of w + 8 words
API(fx_calm) void fx_calm(const u32 *src, u32 *px, u32 *mean, f32 *spread, f64 *work, i32 w, i32 h, i32 r) {
  const i32 bw = imin(w, r + 1), bh = imin(h, r + 1), nx = w - bw + 1, ny = h - bh + 1;
  work[0] = 0;
  for (i32 i = 1; i <= bw * bh; i++) work[i] = 1.0 / i;
  u32 *rb = (u32 *)(work + 257), *g = rb + w + 8, *q = g + w + 8;
  fill8(rb, 0, (w + 8) * 12);
  for (i32 y = 0; y < h; y++) {
    calm_columns(src + y * w, y >= bh ? src + (y - bh) * w : 0, rb, g, q, w);
    const i32 to = (y - bh + 1) * nx;
    if (to >= 0) calm_squares(rb, g, q, q + w + 8, work, bw, nx, mean + to, spread + to);
  }
  for (i32 y = 0; y < h; y++) calm_choose(src + y * w, px + y * w, mean, spread, w, bw, nx, imax(0, y - bh + 1) * nx, imin(y, ny - 1) * nx);
}

#define LOW(v) wasm_u16x8_extend_low_u8x16(v)
#define HIGH(v) wasm_u16x8_extend_high_u8x16(v)

// sum: 8 bytes for each of w + 6 pixels
static __attribute__((noinline)) void tent_solid(const u32 *a, const u32 *b, const u32 *c, u32 *out, u64 *sum, i32 w) {
  for (i32 x = 0; x < w; x += 4) {
    const v128_t A = wasm_v128_load(a + x), B = wasm_v128_load(b + x), C = wasm_v128_load(c + x);
    wasm_v128_store(sum + 1 + x, wasm_i16x8_add(wasm_i16x8_add(LOW(A), LOW(C)), wasm_i16x8_shl(LOW(B), 1)));
    wasm_v128_store(sum + 3 + x, wasm_i16x8_add(wasm_i16x8_add(HIGH(A), HIGH(C)), wasm_i16x8_shl(HIGH(B), 1)));
  }
  sum[0] = sum[1]; sum[w + 1] = sum[w];
  const v128_t half = wasm_i16x8_const_splat(8);
  for (i32 x = 0; x < w; x += 4) {
    v128_t got[2];
    for (i32 k = 0; k < 2; k++) {
      const u64 *s = sum + x + k * 2;
      const v128_t v = wasm_i16x8_add(wasm_i16x8_add(wasm_v128_load(s), wasm_v128_load(s + 2)), wasm_i16x8_shl(wasm_v128_load(s + 1), 1));
      got[k] = wasm_u16x8_shr(wasm_i16x8_add(v, half), 4);
    }
    wasm_v128_store(out + x, wasm_v128_or(wasm_u8x16_narrow_i16x8(got[0], got[1]), wasm_i32x4_const_splat((i32)ALPHA)));
  }
}

// a, b, c: rows with one more pixel at both ends
static __attribute__((noinline)) void tent_clear(const u32 *a, const u32 *b, const u32 *c, u32 *out, i32 w) {
  const v128_t alpha = wasm_i32x4_const_splat((i32)ALPHA), none = wasm_i32x4_const_splat(0), half = wasm_i16x8_const_splat(8);
  for (i32 x = 1; x <= w; x += 4) {
    const v128_t m = wasm_v128_load(b + x), keep = wasm_v128_and(m, alpha);
    v128_t lo = wasm_i16x8_shl(LOW(m), 2), hi = wasm_i16x8_shl(HIGH(m), 2);
    const u32 *at[8] = { a + x, c + x, b + x - 1, b + x + 1, a + x - 1, a + x + 1, c + x - 1, c + x + 1 };
    for (i32 k = 0; k < 8; k++) {
      v128_t v = wasm_v128_load(at[k]);
      v = wasm_v128_bitselect(m, v, wasm_i32x4_eq(wasm_v128_and(v, alpha), none));
      const u32 by = k < 4;
      lo = wasm_i16x8_add(lo, wasm_i16x8_shl(LOW(v), by));
      hi = wasm_i16x8_add(hi, wasm_i16x8_shl(HIGH(v), by));
    }
    const v128_t v = wasm_u8x16_narrow_i16x8(wasm_u16x8_shr(wasm_i16x8_add(lo, half), 4), wasm_u16x8_shr(wasm_i16x8_add(hi, half), 4));
    wasm_v128_store(out + x - 1, wasm_v128_andnot(wasm_v128_or(wasm_v128_andnot(v, alpha), keep), wasm_i32x4_eq(keep, none)));
  }
}

static void padded(u32 *to, const u32 *row, i32 w) {
  copy8(to + 1, row, w * 4);
  to[0] = row[0]; to[w + 1] = row[w - 1];
}

// work: 3 rows of w + 8 words
API(fx_tent) void fx_tent(const u32 *src, u32 *out, u32 *work, i32 w, i32 h) {
  u32 all = ALPHA;
  for (i32 i = 0, n = w * h; i < n; i++) all &= src[i];
  u32 *a = work, *b = a + w + 8, *c = b + w + 8;
  if (all != ALPHA) { padded(b, src, w); padded(a, src, w); }
  for (i32 y = 0; y < h; y++) {
    const u32 *m = src + y * w, *d = y < h - 1 ? m + w : m;
    if (all == ALPHA) { tent_solid(y ? m - w : m, m, d, out + y * w, (u64 *)work, w); continue; }
    padded(c, d, w);
    tent_clear(a, b, c, out + y * w, w);
    u32 *free = a;
    a = b; b = c; c = free;
  }
}

// ---- main colours ----

// Buckets of similar colours. sums: count, red, green, blue, 4096 doubles each. Returns how many
// pixels are at least half opaque.
API(fx_buckets) i32 fx_buckets(const u8 *d, i32 n, f64 *sums) {
  static u32 count[4096], sum[3][4096];
  i32 all = 0;
  fill8(count, 0, sizeof count);
  fill8(sum, 0, sizeof sum);
  for (const u8 *end = d + n * 4; d < end; d += 4) {
    if (d[3] < 128) continue;
    const u32 k = d[0] >> 4 << 8 | d[1] >> 4 << 4 | d[2] >> 4;
    count[k]++; sum[0][k] += d[0]; sum[1][k] += d[1]; sum[2][k] += d[2];
    all++;
  }
  for (i32 k = 0; k < 4096; k++) {
    sums[k] = count[k];
    for (i32 c = 0; c < 3; c++) sums[4096 * (c + 1) + k] = sum[c][k];
  }
  return all;
}

static f64 *R, *G, *B;

static inline f64 apart(i32 i, const f64 *c) {
  const f64 m = (R[i] + c[0]) / 2, x = R[i] - c[0], y = G[i] - c[1], z = B[i] - c[2];
  return sqrt((2 + m / 256) * x * x + 4 * y * y + (3 - m / 256) * z * z);
}

// sums: from fx_buckets, lost afterwards. weight: what the size of each bucket counts for.
// found: want * 4 doubles, colour and share. work: 4096 + want * 5 doubles
API(fx_settle) i32 fx_settle(f64 *sums, f64 *weight, i32 all, f64 *found, i32 want, f64 *work) {
  f64 *count = sums, *near = work, *mean = work + 4096;
  i32 used = 0, n = 0;
  R = sums + 4096; G = R + 4096; B = G + 4096;
  for (i32 k = 0; k < 4096; k++) {
    const f64 c = count[k];
    if (!c) continue;
    R[used] = R[k] / c; G[used] = G[k] / c; B[used] = B[k] / c;
    weight[used] = weight[k]; near[used] = 220; count[used++] = c;
  }
  while (n < want) {
    i32 best = -1;
    f64 most = 0;
    for (i32 i = 0; i < used; i++) {
      if (near[i] < 34) continue;
      const f64 vivid = fmax2(fmax2(R[i], G[i]), B[i]) - fmin2(fmin2(R[i], G[i]), B[i]);
      const f64 v = weight[i] * near[i] * (0.6 + vivid / 255);
      if (v > most) { most = v; best = i; }
    }
    if (best < 0) break;
    f64 *c = found + n++ * 4;
    c[0] = R[best]; c[1] = G[best]; c[2] = B[best]; c[3] = 0;
    for (i32 i = 0; i < used; i++) near[i] = fmin2(near[i], apart(i, c));
  }
  for (i32 round = 0; round < 3; round++) {
    fill8(mean, 0, n * 40);
    for (i32 i = 0; i < used; i++) {
      i32 at = 0;
      f64 least = 1e300;
      for (i32 k = 0; k < n; k++) { const f64 v = apart(i, found + k * 4); if (v < least) { least = v; at = k; } }
      f64 *s = mean + at * 5, size = count[i];
      s[3] += size;
      if (least < 90) { s[0] += R[i] * size; s[1] += G[i] * size; s[2] += B[i] * size; s[4] += size; }
    }
    for (i32 k = 0; k < n; k++) {
      const f64 *s = mean + k * 5;
      if (s[4]) for (i32 q = 0; q < 3; q++) found[k * 4 + q] = s[q] / s[4];
      found[k * 4 + 3] = s[3] / all;
    }
  }
  return n;
}

// Colours that fill more than `least` pixels in runs of equal ones, in the order they are met first.
// list: 0xRRGGBB and count, two words for each four pixels. table: mask + 1 words, a power of two and at
// least twice as many as the list has entries. Returns the number of colours.
API(fx_runs) i32 fx_runs(const u32 *px, i32 n, u32 *list, u32 *table, u32 mask, f64 least) {
  i32 found = 0, kept = 0, run = px[0] >= ALPHA;
  fill8(table, 0, (mask + 1) * 4);
  for (i32 i = 1; i <= n; i++) {
    const u32 v = px[i - 1] & 0xffffff;
    if (i < n && px[i] == (v | ALPHA)) { run++; continue; }
    if (run > 3) {
      u32 at = (v * 2654435761u >> 8) & mask;
      while (table[at] && list[table[at] * 2 - 2] != v) at = (at + 1) & mask;
      if (!table[at]) { list[found * 2] = v; list[found * 2 + 1] = 0; table[at] = ++found; }
      list[table[at] * 2 - 1] += run;
    }
    run = i < n && px[i] >= ALPHA;
  }
  for (i32 i = 0; i < found; i++) {
    const u32 v = list[i * 2], size = list[i * 2 + 1];
    if (size <= least) continue;
    list[kept * 2] = (v & 255) << 16 | (v & 0xff00) | v >> 16;
    list[kept++ * 2 + 1] = size;
  }
  return kept;
}
