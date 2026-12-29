// Colour reduction, the same steps as core/palette.js, which explains them. Sums are added in the same
// order there and here: that is what keeps the last bit equal.
#include "kernel.h"

#define SOLID __attribute__((noinline)) static // one compiled piece, so a first call stays cheap
#define CELLS 32768
#define NEAR 10
#define SPOTS 12 // an entry, its neighbours, and one spare to fill the last vector
#define CROWD 48
#define GONE (CELLS * 2 - 1)

enum { CUT, MATTE, SOFT };

typedef struct {
  u8 *out;
  const u32 *src;
  u16 *cell;
  f32 *points; // r g b a, then all weights
  f32 *weight;
  u32 *order;
  f32 *blend;
  u8 *pair;
  u32 size, total, w, colours, mode, mr, mg, mb;
  u32 cells, softCells, clear;
} Job;

typedef struct {
  i32 count, transparent;
  u8 palette[768], alpha[256];
} Result;

typedef struct { u32 from, to, axis; f64 at; } Box;

// The entry itself comes first. Empty places repeat it, which never wins.
typedef struct { f64 r[SPOTS], g[SPOTS], b[SPOTS], length[SPOTS]; u8 id[16]; } Spots;

static u32 tally[CELLS][4] __attribute__((aligned(16))); // count, then the low 3 bits of r, g, b summed
static u32 softTally[CELLS][4] __attribute__((aligned(16))), softCount[CELLS];
static u16 seen[CELLS], softSeen[CELLS], first[CELLS * 2];
static u32 slot[CELLS]; // where the cell's pairs start << 3 | 7 when it has one per octant
// Set while pixels are being counted. A server may stop a call anywhere, and what that one had
// counted would colour every later picture. Volatile, or the compiler drops the first store.
static volatile u32 halfway;
static f64 mean[256][4] __attribute__((aligned(16)));
static f64 sums[256][10] __attribute__((aligned(16))); // r g b a, their squares, n
static f64 worst[258];
static Box boxes[256];
static Spots spots[256];

static const f64 WEIGHT[4] = { 3, 4, 2, 4 };
#define WR 3.0
#define WG 4.0
#define WB 2.0

static inline u32 settle(u32 v, const Job *j) {
  const u32 a = v >> 24;
  if (j->mode == SOFT) return a == 0 ? 0 : v;
  if (j->mode == CUT) return a < 128 ? 0 : v | 0xff000000;
  if (a < 8) return 0;
  const u32 n = 255 - a;
  const u32 r = ((v & 255) * a + j->mr * n + 127) / 255;
  const u32 g = ((v >> 8 & 255) * a + j->mg * n + 127) / 255;
  const u32 b = ((v >> 16 & 255) * a + j->mb * n + 127) / 255;
  return 0xff000000 | b << 16 | g << 8 | r;
}

// ---- few colours ----

#define HASH 1024
static u32 hashKey[HASH];
static i16 hashIndex[HASH];

SOLID i32 exact(const Job *j, Result *q) {
  i32 count = 0;
  u32 opaque = 0;
  q->transparent = -1;
  fill8(hashIndex, -1, sizeof hashIndex);
  fill8(q->palette, 0, 768);
  fill8(q->alpha, 255, 256);
  const u32 *src = j->src;
  u8 *out = j->out;
  if (!j->size || !j->total) { q->count = 0; return 1; }
  u32 last = ~src[0], index = 0;
  for (u32 i = 0, n = j->size * j->total; i < n; i++) {
    const u32 raw = src[i];
    if (raw != last) {
      last = raw;
      const u32 v = raw >= 0xff000000 ? raw : settle(raw, j);
      u32 h = v * 0x9e3779b1u >> 22;
      while (hashIndex[h] >= 0 && hashKey[h] != v) h = (h + 1) & (HASH - 1);
      if (hashIndex[h] < 0) {
        if (count == 256 || (v != 0 && opaque == j->colours)) return 0;
        hashKey[h] = v;
        hashIndex[h] = count;
        q->palette[count * 3] = v;
        q->palette[count * 3 + 1] = v >> 8;
        q->palette[count * 3 + 2] = v >> 16;
        q->alpha[count] = v >> 24;
        if (v == 0) q->transparent = count; else opaque++;
        count++;
      }
      index = hashIndex[h];
    }
    out[i] = index;
  }
  q->count = count;
  return 1;
}

// ---- counting ----

static inline u32 softKey(u32 v) { return (v & 0xe0) << 7 | (v >> 4 & 0xe00) | (v >> 15 & 0x1c0) | v >> 26; }
static inline v128_t widen(u32 v) { return wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_i32x4_splat(v))); }

SOLID void survey(Job *j) {
  const u32 *src = j->src;
  u16 *cell = j->cell;
  u32 cells = 0, softCells = 0;
  for (u32 i = 0, n = j->size * j->total; i < n; i++) {
    u32 v = src[i];
    if (v < 0xff000000) {
      if (v != 0) v = settle(v, j);
      if (v < 0x05000000) { cell[i] = GONE; j->clear = 1; continue; }
      if (v < 0xfb000000) {
        const u32 key = softKey(v);
        cell[i] = CELLS + key;
        if (softCount[key]++ == 0) softSeen[softCells++] = key;
        wasm_v128_store(softTally[key], wasm_i32x4_add(wasm_v128_load(softTally[key]), widen(v)));
        continue;
      }
    }
    const u32 key = (v & 0xf8) << 7 | (v >> 6 & 0x3e0) | (v >> 19 & 31);
    cell[i] = key;
    const v128_t had = wasm_v128_load(tally[key]);
    if (wasm_i32x4_extract_lane(had, 0) == 0) seen[cells++] = key;
    wasm_v128_store(tally[key], wasm_i32x4_add(had, widen((v & 0x070707) << 8 | 1)));
  }
  j->cells = cells;
  j->softCells = softCells;
}

SOLID void average(const Job *j) {
  f32 *p = j->points, *k = j->weight;
  for (u32 i = 0; i < j->cells; i++, p += 4) {
    const u32 key = seen[i], *t = tally[key];
    const f64 c = t[0];
    p[0] = (key >> 10 << 3) + t[1] / c;
    p[1] = ((key >> 5 & 31) << 3) + t[2] / c;
    p[2] = ((key & 31) << 3) + t[3] / c;
    p[3] = 255;
    k[i] = c;
    j->order[i] = i;
    wasm_v128_store(tally[key], wasm_i32x4_const_splat(0));
  }
  for (u32 i = 0, at = j->cells; i < j->softCells; i++, at++, p += 4) {
    const u32 key = softSeen[i], *t = softTally[key];
    const f64 c = softCount[key];
    for (u32 n = 0; n < 4; n++) p[n] = t[n] / c;
    k[at] = c;
    j->order[at] = at;
    softCount[key] = 0;
    wasm_v128_store(softTally[key], wasm_i32x4_const_splat(0));
  }
}

// ---- boxes ----

SOLID void addUp(const Job *j, u32 from, u32 to, f64 *at) {
  v128_t rg = wasm_f64x2_const_splat(0), ba = rg, rrgg = rg, bbaa = rg;
  f64 n = 0;
  for (u32 i = from; i < to; i++) {
    const u32 c = j->order[i];
    const v128_t p = wasm_v128_load(j->points + c * 4);
    const f64 k = j->weight[c];
    const v128_t low = wasm_f64x2_promote_low_f32x4(p), high = wasm_f64x2_promote_low_f32x4(wasm_i64x2_shuffle(p, p, 1, 1));
    const v128_t kk = wasm_f64x2_splat(k), x = wasm_f64x2_mul(low, kk), y = wasm_f64x2_mul(high, kk);
    n += k;
    rg = wasm_f64x2_add(rg, x);
    ba = wasm_f64x2_add(ba, y);
    rrgg = wasm_f64x2_add(rrgg, wasm_f64x2_mul(x, low));
    bbaa = wasm_f64x2_add(bbaa, wasm_f64x2_mul(y, high));
  }
  wasm_v128_store(at, rg);
  wasm_v128_store(at + 2, ba);
  wasm_v128_store(at + 4, rrgg);
  wasm_v128_store(at + 6, bbaa);
  at[8] = n;
}

static void measure(u32 b, u32 from, u32 to) {
  const f64 *s = sums[b], n = s[8];
  u32 axis = 0;
  f64 most = -1;
  for (u32 a = 0; a < 4; a++) {
    const f64 error = WEIGHT[a] * (s[4 + a] - (s[a] * s[a]) / n);
    if (error > most) { most = error; axis = a; }
  }
  worst[b] = to - from > 1 ? most : 0;
  boxes[b] = (Box){ from, to, axis, s[axis] / n };
}

// The first of the largest numbers in `worst`.
static u32 largest(u32 count) {
  v128_t m = wasm_f64x2_const_splat(0);
  worst[count] = 0; // the last vector may be half used
  for (u32 i = 0; i < count; i += 2) m = wasm_f64x2_pmax(m, wasm_v128_load(worst + i));
  m = wasm_f64x2_pmax(m, wasm_i64x2_shuffle(m, m, 1, 0));
  for (u32 i = 0; i < count; i += 2) {
    const u32 bits = wasm_i64x2_bitmask(wasm_f64x2_eq(wasm_v128_load(worst + i), m));
    if (bits) return i + __builtin_ctz(bits);
  }
  return 0;
}

// Moves the cells up to `at` to the front and returns where the others start.
SOLID u32 part(u32 *order, const f32 *axis, f64 at, u32 from, u32 to) {
  i32 i = from, k = to - 1;
  while (i <= k) {
    const u32 c = order[i];
    if (axis[c * 4] <= at) i++;
    else { order[i] = order[k]; order[k--] = c; }
  }
  return i;
}

SOLID u32 cut(const Job *j, u32 room) {
  const u32 cells = j->cells, total = cells + j->softCells;
  u32 count = 0, *order = j->order;
  if (cells) { addUp(j, 0, cells, sums[count]); measure(count++, 0, cells); }
  if (total > cells) { addUp(j, cells, total, sums[count]); measure(count++, cells, total); }
  while (count < room) {
    const u32 best = largest(count);
    if (!(worst[best] > 1e-3)) break;
    const Box box = boxes[best];
    const u32 middle = part(order, j->points + box.axis, box.at, box.from, box.to);
    if (middle == box.from || middle == box.to) { worst[best] = 0; continue; }
    const u32 low = middle - box.from < box.to - middle;
    if (low) addUp(j, box.from, middle, sums[count]); else addUp(j, middle, box.to, sums[count]);
    for (u32 n = 0; n < 9; n++) sums[best][n] -= sums[count][n];
    if (low) { measure(best, middle, box.to); measure(count, box.from, middle); }
    else { measure(best, box.from, middle); measure(count, middle, box.to); }
    count++;
  }
  for (u32 i = 1; i < count; i++) {
    const Box box = boxes[i];
    u32 k = i;
    for (; k && boxes[k - 1].from > box.from; k--) boxes[k] = boxes[k - 1];
    boxes[k] = box;
  }
  return count;
}

// ---- dithering ----

SOLID void place(u32 count) {
  for (u32 c = 0; c < count; c++) {
    Spots *s = &spots[c];
    const f64 r = mean[c][0], g = mean[c][1], b = mean[c][2];
    for (u32 k = 0; k < SPOTS; k++) {
      const f64 *m = mean[s->id[k]], dr = m[0] - r, dg = m[1] - g, db = m[2] - b;
      s->r[k] = m[0]; s->g[k] = m[1]; s->b[k] = m[2];
      s->length[k] = WR * dr * dr + WG * dg * dg + WB * db * db;
    }
  }
}

typedef struct { f64 d, dg; i32 side, at; } Near;

static inline u32 before(const Near *a, const Near *b) {
  if (a->d != b->d) return a->d < b->d;
  if (a->dg != b->dg) return a->dg < b->dg;
  return a->side < b->side; // on one side the list is walked in order already
}

SOLID void neighbours(u32 count) {
  static u8 by[256];
  static f64 sorted[256][3];
  for (u32 i = 0; i < count; i++) {
    const f64 g = mean[i][1];
    u32 k = i;
    for (; k && mean[by[k - 1]][1] > g; k--) by[k] = by[k - 1];
    by[k] = i;
  }
  for (u32 i = 0; i < count; i++) for (u32 a = 0; a < 3; a++) sorted[i][a] = mean[by[i]][a];
  // JavaScript walks outwards in order of green and keeps the ten nearest, the earlier of two equals.
  // Here both sides are walked in step, which is easier to guess, so equals are put in order by hand.
  for (u32 i = 0; i < count; i++) {
    const f64 r = sorted[i][0], g = sorted[i][1], b = sorted[i][2];
    Near list[NEAR + 1];
    u32 n = 0;
    f64 far = __builtin_inf();
    for (i32 step = 1, open = 3; open; step++) {
      for (i32 side = 0; side < 2; side++) {
        const i32 at = side ? (i32)i - step : (i32)i + step;
        if (at < 0 || at >= (i32)count) { open &= ~(1 << side); continue; }
        const f64 dr = sorted[at][0] - r, dg = fabs(sorted[at][1] - g), db = sorted[at][2] - b, least = WG * dg * dg;
        if (least > far) { open &= ~(1 << side); continue; }
        const Near one = { WR * dr * dr + least + WB * db * db, dg, side, at };
        if (one.d > far) continue;
        u32 k = n;
        for (; k > 0 && before(&one, &list[k - 1]); k--) list[k] = list[k - 1];
        list[k] = one;
        if (n < NEAR) n++;
        if (n == NEAR) far = list[NEAR - 1].d;
      }
    }
    u8 *id = spots[by[i]].id;
    fill8(id, by[i], SPOTS);
    for (u32 k = 0; k < n; k++) id[k + 1] = by[list[k].at];
  }
}

// The first of the smallest numbers.
static inline u32 least(const v128_t *d, f64 *value) {
  v128_t m = d[0];
  for (u32 i = 1; i < SPOTS / 2; i++) m = wasm_f64x2_pmin(m, d[i]);
  m = wasm_f64x2_pmin(m, wasm_i64x2_shuffle(m, m, 1, 0));
  *value = wasm_f64x2_extract_lane(m, 0);
  u32 bits = 0;
  for (u32 i = 0; i < SPOTS / 2; i++) bits |= wasm_i64x2_bitmask(wasm_f64x2_eq(d[i], m)) << (i * 2);
  return __builtin_ctz(bits);
}

static inline u32 closest(u32 c, f64 r, f64 g, f64 b) {
  const Spots *s = &spots[c];
  const v128_t vr = wasm_f64x2_splat(r), vg = wasm_f64x2_splat(g), vb = wasm_f64x2_splat(b);
  v128_t d[SPOTS / 2];
  for (u32 i = 0; i < SPOTS / 2; i++) {
    const v128_t dr = wasm_f64x2_sub(wasm_v128_load(s->r + i * 2), vr), dg = wasm_f64x2_sub(wasm_v128_load(s->g + i * 2), vg);
    const v128_t db = wasm_f64x2_sub(wasm_v128_load(s->b + i * 2), vb);
    d[i] = wasm_f64x2_add(wasm_f64x2_add(
      wasm_f64x2_mul(wasm_f64x2_mul(wasm_f64x2_const_splat(WR), dr), dr),
      wasm_f64x2_mul(wasm_f64x2_mul(wasm_f64x2_const_splat(WG), dg), dg)),
      wasm_f64x2_mul(wasm_f64x2_mul(wasm_f64x2_const_splat(WB), db), db));
  }
  f64 unused;
  return s->id[least(d, &unused)];
}

SOLID void settleCells(const Job *j, u32 solid) {
  static f64 sum[256][4];
  fill8(sum, 0, solid * sizeof sum[0]);
  const f32 *p = j->points;
  for (u32 i = 0; i < j->cells; i++, p += 4) {
    const f64 r = p[0], g = p[1], b = p[2], k = j->weight[i];
    const u32 c = closest(first[seen[i]], r, g, b);
    first[seen[i]] = c;
    sum[c][0] += k * r; sum[c][1] += k * g; sum[c][2] += k * b; sum[c][3] += k;
  }
  for (u32 c = 0; c < solid; c++) {
    const f64 n = sum[c][3];
    if (n) for (u32 a = 0; a < 3; a++) mean[c][a] = sum[c][a] / n;
  }
}

SOLID void pair(const Job *j, u32 at, u32 guess, f64 r, f64 g, f64 b) {
  const u32 c = closest(guess, r, g, b);
  const Spots *s = &spots[c];
  const f64 r0 = mean[c][0], g0 = mean[c][1], b0 = mean[c][2];
  const v128_t er = wasm_f64x2_splat(WR * (r - r0)), eg = wasm_f64x2_splat(WG * (g - g0)), eb = wasm_f64x2_splat(WB * (b - b0));
  const v128_t mr = wasm_f64x2_splat(r0), mg = wasm_f64x2_splat(g0), mb = wasm_f64x2_splat(b0);
  const v128_t one = wasm_f64x2_const_splat(1), none = wasm_f64x2_const_splat(0);
  v128_t d[SPOTS / 2];
  for (u32 i = 0; i < SPOTS / 2; i++) {
    const v128_t dr = wasm_f64x2_sub(wasm_v128_load(s->r + i * 2), mr), dg = wasm_f64x2_sub(wasm_v128_load(s->g + i * 2), mg);
    const v128_t db = wasm_f64x2_sub(wasm_v128_load(s->b + i * 2), mb), length = wasm_v128_load(s->length + i * 2);
    const v128_t along = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(er, dr), wasm_f64x2_mul(eg, dg)), wasm_f64x2_mul(eb, db));
    const v128_t t = wasm_f64x2_pmin(one, wasm_f64x2_div(along, length));
    const v128_t gain = wasm_f64x2_mul(t, wasm_f64x2_add(
      wasm_f64x2_sub(wasm_f64x2_mul(t, length), wasm_f64x2_mul(wasm_f64x2_const_splat(2), along)),
      wasm_f64x2_mul(wasm_f64x2_mul(wasm_f64x2_const_splat(0.1), wasm_f64x2_sub(one, t)), length)));
    d[i] = wasm_v128_and(gain, wasm_f64x2_gt(along, none)); // backwards counts as no gain
  }
  f64 most;
  const u32 k = least(d, &most), best = most < 0 ? s->id[k] : c;
  const f64 size = most < 0 ? s->length[k] : 1;
  j->pair[at * 2] = c;
  j->pair[at * 2 + 1] = best;
  const f64 wr = (WR * (mean[best][0] - r0)) / size, wg = (WG * (mean[best][1] - g0)) / size, wb = (WB * (mean[best][2] - b0)) / size;
  f32 *to = j->blend + at * 4;
  to[0] = wr; to[1] = wg; to[2] = wb;
  to[3] = -(wr * r0 + wg * g0 + wb * b0);
}

SOLID void pairs(const Job *j) {
  const f32 *p = j->points;
  for (u32 i = 0, at = 0; i < j->cells; i++, p += 4) {
    const u32 key = seen[i], guess = first[key];
    if (j->weight[i] < CROWD) {
      slot[key] = at << 3;
      pair(j, at++, guess, p[0], p[1], p[2]);
      continue;
    }
    slot[key] = at << 3 | 7;
    const f64 r = (key >> 10 << 3) + 1.5, g = ((key >> 5 & 31) << 3) + 1.5, b = ((key & 31) << 3) + 1.5;
    for (u32 o = 0; o < 8; o++) pair(j, at++, guess, r + (o & 1) * 4, g + (o & 2) * 2, b + (o & 4));
  }
}

// ---- mapping ----

static f64 bayer[64];

static void matrix(void) {
  for (u32 y = 0; y < 8; y++) for (u32 x = 0; x < 8; x++) {
    u32 v = 0;
    for (u32 b = 0; b < 3; b++) {
      const u32 bx = x >> b & 1, by = y >> b & 1;
      v |= ((bx ^ by) << 1 | by) << (2 * (2 - b));
    }
    bayer[y * 8 + x] = (5 + (v * 54.0) / 63) / 64;
  }
}

SOLID void weave(const Job *j) {
  if (bayer[63] == 0) matrix(); // the last entry: a table that was cut short is made again
  const u32 *src = j->src;
  const u16 *cell = j->cell;
  u8 *out = j->out;
  for (u32 f = 0; f < j->total; f++) {
    for (u32 y = 0, h = j->size / j->w; y < h; y++, src += j->w, cell += j->w, out += j->w) {
      const f64 *level = bayer + (y & 7) * 8;
      for (u32 x = 0; x < j->w; x++) {
        const u32 key = cell[x];
        if (key >= CELLS) { out[x] = first[key]; continue; }
        u32 v = src[x];
        if (j->mode == MATTE && v < 0xff000000) v = settle(v, j);
        const u32 s = slot[key], c = (s >> 3) + (((v >> 2 & 1) | (v >> 9 & 2) | (v >> 16 & 4)) & s);
        const f32 *k = j->blend + c * 4;
        const f64 t = (f64)k[0] * (v & 255) + (f64)k[1] * (v >> 8 & 255) + (f64)k[2] * (v >> 16 & 255) + k[3];
        out[x] = j->pair[c * 2 + (t > level[x & 7])];
      }
    }
  }
}

SOLID void pick(const Job *j) {
  const u16 *cell = j->cell;
  u8 *out = j->out;
  for (u32 i = 0, n = j->size * j->total; i < n; i++) out[i] = first[cell[i]];
}

// ---- all of it ----

// room: 26 bytes for every cell there can be, then 18 for every pair.
API(wr_quantize) void wr_quantize(const u32 *src, u16 *cell, u8 *out, u8 *room, Result *q, u32 size, u32 total, u32 w,
                                  u32 colours, u32 mode, u32 matte, u32 dither, u32 most) {
  Job j = { .src = src, .cell = cell, .out = out, .size = size, .total = total, .w = w, .colours = colours, .mode = mode,
    .mr = matte >> 16 & 255, .mg = matte >> 8 & 255, .mb = matte & 255 };
  if (exact(&j, q)) return;
  j.points = (f32 *)room;
  j.weight = j.points + most * 4;
  j.order = (u32 *)(j.weight + most);
  j.blend = (f32 *)(((u32)(j.order + most) + 15) & ~15u);
  if (halfway) {
    fill8(tally, 0, sizeof tally);
    fill8(softTally, 0, sizeof softTally);
    fill8(softCount, 0, sizeof softCount);
  }
  halfway = 1;
  survey(&j);
  average(&j);
  halfway = 0;
  const u32 count = cut(&j, imin(colours, j.clear ? 255 : 256));
  u32 solid = 0;
  while (solid < count && boxes[solid].from < j.cells) solid++;
  for (u32 b = 0; b < count; b++) {
    f64 sum[10] __attribute__((aligned(16)));
    addUp(&j, boxes[b].from, boxes[b].to, sum);
    for (u32 a = 0; a < 4; a++) mean[b][a] = sum[a] / sum[8];
    for (u32 i = boxes[b].from; i < boxes[b].to; i++) {
      const u32 c = j.order[i];
      if (c < j.cells) first[seen[c]] = b; else first[CELLS + softSeen[c - j.cells]] = b;
    }
  }
  if (dither) {
    neighbours(solid);
    place(solid);
    settleCells(&j, solid);
  }
  fill8(q->palette, 0, 768);
  fill8(q->alpha, 255, 256);
  for (u32 b = 0; b < count; b++) {
    for (u32 a = 0; a < 3; a++) q->palette[b * 3 + a] = jsround(mean[b][a]);
    q->alpha[b] = jsround(mean[b][3]);
  }
  q->count = count + j.clear;
  q->transparent = j.clear ? (i32)count : -1;
  if (j.clear) q->alpha[count] = 0;
  first[GONE] = q->transparent;
  if (dither) {
    u32 all = 0;
    for (u32 i = 0; i < j.cells; i++) all += j.weight[i] >= CROWD ? 8 : 1;
    j.pair = (u8 *)(j.blend + all * 4);
    place(solid);
    pairs(&j);
    weave(&j);
  } else pick(&j);
}
