import { EngineError } from './error.js';
import { Shrink, damaged, fitSize, lift, shrinkRoom } from './read-shared.js';
import { bytes, give, grab, ints, kernel, mark, open, release } from '../kernel/index.js';

const ZIGZAG = new Uint8Array(64);
for (let d = 0, i = 0; d < 15; d++) {
  for (let k = 0; k <= d; k++) {
    const y = d & 1 ? k : d - k, x = d - y;
    if (x < 8 && y < 8) ZIGZAG[i++] = y * 8 + x;
  }
}

// Huffman lookup entry: value << 16 | extra bits still to read << 9 | zero run << 5 | bits used.
// When code and extra bits fit in LOOK bits together, one lookup gives the finished coefficient.
const LOOK = 10;

// Bit reader state lives in a typed array so the hot functions can keep it in locals.
const POS = 0, HOLD = 1, HAVE = 2, FAKE = 3, SPENT = 4, EOB = 5;
const S = new Int32Array(6);
const B = new Float64Array(64), W = new Float64Array(64);

const unsupported = what => new EngineError(415, `This JPEG is ${what}, which is not supported. Save it as a normal JPEG or PNG and retry.`, { type: 'value_error.image' });

function orientation(u8, p, end) {
  if (end - p < 14 || u8[p] !== 69 || u8[p + 1] !== 120 || u8[p + 2] !== 105 || u8[p + 3] !== 102) return 1;
  const base = p + 6, little = u8[base] === 73;
  const n16 = q => q + 2 > end ? 0 : little ? u8[q] | u8[q + 1] << 8 : u8[q] << 8 | u8[q + 1];
  const n32 = q => little ? n16(q) + n16(q + 2) * 65536 : n16(q) * 65536 + n16(q + 2);
  const dir = base + n32(base + 4);
  for (let i = 0, n = n16(dir); i < n; i++) {
    const q = dir + 2 + i * 12;
    if (q + 12 > end) break;
    if (n16(q) === 0x112) {
      const v = n16(q + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

function huffman(u8, p, end) {
  let total = 0;
  for (let i = 0; i < 16; i++) total += u8[p + i];
  if (total > 256 || p + 16 + total > end) throw damaged('JPEG');
  const syms = new Uint8Array(256), fast = new Int32Array(1 << LOOK);
  const top = new Int32Array(18), shift = new Int32Array(18);
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) {
    const n = u8[p + len - 1];
    shift[len] = k - code;
    for (let i = 0; i < n; i++, code++, k++) {
      const sym = syms[k] = u8[p + 16 + k];
      if (len > LOOK) continue;
      const run = sym >> 4, bits = sym & 15, room = LOOK - len, from = code << room;
      if (bits > 0 && bits <= room) {
        const rest = room - bits, half = 1 << bits - 1;
        for (let v = 0, at = from; v < 1 << bits; v++) {
          const e = (v < half ? v - (1 << bits) + 1 : v) << 16 | run << 5 | len + bits;
          for (let j = 0; j < 1 << rest; j++) fast[at++] = e;
        }
      } else fast.fill(bits << 9 | run << 5 | len, from, from + (1 << room));
    }
    if (code > 1 << len) throw damaged('JPEG');
    top[len] = code << 16 - len;
    code <<= 1;
  }
  top[17] = 0x7fffffff;
  return { fast, syms, top, shift, size: 17 + total };
}

// The segments that describe the picture rather than its data.
function segment(u8, j, tag, at, end) {
  if (tag === 0xe1) { if (j.turn === 1) j.turn = orientation(u8, at, end); }
  else if (tag === 0xee) {
    if (end - at >= 12 && u8[at] === 65 && u8[at + 1] === 100 && u8[at + 2] === 111 && u8[at + 3] === 98) j.adobe = u8[at + 11];
  } else if (tag === 0xe0) j.jfif = true;
  else if (tag >= 0xc0 && tag <= 0xcf && tag !== 0xc4 && tag !== 0xc8 && tag !== 0xcc) {
    if (j.comps) throw damaged('JPEG');
    if (tag > 0xc2) throw unsupported(tag > 0xc8 ? 'arithmetic coded' : 'lossless');
    if (end - at < 6) throw damaged('JPEG');
    if (u8[at] !== 8) throw unsupported('12 bits per colour');
    j.progressive = tag === 0xc2;
    j.h = u8[at + 1] << 8 | u8[at + 2];
    j.w = u8[at + 3] << 8 | u8[at + 4];
    const n = u8[at + 5];
    if (!j.w || !j.h || (n !== 1 && n !== 3 && n !== 4) || end - at < 6 + n * 3) throw damaged('JPEG');
    j.comps = [];
    for (let i = 0, p = at + 6; i < n; i++, p += 3) {
      const h = u8[p + 1] >> 4, v = u8[p + 1] & 15, tq = u8[p + 2];
      if (h < 1 || h > 4 || v < 1 || v > 4 || tq > 3) throw damaged('JPEG');
      j.comps.push({ id: u8[p], h: n === 1 ? 1 : h, v: n === 1 ? 1 : v, tq, sh: 1, sv: 1, side: 8, pred: 0, scale: null, dc: null, ac: null, coef: null, plane: null, line: null, sums: null });
    }
  }
}

function* segments(u8) {
  let p = 2;
  while (p + 4 <= u8.length) {
    if (u8[p] !== 0xff) { p++; continue; }
    const tag = u8[p + 1];
    if (tag === 0xff) { p++; continue; }
    if (tag === 0 || tag === 1 || (tag >= 0xd0 && tag <= 0xd8)) { p += 2; continue; }
    if (tag === 0xd9) return;
    const at = p + 4, end = p + 2 + (u8[p + 2] << 8 | u8[p + 3]);
    if (end < at || end > u8.length) return;
    p = (yield { tag, at, end }) || end;
  }
}

const header = () => ({ w: 0, h: 0, turn: 1, adobe: -1, jfif: false, progressive: false, comps: null, x: null, file: 0, side: 8 });

export function jpegSize(u8) {
  const j = header();
  for (const { tag, at, end } of segments(u8)) {
    if (tag === 0xda) break;
    segment(u8, j, tag, at, end);
  }
  if (!j.comps) throw damaged('JPEG');
  return j.turn > 4 ? { w: j.h, h: j.w } : { w: j.w, h: j.h };
}

// Scale and sizes of every plane.
function layout(j, length, max) {
  const long = Math.max(j.w, j.h);
  let side = 1;
  while (side < 8 && long * side / 8 < max) side *= 2;
  j.side = side;
  j.hmax = Math.max(...j.comps.map(c => c.h));
  j.vmax = Math.max(...j.comps.map(c => c.v));
  j.mx = Math.ceil(j.w / (8 * j.hmax));
  j.my = Math.ceil(j.h / (8 * j.vmax));
  let blocks = 0;
  for (const c of j.comps) {
    c.bw = Math.ceil(Math.ceil(j.w * c.h / j.hmax) / 8);
    c.bh = Math.ceil(Math.ceil(j.h * c.v / j.vmax) / 8);
    c.cols = j.mx * c.h;
    c.rows = j.my * c.v;
    blocks += c.bw * c.bh;
    // Small chroma planes skip part of the reduction instead of being stretched back afterwards.
    c.sh = c.h; c.sv = c.v; c.side = side;
    while (c.side < 8 && j.hmax % (c.sh * 2) === 0 && j.vmax % (c.sv * 2) === 0) { c.side *= 2; c.sh *= 2; c.sv *= 2; }
  }
  // Every block costs at least one bit. Checked before any memory is taken.
  if (blocks > length * 8) throw damaged('JPEG');
}

/* ---------- the compiled way ---------- */

// Room for the whole file, asked for once: the size is known before the first table is read.
function compiled(u8, max) {
  const x = kernel(), j = header();
  if (!x?.rd_scan) return null;
  for (const { tag, at, end } of segments(u8)) {
    if (tag === 0xda) break;
    segment(u8, j, tag, at, end);
    if (j.comps) break;
  }
  if (!j.comps) return null;
  layout(j, u8.length, max);
  const w = Math.ceil(j.w * j.side / 8), h = Math.ceil(j.h * j.side / 8), size = fitSize(j.w, j.h, max);
  let need = u8.length + w * 6 + Math.min(w * h, size.w * size.h) * 8 + shrinkRoom(size.w) + 2048;
  for (const c of j.comps) need += c.cols * c.rows * (c.side * c.side + (j.progressive ? 128 : 0)) + w + 1024;
  return open(need) ? x : null;
}

function blank(size) {
  const at = grab(size + 32); // the row functions work on more pixels than there are
  bytes().fill(0, at, at + size);
  return at;
}

const KINDS = [null, dcFirst, dcRefine, acFirst, acRefine]; // numbered alike in kernel/read-jpeg.c

// The fields of Comp in kernel/read-jpeg.c.
function describe(c, at) {
  ints().set([c.h, c.v, c.cols, c.rows, c.side, c.sh, c.sv, c.cols * c.side, c.dcSlot, c.acSlot, c.scaleAt, c.coef ?? 0, c.plane ?? 0, c.line ?? 0, 0, 0], at >> 2);
}

function compiledScan(u8, j, { comps, work, from, to, low, at }, interval) {
  const single = comps.length === 1, places = [0, 0, 0, 0], top = mark();
  comps.forEach((c, i) => describe(c, places[i] = grab(64)));
  const end = j.x.rd_scan(j.file, u8.length, at, comps.length, ...places, single ? comps[0].bw : j.mx, single ? comps[0].bh : j.my,
    interval, KINDS.indexOf(work), from, to, low);
  release(top);
  if (end < 0) throw damaged('JPEG');
  return end;
}

/* ---------- entropy decoding ---------- */

function refill(u8, need) {
  let p = S[POS], hold = S[HOLD], have = S[HAVE];
  if (have >= need) return;
  while (have <= 24) {
    let b = p < u8.length ? u8[p] : -1;
    if (b === 255) { if (u8[p + 1] === 0) p += 2; else b = -1; } else if (b >= 0) p++;
    if (b < 0) { b = 0; S[FAKE] += 8; }
    hold = hold << 8 | b;
    have += 8;
  }
  S[POS] = p; S[HOLD] = hold; S[HAVE] = have;
}

function take(u8, n) {
  if (n === 0) return 0;
  refill(u8, n);
  const have = S[HAVE] -= n;
  return S[HOLD] >>> have & (1 << n) - 1;
}

// Codes longer than LOOK bits. `code` holds the next 16 bits.
function longCode(t, code) {
  let len = LOOK + 1;
  while (code >= t.top[len]) len++;
  if (len > 16) throw damaged('JPEG');
  const sym = t.syms[(code >> 16 - len) + t.shift[len] & 255];
  return (sym & 15) << 9 | sym >> 4 << 5 | len;
}

function lookup(u8, t) {
  refill(u8, 16);
  const hold = S[HOLD], have = S[HAVE];
  const e = t.fast[hold >>> have - LOOK & (1 << LOOK) - 1] || longCode(t, hold >>> have - 16 & 0xffff);
  S[HAVE] = have - (e & 31);
  return e;
}

function extra(u8, e) {
  const n = e >> 9 & 15;
  if ((e >> 16) !== 0 || n === 0) return e >> 16;
  const v = take(u8, n);
  return v < 1 << n - 1 ? v - (1 << n) + 1 : v;
}

// Fills B with scaled coefficients and returns the position of the last one that is not zero.
// Coefficients past `keep` cannot matter at the wanted scale, so they are read but not stored.
function block(u8, c, keep) {
  const limit = u8.length, scale = c.scale;
  let fast = c.dc.fast, table = c.dc, p = S[POS], hold = S[HOLD], have = S[HAVE], last = 0;
  for (let k = 0; k < 64; k++) {
    if (have < 16) {
      while (have <= 24) {
        let b = p < limit ? u8[p] : -1;
        if (b === 255) { if (u8[p + 1] === 0) p += 2; else b = -1; } else if (b >= 0) p++;
        if (b < 0) { b = 0; S[FAKE] += 8; }
        hold = hold << 8 | b;
        have += 8;
      }
    }
    let e = fast[hold >>> have - LOOK & (1 << LOOK) - 1];
    if (e === 0) e = longCode(table, hold >>> have - 16 & 0xffff);
    have -= e & 31;
    let v = e >> 16;
    if (v === 0) {
      const n = e >> 9 & 15;
      if (n > 0) {
        while (have < n) {
          let b = p < limit ? u8[p] : -1;
          if (b === 255) { if (u8[p + 1] === 0) p += 2; else b = -1; } else if (b >= 0) p++;
          if (b < 0) { b = 0; S[FAKE] += 8; }
          hold = hold << 8 | b;
          have += 8;
        }
        have -= n;
        v = hold >>> have & (1 << n) - 1;
        if (v < 1 << n - 1) v += 1 - (1 << n);
      } else if (k > 0) {
        if ((e >> 5 & 15) !== 15) break;
        k += 15;
        continue;
      }
    }
    if (k === 0) {
      c.pred = c.pred + v | 0;
      B[0] = c.pred * scale[0];
      fast = c.ac.fast;
      table = c.ac;
      continue;
    }
    k += e >> 5 & 15;
    if (k <= keep) {
      B[ZIGZAG[k]] = v * scale[k];
      last = k;
    }
  }
  S[POS] = p; S[HOLD] = hold; S[HAVE] = have;
  return last;
}

/* ---------- progressive passes ---------- */

function dcFirst(u8, c, at, scan) {
  c.pred = c.pred + extra(u8, lookup(u8, c.dc)) | 0;
  c.coef[at] = c.pred << scan.low;
}

function dcRefine(u8, c, at, scan) {
  if (take(u8, 1)) c.coef[at] |= 1 << scan.low;
}

function acFirst(u8, c, at, scan) {
  if (S[EOB] > 0) { S[EOB]--; return; }
  const { coef, ac } = c;
  for (let k = scan.from; k <= scan.to; k++) {
    const e = lookup(u8, ac), run = e >> 5 & 15, v = extra(u8, e);
    if (v === 0) {
      if (run < 15) { S[EOB] = (1 << run) + take(u8, run) - 1; return; }
      k += 15;
    } else {
      k += run;
      if (k < 64) coef[at + k] = v << scan.low;
    }
  }
}

function acRefine(u8, c, at, scan) {
  const { coef, ac } = c, { to } = scan, one = 1 << scan.low;
  let k = scan.from;
  if (S[EOB] === 0) {
    for (; k <= to; k++) {
      const e = lookup(u8, ac), v = extra(u8, e);
      let run = e >> 5 & 15;
      if (v === 0 && run < 15) { S[EOB] = (1 << run) + take(u8, run); break; }
      for (; k <= to; k++) {
        const old = coef[at + k];
        if (old === 0) { if (--run < 0) break; }
        else if (take(u8, 1) && (old & one) === 0) coef[at + k] = old > 0 ? old + one : old - one;
      }
      if (v !== 0 && k <= to) coef[at + k] = v > 0 ? one : -one;
    }
  }
  if (S[EOB] > 0) {
    for (; k <= to; k++) {
      const old = coef[at + k];
      if (old !== 0 && take(u8, 1) && (old & one) === 0) coef[at + k] = old > 0 ? old + one : old - one;
    }
    S[EOB]--;
  }
}

/* ---------- inverse transforms, B to plane ---------- */

const R2 = Math.SQRT2, A = 2 * Math.cos(Math.PI / 8), M = 2 * (Math.cos(Math.PI / 8) - Math.cos(3 * Math.PI / 8)), P = 2 * (Math.cos(Math.PI / 8) + Math.cos(3 * Math.PI / 8));

// Arai, Agui and Nakajima: five multiplications per line, the rest is folded into the scale table.
function idct8(out, at, stride) {
  B[0] += 128;
  for (let i = 0; i < 8; i++) {
    const b1 = B[i + 8], b2 = B[i + 16], b3 = B[i + 24], b4 = B[i + 32], b5 = B[i + 40], b6 = B[i + 48], b7 = B[i + 56];
    if (b1 === 0 && b2 === 0 && b3 === 0 && b4 === 0 && b5 === 0 && b6 === 0 && b7 === 0) {
      const v = B[i];
      W[i] = v; W[i + 8] = v; W[i + 16] = v; W[i + 24] = v; W[i + 32] = v; W[i + 40] = v; W[i + 48] = v; W[i + 56] = v;
      continue;
    }
    const s0 = B[i] + b4, s1 = B[i] - b4, s3 = b2 + b6, s2 = (b2 - b6) * R2 - s3;
    const e0 = s0 + s3, e3 = s0 - s3, e1 = s1 + s2, e2 = s1 - s2;
    const z13 = b5 + b3, z10 = b5 - b3, z11 = b1 + b7, z12 = b1 - b7;
    const o7 = z11 + z13, z5 = (z10 + z12) * A;
    const o6 = z5 - z10 * P - o7, o5 = (z11 - z13) * R2 - o6, o4 = z5 - z12 * M - o5;
    W[i] = e0 + o7; W[i + 56] = e0 - o7;
    W[i + 8] = e1 + o6; W[i + 48] = e1 - o6;
    W[i + 16] = e2 + o5; W[i + 40] = e2 - o5;
    W[i + 24] = e3 + o4; W[i + 32] = e3 - o4;
  }
  for (let i = 0; i < 64; i += 8, at += stride) {
    const b0 = W[i], b1 = W[i + 1], b2 = W[i + 2], b3 = W[i + 3], b4 = W[i + 4], b5 = W[i + 5], b6 = W[i + 6], b7 = W[i + 7];
    const s0 = b0 + b4, s1 = b0 - b4, s3 = b2 + b6, s2 = (b2 - b6) * R2 - s3;
    const e0 = s0 + s3, e3 = s0 - s3, e1 = s1 + s2, e2 = s1 - s2;
    const z13 = b5 + b3, z10 = b5 - b3, z11 = b1 + b7, z12 = b1 - b7;
    const o7 = z11 + z13, z5 = (z10 + z12) * A;
    const o6 = z5 - z10 * P - o7, o5 = (z11 - z13) * R2 - o6, o4 = z5 - z12 * M - o5;
    out[at] = e0 + o7; out[at + 7] = e0 - o7;
    out[at + 1] = e1 + o6; out[at + 6] = e1 - o6;
    out[at + 2] = e2 + o5; out[at + 5] = e2 - o5;
    out[at + 3] = e3 + o4; out[at + 4] = e3 - o4;
  }
}

const T = Math.tan(Math.PI / 8);

// Four points from the 4x4 lowest frequencies.
function idct4(out, at, stride) {
  B[0] += 128;
  for (let i = 0; i < 4; i++) {
    const e0 = B[i] + B[i + 16], e1 = B[i] - B[i + 16], o0 = B[i + 8] + B[i + 24] * T, o1 = B[i + 8] * T - B[i + 24];
    W[i] = e0 + o0; W[i + 4] = e1 + o1; W[i + 8] = e1 - o1; W[i + 12] = e0 - o0;
  }
  for (let i = 0; i < 16; i += 4, at += stride) {
    const e0 = W[i] + W[i + 2], e1 = W[i] - W[i + 2], o0 = W[i + 1] + W[i + 3] * T, o1 = W[i + 1] * T - W[i + 3];
    out[at] = e0 + o0; out[at + 1] = e1 + o1; out[at + 2] = e1 - o1; out[at + 3] = e0 - o0;
  }
}

function idct2(out, at, stride) {
  const a = B[0] + 128 + B[1], b = B[0] + 128 - B[1], c = B[8] + B[9], d = B[8] - B[9];
  out[at] = a + c; out[at + 1] = b + d;
  out[at + stride] = a - c; out[at + stride + 1] = b - d;
}

function put(out, at, stride, side, last) {
  if (last === 0) {
    const v = B[0] + 128;
    for (let y = 0; y < side; y++, at += stride) for (let x = 0; x < side; x++) out[at + x] = v;
    B[0] = 0;
    return;
  }
  if (side === 8) idct8(out, at, stride);
  else if (side === 4) idct4(out, at, stride);
  else idct2(out, at, stride);
  B.fill(0);
}

// Dequantisation, transform constants and the 1/8 gain in one factor per coefficient (zigzag order).
function scaleTable(q, side) {
  const t = new Float64Array(64), line = new Float64Array(8);
  for (let i = 0; i < side; i++) {
    line[i] = side === 8 ? (i ? Math.cos(i * Math.PI / 16) * R2 : 1)
      : side === 4 ? [1, R2 * Math.cos(Math.PI / 8), 1, R2 * Math.cos(Math.PI / 8)][i] : 1;
  }
  for (let k = 0; k < 64; k++) t[k] = q[k] * line[ZIGZAG[k] >> 3] * line[ZIGZAG[k] & 7] / 8;
  return t;
}

const LAST = { 8: 63, 4: 24, 2: 4, 1: 0 };

/* ---------- scans ---------- */

function restart(u8, comps) {
  let p = S[POS];
  while (p + 1 < u8.length) {
    if (u8[p] === 255 && u8[p + 1] !== 0 && u8[p + 1] !== 255) {
      if (u8[p + 1] >= 0xd0 && u8[p + 1] <= 0xd7) p += 2;
      break;
    }
    p++;
  }
  S[SPENT] += Math.max(0, S[FAKE] - S[HAVE]);
  S[POS] = p;
  S[HOLD] = S[HAVE] = S[FAKE] = S[EOB] = 0;
  for (const c of comps) c.pred = 0;
}

function decodeScan(u8, j, scan, interval) {
  if (j.x) return compiledScan(u8, j, scan, interval);
  const { comps, work } = scan;
  S.fill(0);
  S[POS] = scan.at;
  for (const c of comps) c.pred = 0;
  const single = comps.length === 1;
  const cols = single ? comps[0].bw : j.mx, rows = single ? comps[0].bh : j.my;
  let left = interval;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (interval > 0) {
        if (left === 0) { restart(u8, comps); left = interval; }
        left--;
      }
      for (let i = 0; i < comps.length; i++) {
        const c = comps[i], nh = single ? 1 : c.h, nv = single ? 1 : c.v;
        for (let v = 0; v < nv; v++) {
          for (let h = 0; h < nh; h++) {
            const bx = x * nh + h, by = y * nv + v;
            if (work === null) put(c.plane, (by * c.stride + bx) * c.side, c.stride, c.side, block(u8, c, LAST[c.side]));
            else work(u8, c, (by * c.cols + bx) * 64, scan);
          }
        }
      }
    }
    // A few missing bits are harmless, a missing part of the picture is not.
    if (S[SPENT] + S[FAKE] - S[HAVE] > 512) throw damaged('JPEG');
  }
  return S[POS];
}

function readScanHeader(u8, j, at, end, dc, ac, quant) {
  const n = u8[at];
  if (n < 1 || n > 4 || end - at < 4 + n * 2) throw damaged('JPEG');
  const p = at + 1 + n * 2, from = u8[p], to = u8[p + 1], high = u8[p + 2] >> 4, low = u8[p + 2] & 15;
  const comps = [];
  for (let i = 0; i < n; i++) {
    const c = j.comps.find(q => q.id === u8[at + 1 + i * 2] && !comps.includes(q)), t = u8[at + 2 + i * 2];
    if (!c) throw damaged('JPEG');
    c.dc = dc[t >> 4 & 3];
    c.ac = ac[t & 3];
    c.dcSlot = t >> 4 & 3;
    c.acSlot = 4 + (t & 3);
    if (!c.scale) {
      if (!quant[c.tq]) throw damaged('JPEG');
      c.scale = scaleTable(quant[c.tq], c.side);
      if (j.x) c.scaleAt = give(c.scale);
    }
    comps.push(c);
  }
  let work = null, needDc = true, needAc = true;
  if (j.progressive) {
    if (from > to || to > 63 || low > 13 || (from === 0 ? to !== 0 : n !== 1)) throw damaged('JPEG');
    work = from === 0 ? (high ? dcRefine : dcFirst) : high ? acRefine : acFirst;
    needDc = work === dcFirst;
    needAc = from > 0;
  }
  for (const c of comps) {
    if ((needDc && !c.dc) || (needAc && !c.ac)) throw damaged('JPEG');
    c.stride = c.cols * c.side;
    if (j.progressive) { if (!c.coef) c.coef = j.x ? blank(c.cols * c.rows * 128) : new Int16Array(c.cols * c.rows * 64); }
    else if (!c.plane) c.plane = j.x ? blank(c.stride * c.rows * c.side) : new Uint8ClampedArray(c.stride * c.rows * c.side);
  }
  return { comps, work, from, to, low, at: end };
}

function loadBlock(coef, at, scale, keep) {
  let last = 0;
  B[0] = coef[at] * scale[0];
  for (let k = 1; k <= keep; k++) {
    const v = coef[at + k];
    if (v !== 0) { B[ZIGZAG[k]] = v * scale[k]; last = k; }
  }
  return last;
}

function finish(c, x) {
  if (x) {
    c.plane = grab(c.cols * c.rows * c.side * c.side + 32);
    const at = grab(64);
    describe(c, at);
    x.rd_finish(at);
    return;
  }
  const { coef, scale, side } = c, keep = LAST[side], size = side * side;
  c.plane = new Uint8ClampedArray(c.cols * c.rows * size);
  for (let y = 0, at = 0; y < c.rows; y++) {
    for (let x = 0; x < c.cols; x++, at += 64) {
      put(c.plane, (y * c.stride + x) * side, c.stride, side, loadBlock(coef, at, scale, keep));
    }
  }
  c.coef = null; // the full set of coefficients is the largest thing in memory
}

/* ---------- planes to RGBA ---------- */

// Chroma is stretched with a triangle filter; plain repetition leaves blocky colour edges.
function stretch(c, y, w, hmax, vmax) {
  const { plane, stride, line, sums, pw, ph } = c;
  if (hmax % c.sh || vmax % c.sv || hmax / c.sh > 2 || vmax / c.sv > 2) {
    const row = Math.min(ph - 1, Math.floor(y * c.sv / vmax)) * stride;
    for (let x = 0; x < w; x++) line[x] = plane[row + Math.floor(x * c.sh / hmax)];
    return;
  }
  if (vmax === c.sv) {
    const row = y * stride;
    for (let x = 0; x < pw; x++) sums[x] = plane[row + x] << 2;
  } else {
    const near = y >> 1, far = Math.min(ph - 1, Math.max(0, near + (y & 1 ? 1 : -1)));
    const a = near * stride, b = far * stride;
    for (let x = 0; x < pw; x++) sums[x] = plane[a + x] * 3 + plane[b + x];
  }
  if (hmax === c.sh) {
    for (let x = 0; x < w; x++) line[x] = sums[x] + 2 >> 2;
    return;
  }
  let before = sums[0], here = before;
  for (let x = 0, o = 0; x < pw; x++, o += 2) {
    const after = x + 1 < pw ? sums[x + 1] : here;
    line[o] = here * 3 + before + 8 >> 4;
    line[o + 1] = here * 3 + after + 7 >> 4;
    before = here;
    here = after;
  }
}

function greyRow(out, o, end, a, i) {
  for (; o < end; o += 4) { const v = a[i++]; out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 255; }
}

function rgbRow(out, o, end, a, i, b, j, c, k) {
  for (; o < end; o += 4) { out[o] = a[i++]; out[o + 1] = b[j++]; out[o + 2] = c[k++]; out[o + 3] = 255; }
}

function yccRow(out, o, end, a, i, b, j, c, k) {
  for (; o < end; o += 4) {
    const l = (a[i++] << 16) + 32768, cb = b[j++] - 128, cr = c[k++] - 128;
    out[o] = l + 91881 * cr >> 16;
    out[o + 1] = l - 22554 * cb - 46802 * cr >> 16;
    out[o + 2] = l + 116130 * cb >> 16;
    out[o + 3] = 255;
  }
}

function inkRow(out, o, end, a, i, ink, flip) {
  for (; o < end; o += 4) {
    const k = (a[i++] ^ flip) / 255;
    out[o] = (out[o] ^ ink) * k; out[o + 1] = (out[o + 1] ^ ink) * k; out[o + 2] = (out[o + 2] ^ ink) * k;
  }
}

function toRgba(j, side, max) {
  const { comps, hmax, vmax, x } = j, n = comps.length;
  const w = Math.ceil(j.w * side / 8), h = Math.ceil(j.h * side / 8), size = fitSize(j.w, j.h, max);
  size.w = Math.min(size.w, w);
  size.h = Math.min(size.h, h);
  const resized = size.w !== w || size.h !== h, shrink = !resized || x ? null : new Shrink(w, h, size.w, size.h, 8, j.w * side, j.h * side);
  if (shrink) shrink.begin(true);
  const out = x ? null : shrink ? new Uint8ClampedArray(w * 4) : new Uint8ClampedArray(w * h * 4);
  for (const c of comps) {
    c.pw = Math.ceil(w * c.sh / hmax);
    c.ph = Math.ceil(h * c.sv / vmax);
    if (c.sh !== hmax || c.sv !== vmax) {
      c.line = x ? grab(w + 34) : new Uint8ClampedArray(w + 2);
      if (x) continue;
      c.sums = new Int32Array(w + 2);
    }
  }
  const rgb = n >= 3 && (j.adobe >= 0 ? j.adobe === 0 : n === 4 || (!j.jfif && comps[0].id === 82 && comps[1].id === 71 && comps[2].id === 66));
  // Adobe stores ink upside down, and turns it round once more when it goes through YCbCr.
  const flip = j.adobe < 0 ? 255 : 0, ink = j.adobe > 0 ? 255 : flip;
  if (x) {
    const at = grab(n * 64), sums = grab(w * 2 + 48) + 16, px = grab((resized ? w : w * h) * 4 + 32);
    const work = resized ? grab(shrinkRoom(size.w)) : 0, small = resized ? grab(size.w * size.h * 4) : px;
    comps.forEach((c, i) => describe(c, at + i * 64));
    x.rd_rgba(at, n, w, h, hmax, vmax, rgb, ink, flip, sums, px, work, small, size.w, size.h, j.w * side, j.h * side);
    return { w: size.w, h: size.h, d: small };
  }
  const source = c => c.line || c.plane, start = (c, y) => c.line ? 0 : y * c.stride;
  const [c0, c1, c2, c3] = comps;
  for (let y = 0; y < h; y++) {
    const o = shrink ? 0 : y * w * 4, end = o + w * 4;
    for (const c of comps) if (c.line) stretch(c, y, w, hmax, vmax);
    if (n === 1) greyRow(out, o, end, source(c0), start(c0, y));
    else {
      const row = rgb ? rgbRow : yccRow;
      row(out, o, end, source(c0), start(c0, y), source(c1), start(c1, y), source(c2), start(c2, y));
      if (n === 4) inkRow(out, o, end, source(c3), start(c3, y), ink, flip);
    }
    if (shrink) shrink.row(out, 0);
  }
  return { w: size.w, h: size.h, d: shrink ? shrink.out : out };
}

function turned({ w, h, d }, turn, x) {
  if (x) {
    if (turn === 1) return { w, h, d: lift(d, w * h * 4) };
    const out = grab(w * h * 4);
    x.rd_turn(d, w, h, turn, out);
    return { w: turn > 4 ? h : w, h: turn > 4 ? w : h, d: lift(out, w * h * 4) };
  }
  if (turn === 1) return { w, h, d };
  const nw = turn > 4 ? h : w, nh = turn > 4 ? w : h;
  const src = new Int32Array(d.buffer), out = new Uint8ClampedArray(d.length), px = new Int32Array(out.buffer);
  const right = turn === 2 || turn === 3 || turn === 7 || turn === 8 ? w - 1 : 0;
  const down = turn === 3 || turn === 4 || turn === 6 || turn === 7 ? (h - 1) * w : 0;
  const sx = right ? -1 : 1, sy = down ? -w : w;
  const dx = turn > 4 ? sy : sx, dy = turn > 4 ? sx : sy;
  for (let y = 0, o = 0; y < nh; y++) {
    for (let x = 0, p = right + down + y * dy; x < nw; x++, p += dx) px[o++] = src[p];
  }
  return { w: nw, h: nh, d: out };
}

export function readJpeg(u8, { max }) {
  const x = compiled(u8, max);
  if (!x) return decode(u8, max, null);
  const from = mark();
  try { return decode(u8, max, x); } finally { release(from); }
}

function decode(u8, max, x) {
  const j = header(), quant = [], dc = [], ac = [];
  let interval = 0, scans = 0;
  j.x = x;
  if (x) j.file = give(u8);
  const walk = segments(u8);
  B.fill(0); // an earlier damaged file may have stopped half way through a block
  for (let step = walk.next(); !step.done;) {
    const { tag, at, end } = step.value;
    let resume;
    if (tag === 0xdb) {
      for (let p = at; p < end;) {
        const wide = u8[p] >> 4 ? 2 : 1, id = u8[p] & 3;
        if (++p + 64 * wide > end) throw damaged('JPEG');
        const q = quant[id] = new Uint16Array(64);
        for (let i = 0; i < 64; i++, p += wide) q[i] = wide === 2 ? u8[p] << 8 | u8[p + 1] : u8[p];
      }
    } else if (tag === 0xc4) {
      for (let p = at; p + 17 <= end;) {
        const slot = u8[p] & 3, second = u8[p] >> 4;
        const t = x ? { size: x.rd_huffman(second ? slot + 4 : slot, j.file + p + 1, j.file + end) } : huffman(u8, p + 1, end);
        if (t.size === 0) throw damaged('JPEG');
        (second ? ac : dc)[slot] = t;
        p += t.size;
      }
    } else if (tag === 0xdd) interval = u8[at] << 8 | u8[at + 1];
    else if (tag === 0xda) {
      if (!j.comps) throw damaged('JPEG');
      if (++scans > 100) throw damaged('JPEG'); // real files have about ten
      resume = decodeScan(u8, j, readScanHeader(u8, j, at, end, dc, ac, quant), interval);
    } else {
      segment(u8, j, tag, at, end);
      if (j.comps && !j.mx) layout(j, u8.length, max);
    }
    step = walk.next(resume);
  }
  if (!j.comps) throw damaged('JPEG');
  for (const c of j.comps) {
    if (c.coef) finish(c, x);
    if (!c.plane) throw damaged('JPEG');
  }
  const pic = turned(toRgba(j, j.side, max), j.turn, x);
  return { w: pic.w, h: pic.h, frames: [pic.d], delays: [100] };
}
