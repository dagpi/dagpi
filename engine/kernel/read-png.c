// PNG: undoing the row filters and turning samples into RGBA. Unpacking the zip data stays outside.
// Up to 16 bytes past `raw` may be read, never written.
#include "read.h"

typedef struct {
  i32 type, depth;
  const u32 *table; // 256 colours, or 0
  i32 r, g, b;      // the transparent colour, or -1
} Format;

static const u8 channels[7] = { 1, 0, 3, 1, 2, 0, 4 };

static inline v128_t load_px(const u8 *p, i32 bpp) { return bpp > 4 ? wasm_v128_load64_zero(p) : wasm_v128_load32_zero(p); }

static inline void store_px(u8 *p, v128_t v, i32 bpp) {
  if (bpp == 3) {
    wasm_v128_store16_lane(p, v, 0);
    wasm_v128_store8_lane(p + 2, v, 2);
  } else if (bpp == 4) wasm_v128_store32_lane(p, v, 0);
  else if (bpp == 6) {
    wasm_v128_store32_lane(p, v, 0);
    wasm_v128_store16_lane(p + 4, v, 2);
  } else wasm_v128_store64_lane(p, v, 0);
}

static inline void sub_row(u8 *p, u8 *end, i32 bpp) {
  v128_t a = wasm_i8x16_const_splat(0);
  for (; p < end; p += bpp) store_px(p, a = wasm_i8x16_add(load_px(p, bpp), a), bpp);
}

static inline void average_row(u8 *p, u8 *end, const u8 *up, i32 bpp) {
  v128_t a = wasm_i8x16_const_splat(0), low = wasm_i8x16_const_splat(1);
  for (; p < end; p += bpp, up += bpp) {
    v128_t b = load_px(up, bpp);
    // avgr rounds up, the filter rounds down
    v128_t mean = wasm_i8x16_sub(wasm_u8x16_avgr(a, b), wasm_v128_and(wasm_v128_xor(a, b), low));
    store_px(p, a = wasm_i8x16_add(load_px(p, bpp), mean), bpp);
  }
}

static inline void paeth_row(u8 *p, u8 *end, const u8 *up, i32 bpp) {
  v128_t a = wasm_i16x8_const_splat(0), c = a, low = wasm_i16x8_const_splat(255);
  for (; p < end; p += bpp, up += bpp) {
    v128_t b = wasm_u16x8_extend_low_u8x16(load_px(up, bpp));
    v128_t ea = wasm_i16x8_sub(b, c), eb = wasm_i16x8_sub(a, c);
    v128_t pa = wasm_i16x8_abs(ea), pb = wasm_i16x8_abs(eb), pc = wasm_i16x8_abs(wasm_i16x8_add(ea, eb));
    v128_t least = wasm_i16x8_min(pc, wasm_i16x8_min(pa, pb));
    v128_t guess = wasm_v128_bitselect(a, wasm_v128_bitselect(b, c, wasm_i16x8_eq(least, pb)), wasm_i16x8_eq(least, pa));
    a = wasm_v128_and(wasm_i16x8_add(wasm_u16x8_extend_low_u8x16(load_px(p, bpp)), guess), low);
    c = b;
    store_px(p, wasm_u8x16_narrow_i16x8(a, a), bpp);
  }
}

static void up_row(u8 *p, u8 *end, const u8 *up) {
  for (; p + 16 <= end; p += 16, up += 16) wasm_v128_store(p, wasm_i8x16_add(wasm_v128_load(p), wasm_v128_load(up)));
  for (; p < end; p++, up++) *p += *up;
}

// One and two byte pixels.
static void narrow_row(u8 *p, u8 *end, const u8 *up, i32 bpp, i32 kind) {
  for (i32 i = 0; p + i < end; i++) {
    i32 a = i < bpp ? 0 : p[i - bpp], b = up[i], c = i < bpp ? 0 : up[i - bpp];
    if (kind == 1) p[i] += a;
    else if (kind == 3) p[i] += (a + b) >> 1;
    else {
      i32 pa = __builtin_abs(b - c), pb = __builtin_abs(a - c), pc = __builtin_abs(a + b - c - c);
      p[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
  }
}

static void wide_row(u8 *p, u8 *end, const u8 *up, i32 bpp, i32 kind) {
  if (kind == 1) sub_row(p, end, bpp);
  else if (kind == 3) average_row(p, end, up, bpp);
  else paeth_row(p, end, up, bpp);
}

static void row4(u8 *p, u8 *end, const u8 *up, i32 kind) { wide_row(p, end, up, 4, kind); }
static void row3(u8 *p, u8 *end, const u8 *up, i32 kind) { wide_row(p, end, up, 3, kind); }

// The first row has nothing above it: each filter then reduces to one of the simple cases.
static void first_row(u8 *p, u8 *end, i32 bpp, i32 kind) {
  if (kind == 2) return;
  for (u8 *q = p + bpp; q < end; q++) *q += kind == 3 ? q[-bpp] >> 1 : q[-bpp];
}

// In place. Returns the byte after the last row, or 0.
static u8 *unfilter(u8 *at, i32 bytes, i32 rows, i32 bpp) {
  for (i32 y = 0; y < rows; y++) {
    i32 kind = *at;
    u8 *p = at + 1, *end = p + bytes;
    const u8 *up = p - bytes - 1;
    if (kind > 4) return 0;
    if (kind == 0) {}
    else if (y == 0) first_row(p, end, bpp, kind);
    else if (kind == 2) up_row(p, end, up);
    else if (bpp == 4) row4(p, end, up, kind);
    else if (bpp == 3) row3(p, end, up, kind);
    else if (bpp < 3) narrow_row(p, end, up, bpp, kind);
    else wide_row(p, end, up, bpp, kind);
    at = end;
  }
  return at;
}

static inline i32 two(const u8 *p) { return p[0] << 8 | p[1]; }

// The kinds of rows that are seldom seen. `gap` counts pixels and is above 1 only for Adam7.
static void expand_any(const Format *f, const u8 *p, i32 w, u32 *px, i32 gap) {
  const u32 *table = f->table, solid = 0xff000000u;
  const i32 depth = f->depth, type = f->type;
  if (table) {
    const i32 mask = (1 << depth) - 1, top = 8 - depth;
    for (i32 i = 0, bit = 0; i < w; i++, bit += depth, px += gap) *px = table[p[bit >> 3] >> (top - (bit & 7)) & mask];
  } else if (type == 6) {
    const i32 b = depth >> 3;
    for (i32 i = 0; i < w; i++, p += 4 * b, px += gap) *px = (u32)p[3 * b] << 24 | p[2 * b] << 16 | p[b] << 8 | p[0];
  } else if (type == 2 && depth == 8) {
    const u32 key = f->r < 0 ? solid : (u32)f->b << 16 | (u32)f->g << 8 | (u32)f->r;
    for (i32 i = 0; i < w; i++, p += 3, px += gap) {
      u32 c = p[2] << 16 | p[1] << 8 | p[0];
      *px = c == key ? c : c | solid;
    }
  } else if (type == 2) {
    for (i32 i = 0; i < w; i++, p += 6, px += gap) {
      u32 c = p[4] << 16 | p[2] << 8 | p[0];
      *px = two(p) == f->r && two(p + 2) == f->g && two(p + 4) == f->b ? c : c | solid;
    }
  } else if (type == 4) {
    const i32 b = depth >> 3;
    for (i32 i = 0; i < w; i++, p += 2 * b, px += gap) *px = (u32)p[b] << 24 | p[0] * 0x10101u;
  } else {
    for (i32 i = 0; i < w; i++, p += 2, px += gap) {
      u32 c = p[0] * 0x10101u;
      *px = two(p) == f->r ? c : c | solid;
    }
  }
}

static void expand_rgb(const u8 *p, i32 w, u32 *px) {
  const v128_t solid = wasm_i32x4_const_splat(0xff000000);
  i32 i = 0;
  for (; i + 6 <= w; i += 4, p += 12) {
    v128_t v = wasm_v128_load(p);
    wasm_v128_store(px + i, wasm_v128_or(wasm_i8x16_shuffle(v, v, 0, 1, 2, 2, 3, 4, 5, 5, 6, 7, 8, 8, 9, 10, 11, 11), solid));
  }
  for (; i < w; i++, p += 3) px[i] = 0xff000000u | p[2] << 16 | p[1] << 8 | p[0];
}

static void expand(const Format *f, const u8 *p, i32 w, u32 *px) {
  if (f->depth == 8) {
    if (f->table) {
      const u32 *table = f->table;
      for (i32 i = 0; i < w; i++) px[i] = table[p[i]];
      return;
    }
    if (f->type == 6) { copy8(px, p, w * 4); return; }
    if (f->type == 2 && f->r < 0) { expand_rgb(p, w, px); return; }
  }
  expand_any(f, p, w, px, 1);
}

static i32 woven(const Format *f, u8 *raw, i32 w, i32 h, i32 bits, i32 bpp, u32 *px, i32 stride) {
  static const u8 passes[7][4] = { { 0, 0, 8, 8 }, { 4, 0, 8, 8 }, { 0, 4, 4, 8 }, { 2, 0, 4, 4 }, { 0, 2, 2, 4 }, { 1, 0, 2, 2 }, { 0, 1, 1, 2 } };
  for (i32 i = 0; i < 7; i++) {
    const i32 x = passes[i][0], y = passes[i][1], dx = passes[i][2], dy = passes[i][3];
    const i32 pw = (w - x + dx - 1) / dx, ph = (h - y + dy - 1) / dy;
    if (w <= x || h <= y) continue;
    const i32 bytes = (pw * bits + 7) >> 3;
    u8 *end = unfilter(raw, bytes, ph, bpp);
    if (!end) return 0;
    for (i32 r = 0; r < ph; r++) expand_any(f, raw + r * (bytes + 1) + 1, pw, px + (y + r * dy) * stride + x, dx);
    raw = end;
  }
  return 1;
}

// Returns 0 for damaged data. `raw` holds every row the header promises; the caller has checked.
API(rd_png) i32 rd_png(u8 *raw, i32 w, i32 h, i32 type, i32 depth, i32 weave, const u32 *table, i32 r, i32 g, i32 b, u32 *px, i32 stride) {
  const Format f = { type, depth, table, r, g, b };
  const i32 bits = channels[type] * depth, bpp = imax(1, bits >> 3), bytes = (w * bits + 7) >> 3;
  if (weave) return woven(&f, raw, w, h, bits, bpp, px, stride);
  if (!unfilter(raw, bytes, h, bpp)) return 0;
  for (i32 y = 0; y < h; y++) expand(&f, raw + y * (bytes + 1) + 1, w, px + y * stride);
  return 1;
}

// The same for a picture that gets smaller. Rows go straight to the average.
API(rd_png_small) i32 rd_png_small(u8 *raw, i32 w, i32 h, i32 type, i32 depth, const u32 *table, i32 r, i32 g, i32 b, i32 opaque, u32 *line, i32 ow, i32 oh, u8 *work, u8 *out) {
  const Format f = { type, depth, table, r, g, b };
  const i32 bits = channels[type] * depth, bytes = (w * bits + 7) >> 3;
  if (!unfilter(raw, bytes, h, imax(1, bits >> 3))) return 0;
  Shrink s;
  rd_shrink_begin(&s, work, ow, oh, 1, w, h, opaque, out);
  const i32 plain = type == 6 && depth == 8;
  for (i32 y = 0; y < h; y++) {
    const u8 *row = raw + y * (bytes + 1) + 1;
    if (!plain) expand(&f, row, w, line);
    rd_shrink_row(&s, plain ? row : (const u8 *)line);
  }
  return 1;
}

// APNG layers with soft edges.
API(rd_blend) void rd_blend(const u32 *top, i32 w, i32 h, u32 *px, i32 stride) {
  for (; h > 0; h--, top += w, px += stride) {
    for (i32 x = 0; x < w; x++) {
      const u32 c = top[x], a = c >> 24, under = px[x] >> 24;
      if (a == 0) continue;
      if (a == 255 || under == 0) { px[x] = c; continue; }
      const i32 rest = under * (255 - a), sum = a * 255 + rest;
      const u8 *s = (const u8 *)(top + x);
      u8 *o = (u8 *)(px + x);
      for (i32 k = 0; k < 3; k++) o[k] = clamp8((f64)(i32)(s[k] * a * 255 + o[k] * rest) / sum);
      o[3] = clamp8(sum / 255.0);
    }
  }
}
