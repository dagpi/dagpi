// The compiled readers against the JavaScript ones: same picture byte for byte, or the same refusal.
//   KERNEL=file.wasm node --test test/kernel-read.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { EngineError } from '../engine/core/error.js';
import { read } from '../engine/core/read.js';
import { Shrink } from '../engine/core/read-shared.js';
import { start, stop } from '../engine/kernel/index.js';

const wasm = new WebAssembly.Module(readFileSync(process.env.KERNEL ?? new URL('../engine/kernel/kernel.wasm', import.meta.url)));
const dir = new URL('./fixtures/', import.meta.url);
const list = JSON.parse(readFileSync(new URL('manifest.json', dir)));
const load = name => new Uint8Array(readFileSync(new URL(name, dir)));
const env = { inflate: (u8, limit) => new Uint8Array(inflateSync(u8, { maxOutputLength: limit })) };

// One counted instance for the whole file. Counting shows that the compiled code really ran, and a
// shared instance shows that no file leaves anything behind for the next one.
const calls = {}, real = new WebAssembly.Instance(wasm, {}).exports, counted = {};
for (const [name, f] of Object.entries(real)) {
  counted[name] = typeof f === 'function' ? (...a) => { calls[name] = (calls[name] || 0) + 1; return f(...a); } : f;
}
WebAssembly.Instance = function () { return { exports: counted }; };
const used = () => Object.values(calls).reduce((a, b) => a + b, 0);

let seed = Number(process.env.FUZZ_SEED) || 20261229;
const rnd = n => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ seed >>> 13) >>> 0) % n; };
const pick = a => a[rnd(a.length)];
const shuffled = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const k = rnd(i + 1); [a[i], a[k]] = [a[k], a[i]]; } return a; };
const be = (n, size) => Array.from({ length: size }, (_, i) => n >>> 8 * (size - 1 - i) & 255);
const ascii = s => [...s].map(c => c.charCodeAt(0));

async function attempt(u8, opts) {
  try { return await read(u8, env, opts); } catch (e) {
    assert.ok(e instanceof EngineError, String(e.stack));
    assert.equal(e.cause, undefined, String(e.cause?.stack));
    return { status: e.status, message: e.message };
  }
}

const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0;

function check(got, want, what) {
  if (same(got, want)) return;
  const at = got.findIndex((v, k) => v !== want[k]);
  assert.fail(`${what}: byte ${at} of ${want.length} is ${got[at]} instead of ${want[at]}`);
}

// Returns whether the file was readable.
async function compare(u8, opts, name) {
  stop();
  const want = await attempt(u8.slice(), opts);
  start(wasm);
  const before = u8.slice(), got = await attempt(u8, opts), what = `${name} ${JSON.stringify(opts)}`;
  stop();
  assert.ok(same(u8, before), what);
  if (want.status) { assert.deepEqual(got, want, what); return false; }
  assert.ok(got.frames, `${what}: ${got.message}`);
  assert.deepEqual([got.w, got.h, got.delays, got.frames.length], [want.w, want.h, want.delays, want.frames.length], what);
  got.frames.forEach((d, i) => {
    assert.ok(d instanceof Uint8ClampedArray && d.length === d.buffer.byteLength);
    check(d, want.frames[i], `${what} frame ${i}`);
  });
  return true;
}

async function many(name, rounds, make, options, least = 0.9) {
  let good = 0;
  const before = used();
  for (let i = 0; i < rounds; i++) if (await compare(new Uint8Array(make(i)), options(i), `${name} ${i}`)) good++;
  assert.ok(good >= rounds * least, `${name}: only ${good} of ${rounds} could be read`);
  assert.ok(used() - before >= good, name);
}

test('fixtures at every scale', async () => {
  for (const f of list) {
    for (const max of [undefined, 300, 200, 128, 127, 100, 64, 50, 33, 23, 8, 1]) {
      const before = used();
      assert.ok(await compare(load(f.name), { max, maxFrames: pick([Infinity, Infinity, 1, 2, 3, 5]) }, f.name));
      assert.ok(used() > before, `${f.name} was read without the kernel`);
    }
  }
});

test('turned photos', async () => {
  for (const name of list.map(f => f.name).filter(n => n.endsWith('.jpg'))) {
    const u8 = load(name);
    for (let turn = 1; turn <= 8; turn++) {
      const exif = [0xff, 0xe1, 0, 34, ...ascii('Exif\0\0II'), 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, turn, 0, 0, 0, 0, 0, 0, 0];
      const file = new Uint8Array([0xff, 0xd8, ...exif, ...u8.subarray(2)]);
      for (const max of [undefined, 128, 90, 17]) assert.ok(await compare(file, { max }, `${name} turned ${turn}`));
    }
  }
});

/* ---------- made up JPEG: real headers and tables, random data ---------- */

// Random code lengths. Usually every bit pattern means something; otherwise random data soon hits the
// one that does not.
function codes(symbols) {
  const lens = [0], spare = rnd(60) === 0 ? 1 : 0;
  while (lens.length < symbols.length + spare) {
    const open = lens.map((l, i) => i).filter(i => lens[i] < 16), i = pick(open);
    lens.push(++lens[i]);
  }
  lens.sort((a, b) => a - b);
  if (spare) lens.pop();
  return [...Array.from({ length: 16 }, (_, i) => lens.filter(l => l === i + 1).length), ...symbols];
}

const part = (tag, body) => [0xff, tag, ...be(body.length + 2, 2), ...body];

function noise(size, restarts) {
  const out = [];
  for (let i = 0; i < size; i++) {
    const b = rnd(256);
    out.push(b);
    if (b === 255) out.push(0);
    if (restarts && rnd(400) === 0) out.push(0xff, 0xd0 + rnd(8));
  }
  return out;
}

function jpeg() {
  const w = 1 + rnd(90), h = 1 + rnd(90), n = pick([1, 3, 3, 3, 3, 4]), progressive = rnd(3) === 0;
  const comps = Array.from({ length: n }, (_, i) => ({ id: i + 1, h: 1, v: 1, q: i ? 1 : 0 }));
  const [ch, cv] = pick([[1, 1], [2, 1], [1, 2], [2, 2], [2, 2], [2, 2], [4, 1], [3, 1], [3, 2], [4, 4]]);
  comps[0].h = ch; comps[0].v = cv;
  if (n === 4) { comps[3].h = ch; comps[3].v = cv; }
  if (rnd(10) === 0) for (const c of comps) { c.h = 1 + rnd(4); c.v = 1 + rnd(4); }
  if (rnd(6) === 0 && n === 3) comps.forEach((c, i) => { c.id = 'RGB'.charCodeAt(i); });
  const out = [0xff, 0xd8];
  if (rnd(2)) out.push(...part(0xe0, ascii('JFIF\0')));
  if (rnd(3) === 0) out.push(...part(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, rnd(3)]));
  const tables = () => {
    for (let id = 0; id < 2; id++) {
      const size = pick([4, 7, 11, 15]), small = Array.from({ length: 256 }, (_, i) => i).filter(s => (s & 15) > 0 && (s & 15) < size);
      out.push(...part(0xc4, [id, ...codes(shuffled(Array.from({ length: pick([5, 9, 16]) }, (_, i) => i)))]));
      out.push(...part(0xc4, [16 + id, ...codes(shuffled([0, 0xf0, 0x10, 0x20, 0x50, ...shuffled(small).slice(0, pick([5, 40, 155]))]))]));
    }
  };
  const quant = () => {
    for (let id = 0; id < 2; id++) {
      const top = pick([2, 12, 60, 255]), wide = rnd(6) === 0;
      out.push(...part(0xdb, [(wide ? 16 : 0) + id, ...Array.from({ length: 64 }, () => be(1 + rnd(top * (wide ? 20 : 1)), wide ? 2 : 1)).flat()]));
    }
  };
  // Tables before or after the size: both occur.
  const early = rnd(4) === 0;
  if (early) tables();
  quant();
  out.push(...part(progressive ? 0xc2 : 0xc0, [8, ...be(h, 2), ...be(w, 2), n, ...comps.flatMap(c => [c.id, c.h << 4 | c.v, c.q])]));
  if (!early) tables();
  const every = rnd(4) === 0 ? 1 + rnd(9) : 0;
  if (every) out.push(...part(0xdd, be(every, 2)));
  const blocks = Math.ceil(w / 8 + 4) * Math.ceil(h / 8 + 4) * 5;
  const scan = (group, from, to, high, low, each) =>
    out.push(...part(0xda, [group.length, ...group.flatMap(c => [c.id, c.q * 17]), from, to, high << 4 | low]), ...noise(blocks * each >> 1, every > 0));
  if (!progressive) {
    if (rnd(4)) scan(comps, 0, 63, 0, 0, rnd(12) ? 60 : 1);
    else for (const c of comps) scan([c], 0, 63, 0, 0, 60);
  } else {
    const low = rnd(4), split = pick([5, 20, 62]);
    scan(comps, 0, 0, 0, low, 4);
    for (const c of comps) {
      scan([c], 1, split, 0, low, 30);
      if (rnd(2)) scan([c], split + 1, 63, 0, low, 30);
      if (rnd(3) === 0) tables();
      for (let l = low; l > 0; l--) scan([c], 1, 63, l, l - 1, 30);
    }
    for (let l = low; l > 0; l--) scan(comps, 0, 0, l, l - 1, 1);
  }
  return [...out, 0xff, 0xd9];
}

test('random JPEG data', () => many('jpeg', 2500, jpeg, () => ({ max: pick([undefined, undefined, 64, 45, 32, 20, 11, 5, 1]) }), 0.8));

/* ---------- made up PNG ---------- */

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }, ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

const chunk = (tag, body) => [...be(body.length, 4), ...ascii(tag), ...body, 0, 0, 0, 0];

// Values close to their neighbours half of the time, so filters and averages see ordinary pictures too.
function rows(w, h, bits, woven, badFilter = false) {
  const out = [], calm = rnd(2), one = (pw, ph) => {
    if (pw <= 0 || ph <= 0) return;
    let v = rnd(256);
    for (let y = 0; y < ph; y++) {
      out.push(badFilter && rnd(ph) === 0 ? 5 + rnd(200) : rnd(5));
      for (let i = Math.ceil(pw * bits / 8); i > 0; i--) out.push(v = calm ? v + rnd(7) - 3 & 255 : rnd(8) ? rnd(256) : pick([0, 255]));
    }
  };
  if (!woven) one(w, h);
  else for (const [x, y, dx, dy] of ADAM7) one(Math.ceil((w - x) / dx), Math.ceil((h - y) / dy));
  return out;
}

function pngStart(w, h, woven) {
  const type = pick([0, 2, 2, 3, 4, 6, 6]), depth = pick(type === 0 ? [1, 2, 4, 8, 16] : type === 3 ? [1, 2, 4, 8] : [8, 8, 16]);
  const out = [0x89, ...ascii('PNG\r\n\x1a\n'), ...chunk('IHDR', [...be(w, 4), ...be(h, 4), depth, type, 0, 0, woven])];
  if (type === 3) out.push(...chunk('PLTE', Array.from({ length: 3 * (1 + rnd(1 << depth)) }, () => rnd(256))));
  if (rnd(2) && type < 4) out.push(...chunk('tRNS', type === 3 ? Array.from({ length: 1 + rnd(1 << depth) }, () => pick([0, 255, rnd(256)])) : Array.from({ length: type ? 6 : 2 }, (_, i) => depth < 16 && !(i & 1) ? 0 : rnd(4))));
  return { out, bits: CHANNELS[type] * depth };
}

const png = i => {
  const w = 1 + rnd(i % 5 ? 60 : 9), h = 1 + rnd(i % 3 ? 60 : 9), woven = rnd(4) === 0 ? 1 : 0, { out, bits } = pngStart(w, h, woven);
  return [...out, ...chunk('IDAT', deflateSync(new Uint8Array(rows(w, h, bits, woven, rnd(20) === 0)), { level: 1 })), ...chunk('IEND', [])];
};

test('random PNG', () => many('png', 3000, png, () => ({ max: pick([undefined, undefined, 40, 31, 16, 7, 2, 1]) })));

const apng = () => {
  const w = 1 + rnd(24), h = 1 + rnd(24), n = 2 + rnd(5), woven = rnd(4) === 0 ? 1 : 0, { out, bits } = pngStart(w, h, woven);
  out.push(...chunk('acTL', [...be(n, 4), 0, 0, 0, 0]));
  for (let i = 0; i < n; i++) {
    const fw = i ? 1 + rnd(w) : w, fh = i ? 1 + rnd(h) : h, data = deflateSync(new Uint8Array(rows(fw, fh, bits, woven)), { level: 1 });
    out.push(...chunk('fcTL', [...be(i, 4), ...be(fw, 4), ...be(fh, 4), ...be(rnd(w - fw + 1), 4), ...be(rnd(h - fh + 1), 4), 0, 5, 0, 100, rnd(3), rnd(2)]));
    out.push(...(i ? chunk('fdAT', [0, 0, 0, i, ...data]) : chunk('IDAT', data)));
  }
  return [...out, ...chunk('IEND', [])];
};

test('random APNG', () => many('apng', 600, apng, () => ({ max: pick([undefined, undefined, 20, 9, 3]), maxFrames: pick([Infinity, 1, 2, 4]) })));

/* ---------- made up GIF ---------- */

// A valid stream that picks matches, resets and widths at random instead of looking for the best ones.
function lzw(pixels, min) {
  const reset = 1 << min, bytes = [];
  let hold = 0, have = 0, size = min + 1, next = reset + 2, dict = new Map(), before = null;
  const put = code => {
    hold |= code << have; have += size;
    while (have >= 8) { bytes.push(hold & 255); hold >>>= 8; have -= 8; }
  };
  put(reset);
  for (let i = 0; i < pixels.length;) {
    if (rnd(900) === 0) { put(reset); size = min + 1; next = reset + 2; dict = new Map(); before = null; }
    let s = String.fromCharCode(pixels[i]), code = pixels[i];
    // The decoder adds the last string plus this one's first byte before it looks the code up.
    const grown = before === null || next >= 4096 ? null : before + s;
    while (i + s.length < pixels.length) {
      const t = s + String.fromCharCode(pixels[i + s.length]), c = t === grown ? next : dict.get(t);
      if (c === undefined) break;
      s = t; code = c;
    }
    put(code);
    if (grown !== null) {
      if (!dict.has(grown)) dict.set(grown, next);
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    before = s;
    i += s.length;
  }
  if (rnd(3)) put(reset + 1);
  if (have) bytes.push(hold & 255);
  const out = [min];
  for (let i = 0; i < bytes.length;) { const n = Math.min(bytes.length - i, 1 + rnd(255)); out.push(n, ...bytes.slice(i, i + n)); i += n; }
  return [...out, 0];
}

const gif = i => {
  const wide = i % 40 === 0 ? 200 : 50, w = 1 + rnd(wide), h = 1 + rnd(wide), bits = 1 + rnd(8), colours = k => Array.from({ length: 3 << k }, () => rnd(256));
  const out = [...ascii('GIF89a'), w, 0, h, 0, 0x80 | bits - 1, 0, 0, ...colours(bits)];
  for (let n = 1 + rnd(6); n > 0; n--) {
    // Now and then larger than the canvas or partly outside it.
    const fw = rnd(4) ? w : 1 + rnd(w + 5), fh = rnd(4) ? h : 1 + rnd(h + 5), x = rnd(2) ? 0 : rnd(w), y = rnd(2) ? 0 : rnd(h), own = rnd(3) === 0 ? 1 + rnd(8) : 0;
    const depth = own || bits, calm = 1 + rnd(12), pixels = [];
    for (let k = 0, v = 0; k < fw * fh; k++) pixels.push(v = rnd(calm) ? v : rnd(1 << depth));
    if (rnd(3)) out.push(0x21, 0xf9, 4, rnd(4) << 2 | rnd(2), rnd(9), 0, rnd(1 << depth), 0);
    out.push(0x2c, x, 0, y, 0, fw, 0, fh, 0, (own ? 0x80 | own - 1 : 0) | (rnd(2) ? 0x40 : 0), ...(own ? colours(own) : []));
    out.push(...lzw(rnd(15) ? pixels : pixels.slice(0, rnd(pixels.length)), Math.max(1, depth)));
  }
  return [...out, 0x3b];
};

test('random GIF', () => many('gif', 1500, gif, () => ({ max: pick([undefined, undefined, 40, 25, 9, 1]), maxFrames: pick([Infinity, Infinity, 1, 2, 4]) })));

/* ---------- the average on its own ---------- */

test('shrinking', () => {
  let ran = 0;
  for (let i = 0; i < 1000; i++) {
    const w = 1 + rnd(80), h = 1 + rnd(80), ow = 1 + rnd(w), oh = 1 + rnd(h), d = new Uint8ClampedArray(w * h * 4), solid = rnd(3) === 0;
    for (let k = 0; k < d.length; k++) d[k] = (k & 3) < 3 ? rnd(256) : solid ? 255 : pick([0, 255, 255, rnd(256)]);
    if (solid && rnd(4) === 0) d[rnd(w * h) * 4 + 3] = 254;
    stop();
    const want = new Shrink(w, h, ow, oh).whole(d), before = calls.rd_shrink || 0;
    start(wasm);
    check(new Shrink(w, h, ow, oh).whole(d), want, `${w}x${h} to ${ow}x${oh}`);
    ran += calls.rd_shrink - before;
    stop();
  }
  assert.equal(ran, 1000);
});

/* ---------- damaged files ---------- */

test('damaged files', async () => {
  let good = 0, bad = 0;
  for (const f of list) {
    const u8 = load(f.name);
    for (let round = 0; round < 200; round++) {
      let bytes = u8.slice();
      if (round % 4 === 3) bytes = bytes.slice(0, rnd(bytes.length));
      if (round % 4 !== 3 || round % 8 === 7) {
        for (let k = 1 + rnd(round % 3 ? 4 : 40); k > 0 && bytes.length; k--) {
          const at = rnd(rnd(2) ? bytes.length : Math.min(bytes.length, 700));
          bytes[at] = rnd(3) ? rnd(256) : pick([0, 255, 1, 128]);
        }
      }
      const opts = pick([{}, { max: 128, maxFrames: 12 }, { max: 20 }, { maxFrames: 3, limits: { bytes: 2e6, side: 1024 } }]);
      if (await compare(bytes, opts, `${f.name} round ${round}`)) good++; else bad++;
    }
  }
  console.log(`damaged files: ${good} read, ${bad} refused, the same both ways`);
});

test('damaged data behind an undamaged header', async () => {
  const names = list.map(f => f.name).filter(n => /\.(jpg|gif)$/.test(n));
  for (const name of names) {
    const u8 = load(name), from = name.endsWith('.gif') ? 30 : Buffer.from(u8).indexOf(Buffer.from([0xff, 0xda])) + 14;
    for (let round = 0; round < 60; round++) {
      const bytes = u8.slice();
      for (let k = 1 + rnd(30); k > 0; k--) bytes[from + rnd(bytes.length - from)] = pick([255, 0, rnd(256)]);
      await compare(bytes, { max: pick([undefined, 128, 60]) }, `${name} data round ${round}`);
    }
  }
});

test('leaves pictures that need too much memory to JavaScript', async () => {
  const w = 3400, h = 3400;
  const file = new Uint8Array([0x89, ...ascii('PNG\r\n\x1a\n'), ...chunk('IHDR', [...be(w, 4), ...be(h, 4), 1, 0, 0, 0, 0]), ...chunk('IDAT', deflateSync(Buffer.alloc((w / 8 + 1) * h, 1))), ...chunk('IEND', [])]);
  const before = used();
  assert.ok(await compare(file, {}, 'large'));
  assert.equal(used(), before);
  assert.ok(await compare(file, { max: 128 }, 'large'));
  assert.equal(used(), before + 1);
});

test('every compiled reader was used', () => {
  for (const name of ['rd_huffman', 'rd_scan', 'rd_finish', 'rd_rgba', 'rd_turn', 'rd_png', 'rd_png_small', 'rd_blend', 'rd_gif', 'rd_box', 'rd_shrink']) assert.ok(calls[name] > 0, name);
  console.log(JSON.stringify(calls));
});
