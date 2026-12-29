// Prints every SVG under art-src with headless Chrome and packs them into assets/art/256.bin and
// 512.bin. Usage: node build/art.mjs. Format: see engine/core/art.js.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { resize } from '../engine/core/pixels.js';
import { read } from '../engine/core/read.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CELL = 512, ACROSS = 8, PER_PAGE = 64;
const chrome = process.env.CHROME || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(p => fs.existsSync(p));
const env = { inflate: u8 => zlib.inflateSync(u8) };

function sources() {
  const dir = path.join(root, 'art-src'), out = [];
  for (const file of fs.readdirSync(dir, { recursive: true })) {
    if (!file.endsWith('.svg')) continue;
    const full = path.join(dir, file);
    out.push({ name: file.replaceAll('\\', '/').slice(0, -4), full, stamp: fs.statSync(full).mtimeMs });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

async function print(list) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dagpi-art-'));
  try {
    const cells = [];
    for (let i = 0; i < list.length; i += PER_PAGE) {
      const part = list.slice(i, i + PER_PAGE), rows = Math.ceil(part.length / ACROSS);
      const html = path.join(tmp, `${i}.html`), shot = path.join(tmp, `${i}.png`);
      fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>body{margin:0;width:${CELL * ACROSS}px;font-size:0}img{width:${CELL}px;height:${CELL}px;vertical-align:top}</style>`
        + part.map(s => `<img alt="" src="${pathToFileURL(s.full)}">`).join(''));
      await promisify(execFile)(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
        '--force-device-scale-factor=1', '--force-color-profile=srgb', '--default-background-color=00000000', '--allow-file-access-from-files',
        `--user-data-dir=${path.join(tmp, 'profile')}`, `--window-size=${CELL * ACROSS},${CELL * rows}`,
        `--screenshot=${shot}`, pathToFileURL(html).href], { timeout: 50000 });
      const page = await read(new Uint8Array(fs.readFileSync(shot)), env, { limits: { bytes: Infinity, side: 1 << 15 } });
      if (page.w !== CELL * ACROSS || page.h < CELL * rows) throw new Error(`Chrome printed ${page.w} x ${page.h}, expected ${CELL * ACROSS} x ${CELL * rows}`);
      part.forEach((s, k) => {
        const d = new Uint8ClampedArray(CELL * CELL * 4), x = k % ACROSS * CELL, y = Math.floor(k / ACROSS) * CELL;
        for (let j = 0; j < CELL; j++) {
          const at = ((y + j) * page.w + x) * 4;
          d.set(page.frames[0].subarray(at, at + CELL * 4), j * CELL * 4);
        }
        cells.push({ name: s.name, pic: { w: CELL, h: CELL, d } });
      });
    }
    return cells;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

function trim({ w, h, d }) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (d[i + 3] < 4) { d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0; continue; }
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return { x: 0, y: 0, w: 0, h: 0, d: new Uint8ClampedArray(0) };
  const tw = x1 - x0 + 1, th = y1 - y0 + 1, out = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) out.set(d.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + tw) * 4), y * tw * 4);
  return { x: x0, y: y0, w: tw, h: th, d: out };
}

// Drawings are a few flat colours plus their soft edges. Flat colours stay exact, edge shades are
// grouped as coarsely as it takes to fit 128 entries.
function encode({ w, h, d }) {
  const n = w * h, seen = new Map(), key = new Uint32Array(d.buffer, d.byteOffset, n);
  for (let i = 0; i < n; i++) seen.set(key[i], (seen.get(key[i]) || 0) + 1);
  let groups;
  for (let step = 1; ; step = step < 4 ? step + 1 : step * 1.2) {
    groups = new Map();
    for (const [v, count] of seen) {
      const a = v >>> 24, f = a / 255 / step;
      const id = v === 0 ? 'none' : [(v & 255) * f, (v >> 8 & 255) * f, (v >> 16 & 255) * f, a / step].map(Math.round).join();
      const g = groups.get(id) || { best: 0, most: 0, total: 0, sum: [0, 0, 0, 0], all: [] };
      g.all.push(v); g.total += count;
      if (count > g.most) { g.most = count; g.best = v; }
      [v & 255, v >> 8 & 255, v >> 16 & 255].forEach((c, k) => { g.sum[k] += c * a * count; });
      g.sum[3] += a * count;
      groups.set(id, g);
    }
    if (groups.size <= 128) break;
  }
  const table = [], slot = new Map();
  for (const g of [...groups.values()].sort((a, b) => b.total - a.total)) {
    const [r, gr, b, a] = g.sum;
    const mean = a ? [r / a, gr / a, b / a, a / g.total].map(Math.round) : [0, 0, 0, 0];
    const flat = g.most * 2 >= g.total;
    for (const v of g.all) slot.set(v, table.length / 4);
    table.push(...(flat ? [g.best & 255, g.best >> 8 & 255, g.best >> 16 & 255, g.best >>> 24] : mean));
  }
  const out = [table.length / 4 - 1, ...table];
  for (let i = 0; i < n;) {
    const c = slot.get(key[i]);
    let j = i + 1;
    while (j < n && slot.get(key[j]) === c) j++;
    let run = j - i;
    i = j;
    if (run < 3) { while (run--) out.push(c); continue; }
    out.push(c | 128);
    while (run > 127) { out.push(run & 127 | 128); run >>= 7; }
    out.push(run);
  }
  return zlib.deflateSync(Uint8Array.from(out), { level: 9 });
}

function pack(size, cells) {
  const items = cells.map(({ name, pic }) => {
    const t = trim(resize(pic, size, size));
    return { name, t, data: t.w ? encode(t) : new Uint8Array(0) };
  });
  const head = 8 + items.reduce((n, i) => n + 17 + i.name.length, 0);
  const total = items.reduce((n, i) => n + i.data.length, head), out = Buffer.alloc(total);
  out.write('DART', 0, 'latin1');
  out.writeUInt16LE(size, 4); out.writeUInt16LE(items.length, 6);
  let p = 8, at = head;
  for (const { name, t, data } of items) {
    out[p++] = name.length;
    p += out.write(name, p, 'latin1');
    for (const v of [t.x, t.y, t.w, t.h]) p = out.writeUInt16LE(v, p);
    p = out.writeUInt32LE(at, p); p = out.writeUInt32LE(data.length, p);
    out.set(data, at);
    at += data.length;
    if (!t.w && size === 256) console.warn(`empty drawing: ${name} (broken SVG?)`);
  }
  const dir = path.join(root, 'assets/art'), file = path.join(dir, `${size}.bin`), part = `${file}.${process.pid}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(part, out);
  fs.renameSync(part, file); // readers never see half a pack
  return `${size}: ${(total / 1024).toFixed(0)} KB`;
}

if (!chrome) throw new Error('Chrome was not found. Set CHROME to its path.');
const stamp = list => list.map(s => s.name + s.stamp).join();
let list = sources(), note = [];
// Someone may save a drawing while Chrome is printing: repeat until nothing moved.
for (let turn = 0; turn < 4; turn++) {
  const cells = await print(list);
  note = [256, 512].map(size => pack(size, cells));
  const now = sources();
  if (stamp(now) === stamp(list)) break;
  list = now;
}
console.log(`${list.length} drawings, ${note.join(', ')}`);
