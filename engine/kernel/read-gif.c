// GIF: LZW and painting. The file has been walked in JavaScript; offsets are checked again here
// because a wrong one would read other pictures' memory.
#include "read.h"

static u32 from_at[4096], length_of[4096], palette[256];

// The index buffer has 16 bytes to spare: strings are copied 16 bytes at a time.
static i32 unpack(const u8 *file, u32 size, u32 p, u8 *out, u32 total) {
  if (p >= size) return 0;
  u32 min = file[p++];
  if (min < 1 || min > 8) return -1;
  const u32 reset = 1u << min, stop = reset + 1;
  u32 bits = min + 1, next = stop + 1, block = 0, hold = 0, have = 0, at = 0, from = 0, len = 0;
  while (at < total) {
    while (have < bits) {
      if (block == 0) {
        block = p < size ? file[p++] : 0;
        if (block == 0) return at;
      }
      if (p >= size) return at;
      hold |= (u32)file[p++] << have;
      have += 8;
      block--;
    }
    u32 code = hold & ((1u << bits) - 1);
    hold >>= bits;
    have -= bits;
    if (code == reset) { bits = min + 1; next = stop + 1; len = 0; continue; }
    if (code == stop) return at;
    if (len > 0 && next < 4096) {
      from_at[next] = from;
      length_of[next] = len + 1;
      next++;
      if (next == 1u << bits && bits < 12) bits++;
    }
    if (code < reset) {
      from = at;
      len = 1;
      out[at++] = code;
      continue;
    }
    if (code >= next || len == 0) return -1;
    u32 s = from_at[code];
    from = at;
    len = length_of[code];
    u32 end = len > total - at ? total : at + len;
    if (at - s >= 16) for (; at < end; at += 16, s += 16) wasm_v128_store(out + at, wasm_v128_load(out + s));
    else while (at < end) out[at++] = out[s++];
    at = end;
  }
  return at;
}

// Paints one image onto the canvas `px`, `stride` pixels wide. x, y, w and h are already inside it.
// Returns -1 for damaged data.
API(rd_gif) i32 rd_gif(const u8 *file, u32 size, u32 data, u32 pal, i32 count, i32 clear, i32 woven, u8 *index, i32 fw, i32 fh, u32 *px, i32 stride, i32 x, i32 y, i32 w, i32 h) {
  i32 got = unpack(file, size, data, index, fw * fh);
  if (got < 0) return got;
  fill8(palette, 0, sizeof palette); // 0 means "leave the canvas alone"
  for (i32 i = 0; i < count && i < 256 && pal + 3 <= size; i++, pal += 3) {
    palette[i] = 0xff000000u | file[pal + 2] << 16 | file[pal + 1] << 8 | file[pal];
  }
  if (clear >= 0) palette[clear & 255] = 0;
  i32 at = 0, step = woven ? 8 : 1, pass = 0;
  for (i32 row = 0; row < fh; row++) {
    if (at < h) {
      const u8 *i = index + row * fw, *end = index + imin(row * fw + w, got);
      for (u32 *to = px + (y + at) * stride + x; i < end; i++, to++) {
        u32 c = palette[*i];
        if (c) *to = c;
      }
    }
    at += step;
    while (woven && at >= fh && pass < 3) {
      pass++;
      at = 8 >> pass;
      step = 16 >> pass;
    }
  }
  return got;
}

// mode 0 keeps a copy of the box, 1 puts it back, 2 clears it.
API(rd_box) void rd_box(u32 *px, i32 stride, i32 x, i32 y, i32 w, i32 h, u32 *saved, i32 mode) {
  px += y * stride + x;
  for (; h > 0; h--, px += stride, saved += w) {
    if (mode == 0) copy8(saved, px, w * 4);
    else if (mode == 1) copy8(px, saved, w * 4);
    else fill8(px, 0, w * 4);
  }
}
