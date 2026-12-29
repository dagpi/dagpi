// JPEG: everything after the headers. JavaScript walks the segments, checks them and lays out memory;
// what comes from the file here is only the coded data, and no value in it is used as an address
// without a bound.
#include "read.h"

#define LOOK 10

typedef struct {
  i32 fast[1 << LOOK]; // value << 16 | extra bits still to read << 9 | zero run << 5 | bits used
  i32 top[18], shift[18];
  u8 syms[256];
} Table;

// Filled in by JavaScript, one 32 bit word per field.
typedef struct {
  i32 h, v, cols, rows, side, sh, sv, stride, dc, ac;
  const f64 *scale;
  i16 *coef;
  u8 *plane;
  u8 *line; // a stretched row, or 0
  i32 pred, spare;
} Comp;

static Table tables[8]; // four for DC, four for AC
static const u8 zigzag[80] = {
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
};

/* ---------- Huffman tables ---------- */

// `p` is at the 16 counts. Returns 0 for a damaged table, otherwise the bytes used and the class byte.
API(rd_huffman) i32 rd_huffman(i32 slot, const u8 *p, const u8 *end) {
  i32 total = 0;
  for (i32 i = 0; i < 16; i++) total += p[i];
  if (total > 256 || p + 16 + total > end) return 0;
  Table *t = tables + (slot & 7);
  fill8(t, 0, sizeof *t);
  i32 code = 0, k = 0;
  for (i32 len = 1; len <= 16; len++) {
    const i32 n = p[len - 1];
    if (code + n > 1 << len) return 0;
    t->shift[len] = k - code;
    for (i32 i = 0; i < n; i++, code++, k++) {
      const i32 sym = t->syms[k] = p[16 + k];
      if (len > LOOK) continue;
      const i32 run = sym >> 4, bits = sym & 15, room = LOOK - len;
      i32 *to = t->fast + (code << room);
      if (bits > 0 && bits <= room) {
        const i32 rest = 1 << (room - bits), half = 1 << (bits - 1);
        for (i32 v = 0; v < 1 << bits; v++) {
          const i32 e = (v < half ? v - (1 << bits) + 1 : v) << 16 | run << 5 | (len + bits);
          for (i32 j = 0; j < rest; j++) *to++ = e;
        }
      } else {
        const i32 e = bits << 9 | run << 5 | len;
        for (i32 j = 0; j < 1 << room; j++) *to++ = e;
      }
    }
    t->top[len] = code << (16 - len);
    code <<= 1;
  }
  t->top[17] = 0x7fffffff;
  return 17 + total;
}

/* ---------- bits ---------- */

// Read ahead exactly as far as the JavaScript does: what counts as damaged depends on it.
typedef struct { u32 pos, hold; i32 have; } Bits;
static Bits now;
static i32 fake, spent, eob, broken;
static const u8 *file;
static u32 size;

static __attribute__((noinline)) Bits refill_slow(Bits s) {
  while (s.have <= 24) {
    i32 b = s.pos < size ? file[s.pos] : -1;
    if (b == 255) { if (s.pos + 1 < size && file[s.pos + 1] == 0) s.pos += 2; else b = -1; } else if (b >= 0) s.pos++;
    if (b < 0) { b = 0; fake += 8; }
    s.hold = s.hold << 8 | b;
    s.have += 8;
  }
  return s;
}

static inline Bits refill(Bits s) {
  if (s.pos + 4 <= size) {
    u32 w = __builtin_bswap32(*(const u32 *)(file + s.pos)), inverse = ~w;
    if (((inverse - 0x01010101u) & w & 0x80808080u) == 0) { // no byte is 255
      i32 n = (32 - s.have) >> 3;
      s.hold = (u32)((u64)s.hold << (8 * n)) | (u32)((u64)w >> (32 - 8 * n));
      s.have += 8 * n;
      s.pos += n;
      return s;
    }
  }
  return refill_slow(s);
}

// Codes longer than LOOK bits. `code` holds the next 16 bits.
static __attribute__((noinline)) i32 long_code(const Table *t, i32 code) {
  i32 len = LOOK + 1;
  while (code >= t->top[len]) len++;
  if (len > 16) { broken = 1; return 16; }
  const i32 sym = t->syms[((code >> (16 - len)) + t->shift[len]) & 255];
  return (sym & 15) << 9 | (sym >> 4) << 5 | len;
}

static inline i32 take(i32 n) {
  if (n == 0) return 0;
  if (now.have < n) now = refill(now);
  now.have -= n;
  return now.hold >> now.have & ((1 << n) - 1);
}

static inline i32 lookup(const Table *t) {
  if (now.have < 16) now = refill(now);
  i32 e = t->fast[now.hold >> (now.have - LOOK) & ((1 << LOOK) - 1)];
  if (e == 0) e = long_code(t, now.hold >> (now.have - 16) & 0xffff);
  now.have -= e & 31;
  return e;
}

static inline i32 extra(i32 e) {
  const i32 n = e >> 9 & 15;
  if (e >> 16 != 0 || n == 0) return e >> 16;
  const i32 v = take(n);
  return v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
}

/* ---------- inverse transforms ---------- */

static f64 B[64] __attribute__((aligned(16)));

#define ADD wasm_f64x2_add
#define SUB wasm_f64x2_sub
#define MUL(a, k) wasm_f64x2_mul(a, wasm_f64x2_const_splat(k))
#define R2 1.4142135623730951

// Arai, Agui and Nakajima, two lines at a time. In: b[0..7], out: the same places.
static inline void lines8(v128_t *b) {
  v128_t s0 = ADD(b[0], b[4]), s1 = SUB(b[0], b[4]), s3 = ADD(b[2], b[6]), s2 = SUB(MUL(SUB(b[2], b[6]), R2), s3);
  v128_t e0 = ADD(s0, s3), e3 = SUB(s0, s3), e1 = ADD(s1, s2), e2 = SUB(s1, s2);
  v128_t z13 = ADD(b[5], b[3]), z10 = SUB(b[5], b[3]), z11 = ADD(b[1], b[7]), z12 = SUB(b[1], b[7]);
  v128_t o7 = ADD(z11, z13), z5 = MUL(ADD(z10, z12), 1.8477590650225735);
  v128_t o6 = SUB(SUB(z5, MUL(z10, 2.613125929752753)), o7), o5 = SUB(MUL(SUB(z11, z13), R2), o6);
  v128_t o4 = SUB(SUB(z5, MUL(z12, 1.0823922002923938)), o5);
  b[0] = ADD(e0, o7); b[7] = SUB(e0, o7);
  b[1] = ADD(e1, o6); b[6] = SUB(e1, o6);
  b[2] = ADD(e2, o5); b[5] = SUB(e2, o5);
  b[3] = ADD(e3, o4); b[4] = SUB(e3, o4);
}

static __attribute__((noinline)) void idct8(u8 *out, i32 stride) {
  v128_t w[32], b[8];
  B[0] += 128;
  for (i32 i = 0; i < 4; i++) {
    for (i32 k = 0; k < 8; k++) b[k] = wasm_v128_load(B + k * 8 + i * 2);
    lines8(b);
    for (i32 k = 0; k < 8; k++) w[k * 4 + i] = b[k];
  }
  for (i32 y = 0; y < 8; y += 2, out += 2 * stride) {
    for (i32 k = 0; k < 4; k++) {
      v128_t p = w[y * 4 + k], q = w[y * 4 + 4 + k];
      b[k * 2] = wasm_i64x2_shuffle(p, q, 0, 2);
      b[k * 2 + 1] = wasm_i64x2_shuffle(p, q, 1, 3);
    }
    lines8(b);
    v128_t two[4];
    for (i32 k = 0; k < 4; k++) two[k] = wasm_i32x4_shuffle(near2(b[k * 2]), near2(b[k * 2 + 1]), 0, 4, 1, 5);
    v128_t p = wasm_i16x8_narrow_i32x4(wasm_i64x2_shuffle(two[0], two[1], 0, 2), wasm_i64x2_shuffle(two[2], two[3], 0, 2));
    v128_t q = wasm_i16x8_narrow_i32x4(wasm_i64x2_shuffle(two[0], two[1], 1, 3), wasm_i64x2_shuffle(two[2], two[3], 1, 3));
    v128_t both = wasm_u8x16_narrow_i16x8(p, q);
    wasm_v128_store64_lane(out, both, 0);
    wasm_v128_store64_lane(out + stride, both, 1);
  }
}

#define TAN 0.41421356237309503

static inline void lines4(v128_t *b) {
  v128_t e0 = ADD(b[0], b[2]), e1 = SUB(b[0], b[2]), o0 = ADD(b[1], MUL(b[3], TAN)), o1 = SUB(MUL(b[1], TAN), b[3]);
  b[0] = ADD(e0, o0); b[1] = ADD(e1, o1); b[2] = SUB(e1, o1); b[3] = SUB(e0, o0);
}

// Four points from the 4x4 lowest frequencies.
static __attribute__((noinline)) void idct4(u8 *out, i32 stride) {
  v128_t l[4], r[4], b[4];
  B[0] += 128;
  for (i32 k = 0; k < 4; k++) { l[k] = wasm_v128_load(B + k * 8); r[k] = wasm_v128_load(B + k * 8 + 2); }
  lines4(l);
  lines4(r);
  for (i32 y = 0; y < 4; y += 2, out += 2 * stride) {
    b[0] = wasm_i64x2_shuffle(l[y], l[y + 1], 0, 2); b[1] = wasm_i64x2_shuffle(l[y], l[y + 1], 1, 3);
    b[2] = wasm_i64x2_shuffle(r[y], r[y + 1], 0, 2); b[3] = wasm_i64x2_shuffle(r[y], r[y + 1], 1, 3);
    lines4(b);
    v128_t p = wasm_i32x4_shuffle(near2(b[0]), near2(b[1]), 0, 4, 1, 5), q = wasm_i32x4_shuffle(near2(b[2]), near2(b[3]), 0, 4, 1, 5);
    v128_t both = wasm_i16x8_narrow_i32x4(wasm_i64x2_shuffle(p, q, 0, 2), wasm_i64x2_shuffle(p, q, 1, 3));
    both = wasm_u8x16_narrow_i16x8(both, both);
    wasm_v128_store32_lane(out, both, 0);
    wasm_v128_store32_lane(out + stride, both, 1);
  }
}

static void idct2(u8 *out, i32 stride) {
  const f64 a = B[0] + 128 + B[1], b = B[0] + 128 - B[1], c = B[8] + B[9], d = B[8] - B[9];
  out[0] = clamp8(a + c); out[1] = clamp8(b + d);
  out[stride] = clamp8(a - c); out[stride + 1] = clamp8(b - d);
}

static void put(u8 *out, i32 stride, i32 side, i32 last) {
  if (last == 0) {
    const u32 v = clamp8(B[0] + 128) * 0x01010101u;
    B[0] = 0;
    if (side == 8) for (i32 y = 0; y < 8; y++, out += stride) *(u64 *)out = (u64)v << 32 | v;
    else if (side == 4) for (i32 y = 0; y < 4; y++, out += stride) *(u32 *)out = v;
    else for (i32 y = 0; y < side; y++, out += stride) for (i32 x = 0; x < side; x++) out[x] = v;
    return;
  }
  if (side == 8) idct8(out, stride);
  else if (side == 4) idct4(out, stride);
  else idct2(out, stride);
  fill8(B, 0, sizeof B);
}

// The last coefficient that matters at a scale.
static i32 kept(i32 side) { return side == 8 ? 63 : side == 4 ? 24 : side == 2 ? 4 : 0; }

/* ---------- coded blocks ---------- */

// Fills B with scaled coefficients and returns the position of the last one that is not zero.
static __attribute__((noinline)) i32 block(Comp *c, i32 keep) {
  const f64 *scale = c->scale;
  const Table *t = tables + c->dc;
  Bits s = now;
  i32 last = 0;
  for (i32 k = 0; k < 64; k++) {
    if (s.have < 16) s = refill(s);
    i32 e = t->fast[s.hold >> (s.have - LOOK) & ((1 << LOOK) - 1)];
    if (e == 0) e = long_code(t, s.hold >> (s.have - 16) & 0xffff);
    s.have -= e & 31;
    i32 v = e >> 16;
    if (v == 0) {
      const i32 n = e >> 9 & 15;
      if (n > 0) {
        if (s.have < n) s = refill(s);
        s.have -= n;
        v = s.hold >> s.have & ((1 << n) - 1);
        if (v < 1 << (n - 1)) v += 1 - (1 << n);
      } else if (k > 0) {
        if ((e >> 5 & 15) != 15) break;
        k += 15;
        continue;
      }
    }
    if (k == 0) {
      c->pred += v;
      B[0] = c->pred * scale[0];
      t = tables + c->ac;
      continue;
    }
    k += e >> 5 & 15;
    if (k <= keep) {
      B[zigzag[k]] = v * scale[k];
      last = k;
    }
  }
  now = s;
  return last;
}

typedef struct { i32 from, to, low; } Range;

static void dc_first(Comp *c, i16 *coef, const Range *r) {
  c->pred += extra(lookup(tables + c->dc));
  coef[0] = c->pred << r->low;
}

static void ac_first(Comp *c, i16 *coef, const Range *r) {
  if (eob > 0) { eob--; return; }
  const Table *t = tables + c->ac;
  for (i32 k = r->from; k <= r->to; k++) {
    const i32 e = lookup(t), run = e >> 5 & 15, v = extra(e);
    if (v == 0) {
      if (run < 15) { eob = (1 << run) + take(run) - 1; return; }
      k += 15;
    } else {
      k += run;
      if (k < 64) coef[k] = v << r->low;
    }
  }
}

static inline void refine(i16 *at, i32 one) {
  const i32 old = *at;
  if (take(1) && (old & one) == 0) *at = old > 0 ? old + one : old - one;
}

static void ac_refine(Comp *c, i16 *coef, const Range *r) {
  const Table *t = tables + c->ac;
  const i32 one = 1 << r->low, to = r->to;
  i32 k = r->from;
  if (eob == 0) {
    for (; k <= to; k++) {
      const i32 e = lookup(t), v = extra(e);
      i32 run = e >> 5 & 15;
      if (v == 0 && run < 15) { eob = (1 << run) + take(run); break; }
      for (; k <= to; k++) {
        if (coef[k] == 0) { if (--run < 0) break; } else refine(coef + k, one);
      }
      if (v != 0 && k <= to) coef[k] = v > 0 ? one : -one;
    }
  }
  if (eob > 0) {
    for (; k <= to; k++) if (coef[k] != 0) refine(coef + k, one);
    eob--;
  }
}

/* ---------- scans ---------- */

static void restart(Comp **comps, i32 n) {
  u32 p = now.pos;
  while (p + 1 < size) {
    if (file[p] == 255 && file[p + 1] != 0 && file[p + 1] != 255) {
      if (file[p + 1] >= 0xd0 && file[p + 1] <= 0xd7) p += 2;
      break;
    }
    p++;
  }
  spent += imax(0, fake - now.have);
  now = (Bits){ p, 0, 0 };
  fake = eob = 0;
  for (i32 i = 0; i < n; i++) comps[i]->pred = 0;
}

enum { WHOLE, DC_FIRST, DC_REFINE, AC_FIRST, AC_REFINE };

static void coded(Comp *c, i32 bx, i32 by, i32 kind, const Range *r) {
  if (kind == WHOLE) {
    const i32 last = block(c, kept(c->side));
    put(c->plane + (by * c->stride + bx) * c->side, c->stride, c->side, last);
    return;
  }
  i16 *coef = c->coef + (by * c->cols + bx) * 64;
  if (kind == DC_FIRST) dc_first(c, coef, r);
  else if (kind == DC_REFINE) { if (take(1)) coef[0] |= 1 << r->low; }
  else if (kind == AC_FIRST) ac_first(c, coef, r);
  else ac_refine(c, coef, r);
}

// One scan over cols x rows units: single blocks for one component, otherwise blocks in turn.
// Returns the offset after the data, or -1 when it is damaged.
API(rd_scan) i32 rd_scan(const u8 *data, u32 bytes, u32 at, i32 n, Comp *c0, Comp *c1, Comp *c2, Comp *c3,
    i32 cols, i32 rows, i32 interval, i32 kind, i32 from, i32 to, i32 low) {
  Comp *comps[4] = { c0, c1, c2, c3 };
  const Range range = { from, to, low };
  file = data;
  size = bytes;
  now = (Bits){ at, 0, 0 };
  fake = spent = eob = broken = 0;
  fill8(B, 0, sizeof B); // an earlier damaged file may have stopped half way through a block
  for (i32 i = 0; i < n; i++) comps[i]->pred = 0;
  i32 left = interval;
  for (i32 y = 0; y < rows; y++) {
    for (i32 x = 0; x < cols; x++) {
      if (interval > 0) {
        if (left == 0) { restart(comps, n); left = interval; }
        left--;
      }
      if (n == 1) coded(c0, x, y, kind, &range);
      else for (i32 i = 0; i < n; i++) {
        Comp *c = comps[i];
        for (i32 v = 0; v < c->v; v++) for (i32 h = 0; h < c->h; h++) coded(c, x * c->h + h, y * c->v + v, kind, &range);
      }
      if (broken) return -1;
    }
    // A few missing bits are harmless, a missing part of the picture is not.
    if (spent + fake - now.have > 512) return -1;
  }
  return now.pos;
}

// Progressive files: all coefficients of a component to its plane.
API(rd_finish) void rd_finish(Comp *c) {
  const f64 *scale = c->scale;
  const i16 *coef = c->coef;
  const i32 keep = kept(c->side);
  fill8(B, 0, sizeof B);
  for (i32 y = 0; y < c->rows; y++) {
    for (i32 x = 0; x < c->cols; x++, coef += 64) {
      i32 last = 0;
      B[0] = coef[0] * scale[0];
      for (i32 k = 1; k <= keep; k++) {
        if (coef[k]) { B[zigzag[k]] = coef[k] * scale[k]; last = k; }
        else if (!(k & 7) && !wasm_v128_any_true(wasm_v128_load(coef + k))) k += 7;
      }
      put(c->plane + (y * c->stride + x) * c->side, c->stride, c->side, last);
    }
  }
}

/* ---------- planes to RGBA ---------- */

// Every row function works on 8 or 16 pixels at a time and may run past the end of the row. Each
// buffer has 32 bytes to spare, and rows are written from top to bottom.

static void stretch_plain(const Comp *c, i32 y, i32 w, i32 hmax, i32 vmax, i32 ph) {
  const u8 *row = c->plane + imin(ph - 1, y * c->sv / vmax) * c->stride;
  for (i32 x = 0; x < w; x++) c->line[x] = row[x * c->sh / hmax];
}

// Chroma is stretched with a triangle filter; plain repetition leaves blocky colour edges.
static void stretch(const Comp *c, i32 y, i32 w, i32 h, i32 hmax, i32 vmax, i16 *sums) {
  const i32 sh = c->sh, sv = c->sv, stride = c->stride, pw = (w * sh + hmax - 1) / hmax, ph = (h * sv + vmax - 1) / vmax;
  if (hmax % sh || vmax % sv || hmax / sh > 2 || vmax / sv > 2) { stretch_plain(c, y, w, hmax, vmax, ph); return; }
  u8 *line = c->line;
  const v128_t three = wasm_i16x8_const_splat(3);
  if (vmax == sv) {
    const u8 *a = c->plane + y * stride;
    for (i32 x = 0; x < pw; x += 8) wasm_v128_store(sums + x, wasm_i16x8_shl(wasm_u16x8_load8x8(a + x), 2));
  } else {
    const i32 near = y >> 1, far = imin(ph - 1, imax(0, near + (y & 1 ? 1 : -1)));
    const u8 *a = c->plane + near * stride, *b = c->plane + far * stride;
    for (i32 x = 0; x < pw; x += 8) wasm_v128_store(sums + x, wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_load8x8(a + x), three), wasm_u16x8_load8x8(b + x)));
  }
  if (hmax == sh) {
    for (i32 x = 0; x < w; x += 8) {
      v128_t v = wasm_u16x8_shr(wasm_i16x8_add(wasm_v128_load(sums + x), wasm_i16x8_const_splat(2)), 2);
      wasm_v128_store64_lane(line + x, wasm_u8x16_narrow_i16x8(v, v), 0);
    }
    return;
  }
  sums[-1] = sums[0];
  sums[pw] = sums[pw - 1];
  for (i32 x = 0; x < pw; x += 8) {
    v128_t here = wasm_i16x8_mul(wasm_v128_load(sums + x), three);
    v128_t l = wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_add(here, wasm_v128_load(sums + x - 1)), wasm_i16x8_const_splat(8)), 4);
    v128_t r = wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_add(here, wasm_v128_load(sums + x + 1)), wasm_i16x8_const_splat(7)), 4);
    wasm_v128_store(line + x * 2, wasm_v128_or(l, wasm_i16x8_shl(r, 8)));
  }
}

static inline void store_rgba(u32 *out, v128_t rg, v128_t ba) {
  wasm_v128_store(out, wasm_i16x8_shuffle(rg, ba, 0, 8, 1, 9, 2, 10, 3, 11));
  wasm_v128_store(out + 4, wasm_i16x8_shuffle(rg, ba, 4, 12, 5, 13, 6, 14, 7, 15));
}

static void rgb_row(u32 *out, i32 w, const u8 *a, const u8 *b, const u8 *c) {
  const v128_t solid = wasm_i16x8_const_splat((i16)0xff00);
  for (i32 x = 0; x < w; x += 8) {
    v128_t r = wasm_u16x8_load8x8(a + x), g = wasm_u16x8_load8x8(b + x), bl = wasm_u16x8_load8x8(c + x);
    store_rgba(out + x, wasm_v128_or(r, wasm_i16x8_shl(g, 8)), wasm_v128_or(bl, solid));
  }
}

// (l << 16) + 32768 + 91881 * cr >> 16 is l + cr + (26345 * cr + 32768 >> 16), and so on for the others:
// the whole parts are taken out until the factors fit 16 bits.
static inline v128_t part(v128_t lo, v128_t hi, v128_t k) {
  const v128_t half = wasm_i32x4_const_splat(32768);
  return wasm_i16x8_narrow_i32x4(wasm_i32x4_shr(wasm_i32x4_add(wasm_i32x4_dot_i16x8(lo, k), half), 16),
    wasm_i32x4_shr(wasm_i32x4_add(wasm_i32x4_dot_i16x8(hi, k), half), 16));
}

static void ycc_row(u32 *out, i32 w, const u8 *a, const u8 *b, const u8 *c) {
  const v128_t mid = wasm_i16x8_const_splat(128), solid = wasm_i16x8_const_splat((i16)0xff00);
  const v128_t kr = wasm_i16x8_const(0, 26345, 0, 26345, 0, 26345, 0, 26345), kg = wasm_i16x8_const(-22554, 18734, -22554, 18734, -22554, 18734, -22554, 18734);
  const v128_t kb = wasm_i16x8_const(-14942, 0, -14942, 0, -14942, 0, -14942, 0);
  for (i32 x = 0; x < w; x += 8) {
    v128_t l = wasm_u16x8_load8x8(a + x), cb = wasm_i16x8_sub(wasm_u16x8_load8x8(b + x), mid), cr = wasm_i16x8_sub(wasm_u16x8_load8x8(c + x), mid);
    v128_t lo = wasm_i16x8_shuffle(cb, cr, 0, 8, 1, 9, 2, 10, 3, 11), hi = wasm_i16x8_shuffle(cb, cr, 4, 12, 5, 13, 6, 14, 7, 15);
    v128_t r = wasm_i16x8_add(wasm_i16x8_add(l, cr), part(lo, hi, kr));
    v128_t g = wasm_i16x8_add(wasm_i16x8_sub(l, cr), part(lo, hi, kg));
    v128_t bl = wasm_i16x8_add(wasm_i16x8_add(l, wasm_i16x8_shl(cb, 1)), part(lo, hi, kb));
    v128_t rb = wasm_u8x16_narrow_i16x8(r, bl), gg = wasm_u8x16_narrow_i16x8(g, g);
    v128_t rg = wasm_i8x16_shuffle(rb, gg, 0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23);
    store_rgba(out + x, rg, wasm_v128_or(wasm_u16x8_extend_high_u8x16(rb), solid));
  }
}

static void ink_row(u8 *out, i32 w, const u8 *a, i32 ink, i32 flip) {
  for (i32 i = 0; i < w; i++, out += 4) {
    const f64 k = (a[i] ^ flip) / 255.0;
    for (i32 n = 0; n < 3; n++) out[n] = clamp8((out[n] ^ ink) * k);
  }
}

// `comps` are n descriptions in a row. With `work` the picture gets smaller: `out` is then one row, and
// the result goes to `small`, ow x oh. The picture's true size is realw x realh eighths of a pixel.
API(rd_rgba) void rd_rgba(const Comp *comps, i32 n, i32 w, i32 h, i32 hmax, i32 vmax, i32 rgb, i32 ink, i32 flip, i16 *sums, u32 *out,
    u8 *work, u8 *small, i32 ow, i32 oh, i32 realw, i32 realh) {
  Shrink s;
  if (work) rd_shrink_begin(&s, work, ow, oh, 8, realw, realh, 1, small);
  for (i32 y = 0; y < h; y++) {
    const u8 *from[4];
    for (i32 i = 0; i < n; i++) {
      const Comp *c = comps + i;
      if (c->line) stretch(c, y, w, h, hmax, vmax, sums);
      from[i] = c->line ? c->line : c->plane + y * c->stride;
    }
    if (n == 1) rgb_row(out, w, from[0], from[0], from[0]);
    else {
      if (rgb) rgb_row(out, w, from[0], from[1], from[2]);
      else ycc_row(out, w, from[0], from[1], from[2]);
      if (n == 4) ink_row((u8 *)out, w, from[3], ink, flip);
    }
    if (work) rd_shrink_row(&s, (const u8 *)out);
    else out += w;
  }
}

// Undoes the way the camera was held. `turn` is the EXIF orientation, 2 to 8.
API(rd_turn) void rd_turn(const u32 *src, i32 w, i32 h, i32 turn, u32 *out) {
  const i32 nw = turn > 4 ? h : w, nh = turn > 4 ? w : h;
  const i32 right = turn == 2 || turn == 3 || turn == 7 || turn == 8, down = turn == 3 || turn == 4 || turn == 6 || turn == 7;
  const i32 sx = right ? -1 : 1, sy = down ? -w : w, dx = turn > 4 ? sy : sx, dy = turn > 4 ? sx : sy;
  const u32 *corner = src + (right ? w - 1 : 0) + (down ? (h - 1) * w : 0);
  for (i32 y = 0; y < nh; y++, corner += dy) {
    const u32 *p = corner;
    for (i32 x = 0; x < nw; x++, p += dx) *out++ = *p;
  }
}
