// What stage.c and shape.c share. Colours are 0xAABBGGRR words. The formulas are those of
// core/stage.js; where a loop works on four pixels at once the numbers are the same, channel by channel.
#pragma once
#include "kernel.h"

#define RB 0x00ff00ffu
#define HALF 0x00800080u
#define SOLID 0xff000000u

// `v | 0` for any finite number.
static inline i32 toi32(f64 v) {
  if (fabs(v) < 2147483648.0) return (i32)v;
  v = __builtin_trunc(v);
  return (i32)(u32)(i64)(v - floor(v / 4294967296.0) * 4294967296.0);
}

// x / 255 rounded, for x up to 255 * 255.
static inline v128_t div255(v128_t x) {
  x = wasm_i16x8_add(x, wasm_i16x8_const_splat(128));
  return wasm_u16x8_shr(wasm_i16x8_add(x, wasm_u16x8_shr(x, 8)), 8);
}

// Exact v * m / 255 on all four channels, m in 0..255.
static inline u32 fade(u32 v, u32 m) {
  u32 rb = (v & RB) * m + HALF, ag = (v >> 8 & RB) * m + HALF;
  rb = (rb + (rb >> 8 & RB)) >> 8 & RB;
  ag = (ag + (ag >> 8 & RB)) & ~RB;
  return rb | ag;
}

// The alpha of two widened pixels, four times each.
static inline v128_t alphas(v128_t wide) { return wasm_i16x8_shuffle(wide, wide, 3, 3, 3, 3, 7, 7, 7, 7); }

static inline i32 all_solid(v128_t v) { return wasm_i32x4_all_true(wasm_u32x4_ge(v, wasm_u32x4_const_splat(SOLID))); }

// One flat colour through a row of coverage values, or evenly over n pixels.
void st_ink(u32 *dst, const u8 *cov, i32 n, i32 alpha, u32 word);
void st_even(u32 *dst, i32 n, i32 alpha, u32 word);
