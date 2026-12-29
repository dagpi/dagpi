import { CLEAR, KEEP, MAX_FRAMES, RESTORE, checkSide, damaged, play, tooLarge } from './read-shared.js';
import { give, grab, kernel } from '../kernel/index.js';

const FROM = new Int32Array(4096), LEN = new Int32Array(4096);
const PALETTE = new Int32Array(256);

export const gifSize = u8 => {
  if (u8.length < 13) throw damaged('GIF');
  return { w: u8[6] | u8[7] << 8, h: u8[8] | u8[9] << 8 };
};

// Returns the offset after the chain, or -1 when the file ends inside it.
function skipBlocks(u8, p) {
  while (p < u8.length) {
    const n = u8[p++];
    if (n === 0) return p;
    p += n;
  }
  return -1;
}

function scan(u8, side) {
  let { w, h } = gifSize(u8);
  const flags = u8[10];
  let p = 13, table = -1, colours = 0;
  if (flags & 128) { table = p; colours = 2 << (flags & 7); p += colours * 3; }
  const steps = [];
  let dispose = KEEP, delay = 100, clear = -1;
  while (p < u8.length) {
    const tag = u8[p++];
    if (tag === 0x3b) break;
    if (tag === 0x21) {
      if (u8[p] === 0xf9 && u8[p + 1] >= 4 && p + 6 <= u8.length) {
        const f = u8[p + 2], kind = f >> 2 & 7, cs = u8[p + 3] | u8[p + 4] << 8;
        dispose = kind === 2 ? CLEAR : kind === 3 ? RESTORE : KEEP;
        delay = cs < 2 ? 100 : cs * 10;
        clear = f & 1 ? u8[p + 5] : -1;
      }
      p = skipBlocks(u8, p + 1);
      if (p < 0) break;
      continue;
    }
    if (tag === 0) continue;
    if (tag !== 0x2c || p + 10 > u8.length) break;
    const x = u8[p] | u8[p + 1] << 8, y = u8[p + 2] | u8[p + 3] << 8;
    const fw = u8[p + 4] | u8[p + 5] << 8, fh = u8[p + 6] | u8[p + 7] << 8, f = u8[p + 8];
    p += 9;
    let pal = table, count = colours;
    if (f & 128) { pal = p; count = 2 << (f & 7); p += count * 3; }
    const data = p, end = skipBlocks(u8, p + 1);
    if (end < 0) break; // half a frame: keep the whole ones before it
    p = end;
    if (pal < 0) throw damaged('GIF');
    if (steps.length === 0) {
      if (w === 0) w = x + fw;
      if (h === 0) h = y + fh;
      checkSide(w, h, side, 'GIF');
    }
    if (fw > side || fh > side) throw damaged('GIF');
    if (steps.length === MAX_FRAMES) throw tooLarge('This GIF has too many frames. Send a shorter copy.');
    const left = Math.min(x, w), top = Math.min(y, h), woven = (f & 64) !== 0;
    const seenW = Math.min(fw, w - left), seenH = Math.min(fh, h - top);
    // Rows below the canvas need no unpacking, unless the rows are out of order.
    const rows = woven ? fh : seenH;
    steps.push({
      x: left, y: top, w: seenW, h: seenH, dispose, delay,
      opaque: clear < 0 && count >= 1 << u8[data],
      // What it costs: a file may hold a large picture for a tiny canvas.
      work: seenW && seenH ? fw * rows : 0,
      fw, fh: rows, data, pal, count, clear, woven,
    });
    dispose = KEEP; delay = 100; clear = -1;
  }
  if (steps.length === 0) throw damaged('GIF');
  return { w, h, steps };
}

// Every dictionary string already sits in the output, so an entry is just "where and how long".
// A new entry is the previous string plus the byte after it, which also covers the not-yet-known code.
function unpack(u8, p, out, total) {
  const min = u8[p++];
  if (min < 1 || min > 8) throw damaged('GIF');
  const reset = 1 << min, stop = reset + 1;
  let size = min + 1, next = stop + 1, block = 0, hold = 0, have = 0, at = 0, from = 0, len = 0;
  while (at < total) {
    while (have < size) {
      if (block === 0) {
        block = u8[p++];
        if (block === 0) return at;
      }
      hold |= u8[p++] << have;
      have += 8;
      block--;
    }
    const code = hold & (1 << size) - 1;
    hold >>>= size;
    have -= size;
    if (code === reset) { size = min + 1; next = stop + 1; len = 0; continue; }
    if (code === stop) return at;
    if (len > 0 && next < 4096) {
      FROM[next] = from;
      LEN[next] = len + 1;
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    if (code < reset) {
      from = at;
      len = 1;
      out[at++] = code;
      continue;
    }
    if (code >= next || len === 0) throw damaged('GIF');
    let s = FROM[code];
    from = at;
    len = LEN[code];
    const end = Math.min(at + len, total);
    while (at < end) out[at++] = out[s++];
  }
  return at;
}

function paintRow(px, to, index, i, end) {
  for (; i < end; i++, to++) {
    const c = PALETTE[index[i]];
    if (c !== 0) px[to] = c;
  }
}

function compiled(u8, steps, stride) {
  const x = kernel();
  if (!x?.rd_gif) return null;
  let most = 0;
  for (const s of steps) most = Math.max(most, s.fw * s.fh);
  return {
    room: u8.length + most + 64,
    begin() {
      const file = give(u8), index = grab(most + 16);
      return (s, px) => {
        if (s.w === 0 || s.h === 0) return;
        if (x.rd_gif(file, u8.length, s.data, s.pal, s.count, s.clear, s.woven, index, s.fw, s.fh, px, stride, s.x, s.y, s.w, s.h) < 0) throw damaged('GIF');
      };
    },
  };
}

export function readGif(u8, opts) {
  const { w, h, steps } = scan(u8, opts.side);
  let index = null, seenPal = -1, seenClear = -1;
  return play(w, h, steps, opts, (s, px) => {
    const { fw, fh } = s;
    if (s.w === 0 || s.h === 0) return;
    if (index === null || index.length < fw * fh) index = new Uint8Array(fw * fh);
    const got = unpack(u8, s.data, index, fw * fh);
    if (s.pal !== seenPal || s.clear !== seenClear) {
      PALETTE.fill(0); // 0 means "leave the canvas alone"
      for (let i = 0, p = s.pal; i < s.count; i++, p += 3) {
        PALETTE[i] = -0x1000000 | u8[p + 2] << 16 | u8[p + 1] << 8 | u8[p];
      }
      if (s.clear >= 0) PALETTE[s.clear] = 0;
      seenPal = s.pal;
      seenClear = s.clear;
    }
    let y = 0, step = s.woven ? 8 : 1, pass = 0;
    for (let row = 0; row < fh; row++) {
      if (y < s.h) {
        const from = row * fw;
        paintRow(px, (s.y + y) * w + s.x, index, from, Math.min(from + s.w, got));
      }
      y += step;
      while (s.woven && y >= fh && pass < 3) {
        pass++;
        y = 8 >> pass;
        step = 16 >> pass;
      }
    }
  }, compiled(u8, steps, w));
}
