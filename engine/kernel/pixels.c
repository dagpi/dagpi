// Resampling, blur and the small whole-picture loops, the same steps as core/pixels.js and core/art.js.
#include "kernel.h"

#define SOLID __attribute__((noinline)) static // one compiled piece, so a first call stays cheap

API(wr_opaque) i32 wr_opaque(const u32 *p, u32 n) {
  u32 i = 0;
  for (; i + 16 <= n; i += 16) {
    const v128_t all = wasm_v128_and(wasm_v128_and(wasm_v128_load(p + i), wasm_v128_load(p + i + 4)),
      wasm_v128_and(wasm_v128_load(p + i + 8), wasm_v128_load(p + i + 12)));
    if (!wasm_i32x4_all_true(wasm_u32x4_ge(all, wasm_u32x4_const_splat(0xff000000)))) return 0;
  }
  for (; i < n; i++) if (p[i] < 0xff000000) return 0;
  return 1;
}

API(wr_hash) u32 wr_hash(const u8 *p, u32 n) {
  u32 h = n;
  for (u32 i = 0; i < n >> 2; i++) {
    h = (h ^ ((const u32 *)p)[i]) * 0x9e3779b1u;
    h ^= h >> 15;
  }
  for (u32 i = n & ~3u; i < n; i++) h = (h ^ p[i]) * 0x01000193u;
  h = (h ^ h >> 16) * 0x85ebca6bu;
  h = (h ^ h >> 13) * 0xc2b2ae35u;
  return h ^ h >> 16;
}

// ---- resampling ----

static inline v128_t pixel(const u32 *p) { return wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(p)); }

// Sum of `n` pixels in a row, as four 32-bit numbers.
static inline v128_t run(const u32 *p, u32 n) {
  v128_t sum = wasm_i32x4_const_splat(0);
  while (n) {
    v128_t part = wasm_i16x8_const_splat(0);
    u32 k = n < 256 ? n : 256; // 16 bits hold 257 of them
    n -= k;
    for (; k >= 4; k -= 4, p += 4) {
      const v128_t v = wasm_v128_load(p);
      part = wasm_i16x8_add(part, wasm_i16x8_add(wasm_u16x8_extend_low_u8x16(v), wasm_u16x8_extend_high_u8x16(v)));
    }
    for (; k; k--, p++) part = wasm_i16x8_add(part, pixel(p));
    sum = wasm_i32x4_add(sum, wasm_i32x4_add(wasm_u32x4_extend_low_u16x8(part), wasm_u32x4_extend_high_u16x8(part)));
  }
  return sum;
}

#define OPAQUE wasm_u32x4_const_splat(0xff000000)

SOLID void halve(const u32 *src, u32 stride, u32 w, u32 h, u32 *out) {
  const v128_t two = wasm_i16x8_const_splat(2);
  for (u32 y = 0; y < h; y++, src += stride * 2, out += w) {
    u32 x = 0;
    for (; x + 4 <= w; x += 4) {
      const v128_t a = wasm_v128_load(src + x * 2), b = wasm_v128_load(src + x * 2 + 4);
      const v128_t c = wasm_v128_load(src + x * 2 + stride), d = wasm_v128_load(src + x * 2 + stride + 4);
      const v128_t p = wasm_i16x8_add(wasm_u16x8_extend_low_u8x16(a), wasm_u16x8_extend_low_u8x16(c));
      const v128_t q = wasm_i16x8_add(wasm_u16x8_extend_high_u8x16(a), wasm_u16x8_extend_high_u8x16(c));
      const v128_t r = wasm_i16x8_add(wasm_u16x8_extend_low_u8x16(b), wasm_u16x8_extend_low_u8x16(d));
      const v128_t s = wasm_i16x8_add(wasm_u16x8_extend_high_u8x16(b), wasm_u16x8_extend_high_u8x16(d));
      const v128_t low = wasm_i16x8_add(wasm_i64x2_shuffle(p, q, 0, 2), wasm_i64x2_shuffle(p, q, 1, 3));
      const v128_t high = wasm_i16x8_add(wasm_i64x2_shuffle(r, s, 0, 2), wasm_i64x2_shuffle(r, s, 1, 3));
      wasm_v128_store(out + x, wasm_v128_or(OPAQUE, wasm_u8x16_narrow_i16x8(
        wasm_u16x8_shr(wasm_i16x8_add(low, two), 2), wasm_u16x8_shr(wasm_i16x8_add(high, two), 2))));
    }
    for (; x < w; x++) {
      const v128_t s = wasm_i32x4_add(run(src + x * 2, 2), run(src + x * 2 + stride, 2));
      const v128_t v = wasm_u32x4_shr(wasm_i32x4_add(s, wasm_i32x4_const_splat(2)), 2), n = wasm_i16x8_narrow_i32x4(v, v);
      out[x] = 0xff000000 | wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(n, n), 0);
    }
  }
}

// Whole-number reduction of an opaque picture. sum: 16 bytes for every pixel of a row.
SOLID void box(const u32 *src, u32 stride, u32 kx, u32 ky, u32 w, u32 h, u32 *out, v128_t *sum) {
  const u32 area = kx * ky, half = area >> 1;
  const v128_t middle = wasm_i32x4_splat(half), by = wasm_f32x4_splat(area);
  for (u32 y = 0; y < h; y++, out += w) {
    fill8(sum, 0, w * 16);
    for (u32 j = 0; j < ky; j++, src += stride) {
      for (u32 x = 0; x < w; x++) sum[x] = wasm_i32x4_add(sum[x], run(src + x * kx, kx));
    }
    if (area < 60000) {
      // Single precision still divides these exactly enough to round down right.
      for (u32 x = 0; x < w; x++) {
        const v128_t v = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_div(wasm_f32x4_convert_i32x4(wasm_i32x4_add(sum[x], middle)), by));
        const v128_t n = wasm_i16x8_narrow_i32x4(v, v);
        out[x] = 0xff000000 | wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(n, n), 0);
      }
    } else {
      for (u32 x = 0; x < w; x++) {
        const i32 *s = (const i32 *)&sum[x];
        u8 *o = (u8 *)&out[x];
        for (u32 c = 0; c < 3; c++) o[c] = clamp8((i32)(((f64)s[c] + half) / area));
        o[3] = 255;
      }
    }
  }
}

typedef struct { i32 *first; f64 *weight; i32 taps; } Axis;

SOLID void axis(Axis *a, i32 size, f64 off, f64 len, i32 to) {
  const f64 step = len / to;
  const i32 taps = a->taps;
  for (i32 i = 0; i < to; i++) {
    f64 *weight = a->weight + i * taps;
    if (step > 1) {
      const f64 lo = off + i * step, hi = lo + step, v = floor(lo + 1e-9);
      const i32 at = v < 0 ? 0 : v > size - taps ? size - taps : v;
      a->first[i] = at;
      for (i32 k = 0; k < taps; k++) {
        const f64 over = fmin2(hi, at + k + 1) - fmax2(lo, at + k);
        weight[k] = over > 1e-9 ? over / step : 0;
      }
    } else {
      f64 pos = off + (i + 0.5) * step - 0.5;
      pos = pos < 0 ? 0 : pos > size - 1 ? size - 1 : pos;
      const i32 at = fmin2(floor(pos), size - taps);
      a->first[i] = at;
      weight[0] = taps == 1 ? 1 : 1 - (pos - at);
      if (taps > 1) weight[1] = pos - at;
    }
  }
}

static inline __attribute__((always_inline)) void across(const u32 *line, const Axis *a, i32 w, f32 *to, u32 opaque) {
  const i32 taps = a->taps;
  const f64 *weight = a->weight;
  for (i32 i = 0; i < w; i++, to += 4, weight += taps) {
    const u32 *s = line + a->first[i];
    v128_t rg = wasm_f64x2_const_splat(0), ba = rg;
    for (i32 k = 0; k < taps; k++) {
      const v128_t v = wasm_u32x4_extend_low_u16x8(pixel(s + k));
      v128_t low = wasm_f64x2_convert_low_i32x4(v), high = wasm_f64x2_convert_low_i32x4(wasm_i64x2_shuffle(v, v, 1, 1));
      v128_t f = wasm_f64x2_splat(weight[k]);
      if (!opaque) {
        // Colour is weighted by alpha, so hidden colours never bleed into soft edges.
        f = wasm_f64x2_mul(f, wasm_i64x2_shuffle(high, high, 1, 1));
        high = wasm_f64x2_replace_lane(high, 1, 1);
      }
      rg = wasm_f64x2_add(rg, wasm_f64x2_mul(low, f));
      ba = wasm_f64x2_add(ba, wasm_f64x2_mul(high, f));
    }
    wasm_v128_store(to, wasm_i64x2_shuffle(wasm_f32x4_demote_f64x2_zero(rg), wasm_f32x4_demote_f64x2_zero(ba), 0, 2));
  }
}

SOLID void acrossSolid(const u32 *line, const Axis *a, i32 w, f32 *to) { across(line, a, w, to, 1); }
SOLID void acrossSoft(const u32 *line, const Axis *a, i32 w, f32 *to) { across(line, a, w, to, 0); }

SOLID void add(f64 *acc, const f32 *line, f64 f, i32 n) {
  const v128_t k = wasm_f64x2_splat(f);
  for (i32 i = 0; i < n; i += 2) {
    wasm_v128_store(acc + i, wasm_f64x2_add(wasm_v128_load(acc + i), wasm_f64x2_mul(wasm_f64x2_promote_low_f32x4(wasm_v128_load64_zero(line + i)), k)));
  }
}

// Four doubles as the bytes a clamped array would hold.
static inline u32 bytes4(v128_t rg, v128_t ba) {
  const v128_t v = wasm_i64x2_shuffle(wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(rg)), wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(ba)), 0, 2);
  const v128_t n = wasm_i16x8_narrow_i32x4(v, v);
  return wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(n, n), 0);
}

SOLID void finish(const f64 *acc, u32 *out, i32 w, u32 opaque) {
  for (i32 i = 0; i < w; i++, acc += 4) {
    v128_t rg = wasm_v128_load(acc), ba = wasm_v128_load(acc + 2);
    if (opaque) { out[i] = 0xff000000 | bytes4(rg, ba); continue; }
    const f64 a = acc[3];
    if (a < 0.5) { out[i] = 0; continue; }
    const v128_t by = wasm_f64x2_splat(a);
    out[i] = bytes4(wasm_f64x2_div(rg, by), wasm_f64x2_replace_lane(wasm_f64x2_div(ba, by), 1, a));
  }
}

static inline i32 whole(f64 v) { return v == floor(v); }

// room: 4 + 8 * tx bytes a column, 4 + 8 * ty a row, 32 + 16 * ty a column, 64 more. See roomFor().
API(wr_resample) void wr_resample(const u32 *src, i32 pw, i32 ph, f64 x, f64 y, f64 sw, f64 sh, u32 *out, i32 w, i32 h, i32 tx, i32 ty, u8 *room) {
  const u32 opaque = wr_opaque(src, pw * ph);
  const f64 kx = sw / w, ky = sh / h;
  if (opaque && whole(kx) && whole(ky) && whole(x) && whole(y)) {
    src += (i32)y * pw + (i32)x;
    if (kx == 2 && ky == 2) halve(src, pw, w, h, out);
    else box(src, pw, kx, ky, w, h, out, (v128_t *)room);
    return;
  }
  f64 *acc = (f64 *)room;
  f32 *lines = (f32 *)(acc + w * 4);
  Axis ax = { 0, (f64 *)(lines + w * 4 * ty), tx }, ay = { 0, ax.weight + w * tx, ty };
  ax.first = (i32 *)(ay.weight + h * ty);
  ay.first = ax.first + w;
  axis(&ax, pw, x, sw, w);
  axis(&ay, ph, y, sh, h);
  // Only as many reduced rows are kept as one result row looks at.
  for (i32 j = 0, ready = ay.first[0]; j < h; j++, out += w) {
    const i32 at = ay.first[j];
    if (ready < at) ready = at;
    for (; ready < at + ty; ready++) {
      f32 *to = lines + ready % ty * w * 4;
      if (opaque) acrossSolid(src + ready * pw, &ax, w, to); else acrossSoft(src + ready * pw, &ax, w, to);
    }
    fill8(acc, 0, w * 32);
    for (i32 k = 0; k < ty; k++) {
      const f64 f = ay.weight[j * ty + k];
      if (f != 0) add(acc, lines + (at + k) % ty * w * 4, f, w * 4);
    }
    finish(acc, out, w, opaque);
  }
}

// ---- blur ----

// One pass along x that writes transposed. line: 32 bytes for w + 2 * reach pixels.
SOLID void gauss(const f32 *src, f32 *dst, i32 w, i32 h, const f64 *kernel, i32 reach, f64 *line) {
  f64 *mid = line + reach * 4;
  for (i32 y = 0; y < h; y++, src += w * 4) {
    for (i32 x = -reach; x < w + reach; x++) {
      const f32 *s = src + (x < 0 ? 0 : x < w ? x : w - 1) * 4;
      wasm_v128_store(mid + x * 4, wasm_f64x2_promote_low_f32x4(wasm_v128_load64_zero(s)));
      wasm_v128_store(mid + x * 4 + 2, wasm_f64x2_promote_low_f32x4(wasm_v128_load64_zero(s + 2)));
    }
    for (i32 x = 0; x < w; x++) {
      const f64 *c = mid + x * 4;
      const v128_t k0 = wasm_f64x2_splat(kernel[0]);
      v128_t rg = wasm_f64x2_mul(wasm_v128_load(c), k0), ba = wasm_f64x2_mul(wasm_v128_load(c + 2), k0);
      for (i32 k = 1; k <= reach; k++) {
        const f64 *l = c - k * 4, *n = c + k * 4;
        const v128_t f = wasm_f64x2_splat(kernel[k]);
        rg = wasm_f64x2_add(rg, wasm_f64x2_mul(wasm_f64x2_add(wasm_v128_load(l), wasm_v128_load(n)), f));
        ba = wasm_f64x2_add(ba, wasm_f64x2_mul(wasm_f64x2_add(wasm_v128_load(l + 2), wasm_v128_load(n + 2)), f));
      }
      wasm_v128_store(dst + (x * h + y) * 4, wasm_i64x2_shuffle(wasm_f32x4_demote_f64x2_zero(rg), wasm_f32x4_demote_f64x2_zero(ba), 0, 2));
    }
  }
}

// a, b: 16 bytes a pixel each. out may be src.
API(wr_blur) void wr_blur(const u8 *src, u32 *out, i32 w, i32 h, const f64 *kernel, i32 reach, f32 *a, f32 *b, f64 *line) {
  const i32 n = w * h;
  for (i32 i = 0; i < n; i++) {
    const u8 *s = src + i * 4;
    const f64 f = s[3] / 255.0;
    f32 *t = a + i * 4;
    t[0] = s[0] * f; t[1] = s[1] * f; t[2] = s[2] * f; t[3] = s[3];
  }
  gauss(a, b, w, h, kernel, reach, line);
  gauss(b, a, h, w, kernel, reach, line);
  for (i32 i = 0; i < n; i++) {
    const f32 *t = a + i * 4;
    const f64 v = t[3];
    if (v < 0.5) { out[i] = 0; continue; }
    const v128_t p = wasm_v128_load(t), f = wasm_f64x2_splat(255 / v), high = wasm_f64x2_promote_low_f32x4(wasm_i64x2_shuffle(p, p, 1, 1));
    out[i] = bytes4(wasm_f64x2_mul(wasm_f64x2_promote_low_f32x4(p), f), wasm_f64x2_replace_lane(wasm_f64x2_mul(high, f), 1, v));
  }
}

// ---- drawings ----

// raw: an unpacked drawing of `size` bytes, layout in core/art.js.
API(wr_unpack) void wr_unpack(const u8 *raw, u32 size, u32 *out, u32 n) {
  u32 table[256];
  const u32 colours = raw[0] + 1;
  const u8 *p = raw + 1, *end = raw + size;
  for (u32 i = 0; i < 256; i++) table[i] = 0;
  for (u32 i = 0; i < colours; i++, p += 4) table[i] = *(const u32 *)p;
  u32 i = 0;
  while (i < n && p < end) {
    const u32 b = *p++;
    if (b < 128) { out[i++] = table[b]; continue; }
    u32 run = 0, shift = 0, k;
    do { k = *p++; run |= (k & 127) << (shift & 31); shift += 7; } while (k > 127 && p < end);
    const u32 to = run < n - i ? i + run : n;
    const v128_t c = wasm_i32x4_splat(table[b & 127]);
    for (; i + 4 <= to; i += 4) wasm_v128_store(out + i, c);
    for (; i < to; i++) out[i] = wasm_i32x4_extract_lane(c, 0);
  }
  if (i < n) fill8(out + i, 0, (n - i) * 4);
}
