import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { EngineError } from '../engine/core/error.js';
import { probe, read, sniff } from '../engine/core/read.js';

const dir = new URL('./fixtures/', import.meta.url);
const list = JSON.parse(readFileSync(new URL('manifest.json', dir)));
const load = name => new Uint8Array(readFileSync(new URL(name, dir)));
const env = { inflate: (u8, limit) => new Uint8Array(inflateSync(u8, { maxOutputLength: limit })) };
const lateEnv = { inflate: async (u8, limit) => env.inflate(u8, limit) };
const ascii = s => new TextEncoder().encode(s);

const refused = (status, words) => e => {
  assert.ok(e instanceof EngineError, String(e?.stack || e));
  assert.equal(e.status, status);
  if (words) assert.match(e.message, words);
  return true;
};

function meanGap(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / (a.length * 3 / 4);
}

for (const f of list) {
  test(`decodes ${f.name}`, async () => {
    const u8 = load(f.name), truth = inflateSync(load(f.name + '.rgba.z')), size = f.w * f.h * 4;
    const clip = await read(u8, f.name.length % 2 ? env : lateEnv);
    assert.deepEqual([clip.w, clip.h, clip.frames.length, clip.delays.length], [f.w, f.h, f.frames, f.frames]);
    const { w, h } = probe(u8);
    assert.deepEqual([w, h], [f.w, f.h]);
    if (f.delays) assert.deepEqual(clip.delays, f.delays);
    clip.frames.forEach((d, n) => {
      const want = truth.subarray(n * size, (n + 1) * size);
      assert.ok(d instanceof Uint8ClampedArray && d.length === size);
      if (!f.exact) {
        const gap = meanGap(d, want);
        assert.ok(gap < 2, `frame ${n}: mean gap ${gap}`);
        return;
      }
      for (let i = 0; i < size; i += 4) {
        const blank = d[i + 3] === 0 && want[i + 3] === 0;
        if (!blank && (d[i] !== want[i] || d[i + 1] !== want[i + 1] || d[i + 2] !== want[i + 2] || d[i + 3] !== want[i + 3])) {
          assert.fail(`frame ${n} pixel ${i / 4}: ${d.slice(i, i + 4)} instead of ${want.subarray(i, i + 4).join()}`);
        }
      }
    });
  });
}

// Plain reference for the area average, colour weighted by alpha.
function average(d, w, h, ow, oh) {
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const x0 = x * w / ow, x1 = (x + 1) * w / ow, y0 = y * h / oh, y1 = (y + 1) * h / oh, s = [0, 0, 0, 0];
    for (let sy = Math.floor(y0); sy < y1 && sy < h; sy++) for (let sx = Math.floor(x0); sx < x1 && sx < w; sx++) {
      const k = (Math.min(x1, sx + 1) - Math.max(x0, sx)) * (Math.min(y1, sy + 1) - Math.max(y0, sy)), i = (sy * w + sx) * 4, a = d[i + 3] * k;
      s[0] += d[i] * a; s[1] += d[i + 1] * a; s[2] += d[i + 2] * a; s[3] += a;
    }
    const o = (y * ow + x) * 4;
    if (s[3] > 1e-6) for (let c = 0; c < 3; c++) out[o + c] = s[c] / s[3];
    out[o + 3] = s[3] / ((x1 - x0) * (y1 - y0));
  }
  return out;
}

test('shrinks while reading', async () => {
  for (const f of list) {
    const u8 = load(f.name), full = await read(u8, env);
    for (const max of [50, 23, 8, 1]) {
      const small = await read(u8, env, { max }), long = Math.max(f.w, f.h);
      assert.equal(Math.max(small.w, small.h), Math.min(long, max), f.name);
      assert.equal(small.frames.length, full.frames.length);
      if (long <= max) continue;
      small.frames.forEach((d, n) => {
        const want = average(full.frames[n], f.w, f.h, small.w, small.h);
        let worst = 0;
        for (let i = 0; i < d.length; i++) if (want[i | 3]) worst = Math.max(worst, Math.abs(d[i] - want[i]));
        // Scaled JPEG decoding is an approximation of the average, everything else is the average.
        if (f.exact) assert.ok(worst <= 1, `${f.name} at ${max}: ${worst}`);
        else assert.ok(meanGap(d, want) < (max >= long / 4 ? 6 : 16), `${f.name} at ${max}: ${meanGap(d, want)}`);
      });
    }
  }
});

test('scaled JPEG decoding stays close to a real average', async () => {
  for (const name of ['avatar-256.jpg', 'avatar-256-prog.jpg']) {
    const u8 = load(name), full = await read(u8, env);
    for (const max of [200, 128, 100, 64, 48, 32]) {
      const small = await read(u8, env, { max });
      const gap = meanGap(small.frames[0], average(full.frames[0], 256, 256, max, max));
      assert.ok(gap < 4, `${name} at ${max}: ${gap}`);
    }
  }
});

test('picks frames evenly and keeps the running time', async () => {
  for (const f of list.filter(q => q.frames > 1)) {
    const u8 = load(f.name), full = await read(u8, env), n = f.frames;
    for (const maxFrames of [1, 2, 3, 5, 7, 100]) {
      const some = await read(u8, env, { maxFrames }), m = Math.min(n, maxFrames);
      assert.equal(some.frames.length, m);
      assert.equal(some.delays.reduce((a, b) => a + b), full.delays.reduce((a, b) => a + b));
      some.frames.forEach((d, k) => assert.deepEqual(d, full.frames[Math.floor(k * n / m)], `${f.name} ${k}/${m}`));
    }
  }
});

test('knows file types by content', () => {
  const box = brand => new Uint8Array([0, 0, 0, 20, ...ascii('ftyp' + brand), 0, 0, 0, 0, ...ascii('mif1')]);
  assert.equal(sniff(load('avatar-128.png')), 'png');
  assert.equal(sniff(load('avatar-128.gif')), 'gif');
  assert.equal(sniff(load('avatar-256.jpg')), 'jpeg');
  assert.equal(sniff(ascii('RIFF\0\0\0\0WEBPVP8 ')), 'webp');
  assert.equal(sniff(box('avif')), 'avif');
  assert.equal(sniff(box('heic')), 'heic');
  assert.equal(sniff(new Uint8Array([66, 77, 99, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, ...new Array(30).fill(0)])), 'bmp');
  assert.equal(sniff(ascii('\n <!DOCTYPE html><p>')), 'html');
  for (const junk of ['', 'abc', 'hello world', '<svg xmlns=""/>', '{"a":1}']) assert.equal(sniff(ascii(junk)), null);
  assert.equal(sniff(undefined), null);
});

test('refuses what it cannot or may not read', async () => {
  const png = load('avatar-128.png');
  await assert.rejects(read(ascii('RIFF\0\0\0\0WEBPVP8 '), env), refused(415, /WebP/));
  await assert.rejects(read(ascii('<html></html>'), env), refused(415, /web page/));
  await assert.rejects(read(ascii('nothing'), env), refused(415));
  await assert.rejects(read(undefined, env), refused(415));
  await assert.rejects(read(png, env, { limits: { bytes: 1000, side: 1024 } }), refused(413, /MB/));
  await assert.rejects(read(png, env, { limits: { bytes: 1e6, side: 100 } }), refused(413, /128 x 128.*100/));
  await assert.rejects(read(load('avatar-128.gif'), env, { limits: { side: 100 } }), refused(413));
  await assert.rejects(read(load('avatar-256.jpg'), env, { limits: { side: 100 } }), refused(413));
  const lossless = load('jpeg-444.jpg');
  lossless[Buffer.from(lossless).indexOf(Buffer.from([0xff, 0xc0])) + 1] = 0xc9;
  await assert.rejects(read(lossless, env), refused(415, /arithmetic/));
});

function chunk(tag, body) {
  const out = new Uint8Array(12 + body.length), v = new DataView(out.buffer);
  v.setUint32(0, body.length);
  out.set(ascii(tag), 4);
  out.set(body, 8);
  return out;
}

test('blends half transparent APNG layers', async () => {
  const head = new Uint8Array(13), ctl = (seq, blend) => { const b = new Uint8Array(26); b[3] = seq; b[7] = b[11] = 1; b[21] = 1; b[23] = 10; b[25] = blend; return b; };
  head[3] = head[7] = 1; head[8] = 8; head[9] = 6;
  const file = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('acTL', new Uint8Array([0, 0, 0, 2, 0, 0, 0, 0])),
    chunk('fcTL', ctl(0, 0)), chunk('IDAT', deflateSync(new Uint8Array([0, 200, 0, 0, 128]))),
    chunk('fcTL', ctl(1, 1)), chunk('fdAT', Buffer.concat([Buffer.from([0, 0, 0, 2]), deflateSync(new Uint8Array([0, 0, 100, 0, 128]))])), chunk('IEND', [])]);
  const { frames } = await read(new Uint8Array(file), env);
  assert.deepEqual([...frames[0]], [200, 0, 0, 128]);
  assert.deepEqual([...frames[1]], [66, 67, 0, 192]);
});

test('keeps the whole frames of a cut-off GIF', async () => {
  const gif = load('avatar-128.gif'), full = await read(gif, env);
  const cut = await read(gif.subarray(0, gif.length >> 1), env);
  assert.ok(cut.frames.length > 3 && cut.frames.length < 12);
  cut.frames.forEach((d, i) => assert.deepEqual(d, full.frames[i]));
  assert.equal((await read(gif.subarray(0, gif.length - 1), env)).frames.length, 12);
});

test('survives damaged files', async () => {
  let seed = Number(process.env.FUZZ_SEED) || 12345;
  const rnd = n => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ seed >>> 13) >>> 0) % n; };
  let good = 0, bad = 0, slowest = 0, slowName = '', peak = 0;
  const before = process.memoryUsage().rss;
  for (const f of list) {
    const u8 = load(f.name);
    for (let round = 0; round < 200; round++) {
      let bytes = u8.slice();
      if (round % 4 === 3) bytes = bytes.slice(0, rnd(bytes.length));
      if (round % 4 !== 3 || round % 8 === 7) {
        for (let k = 1 + rnd(round % 3 ? 4 : 40); k > 0 && bytes.length; k--) {
          // Half of the hits land in the header, where the dangerous numbers are.
          const at = rnd(rnd(2) ? bytes.length : Math.min(bytes.length, 700));
          bytes[at] = rnd(3) ? rnd(256) : [0, 255, 1, 128][rnd(4)];
        }
      }
      const opts = [{}, { max: 128, maxFrames: 12 }, { max: 20 }, { maxFrames: 3, limits: { bytes: 2e6, side: 1024 } }][rnd(4)];
      const start = performance.now();
      try {
        const clip = await read(bytes, env, opts);
        assert.ok(clip.w > 0 && clip.h > 0 && clip.frames.length > 0 && clip.delays.length === clip.frames.length);
        for (const d of clip.frames) assert.ok(d instanceof Uint8ClampedArray && d.length === clip.w * clip.h * 4);
        for (const ms of clip.delays) assert.ok(ms > 0);
        good++;
      } catch (e) {
        assert.ok(e instanceof EngineError, `${f.name}: ${e.stack}`);
        assert.equal(e.cause, undefined, `${f.name}: ${e.cause?.stack}`);
        bad++;
      }
      const took = performance.now() - start;
      if (took > slowest) { slowest = took; slowName = f.name; }
      peak = Math.max(peak, process.memoryUsage().rss);
    }
  }
  console.log(`damaged files: ${good} read, ${bad} refused, slowest ${slowest.toFixed(0)} ms (${slowName}), memory +${((peak - before) / 1048576).toFixed(0)} MB`);
  assert.ok(slowest < 2000 && peak - before < 400 * 1048576, 'a damaged file took too long or too much memory');
});

test('stops zip bombs and endless animations', async () => {
  const png = load('avatar-128.png');
  const bomb = Buffer.concat([png.subarray(0, 33), chunk('IDAT', deflateSync(Buffer.alloc(150e6))), chunk('IEND', [])]);
  await assert.rejects(read(new Uint8Array(bomb), env), refused(422));
  // 5000 frames of 4096 x 4096 in 75 kB.
  const frame = [0x2c, 0, 0, 0, 0, 0, 16, 0, 16, 0, 2, 2, 0x44, 1, 0];
  const gif = new Uint8Array([...ascii('GIF89a'), 0, 16, 0, 16, 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...Array.from({ length: 5000 }, () => frame).flat(), 0x3b]);
  await assert.rejects(read(gif, env, { max: 128, maxFrames: 60 }), refused(413, /too long/));
  // The same work behind a canvas of one pixel.
  gif[6] = 1; gif[7] = 0; gif[8] = 1; gif[9] = 0;
  assert.equal((await read(gif, env, { max: 128, maxFrames: 60 })).w, 1);
  const woven = frame.with(9, 0x40), tiny = new Uint8Array([...gif.subarray(0, 19), ...Array.from({ length: 5000 }, () => woven).flat(), 0x3b]);
  await assert.rejects(read(tiny, env, { max: 128, maxFrames: 60 }), refused(413, /too long/));
  const wide = new Uint8Array([...gif.subarray(0, 19), ...Array.from({ length: 5000 }, () => frame).flat(), 0x3b]);
  wide[8] = 0; wide[9] = 16;
  await assert.rejects(read(wide, env, { max: 128, maxFrames: 60 }), refused(413, /too long/));
});

test('PNG: what comes after the picture does not animate it, and clear colours keep to their channel', async () => {
  const magic = Buffer.from('89504e470d0a1a0a', 'hex'), ihdr = (w, h, type) => { const b = new Uint8Array(13); b[3] = w; b[7] = h; b[8] = 8; b[9] = type; return chunk('IHDR', b); };
  const ctl = (w, h) => { const b = new Uint8Array(26); b[7] = w; b[11] = h; b[21] = 1; b[23] = 10; return chunk('fcTL', b); };
  const two = chunk('acTL', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0])), red = chunk('IDAT', deflateSync(new Uint8Array([0, 200, 0, 0, 255, 200, 0, 0, 255])));
  const blue = chunk('fdAT', Buffer.concat([Buffer.from([0, 0, 0, 1]), deflateSync(new Uint8Array([0, 0, 0, 200, 255]))]));
  const pic = parts => new Uint8Array(Buffer.concat([magic, ...parts, chunk('IEND', [])]));
  assert.deepEqual([...(await read(pic([ihdr(2, 1, 6), red, two, ctl(1, 1), blue]), env)).frames[0]], [200, 0, 0, 255, 200, 0, 0, 255]);
  await assert.rejects(read(pic([ihdr(2, 1, 6), two, ctl(1, 1), red]), env), refused(422));
  // Only the low byte counts, as in every other PNG reader: 258 is 2.
  const keyed = (key, ...rgb) => pic([ihdr(1, 1, 2), chunk('tRNS', new Uint8Array(key)), chunk('IDAT', deflateSync(new Uint8Array([0, ...rgb])))]);
  assert.equal((await read(keyed([1, 2, 0, 0, 0, 0], 2, 1, 0), env)).frames[0][3], 255);
  assert.equal((await read(keyed([1, 2, 0, 0, 0, 0], 2, 0, 0), env)).frames[0][3], 0);
});

test('speed', async () => {
  const report = [];
  for (const [name, opts] of [['avatar-128.png', {}], ['avatar-256.jpg', {}], ['avatar-256.jpg', { max: 128 }], ['avatar-256.jpg', { max: 64 }], ['avatar-256-prog.jpg', {}], ['avatar-128.gif', {}], ['avatar-128.gif', { max: 64 }]]) {
    const u8 = load(name), times = [];
    for (let i = 0; i < 300; i++) {
      const start = performance.now();
      await read(u8, env, opts);
      if (i >= 100) times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    // The faster quarter: other programs only ever make a run slower.
    report.push(`${name}${opts.max ? ' to ' + opts.max : ''} ${times[50].toFixed(2)} ms`);
    assert.ok(times[50] < 20, report.at(-1));
  }
  console.log('faster quarter of 200: ' + report.join(', '));
});
