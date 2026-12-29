// What the picture readers share.
#pragma once
#include "kernel.h"

// Area average, fed one RGBA row at a time. The same arithmetic as Shrink in core/read-shared.js: all
// sums are whole numbers, so their order does not matter as long as nothing overflows.
typedef struct {
  i32 ow, oh, at, opaque;
  u32 wide, tall, down, left;
  f64 gain;
  i32 *first;
  u32 *part, *line;
  f64 *acc;
  u8 *out;
} Shrink;

// `work` holds 56 bytes per output column and 64 more.
void rd_shrink_begin(Shrink *s, u8 *work, i32 ow, i32 oh, i32 unit, i32 realw, i32 realh, i32 opaque, u8 *out);
void rd_shrink_row(Shrink *s, const u8 *src);

// Two doubles to whole numbers, halves to even. Narrowing afterwards does the clamping.
static inline v128_t near2(v128_t v) { return wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(v)); }
