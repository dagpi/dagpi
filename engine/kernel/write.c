// The loops of the GIF, PNG and APNG writers, the same steps as core/write.js.
#include "kernel.h"

#define SOLID __attribute__((noinline)) static // one compiled piece, so a first call stays cheap

typedef struct { i32 x0, y0, x1, y1; } Box;

static inline v128_t load(const u8 *p) { return wasm_v128_load(p); }

// ---- what changed ----

// One bit for each of 16 pixels that has to be drawn. Reads up to 15 bytes past a row, which are masked off.
static inline u32 touched(const u8 *cur, const u8 *base, const u8 *gone, v128_t clear) {
  const v128_t c = load(cur);
  v128_t t = wasm_i8x16_ne(c, load(base));
  if (gone) t = wasm_v128_or(t, wasm_v128_andnot(wasm_i8x16_eq(load(gone), clear), wasm_i8x16_eq(c, clear)));
  return wasm_i8x16_bitmask(t);
}

static u32 vanishes(const u8 *cur, const u8 *next, v128_t clear, i32 n) {
  for (i32 i = 0; i < n; i += 16) {
    u32 t = wasm_i8x16_bitmask(wasm_v128_andnot(wasm_i8x16_eq(load(next + i), clear), wasm_i8x16_eq(load(cur + i), clear)));
    if (n - i < 16) t &= (1u << (n - i)) - 1;
    if (t) return 1;
  }
  return 0;
}

API(wr_changes) i32 wr_changes(const u8 *cur, const u8 *base, const u8 *next, i32 clearIndex, i32 w, i32 h, Box *box) {
  const v128_t clear = wasm_i8x16_splat(clearIndex);
  const u32 erase = next && vanishes(cur, next, clear, w * h);
  if (!erase) next = 0;
  i32 x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (i32 y = 0; y < h; y++, cur += w, base += w, next += next ? w : 0) {
    i32 any = 0;
    for (i32 x = 0; x < w; x += 16) {
      u32 t = touched(cur + x, base + x, next ? next + x : 0, clear);
      if (w - x < 16) t &= (1u << (w - x)) - 1;
      if (!t) continue;
      any = 1;
      x0 = imin(x0, x + __builtin_ctz(t));
      x1 = imax(x1, x + 32 - __builtin_clz(t));
    }
    if (any) { if (y0 == h) y0 = y; y1 = y + 1; }
  }
  *box = y1 ? (Box){ x0, y0, x1, y1 } : (Box){ 0, 0, 0, 0 };
  return y1 && erase;
}

// ---- LZW ----

#define SLOTS 16384
static u32 dict[SLOTS]; // key << 12 | code, 0 when empty

typedef struct { u8 *p; u64 acc; u32 held; } Bits;

static inline void put(Bits *b, u32 code, u32 bits) {
  b->acc |= (u64)code << b->held;
  b->held += bits;
  wasm_v128_store32_lane(b->p, wasm_i32x4_splat((u32)b->acc), 0);
  b->p += b->held >> 3;
  b->acc >>= b->held & ~7u;
  b->held &= 7;
}

// The entry for `key`, or 0 and the empty slot where it belongs.
static inline u32 find(u32 key, u32 *slot) {
  u32 h = key * 0x9e3779b1u >> 18, e;
  while ((e = dict[h]) != 0 && e >> 12 != key) h = (h + 1) & (SLOTS - 1);
  *slot = h;
  return e;
}

static inline __attribute__((always_inline)) u8 *codes(u8 *to, const u8 *cur, const u8 *base, i32 clear, i32 w, const Box *box, u32 depth) {
  const u32 CLEAR = 1u << depth, END = CLEAR + 1;
  u32 bits = depth + 1, next = END + 1;
  i32 string = -1;
  Bits b = { to, 0, 0 };
  fill8(dict, 0, sizeof dict);
  put(&b, CLEAR, bits);
  for (i32 y = box->y0; y < box->y1; y++) {
    for (i32 i = y * w + box->x0, end = y * w + box->x1; i < end; i++) {
      i32 k = cur[i];
      const i32 stays = base && base[i] == k && k != clear;
      if (string < 0) { string = stays ? clear : k; continue; }
      u32 h, e = find((u32)string << 8 | (stays ? clear : k), &h);
      if (e) { string = e & 4095; continue; }
      if (stays) {
        u32 other;
        e = find((u32)string << 8 | k, &other);
        if (e) { string = e & 4095; continue; }
        k = clear;
      }
      put(&b, string, bits);
      if (next < 4096) {
        dict[h] = ((u32)string << 8 | k) << 12 | next;
        if (next == 1u << bits) bits++;
        next++;
      } else {
        put(&b, CLEAR, bits);
        fill8(dict, 0, sizeof dict);
        bits = depth + 1;
        next = END + 1;
      }
      string = k;
    }
  }
  put(&b, string, bits);
  // The decoder adds one more entry when it reads the last string.
  if (next < 4096 && next == 1u << bits) bits++;
  put(&b, END, bits);
  return b.p + (b.held > 0);
}

SOLID u8 *codesFresh(u8 *to, const u8 *cur, i32 w, const Box *box, u32 depth) { return codes(to, cur, 0, -1, w, box, depth); }
SOLID u8 *codesOver(u8 *to, const u8 *cur, const u8 *base, i32 clear, i32 w, const Box *box, u32 depth) {
  return codes(to, cur, base, clear, w, box, depth);
}

SOLID u8 *lzw(u8 *out, const u8 *cur, const u8 *base, i32 clear, i32 w, const Box *box, u32 depth) {
  *out++ = depth;
  // The codes are written a little further on, then moved down in blocks of 255 with their lengths.
  const u32 area = (box->x1 - box->x0) * (box->y1 - box->y0);
  const u8 *from = out + (area * 3 / 2) / 250 + 32;
  const u8 *end = base ? codesOver((u8 *)from, cur, base, clear, w, box, depth) : codesFresh((u8 *)from, cur, w, box, depth);
  while (from < end) {
    const u32 n = imin(255, end - from);
    *out++ = n;
    for (u32 i = 0; i < n; i += 16) wasm_v128_store(out + i, load(from + i));
    out += n;
    from += n;
  }
  *out++ = 0;
  return out;
}

// ---- GIF ----

static inline u8 *put16(u8 *p, u32 v) { p[0] = v; p[1] = v >> 8; return p + 2; }

SOLID u8 *header(u8 *p, i32 w, i32 h, i32 total, i32 clear, u32 bits, const u8 *palette, i32 loop) {
  static const u8 SIGN[] = "GIF89a", LOOP[] = "\x21\xff\x0bNETSCAPE2.0\x03\x01";
  for (u32 i = 0; i < 6; i++) *p++ = SIGN[i];
  p = put16(put16(p, w), h);
  *p++ = 0xf0 | (bits - 1);
  *p++ = clear < 0 ? 0 : clear;
  *p++ = 0;
  for (u32 i = 0, n = 3u << bits; i < n; i++) *p++ = palette[i];
  if (total < 2) return p;
  for (u32 i = 0; i < 16; i++) *p++ = LOOP[i];
  p = put16(p, loop);
  *p++ = 0;
  return p;
}

// frames: palette indexes, w * h each, one after the other. ticks: hundredths of a second.
// spare: w * h bytes. Returns the length of the file.
API(wr_gif) u32 wr_gif(u8 *out, const u8 *frames, const i32 *ticks, i32 total, i32 w, i32 h, i32 clear, i32 solid,
                       u32 bits, const u8 *palette, i32 loop, u8 *spare) {
  const i32 n = w * h;
  const u32 depth = imax(2, bits);
  const u8 *base = 0;
  u8 *p = header(out, w, h, total, clear, bits, palette, loop), *delayAt = 0;
  i32 held = 0, erased = 0;
  for (i32 f = 0; f < total; f++) {
    const u8 *cur = frames + f * n, *next = !solid && f + 1 < total ? cur + n : 0;
    Box box = { 0, 0, w, h };
    i32 erase = 0;
    if (base) erase = wr_changes(cur, base, next, clear, w, h, &box);
    else if (next) erase = vanishes(cur, next, wasm_i8x16_splat(clear), n);
    if (box.x1 <= box.x0) {
      if (!erased && held + ticks[f] <= 65535) {
        // Nothing moved: the frame on screen stays longer.
        held += ticks[f];
        put16(delayAt, held);
        continue;
      }
      box = (Box){ 0, 0, 1, 1 };
    }
    held = ticks[f];
    *p++ = 0x21; *p++ = 0xf9; *p++ = 4;
    *p++ = (erase ? 2 : 1) << 2 | (clear >= 0);
    delayAt = p;
    p = put16(p, held);
    *p++ = clear < 0 ? 0 : clear;
    *p++ = 0;
    *p++ = 0x2c;
    p = put16(put16(put16(put16(p, box.x0), box.y0), box.x1 - box.x0), box.y1 - box.y0);
    *p++ = 0;
    p = lzw(p, cur, clear < 0 ? 0 : base, clear, w, &box, depth);
    base = cur;
    erased = erase;
    if (erase) {
      // The viewer empties this box before the next frame.
      copy8(spare, cur, n);
      for (i32 y = box.y0; y < box.y1; y++) fill8(spare + y * w + box.x0, clear, box.x1 - box.x0);
      base = spare;
    }
  }
  *p++ = 0x3b;
  return p - out;
}

// ---- PNG ----

API(wr_index_rows) void wr_index_rows(u8 *out, const u8 *cur, const u8 *base, i32 clear, i32 w, i32 x0, i32 y0, i32 x1, i32 y1, u32 depth) {
  for (i32 y = y0; y < y1; y++) {
    const u8 *c = cur + y * w + x0, *b = base ? base + y * w + x0 : 0;
    const i32 n = x1 - x0;
    *out++ = 0;
    if (depth == 8) {
      if (!b) copy8(out, c, n);
      else for (i32 i = 0; i < n; i++) out[i] = b[i] == c[i] ? clear : c[i];
      out += n;
      continue;
    }
    u32 acc = 0, held = 0;
    for (i32 i = 0; i < n; i++) {
      acc = acc << depth | (b && b[i] == c[i] ? (u32)clear : c[i]);
      held += depth;
      if (held == 8) { *out++ = acc; acc = held = 0; }
    }
    if (held) *out++ = acc << (8 - held);
  }
}

// Drawing over the last frame works only when every changed pixel is opaque.
API(wr_can_blend) i32 wr_can_blend(const u8 *cur, const u8 *base, const u8 *alpha, i32 w, i32 x0, i32 y0, i32 x1, i32 y1) {
  for (i32 y = y0; y < y1; y++) {
    for (i32 i = y * w + x0, end = y * w + x1; i < end; i++) if (cur[i] != base[i] && alpha[cur[i]] != 255) return 0;
  }
  return 1;
}

static inline v128_t paeth(v128_t a, v128_t b, v128_t c) {
  const v128_t pa = wasm_i16x8_abs(wasm_i16x8_sub(b, c)), pb = wasm_i16x8_abs(wasm_i16x8_sub(a, c));
  const v128_t pc = wasm_i16x8_abs(wasm_i16x8_sub(wasm_i16x8_add(a, b), wasm_i16x8_add(c, c)));
  const v128_t left = wasm_v128_and(wasm_i16x8_le(pa, pb), wasm_i16x8_le(pa, pc));
  return wasm_v128_bitselect(a, wasm_v128_bitselect(b, c, wasm_i16x8_le(pb, pc)), left);
}

static const u8 MASK[32] = { 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255 };

// Writes one filtered row and returns how large its numbers are. Rows have room for 16 bytes more.
static inline __attribute__((always_inline)) u32 filter(u32 type, const u8 *cur, const u8 *up, u32 bpp, u32 n, u8 *row) {
  v128_t sum = wasm_i32x4_const_splat(0);
  for (u32 i = 0; i < n; i += 16) {
    v128_t v = load(cur + i + bpp);
    if (type == 1) v = wasm_i8x16_sub(v, load(cur + i));
    else if (type == 2) v = wasm_i8x16_sub(v, load(up + i + bpp));
    else if (type == 4) {
      const v128_t a = load(cur + i), b = load(up + i + bpp), c = load(up + i);
      v = wasm_i8x16_sub(v, wasm_u8x16_narrow_i16x8(
        paeth(wasm_u16x8_extend_low_u8x16(a), wasm_u16x8_extend_low_u8x16(b), wasm_u16x8_extend_low_u8x16(c)),
        paeth(wasm_u16x8_extend_high_u8x16(a), wasm_u16x8_extend_high_u8x16(b), wasm_u16x8_extend_high_u8x16(c))));
    }
    if (n - i < 16) v = wasm_v128_and(v, load(MASK + 16 - (n - i)));
    wasm_v128_store(row + i, v);
    sum = wasm_i32x4_add(sum, wasm_u32x4_extadd_pairwise_u16x8(wasm_u16x8_extadd_pairwise_u8x16(wasm_i8x16_abs(v))));
  }
  return wasm_i32x4_extract_lane(sum, 0) + wasm_i32x4_extract_lane(sum, 1) + wasm_i32x4_extract_lane(sum, 2) + wasm_i32x4_extract_lane(sum, 3);
}

SOLID void colours(u8 *to, const u32 *d, i32 n, u32 bpp) {
  for (i32 x = 0; x < n; x++, to += bpp) {
    // Hidden colour under a transparent pixel only costs bytes.
    const u32 v = d[x] >> 24 ? d[x] : 0;
    to[0] = v; to[1] = v >> 8; to[2] = v >> 16;
    if (bpp == 4) to[3] = v >> 24;
  }
}

// Rows of RGB or RGBA with the filter that leaves the smallest numbers.
// room: six rows of (x1 - x0) * bpp + 32 bytes.
API(wr_colour_rows) void wr_colour_rows(u8 *out, const u32 *d, i32 w, i32 x0, i32 y0, i32 x1, i32 y1, u32 bpp, u8 *room) {
  static const u8 TYPES[4] = { 0, 1, 2, 4 };
  const u32 n = (x1 - x0) * bpp, line = n + 32;
  u8 *cur = room, *up = room + line, *rows = room + line * 2;
  fill8(room, 0, line * 2);
  for (i32 y = y0; y < y1; y++) {
    colours(cur + bpp, d + y * w + x0, x1 - x0, bpp);
    const u32 sums[4] = {
      filter(0, cur, up, bpp, n, rows), filter(1, cur, up, bpp, n, rows + line),
      filter(2, cur, up, bpp, n, rows + line * 2), filter(4, cur, up, bpp, n, rows + line * 3),
    };
    u32 best = 0;
    for (u32 t = 1; t < 4; t++) if (sums[t] < sums[best]) best = t;
    *out++ = TYPES[best];
    copy8(out, rows + line * best, n);
    out += n;
    u8 *old = up;
    up = cur;
    cur = old;
  }
}

static u32 crc[8][256];

SOLID void crcTables(void) {
  for (u32 i = 0; i < 256; i++) {
    u32 c = i;
    for (u32 k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >> 1 : c >> 1;
    crc[0][i] = c;
  }
  for (u32 t = 1; t < 8; t++) for (u32 i = 0; i < 256; i++) crc[t][i] = crc[0][crc[t - 1][i] & 255] ^ crc[t - 1][i] >> 8;
}

API(wr_crc) u32 wr_crc(const u8 *p, u32 n) {
  if (!crc[7][255]) crcTables(); // the last entry: a table that was cut short is made again
  u32 c = -1;
  for (; n >= 8; n -= 8, p += 8) {
    const u32 a = *(const u32 *)p ^ c, b = *(const u32 *)(p + 4);
    c = crc[7][a & 255] ^ crc[6][a >> 8 & 255] ^ crc[5][a >> 16 & 255] ^ crc[4][a >> 24]
      ^ crc[3][b & 255] ^ crc[2][b >> 8 & 255] ^ crc[1][b >> 16 & 255] ^ crc[0][b >> 24];
  }
  while (n--) c = crc[0][(c ^ *p++) & 255] ^ c >> 8;
  return ~c;
}
