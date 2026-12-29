// Area average while reading.
#include "read.h"

void rd_shrink_begin(Shrink *s, u8 *work, i32 ow, i32 oh, i32 unit, i32 realw, i32 realh, i32 opaque, u8 *out) {
  u32 wide = ow * unit, tall = oh * unit, across = imax(realw, wide), down = imax(realh, tall);
  s->ow = ow; s->oh = oh; s->at = 0; s->opaque = opaque;
  s->wide = wide; s->tall = tall; s->down = s->left = down;
  s->gain = 1 / ((f64)across * (f64)down);
  s->acc = (f64 *)work;
  s->line = (u32 *)(work + ow * 32);
  s->first = (i32 *)(work + ow * 48);
  s->part = (u32 *)(s->first + ow + 1);
  s->out = out;
  u32 whole = across / wide, rest = across % wide, first = 0, part = 0;
  for (i32 i = 0; i <= ow; i++) {
    s->first[i] = first;
    s->part[i] = part;
    first += whole;
    part += rest;
    if (part >= wide) { part -= wide; first++; }
  }
  fill8(s->acc, 0, ow * 32);
}

static inline v128_t pixel(const u8 *p) { return wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(p)); }

static void sum_opaque(Shrink *s, const u8 *src) {
  const u32 wide = s->wide;
  for (i32 i = 0; i < s->ow; i++) {
    const u8 *p = src + s->first[i] * 4, *end = src + s->first[i + 1] * 4;
    v128_t head = wasm_u32x4_extend_low_u16x8(pixel(p)), sum = wasm_i32x4_const_splat(0);
    for (p += 4; p < end; p += 4) sum = wasm_i32x4_add(sum, wasm_u32x4_extend_low_u16x8(pixel(p)));
    sum = wasm_i32x4_add(wasm_i32x4_mul(sum, wasm_i32x4_splat(wide)), wasm_i32x4_mul(head, wasm_i32x4_splat(wide - s->part[i])));
    u32 tail = s->part[i + 1];
    if (tail) sum = wasm_i32x4_add(sum, wasm_i32x4_mul(wasm_u32x4_extend_low_u16x8(pixel(p)), wasm_i32x4_splat(tail)));
    wasm_v128_store(s->line + i * 4, sum);
  }
}

// Colour times alpha, and alpha itself.
static inline v128_t weighted(const u8 *p) {
  v128_t v = pixel(p), one = wasm_i16x8_const(0, 0, 0, 1, 0, 0, 0, 0);
  return wasm_u32x4_extmul_low_u16x8(v, wasm_i16x8_shuffle(v, one, 3, 3, 3, 11, 3, 3, 3, 11));
}

static void sum_alpha(Shrink *s, const u8 *src) {
  const u32 wide = s->wide;
  for (i32 i = 0; i < s->ow; i++) {
    const u8 *p = src + s->first[i] * 4, *end = src + s->first[i + 1] * 4;
    v128_t head = weighted(p), sum = wasm_i32x4_const_splat(0);
    for (p += 4; p < end; p += 4) sum = wasm_i32x4_add(sum, weighted(p));
    sum = wasm_i32x4_add(wasm_i32x4_mul(sum, wasm_i32x4_splat(wide)), wasm_i32x4_mul(head, wasm_i32x4_splat(wide - s->part[i])));
    u32 tail = s->part[i + 1];
    if (tail) sum = wasm_i32x4_add(sum, wasm_i32x4_mul(weighted(p), wasm_i32x4_splat(tail)));
    wasm_v128_store(s->line + i * 4, sum);
  }
}

static void add(Shrink *s, u32 weight) {
  v128_t k = wasm_f64x2_splat(weight);
  f64 *acc = s->acc;
  const u32 *line = s->line;
  for (i32 i = 0; i < s->ow; i++, acc += 4, line += 4) {
    v128_t v = wasm_v128_load(line);
    wasm_v128_store(acc, wasm_f64x2_add(wasm_v128_load(acc), wasm_f64x2_mul(wasm_f64x2_convert_low_u32x4(v), k)));
    v = wasm_i64x2_shuffle(v, v, 1, 1);
    wasm_v128_store(acc + 2, wasm_f64x2_add(wasm_v128_load(acc + 2), wasm_f64x2_mul(wasm_f64x2_convert_low_u32x4(v), k)));
  }
}

static inline u32 pack(v128_t rg, v128_t ba) {
  v128_t v = wasm_i64x2_shuffle(near2(rg), near2(ba), 0, 2);
  v = wasm_i16x8_narrow_i32x4(v, v);
  return wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(v, v), 0);
}

static void emit(Shrink *s) {
  f64 *acc = s->acc;
  u32 *out = (u32 *)s->out + s->at * s->ow;
  v128_t k = wasm_f64x2_splat(s->gain);
  if (s->opaque) {
    for (i32 i = 0; i < s->ow; i++, acc += 4) {
      out[i] = pack(wasm_f64x2_mul(wasm_v128_load(acc), k), wasm_f64x2_mul(wasm_v128_load(acc + 2), k)) | 0xff000000u;
    }
  } else {
    for (i32 i = 0; i < s->ow; i++, acc += 4) {
      f64 a = acc[3];
      if (a > 0) {
        v128_t by = wasm_f64x2_splat(a);
        out[i] = pack(wasm_f64x2_div(wasm_v128_load(acc), by), wasm_f64x2_make(acc[2] / a, a * s->gain));
      } else out[i] = 0;
    }
  }
  s->at++;
  fill8(s->acc, 0, s->ow * 32);
}

void rd_shrink_row(Shrink *s, const u8 *src) {
  if (s->at >= s->oh) return;
  if (s->opaque) sum_opaque(s, src); else sum_alpha(s, src);
  if (s->left > s->tall) {
    add(s, s->tall);
    s->left -= s->tall;
  } else {
    u32 over = s->tall - s->left;
    add(s, s->left);
    emit(s);
    s->left = s->down - over;
    if (over) add(s, over);
  }
}

API(rd_shrink) void rd_shrink(const u8 *src, i32 w, i32 h, i32 ow, i32 oh, u8 *work, u8 *out) {
  const u32 *px = (const u32 *)src, *end = px + w * h;
  v128_t all = wasm_i32x4_const_splat(-1);
  for (; px + 4 <= end; px += 4) all = wasm_v128_and(all, wasm_v128_load(px));
  for (; px < end; px++) all = wasm_v128_and(all, wasm_v128_load32_splat(px));
  Shrink s;
  rd_shrink_begin(&s, work, ow, oh, 1, w, h, wasm_i32x4_all_true(wasm_u32x4_ge(all, wasm_u32x4_const_splat(0xff000000u))), out);
  for (i32 y = 0; y < h; y++) rd_shrink_row(&s, src + y * w * 4);
}
