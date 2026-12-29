// The compiled loops have to give the same bytes as the JavaScript ones. Every case runs twice,
// without and with the kernel, and the calls into the kernel are counted.
//   KERNEL=other.wasm node --test test/kernel-write.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { kernel, mark, open, start, stop } from '../engine/kernel/index.js';
import { quantize } from '../engine/core/palette.js';
import { apng, fit, gif, png } from '../engine/core/write.js';
import { blur, contain, cover, hash, isOpaque, picture, resize } from '../engine/core/pixels.js';
import { load } from '../engine/core/art.js';
import { read } from '../engine/core/read.js';
import { env, root } from './env.mjs';
import { samples } from './samples.mjs';

const file = process.env.KERNEL ?? join(root, 'engine/kernel/kernel.wasm');
const compiled = new WebAssembly.Module(readFileSync(file));
const calls = new Map();

// Counts by wrapping. One instance serves every start(), so whatever a call leaves behind meets the next.
const Real = WebAssembly.Instance;
let made = null;
WebAssembly.Instance = function Instance(...args) {
  if (made) return made;
  const counted = {};
  for (const [name, f] of Object.entries(new Real(...args).exports)) {
    counted[name] = typeof f !== 'function' ? f : (...a) => {
      calls.set(name, (calls.get(name) ?? 0) + 1);
      return f(...a);
    };
  }
  return made = { exports: counted };
};
start(compiled);
const on = () => { if (!kernel()) start(compiled); };
const count = name => calls.get(name) ?? 0;

// Runs fn without and with the kernel. `uses`: functions that have to be called.
async function both(fn, uses, note) {
  stop();
  const plain = await fn();
  on();
  const before = uses.map(count), at = mark();
  const fast = await fn();
  uses.forEach((name, i) => assert.ok(count(name) > before[i], `${name} was not called ${note ?? ''}`));
  assert.ok(mark() <= at, `memory was not given back ${note ?? ''}`);
  return [plain, fast];
}

function sameBytes(a, b, note) {
  assert.equal(b.length, a.length, `${note}: length`);
  if (Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0) return;
  assert.fail(`${note}: byte ${a.findIndex((v, i) => v !== b[i])} differs`);
}
async function sameFile(fn, uses, note) {
  const [a, b] = await both(fn, uses, note);
  sameBytes(a, b, note);
}
async function samePicture(fn, uses, note) {
  const [a, b] = await both(fn, uses, note);
  assert.deepEqual([b.w, b.h], [a.w, a.h], note);
  sameBytes(a.d, b.d, note);
}
async function sameColours(clip, options, note) {
  const [a, b] = await both(() => quantize(clip, options), ['wr_quantize'], note);
  assert.deepEqual([b.count, b.transparent, b.frames.length], [a.count, a.transparent, a.frames.length], note);
  sameBytes(a.palette, b.palette, `${note} palette`);
  sameBytes(a.alpha, b.alpha, `${note} alpha`);
  a.frames.forEach((f, i) => sameBytes(f, b.frames[i], `${note} frame ${i}`));
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Frames of every character: noise, smooth, few colours, soft edges, small changes, holes that open.
function randomClip(r, side = 40, most = 6) {
  const n = k => r() * k | 0;
  const w = 1 + n(side), h = 1 + n(side), total = 1 + n(most), kind = n(6), alpha = n(5);
  const some = Array.from({ length: 2 + n(400) }, () => [n(256), n(256), n(256)]);
  const see = [() => 255, () => (r() < 0.2 ? 0 : 255), () => n(256), () => (r() < 0.5 ? 255 : 250 + n(6)), () => (r() < 0.9 ? 255 : n(12))][alpha];
  const a = r() * 6, b = r() * 6, noise = n(3) * 12;
  const colour = (x, y, f) => {
    if (kind === 0) return [n(256), n(256), n(256)];
    if (kind === 1) return some[n(some.length)];
    if (kind === 2) return some[((x >> 2) + (y >> 2) * 3 + (r() < 0.05 ? f : 0)) % some.length];
    if (kind === 3) return some[0];
    return [128 + 100 * Math.sin(x / 9 + a + f / 5) + r() * noise, 120 + 90 * Math.cos(y / 11 + b) + r() * noise, 100 + 3 * x];
  };
  const frames = [], delays = [];
  for (let f = 0; f < total; f++) {
    const keep = f > 0 ? n(4) : 0;
    const d = keep ? frames[f - 1].slice() : new Uint8ClampedArray(w * h * 4);
    const x0 = keep ? n(w) : 0, y0 = keep ? n(h) : 0, x1 = keep ? x0 + n(w - x0 + 1) : w, y1 = keep ? y0 + n(h - y0 + 1) : h;
    const hole = keep === 3 && r() < 0.6;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set(hole ? [0, 0, 0, 0] : [...colour(x, y, f), see()], (y * w + x) * 4);
    frames.push(d);
    delays.push([0, 10, 33.3, 60, 40000, 65535 * 10][r() < 0.9 ? 1 + n(3) : n(6)]);
  }
  return { w, h, frames, delays };
}
const pick = (r, list) => list[r() * list.length | 0];

test('colour reduction: 1500 random clips', async () => {
  const r = rng(11);
  for (let i = 0; i < 1500; i++) {
    const clip = randomClip(r, pick(r, [3, 20, 40, 70]), 4);
    const options = { colours: pick(r, [2, 3, 7, 16, 64, 255, 256, 256]), dither: pick(r, [undefined, true, false]), soft: r() < 0.4 };
    if (!options.soft && r() < 0.4) options.matte = pick(r, [0x336699, '#fff', [1, 200, 3, 1]]);
    await sameColours(clip, options, `clip ${i} ${clip.w}x${clip.h}x${clip.frames.length} ${JSON.stringify(options)}`);
  }
});

test('GIF: 1500 random clips', async () => {
  const r = rng(12);
  for (let i = 0; i < 1500; i++) {
    const clip = randomClip(r, pick(r, [2, 17, 40, 60]));
    const options = { colours: pick(r, [2, 4, 30, 255, 255, 256]), loop: pick(r, [0, 0, 3]), matte: r() < 0.2 ? 0x102030 : null };
    await sameFile(() => gif(clip, options, env), ['wr_quantize', 'wr_gif'], `gif ${i} ${clip.w}x${clip.h}x${clip.frames.length} ${JSON.stringify(options)}`);
  }
});

test('PNG and APNG: 1000 random clips', async () => {
  const r = rng(13);
  for (let i = 0; i < 1000; i++) {
    const clip = randomClip(r, pick(r, [2, 17, 40, 60])), colours = pick(r, [0, 0, 2, 4, 16, 255, 256]), note = `${i} ${clip.w}x${clip.h}x${clip.frames.length} ${colours}`;
    const still = colours ? ['wr_quantize', 'wr_index_rows'] : ['wr_colour_rows'];
    await sameFile(() => png({ w: clip.w, h: clip.h, d: clip.frames[0] }, { colours }, env), still, `png ${note}`);
    const moving = clip.frames.length > 1 ? ['wr_changes'] : [];
    await sameFile(() => apng(clip, { colours, loop: i & 1 }, env), [...still, ...moving], `apng ${note}`);
  }
});

test('resize, cover, contain, blur: 2500 random pictures', async () => {
  const r = rng(14);
  for (let i = 0; i < 2500; i++) {
    const { w, h, frames: [d] } = randomClip(r, pick(r, [2, 9, 40, 90]), 1), pic = picture(w, h, d);
    const size = k => (r() < 0.3 ? Math.max(1, k >> 1 + r() * 3) : 1 + r() * pick(r, [4, 40, 120])), tw = size(w), th = size(h);
    if (Math.max(1, Math.round(tw)) !== w || Math.max(1, Math.round(th)) !== h) {
      await samePicture(() => resize(pic, tw, th), ['wr_resample'], `resize ${i} ${w}x${h} to ${tw}x${th}`);
      await samePicture(() => cover(pic, tw, th), ['wr_resample'], `cover ${i} ${w}x${h} to ${tw}x${th}`);
    }
    await samePicture(() => contain(pic, tw, th), [], `contain ${i} ${w}x${h} to ${tw}x${th}`);
    const by = 0.21 + r() ** 3 * 20;
    await samePicture(() => blur(pic, by), ['wr_blur'], `blur ${i} ${w}x${h} by ${by}`);
  }
});

test('whole-number reductions', async () => {
  const r = rng(15);
  for (const [kx, ky] of [[1, 1], [1, 3], [2, 2], [2, 1], [3, 3], [4, 4], [5, 7], [8, 8], [9, 2], [300, 1], [700, 3], [260, 260]]) {
    for (const [w, h] of [[1, 1], [2, 3], [4, 4], [7, 2]]) {
      for (const white of [false, true]) {
        const pic = picture(w * kx, h * ky, new Uint8ClampedArray(w * h * kx * ky * 4));
        for (let i = 0; i < pic.d.length; i++) pic.d[i] = white || (i & 3) === 3 ? 255 : r() * 256;
        if (kx * ky > 1) await samePicture(() => resize(pic, w, h), ['wr_resample'], `${kx}x${ky} ${w}x${h}`);
        // Off centre, so that rows start inside the picture.
        const wide = picture(pic.w, pic.h, pic.d);
        if (pic.h > 1 && pic.h !== pic.w) await samePicture(() => cover(wide, h, h), [], `cover ${kx}x${ky} ${w}x${h}`);
      }
    }
  }
});

test('an alpha of exactly one half', async () => {
  const r = rng(19);
  for (let i = 0; i < 200; i++) {
    const pic = picture(8, 8, new Uint8ClampedArray(256).map((_, k) => ((k & 3) === 3 ? r() * 3 : r() * 256)));
    await samePicture(() => resize(pic, 4, 8), ['wr_resample'], `halves ${i}`);
    await samePicture(() => resize(pic, 2, 2), ['wr_resample'], `sixteenths ${i}`);
  }
});

test('hash and isOpaque', async () => {
  const r = rng(16);
  for (let i = 0; i < 2000; i++) {
    const d = new Uint8ClampedArray(257 + r() * 900 | 0).map(() => r() * 256), shift = r() < 0.2 ? 1 : 0;
    const [a, b] = await both(() => hash(d.subarray(shift)), d.length - shift > 256 ? ['wr_hash'] : [], i);
    assert.equal(b, a);
    const w = d.length >> 2, pic = picture(w, 1, d.slice(0, w * 4));
    for (let k = 3; k < pic.d.length; k += 4) pic.d[k] = 255;
    if (r() < 0.7) pic.d[(1 + r() * (w - 1) | 0) * 4 + 3] = 254;
    const [c, e] = await both(() => isOpaque(pic), ['wr_opaque'], i);
    assert.equal(e, c);
  }
});

test('every drawing unpacks the same', async () => {
  for (const size of [256, 512]) {
    const u8 = env.asset(`art/${size}.bin`), v = new DataView(u8.buffer, u8.byteOffset), names = [];
    for (let i = 0, p = 8; i < v.getUint16(6, true); i++) {
      names.push(Buffer.from(u8.subarray(p + 1, p + 1 + u8[p])).toString());
      p += 17 + u8[p];
    }
    // A copy of the pack, so nothing is remembered from the other run.
    const [a, b] = await both(() => load(names, { ...env, asset: name => env.asset(name).slice() }, size), ['wr_unpack']);
    assert.ok(names.length > 50);
    for (const name of names) if (a.get(name).pic) sameBytes(a.get(name).pic.d, b.get(name).pic.d, `${name} at ${size}`);
  }
});

test('fixtures and samples through every writer', async () => {
  const clips = Object.entries(samples);
  for (const { name } of [{ name: 'avatar-256.jpg' }, { name: 'avatar-128.png' }, { name: 'avatar-128.gif' }, { name: 'gif-mixed.gif' }, { name: 'gif-noise.gif' },
    { name: 'jpeg-cmyk.jpg' }, { name: 'png-6-8.png' }, { name: 'png-3-8-trns.png' }, { name: 'apng-dispose1-blend1.png' }]) {
    clips.push([name, await read(new Uint8Array(readFileSync(join(root, 'test/fixtures', name))), env, { max: 512, limits: { bytes: 2 << 20, side: 1024 } })]);
  }
  for (const [name, clip] of clips) {
    const pic = picture(clip.w, clip.h, clip.frames[0]);
    await sameFile(() => gif(clip, {}, env), ['wr_gif'], `${name} gif`);
    await sameFile(() => gif({ ...clip, frames: Array(4).fill(clip.frames[0]) }, {}, env), ['wr_gif'], `${name} standing still`);
    for (const colours of [0, 256]) {
      await sameFile(() => png(pic, { colours }, env), [], `${name} png ${colours}`);
      await sameFile(() => apng(clip, { colours }, env), [], `${name} apng ${colours}`);
    }
    for (const type of ['gif', 'apng', 'png']) {
      await sameFile(async () => (await fit(clip, { type, w: 96, h: 96, bytes: 60000 }, { rounds: 4 }, env)).bytes, ['wr_quantize'], `${name} fit ${type}`);
    }
  }
});

test('too large for the kernel: JavaScript takes over', async () => {
  const w = 1200, h = 1200, r = rng(17), frame = () => new Uint8ClampedArray(w * h * 4).map((_, i) => (i & 3) === 3 ? 255 : i / 977 + r() * 9);
  const clip = { w, h, frames: [frame(), frame(), frame(), frame()], delays: [50, 50, 50, 50] };
  const [a, b] = await both(() => gif(clip, {}, env), []);
  sameBytes(a, b, 'large gif');
  assert.equal(open(41 << 20), false);
});

test('many pictures in a row reuse the memory', async () => {
  const r = rng(18);
  on();
  const size = kernel().memory.buffer.byteLength;
  for (let i = 0; i < 300; i++) await gif(randomClip(r, 60), {}, env);
  assert.equal(kernel().memory.buffer.byteLength, size);
});
