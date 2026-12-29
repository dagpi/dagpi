// Colour reduction shared by the GIF, PNG and APNG writers.
//
// Up to `colours` distinct colours pass through untouched. Above that, pixels
// are counted in 15 bit cells, the cells are cut into boxes, and each cell is
// matched to a palette entry once. No pixel ever searches the palette.

import { bytes, grab, ints, kernel, mark, open, release } from '../kernel/index.js';

const CELLS = 32768;
const NEAR = 10;

// Scratch space. quantize() is synchronous, so one set is enough.
const tally = new Int32Array(CELLS * 2); // count, then the low 3 bits of r, g, b summed, 10 bits each
const spill = new Float64Array(CELLS * 3); // the same sums, emptied into here every 128 pixels
const seen = new Uint16Array(CELLS);
const first = new Uint16Array(CELLS * 2); // cell -> entry; the upper half is for soft cells
const GONE = CELLS * 2 - 1; // cell number of a transparent pixel, no soft colour reaches it
const slot = new Int32Array(CELLS); // dithering: where the cell's pairs start
const split = new Uint8Array(CELLS); // 7 when the cell has one pair per octant, else 0
const near = new Uint8Array(256 * NEAR);
const nearCount = new Uint8Array(256);
const nearDist = new Float64Array(NEAR);
const mean = new Float64Array(256 * 4);
const sorted = new Float64Array(256 * 4); // r, g, b, entry, by rising g
const HASH = 1024;
const hashKey = new Uint32Array(HASH);
const hashIndex = new Int16Array(HASH);
let cellOf = new Uint16Array(65536); // the cell of every pixel; fresh memory costs more than the work
const KEPT = 1 << 21; // pixels, larger clips bring their own
let points = new Float32Array(4096 * 5); // r, g, b, a, weight
let order = new Int32Array(4096);
let blend = new Float32Array(4096 * 4); // how far a colour is from the first entry to the second
let pairFirst = new Uint8Array(4096);
let pairSecond = new Uint8Array(4096);
let softTally = null; // only pictures with soft edges need it
let softSeen = null;
let halfway = false; // set while pixels are being counted: a host may stop a call anywhere

// How much an error in r, g, b and a is noticed.
const WR = 3, WG = 4, WB = 2, WA = 4;
const WEIGHT = [WR, WG, WB, WA];
const worst = new Float64Array(256); // error of each box, while cutting

// 8x8 ordered matrix, scaled to 5..59 of 64: a colour that is almost exact
// stays flat instead of growing single stray dots.
const BAYER = new Float64Array(64);
for (let y = 0; y < 8; y++) {
  for (let x = 0; x < 8; x++) {
    let v = 0;
    for (let b = 0; b < 3; b++) {
      const bx = (x >> b) & 1, by = (y >> b) & 1;
      v |= (((bx ^ by) << 1) | by) << (2 * (2 - b));
    }
    BAYER[y * 8 + x] = (5 + (v * 54) / 63) / 64;
  }
}

export function parseMatte(c) {
  if (c === null || c === undefined) return null;
  if (typeof c === 'number') return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
  if (typeof c === 'string') {
    let h = c.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return parseMatte(parseInt(h, 16));
  }
  return [c[0], c[1], c[2]];
}

// Pixels as 0xAABBGGRR. Every platform the engine runs on is little endian.
export function words(frame) {
  if (frame.byteOffset & 3) frame = frame.slice();
  return new Uint32Array(frame.buffer, frame.byteOffset, frame.length >> 2);
}

const CUT = 0, MATTE = 1, SOFT = 2;

// Decides what a pixel that is not fully opaque becomes. 0 means transparent.
function settle(v, mode, mr, mg, mb) {
  const a = v >>> 24;
  if (mode === SOFT) return a === 0 ? 0 : v;
  if (mode === CUT) return a < 128 ? 0 : (v | 0xff000000) >>> 0;
  if (a < 8) return 0;
  const n = 255 - a;
  const r = ((v & 255) * a + mr * n + 127) / 255 | 0;
  const g = (((v >> 8) & 255) * a + mg * n + 127) / 255 | 0;
  const b = (((v >> 16) & 255) * a + mb * n + 127) / 255 | 0;
  return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
}

/**
 * @param clip    { w, h, frames }
 * @param options colours: most opaque entries wanted (2..256)
 *                matte:   colour that half transparent pixels are mixed into
 *                dither:  default is on for one frame, off for more
 *                soft:    keep partial alpha; the result then carries `alpha`
 * @returns { palette, count, frames, transparent, alpha }
 */
export function quantize(clip, { colours = 256, matte = null, dither, soft = false } = {}) {
  colours = Math.max(2, Math.min(256, colours | 0));
  const m = parseMatte(matte);
  const mode = soft ? SOFT : m ? MATTE : CUT;
  const [mr, mg, mb] = m || [0, 0, 0];
  const size = clip.w * clip.h;
  const q = kernelQuantize(clip, { colours, matte: m, dither, soft });
  if (q) {
    q.frames = clip.frames.map((_, f) => bytes().slice(q.at + f * size, q.at + (f + 1) * size));
    release(q.from);
    return q;
  }
  const source = clip.frames.map(words);
  const frames = source.map(() => new Uint8Array(size));
  return exact(source, frames, colours, mode, mr, mg, mb)
    || reduce(source, frames, clip.w, colours, mode, mr, mg, mb, dither ?? frames.length === 1);
}

/**
 * quantize() in the kernel's memory, where `at` is the address of the frames, one after the other.
 * The caller gives the memory back with release(from). `more`: bytes it will grab in between. `least`:
 * bytes it wants to have at `spare`, a block that is free again once this returns. Null: use JavaScript.
 */
export function kernelQuantize(clip, { colours = 256, matte = null, dither, soft = false } = {}, more = 0, least = 0) {
  const x = kernel(), { w, h, frames } = clip, size = w * h, m = parseMatte(matte), total = frames.length, all = size * total;
  if (!x?.wr_quantize || !all) return null;
  for (const f of frames) if (f.length !== size * 4) return null;
  if (m?.some(c => c !== (c & 255))) return null;
  dither ??= total === 1;
  const cells = Math.min(all, CELLS), points = Math.min(all, CELLS * 2);
  const room = points * 24 + (dither ? 18 * (cells + 7 * Math.min(CELLS, all / CROWD | 0)) : 0) + 16;
  const work = Math.max(all * 6 + 16, least);
  if (!open(work + all + room + 1040 + more)) return null;
  const from = mark(), spare = grab(work), at = grab(all), told = grab(1032), scratch = mark(), u8 = bytes();
  for (let f = 0; f < total; f++) u8.set(frames[f], spare + f * size * 4);
  x.wr_quantize(spare, spare + all * 4, at, grab(room), told, size, total, w, Math.max(2, Math.min(256, colours | 0)),
    soft ? 2 : m ? 1 : 0, m ? m[0] << 16 | m[1] << 8 | m[2] : 0, dither ? 1 : 0, points);
  release(scratch);
  return {
    palette: u8.slice(told + 8, told + 776), alpha: u8.slice(told + 776, told + 1032),
    count: ints()[told >> 2], transparent: ints()[told + 4 >> 2] | 0, frames: null, at, spare, from,
  };
}

function exact(source, frames, colours, mode, mr, mg, mb) {
  const palette = new Uint8Array(768);
  const alpha = new Uint8Array(256).fill(255);
  let count = 0, opaque = 0, transparent = -1;
  hashIndex.fill(-1);
  for (let f = 0; f < source.length; f++) {
    const src = source[f], out = frames[f], n = out.length;
    let last = -1, index = 0;
    for (let i = 0; i < n; i++) {
      const raw = src[i];
      if (raw !== last) {
        last = raw;
        const v = raw >= 0xff000000 ? raw : settle(raw, mode, mr, mg, mb);
        let h = Math.imul(v, 0x9e3779b1) >>> 22;
        while (hashIndex[h] >= 0 && hashKey[h] !== v) h = (h + 1) & (HASH - 1);
        if (hashIndex[h] < 0) {
          if (count === 256 || (v !== 0 && opaque === colours)) return null;
          hashKey[h] = v;
          hashIndex[h] = count;
          palette[count * 3] = v & 255;
          palette[count * 3 + 1] = (v >> 8) & 255;
          palette[count * 3 + 2] = (v >> 16) & 255;
          alpha[count] = v >>> 24;
          if (v === 0) transparent = count;
          else opaque++;
          count++;
        }
        index = hashIndex[h];
      }
      out[i] = index;
    }
  }
  return { palette, count, frames, transparent, alpha };
}

function pick(cell, out) {
  for (let i = 0; i < out.length; i++) out[i] = first[cell[i]];
}

function weave(src, cell, out, w, mode, mr, mg, mb) {
  for (let i = 0, x = 0, row = 0; i < out.length; i++) {
    const key = cell[i];
    if (key >= CELLS) out[i] = first[key];
    else {
      let v = src[i];
      if (mode === MATTE && v < 0xff000000) v = settle(v, mode, mr, mg, mb);
      const c = slot[key] + (((v >> 2) & 1 | (v >> 9) & 2 | (v >> 16) & 4) & split[key]), k = c << 2;
      const t = blend[k] * (v & 255) + blend[k + 1] * ((v >> 8) & 255) + blend[k + 2] * ((v >> 16) & 255) + blend[k + 3];
      out[i] = t > BAYER[row | (x & 7)] ? pairSecond[c] : pairFirst[c];
    }
    if (++x === w) { x = 0; row = (row + 8) & 63; }
  }
}

function softKey(v) {
  return ((v & 0xe0) << 7) | ((v >> 4) & 0xe00) | ((v >> 15) & 0x1c0) | (v >>> 26);
}

// Adds one frame to the count and notes the cell of every pixel, so the map step only looks up.
// `found` holds how many solid and soft cells are known, and whether anything is transparent.
function survey(src, cell, found, mode, mr, mg, mb) {
  let cells = found[0], softCells = found[1];
  for (let i = 0; i < src.length; i++) {
    let v = src[i];
    if (v < 0xff000000) {
      if (v !== 0) v = settle(v, mode, mr, mg, mb);
      if (v < 0x05000000) { cell[i] = GONE; found[2] = 1; continue; }
      if (v < 0xfb000000) {
        const key = softKey(v), k = key * 5;
        cell[i] = CELLS + key;
        if (softTally[k] === 0) softSeen[softCells++] = key;
        softTally[k]++;
        softTally[k + 1] += v & 255;
        softTally[k + 2] += (v >> 8) & 255;
        softTally[k + 3] += (v >> 16) & 255;
        softTally[k + 4] += v >>> 24;
        continue;
      }
    }
    const key = ((v & 0xf8) << 7) | ((v >> 6) & 0x3e0) | ((v >> 19) & 31), k = key << 1;
    cell[i] = key;
    const n = tally[k], low = tally[k + 1] + (v & 7 | (v & 0x700) << 2 | (v & 0x70000) << 4);
    tally[k] = n + 1;
    if (n === 0) seen[cells++] = key;
    if ((n & 127) === 127) {
      spill[key * 3] += low & 1023;
      spill[key * 3 + 1] += (low >> 10) & 1023;
      spill[key * 3 + 2] += low >> 20;
      tally[k + 1] = 0;
    } else tally[k + 1] = low;
  }
  found[0] = cells;
  found[1] = softCells;
}

function reduce(source, frames, w, colours, mode, mr, mg, mb, dither) {
  // 1. Count.
  if (mode === SOFT) {
    softTally ??= new Float64Array(CELLS * 5);
    softSeen ??= new Uint16Array(CELLS);
  }
  if (halfway) {
    tally.fill(0);
    spill.fill(0);
    softTally?.fill(0);
  }
  halfway = true;
  const found = [0, 0, 0];
  const size = source[0].length, all = size * source.length;
  let space = cellOf;
  if (cellOf.length < all) {
    space = new Uint16Array(all);
    if (all <= KEPT) cellOf = space;
  }
  const cellsOf = source.map((_, f) => space.subarray(f * size, (f + 1) * size));
  for (let f = 0; f < source.length; f++) survey(source[f], cellsOf[f], found, mode, mr, mg, mb);
  const [cells, softCells] = found, hasTransparent = found[2] === 1;

  // 2. One weighted point per cell, at the true average of its pixels.
  const total = cells + softCells;
  if (order.length < total) {
    points = new Float32Array(total * 5);
    order = new Int32Array(total);
  }

  for (let i = 0, p = 0; i < cells; i++, p += 5) {
    const key = seen[i], k = key << 1, q = key * 3, c = tally[k], low = tally[k + 1];
    points[p] = ((key >> 10) << 3) + (spill[q] + (low & 1023)) / c;
    points[p + 1] = (((key >> 5) & 31) << 3) + (spill[q + 1] + ((low >> 10) & 1023)) / c;
    points[p + 2] = ((key & 31) << 3) + (spill[q + 2] + (low >> 20)) / c;
    points[p + 3] = 255;
    points[p + 4] = c;
    order[i] = i;
    tally[k] = tally[k + 1] = 0;
    if (c > 127) spill[q] = spill[q + 1] = spill[q + 2] = 0;
  }
  for (let i = 0, p = cells * 5; i < softCells; i++, p += 5) {
    const k = softSeen[i] * 5, c = softTally[k];
    for (let j = 0; j < 4; j++) points[p + j] = softTally[k + 1 + j] / c;
    points[p + 4] = c;
    order[cells + i] = cells + i;
    softTally.fill(0, k, k + 5);
  }
  halfway = false;

  // 3. Boxes, then the palette. Solid and soft cells never share a box.
  const room = Math.min(colours, hasTransparent ? 255 : 256);
  const { boxes, solid } = cut(cells, total, room);
  for (let b = 0; b < boxes.length; b++) {
    const { from, to } = boxes[b];
    average(b, from, to);
    for (let i = from; i < to; i++) {
      const c = order[i];
      if (c < cells) first[seen[c]] = b;
      else first[CELLS + softSeen[c - cells]] = b;
    }
  }
  if (dither) {
    neighbours(solid);
    settleCells(cells, solid);
  }

  const palette = new Uint8Array(768);
  const alpha = new Uint8Array(256).fill(255);
  for (let b = 0; b < boxes.length; b++) {
    for (let j = 0; j < 3; j++) palette[b * 3 + j] = Math.round(mean[b * 4 + j]);
    alpha[b] = Math.round(mean[b * 4 + 3]);
  }
  let count = boxes.length, transparent = -1;
  if (hasTransparent) {
    transparent = count++;
    alpha[transparent] = 0;
  }
  if (dither) pairs(cells);

  // 4. Map.
  first[GONE] = transparent;
  for (let f = 0; f < source.length; f++) {
    if (dither) weave(source[f], cellsOf[f], frames[f], w, mode, mr, mg, mb);
    else pick(cellsOf[f], frames[f]);
  }
  return { palette, count, frames, transparent, alpha };
}

// The weighted sums of one box: n, then r g b a, then their squares.
const SUMS = 9;
const sums = new Float64Array(SUMS * 256);

function addUp(from, to, at) {
  let n = 0, r = 0, g = 0, b = 0, a = 0, rr = 0, gg = 0, bb = 0, aa = 0;
  for (let i = from; i < to; i++) {
    const p = order[i] * 5, k = points[p + 4];
    const x = points[p] * k, y = points[p + 1] * k, z = points[p + 2] * k, t = points[p + 3] * k;
    n += k;
    r += x; rr += x * points[p];
    g += y; gg += y * points[p + 1];
    b += z; bb += z * points[p + 2];
    a += t; aa += t * points[p + 3];
  }
  sums[at] = n;
  sums[at + 1] = r; sums[at + 2] = g; sums[at + 3] = b; sums[at + 4] = a;
  sums[at + 5] = rr; sums[at + 6] = gg; sums[at + 7] = bb; sums[at + 8] = aa;
}

// Spread of a box: the widest axis, its mean, and how much error the box
// adds. That error decides which box is cut next.
function measure(slot, from, to) {
  const s = slot * SUMS, n = sums[s];
  let axis = 0, most = -1;
  for (let j = 0; j < 4; j++) {
    const error = WEIGHT[j] * (sums[s + 5 + j] - (sums[s + 1 + j] * sums[s + 1 + j]) / n);
    if (error > most) { most = error; axis = j; }
  }
  worst[slot] = to - from > 1 ? most : 0;
  return { from, to, axis, at: sums[s + 1 + axis] / n };
}

function cut(cells, total, room) {
  const boxes = [];
  const add = (from, to) => {
    addUp(from, to, boxes.length * SUMS);
    boxes.push(measure(boxes.length, from, to));
  };
  if (cells) add(0, cells);
  if (total > cells) add(cells, total);
  while (boxes.length < room) {
    let best = -1, most = 1e-3;
    const count = boxes.length;
    for (let i = 0; i < count; i++) if (worst[i] > most) { most = worst[i]; best = i; }
    if (best < 0) break;
    const { from, to, axis, at } = boxes[best];
    let i = from, j = to - 1;
    while (i <= j) {
      const c = order[i];
      if (points[c * 5 + axis] <= at) i++;
      else { order[i] = order[j]; order[j--] = c; }
    }
    if (i === from || i === to) { worst[best] = 0; continue; }
    // Only the smaller part is added up; the rest of the old sums is the other one.
    const old = best * SUMS, fresh = count * SUMS, low = i - from < to - i;
    if (low) addUp(from, i, fresh); else addUp(i, to, fresh);
    for (let k = 0; k < SUMS; k++) sums[old + k] -= sums[fresh + k];
    boxes[best] = low ? measure(best, i, to) : measure(best, from, i);
    boxes.push(low ? measure(count, from, i) : measure(count, i, to));
  }
  boxes.sort((p, q) => p.from - q.from);
  let solid = 0;
  while (solid < boxes.length && boxes[solid].from < cells) solid++;
  return { boxes, solid };
}

function average(b, from, to) {
  let n = 0, r = 0, g = 0, bl = 0, a = 0;
  for (let i = from; i < to; i++) {
    const p = order[i] * 5, k = points[p + 4];
    n += k;
    r += k * points[p]; g += k * points[p + 1]; bl += k * points[p + 2]; a += k * points[p + 3];
  }
  mean[b * 4] = r / n; mean[b * 4 + 1] = g / n; mean[b * 4 + 2] = bl / n; mean[b * 4 + 3] = a / n;
}

// For every solid entry, the few entries closest to it. Entries are walked
// outwards in order of green, which ends the search early.
function neighbours(count) {
  const by = Array.from({ length: count }, (_, i) => i).sort((p, q) => mean[p * 4 + 1] - mean[q * 4 + 1]);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 3; j++) sorted[i * 4 + j] = mean[by[i] * 4 + j];
    sorted[i * 4 + 3] = by[i];
  }
  for (let i = 0; i < count; i++) {
    const r = sorted[i * 4], g = sorted[i * 4 + 1], b = sorted[i * 4 + 2], base = sorted[i * 4 + 3] * NEAR;
    let n = 0, down = i - 1, up = i + 1, far = Infinity;
    while (down >= 0 || up < count) {
      const a = down >= 0 ? g - sorted[down * 4 + 1] : Infinity;
      const z = up < count ? sorted[up * 4 + 1] - g : Infinity;
      const dg = a < z ? a : z;
      if (WG * dg * dg >= far) break;
      const j = (a < z ? down-- : up++) << 2;
      const dr = sorted[j] - r, db = sorted[j + 2] - b;
      const d = WR * dr * dr + WG * dg * dg + WB * db * db;
      if (d >= far) continue;
      let k = n < NEAR ? n++ : n - 1;
      while (k > 0 && nearDist[k - 1] > d) {
        nearDist[k] = nearDist[k - 1];
        near[base + k] = near[base + k - 1];
        k--;
      }
      nearDist[k] = d;
      near[base + k] = sorted[j + 3];
      if (n === NEAR) far = nearDist[NEAR - 1];
    }
    nearCount[sorted[i * 4 + 3]] = n;
  }
}

// Moves each cell to its closest entry, then each entry to the middle of its cells.
function settleCells(cells, solid) {
  const sum = new Float64Array(solid * 4);
  for (let i = 0, p = 0; i < cells; i++, p += 5) {
    const r = points[p], g = points[p + 1], b = points[p + 2], k = points[p + 4];
    const c = closest(first[seen[i]], r, g, b);
    first[seen[i]] = c;
    sum[c * 4] += k * r; sum[c * 4 + 1] += k * g; sum[c * 4 + 2] += k * b; sum[c * 4 + 3] += k;
  }
  for (let c = 0; c < solid; c++) {
    const n = sum[c * 4 + 3];
    if (n) for (let j = 0; j < 3; j++) mean[c * 4 + j] = sum[c * 4 + j] / n;
  }
}

function closest(c, r, g, b) {
  let best = c, least = distance(c, r, g, b);
  for (let k = c * NEAR, end = k + nearCount[c]; k < end; k++) {
    const d = distance(near[k], r, g, b);
    if (d < least) { least = d; best = near[k]; }
  }
  return best;
}

function distance(c, r, g, b) {
  const dr = mean[c * 4] - r, dg = mean[c * 4 + 1] - g, db = mean[c * 4 + 2] - b;
  return WR * dr * dr + WG * dg * dg + WB * db * db;
}

// Gives every cell the two entries its pixels are dithered between. A crowded
// cell is a smooth area, where one pair for all 8 levels would show as a band,
// so each of its octants gets a pair of its own.
const CROWD = 48;

function pairs(cells) {
  let count = 0;
  for (let i = 0; i < cells; i++) {
    const key = seen[i], many = points[i * 5 + 4] >= CROWD;
    slot[key] = count;
    split[key] = many ? 7 : 0;
    count += many ? 8 : 1;
  }
  if (pairFirst.length < count) {
    blend = new Float32Array(count * 4);
    pairFirst = new Uint8Array(count);
    pairSecond = new Uint8Array(count);
  }
  for (let i = 0, p = 0; i < cells; i++, p += 5) {
    const key = seen[i], at = slot[key];
    if (!split[key]) {
      pair(at, first[key], points[p], points[p + 1], points[p + 2]);
      continue;
    }
    const r = ((key >> 10) << 3) + 1.5, g = (((key >> 5) & 31) << 3) + 1.5, b = ((key & 31) << 3) + 1.5;
    for (let o = 0; o < 8; o++) pair(at + o, first[key], r + (o & 1) * 4, g + (o & 2) * 2, b + (o & 4));
  }
}

// The entry nearest to the colour, and the one that, mixed with it, comes
// nearest. A far entry costs extra because its dots show.
function pair(at, guess, r, g, b) {
  const c = closest(guess, r, g, b);
  const r0 = mean[c * 4], g0 = mean[c * 4 + 1], b0 = mean[c * 4 + 2];
  const er = WR * (r - r0), eg = WG * (g - g0), eb = WB * (b - b0);
  let best = c, least = 0, size = 1;
  for (let k = c * NEAR, end = k + nearCount[c]; k < end; k++) {
    const q = near[k] << 2;
    const dr = mean[q] - r0, dg = mean[q + 1] - g0, db = mean[q + 2] - b0;
    const along = er * dr + eg * dg + eb * db;
    if (along <= 0) continue;
    const length = WR * dr * dr + WG * dg * dg + WB * db * db;
    const t = Math.min(1, along / length);
    // Change in squared error against using the first entry alone.
    const d = t * (t * length - 2 * along + 0.1 * (1 - t) * length);
    if (d < least) { least = d; best = near[k]; size = length; }
  }
  pairFirst[at] = c;
  pairSecond[at] = best;
  // Written out as a sum, so the pixel loop needs three multiplications.
  const k = at << 2;
  const wr = (WR * (mean[best * 4] - r0)) / size;
  const wg = (WG * (mean[best * 4 + 1] - g0)) / size;
  const wb = (WB * (mean[best * 4 + 2] - b0)) / size;
  blend[k] = wr;
  blend[k + 1] = wg;
  blend[k + 2] = wb;
  blend[k + 3] = -(wr * r0 + wg * g0 + wb * b0);
}
