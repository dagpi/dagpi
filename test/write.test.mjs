import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { quantize } from '../engine/core/palette.js';
import { apng, fit, gif, png } from '../engine/core/write.js';
import { ask, skip } from './pillow.mjs';

const env = { deflate: (u8, level) => zlib.deflateSync(u8, { level }), inflate: (u8) => zlib.inflateSync(u8) };

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const blank = (w, h) => new Uint8ClampedArray(w * h * 4);
function paint(w, h, at) {
  const d = blank(w, h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) d.set(at(x, y), i);
  return d;
}
const clipOf = (w, h, frames, delays = frames.map(() => 60)) => ({ w, h, frames, delays });

// Opens each file with Pillow and returns every composited frame as RGBA.
const READER = `
import sys, json
from PIL import Image, ImageSequence
out = []
for path in sys.argv[1:]:
    im = Image.open(path)
    info = {"w": im.width, "h": im.height, "type": im.format, "loop": im.info.get("loop"), "ms": []}
    with open(path + ".raw", "wb") as f:
        for fr in ImageSequence.Iterator(im):
            info["ms"].append(im.info.get("duration", 0))
            f.write(fr.convert("RGBA").tobytes())
    out.append(info)
print(json.dumps(out))
`;
function pillow(files) {
  const dir = mkdtempSync(join(tmpdir(), 'dagpi-write-'));
  try {
    const paths = files.map((b, i) => {
      const p = join(dir, `${i}.img`);
      writeFileSync(p, b);
      return p;
    });
    return ask(READER, paths).map((info, i) => {
      const raw = readFileSync(`${paths[i]}.raw`), n = info.w * info.h * 4;
      return { ...info, frames: info.ms.map((_, f) => raw.subarray(f * n, (f + 1) * n)) };
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Identical neighbours are merged by the writers, so frames are matched by time.
function frameAt(delays, ms) {
  let i = 0, t = 0;
  while (i < delays.length - 1 && ms >= (t += delays[i])) i++;
  return i;
}
function sameMovie(got, clip, { soft = false, tick = 60 } = {}) {
  assert.equal(got.w, clip.w);
  assert.equal(got.h, clip.h);
  assert.equal(got.ms.reduce((a, b) => a + b, 0), clip.frames.length * tick);
  for (let f = 0; f < clip.frames.length; f++) {
    const a = got.frames[frameAt(got.ms, f * tick + 1)], b = clip.frames[f];
    let wrong = 0;
    for (let i = 0; i < b.length; i += 4) {
      const alpha = soft ? b[i + 3] : b[i + 3] < 128 ? 0 : 255;
      if (a[i + 3] !== alpha) wrong++;
      else if (alpha && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])) wrong++;
    }
    assert.equal(wrong, 0, `frame ${f}: ${wrong} wrong pixels`);
  }
}

// Shapes that appear, move, vanish and stand still, in few colours.
function shapes(seed, w, h, count, backdrop) {
  const r = rng(seed), frames = [];
  const colours = Array.from({ length: 40 }, () => [r() * 256 | 0, r() * 256 | 0, r() * 256 | 0, 255]);
  for (let f = 0; f < count; f++) {
    if (f && r() < 0.25) { frames.push(frames[f - 1].slice()); continue; }
    const keep = f && r() < 0.5;
    const d = keep ? frames[f - 1].slice() : backdrop ? paint(w, h, () => colours[0]) : blank(w, h);
    for (let k = 0; k < 4; k++) {
      const c = r() < 0.3 && !backdrop ? [0, 0, 0, 0] : colours[r() * 40 | 0];
      const x0 = r() * w | 0, y0 = r() * h | 0, x1 = x0 + r() * w / 2, y1 = y0 + r() * h / 2;
      for (let y = y0; y < Math.min(h, y1); y++) for (let x = x0; x < Math.min(w, x1); x++) d.set(c, (y * w + x) * 4);
    }
    frames.push(d);
  }
  return clipOf(w, h, frames);
}

function noisyClip(w, h, count, seed = 1) {
  const r = rng(seed);
  return clipOf(w, h, Array.from({ length: count }, (_, f) => paint(w, h, (x, y) => [
    128 + 80 * Math.sin((x + f * 3) / 19) + r() * 60,
    128 + 80 * Math.cos((y - f * 2) / 23) + r() * 60,
    128 + 80 * Math.sin((x + y) / 31) + r() * 60, 255])));
}
function flatClip(w, h, count) {
  return clipOf(w, h, Array.from({ length: count }, (_, f) => {
    const cx = w * (0.5 + 0.3 * Math.sin(f / 60 * 6.283)), cy = h * (0.5 + 0.3 * Math.cos(f / 60 * 6.283));
    return paint(w, h, (x, y) => {
      const a = Math.round(Math.max(0, Math.min(1, w * 0.18 - Math.hypot(x - cx, y - cy) + 0.5)) * 16) / 16;
      return [88 + a * 160, 101 + a * 90, 242 - a * 200, 255];
    });
  }));
}
const photo = (w, h) => paint(w, h, (x, y) => [
  130 + 110 * Math.sin(x / w * 5), 120 + 100 * Math.cos(y / h * 4), 140 + 100 * Math.sin((x + y) / w * 3),
  255]);

test('small and plain pictures survive every writer', { skip }, async () => {
  const cases = [
    [1, 1, [paint(1, 1, () => [9, 8, 7, 255])]],
    [1, 1, [blank(1, 1)]],
    [40, 30, [paint(40, 30, () => [250, 1, 77, 255])]],
    [40, 30, [blank(40, 30)]],
    [33, 7, [paint(33, 7, (x) => (x % 2 ? [0, 0, 0, 255] : [255, 255, 255, 255]))]],
    [16, 16, [paint(16, 16, (x, y) => [x * 16, y * 16, 9, 255])]],
    [16, 16, [blank(16, 16), paint(16, 16, () => [1, 2, 3, 255]), blank(16, 16)]],
  ];
  const files = [], clips = [];
  for (const [w, h, frames] of cases) {
    const clip = clipOf(w, h, frames);
    const picture = { w, h, d: frames[0] };
    files.push(await gif(clip, { colours: 256 }, env), await apng(clip, {}, env), await png(picture, {}, env), await png(picture, { colours: 0 }, env));
    clips.push(clip, clip, clipOf(w, h, [frames[0]]), clipOf(w, h, [frames[0]]));
  }
  pillow(files).forEach((got, i) => {
    if (got.frames.length === 1) got.ms = [clips[i].frames.length * 60];
    sameMovie(got, clips[i]);
  });
});

test('up to 255 colours are kept exactly, through every kind of change', { skip }, async () => {
  const files = [], clips = [];
  for (let seed = 1; seed <= 24; seed++) {
    const clip = shapes(seed, 20 + seed * 3, 50 - seed, 14, seed % 3 === 0);
    files.push(await gif(clip, {}, env), await apng(clip, {}, env));
    clips.push(clip, clip);
  }
  pillow(files).forEach((got, i) => {
    assert.equal(got.type, i % 2 ? 'PNG' : 'GIF');
    assert.equal(got.loop, 0);
    sameMovie(got, clips[i]);
  });
});

test('a full LZW table is cleared and both width changes line up', { skip }, async () => {
  const r = rng(5);
  const files = [], clips = [];
  for (const [w, h, colours] of [[300, 200, 255], [257, 129, 30], [64, 64, 5], [90, 41, 3], [512, 100, 2]]) {
    const pal = Array.from({ length: colours }, (_, i) => [i, (i * 7) & 255, 200, 255]);
    for (let cut = 0; cut < 6; cut++) {
      const clip = clipOf(w, h - cut, [paint(w, h - cut, () => pal[r() * colours | 0])]);
      files.push(await gif(clip, {}, env));
      clips.push(clip);
    }
  }
  pillow(files).forEach((got, i) => { got.ms = [60]; sameMovie(got, clips[i]); });
});

test('full colour and soft edges are exact in PNG and APNG', { skip }, async () => {
  const r = rng(8), w = 61, h = 47;
  const any = () => paint(w, h, () => { const a = r() < 0.3 ? 0 : r() * 256 | 0; return a ? [r() * 256 | 0, r() * 256 | 0, r() * 256 | 0, a] : [0, 0, 0, 0]; });
  const few = (k) => paint(w, h, (x, y) => [200, 30, 90, ((x >> 3) + (y >> 3) + k) * 11 & 255]);
  const solid = paint(w, h, (x, y) => [x * 4, y * 5, x ^ y, 255]);
  const list = [[any()], [solid], [few(0)], [any(), any(), solid], [few(0), few(1), few(1), solid.map((v, i) => (i % 4 === 3 ? 255 : v & 128))]];
  const files = [
    await png({ w, h, d: list[0][0] }, { colours: 0 }, env),
    await png({ w, h, d: list[1][0] }, { colours: 0 }, env),
    await png({ w, h, d: list[2][0] }, {}, env),
    await apng(clipOf(w, h, list[3]), { colours: 0 }, env),
    await apng(clipOf(w, h, list[4]), {}, env),
  ];
  pillow(files).forEach((got, i) => {
    if (got.frames.length === 1) got.ms = [60];
    sameMovie(got, clipOf(w, h, list[i]), { soft: true });
  });
});

test('partial alpha: cut in half without matte, mixed with it', () => {
  const clip = clipOf(4, 1, [new Uint8ClampedArray([200, 0, 0, 255, 200, 0, 0, 127, 200, 0, 0, 128, 0, 0, 0, 0])]);
  const plain = quantize(clip);
  const [a, b, c, d] = plain.frames[0];
  assert.equal(a, c);
  assert.equal(b, plain.transparent);
  assert.equal(d, plain.transparent);
  for (const matte of [0x0000ff, '#0000ff', '#00f', [0, 0, 255, 1]]) {
    const q = quantize(clip, { matte });
    const k = q.frames[0][1] * 3;
    assert.deepEqual([...q.palette.subarray(k, k + 3)], [100, 0, 128]);
    assert.equal(q.frames[0][3], q.transparent);
  }
  assert.equal(quantize(clipOf(1, 1, [paint(1, 1, () => [1, 1, 1, 255])])).transparent, -1);
});

test('delays: 10 ms steps, no drift, never under 20 ms', { skip }, async () => {
  const frames = Array.from({ length: 12 }, (_, i) => paint(4, 4, () => [i * 20, 0, 0, 255]));
  const files = [];
  for (const ms of [33.3, 16, 5, 47]) files.push(await gif(clipOf(4, 4, frames, frames.map(() => ms)), {}, env));
  const [a, b, c, d] = pillow(files).map((g) => g.ms);
  assert.equal(a.reduce((x, y) => x + y), 400);
  assert.ok(a.every((ms) => ms === 30 || ms === 40));
  assert.ok(b.every((ms) => ms === 20));
  assert.ok(c.every((ms) => ms === 20));
  assert.equal(d.reduce((x, y) => x + y), 560);
});

test('smooth pictures: no banding, budget kept', () => {
  const w = 256, h = 256;
  const gentle = paint(w, h, (x, y) => [40 + 100 * x / w + 40 * y / h, 90 + 90 * y / h, 200 - 60 * x / w, 255]);
  for (const colours of [256, 255, 64, 7]) assert.ok(quantize(clipOf(w, h, [photo(w, h)]), { colours }).count <= colours);
  // Averaged over 8x8 blocks, dithering has to land on the original.
  for (const [d, single, block] of [[gentle, 7, 2.5], [photo(w, h), 12, 11]]) {
    const q = quantize(clipOf(w, h, [d]));
    let worst = 0, sum = 0;
    for (let y = 0; y < h; y += 8) {
      for (let x = 0; x < w; x += 8) {
        const e = [0, 0, 0];
        for (let v = y; v < y + 8; v++) {
          for (let u = x; u < x + 8; u++) {
            for (let c = 0; c < 3; c++) {
              const off = d[(v * w + u) * 4 + c] - q.palette[q.frames[0][v * w + u] * 3 + c];
              e[c] += off;
              sum += off * off;
            }
          }
        }
        for (const s of e) worst = Math.max(worst, Math.abs(s / 64));
      }
    }
    assert.ok(worst < block, `block error ${worst}`);
    assert.ok(Math.sqrt(sum / (w * h * 3)) < single, `pixel error ${Math.sqrt(sum / (w * h * 3))}`);
  }
});

test('a still background keeps its colours while something moves', () => {
  const back = noisyClip(96, 96, 1).frames[0];
  const frames = Array.from({ length: 10 }, (_, f) => {
    const g = back.slice();
    for (let y = 30; y < 50; y++) for (let x = f * 6; x < f * 6 + 20; x++) g.set([x * 2, y * 4, f * 20, 255], (y * 96 + x) * 4);
    return g;
  });
  const q = quantize(clipOf(96, 96, frames));
  for (const ix of q.frames) assert.deepEqual(ix.subarray(0, 96 * 30), q.frames[0].subarray(0, 96 * 30));
});

test('soft edges of a many-coloured picture stay soft', { skip }, async () => {
  const w = 200, h = 200;
  const d = photo(w, h);
  for (let y = 0, i = 3; y < h; y++) for (let x = 0; x < w; x++, i += 4) d[i] = Math.max(0, Math.min(255, (90 - Math.hypot(x - 100, y - 100)) * 25));
  const [got] = pillow([await png({ w, h, d }, {}, env)]);
  let worst = 0;
  for (let i = 3; i < d.length; i += 4) worst = Math.max(worst, Math.abs(got.frames[0][i] - d[i]));
  assert.ok(worst < 40, `alpha error ${worst}`);
});

test('60 frames of 512 x 512', { skip }, async () => {
  const clip = flatClip(512, 512, 60);
  const [got] = pillow([await gif(clip, {}, env)]);
  sameMovie(got, clip);
});

const LIMITS = {
  'discord emoji': { type: 'gif', bytes: 262144, w: 128, h: 128 },
  'discord sticker': { type: 'apng', bytes: 524288, w: 320, h: 320, seconds: 5 },
  slack: { type: 'gif', bytes: 131072, w: 128, h: 128, frames: 50 },
  twitch: { type: 'gif', bytes: 1048576, w: 112, h: 112, frames: 60 },
};
const sources = { noisy: noisyClip(256, 256, 60), flat: flatClip(256, 256, 60) };
sources.noisy.delays.fill(100); // six seconds, over the sticker limit

for (const [place, limits] of Object.entries(LIMITS)) {
  for (const rounds of [2, 12]) {
    test(`fit: ${place} in ${rounds} rounds`, { skip }, async () => {
      let calls = 0;
      const counting = { ...env, deflate: (u8, level) => { calls++; return env.deflate(u8, level); } };
      for (const [name, clip] of Object.entries(sources)) {
        const r = await fit(clip, limits, { rounds }, counting);
        assert.ok(r.bytes.length <= limits.bytes);
        const [got] = pillow([r.bytes]);
        assert.ok(got.w <= limits.w && got.h <= limits.h);
        if (limits.type === 'apng') assert.deepEqual([got.w, got.h], [320, 320]);
        assert.equal(got.type, limits.type === 'gif' ? 'GIF' : 'PNG');
        assert.ok(got.frames.length <= (limits.frames ?? 60));
        assert.ok(got.ms.reduce((a, b) => a + b, 0) <= (limits.seconds ?? 6) * 1000);
        assert.equal(r.clip.w, got.w);
        if (name === 'flat') assert.ok(got.frames.length >= 50, 'an easy clip keeps its frames');
        if (process.env.VERBOSE) console.log(place, rounds, name, r.bytes.length, `${got.w}px`, `${got.frames.length} frames`);
      }
    });
  }
}

test('fit: a sticker never runs longer than its five seconds', { skip }, async () => {
  const limits = { ...LIMITS['discord sticker'], w: 32, h: 32 };
  for (const [count, ms] of [[300, 20], [65, 119], [251, 20], [400, 30], [2, 9000]]) {
    const clip = flatClip(32, 32, count);
    clip.delays.fill(ms);
    const r = await fit(clip, limits, {}, env), [got] = pillow([r.bytes]);
    const all = got.ms.reduce((a, b) => a + b, 0);
    assert.ok(all <= 5000 && all >= 4990, `${count} x ${ms}: ${all}`);
    assert.ok(got.ms.every((t) => t >= 20), `${count} x ${ms}: ${Math.min(...got.ms)}`);
  }
});

test('fit: keeps a clip that already fits, and says so when nothing helps', { skip }, async () => {
  const clip = flatClip(100, 60, 8);
  const r = await fit(clip, { bytes: 262144, w: 128, h: 128 }, { rounds: 2 }, env);
  assert.equal(r.clip.w, 100);
  assert.equal(r.clip.frames.length, 8);
  const wide = await fit(clip, { type: 'apng', bytes: 524288, w: 320, h: 320 }, {}, env);
  const [got] = pillow([wide.bytes]);
  assert.deepEqual([got.w, got.h, got.frames[0][3]], [320, 320, 0]);
  await assert.rejects(fit(noisyClip(64, 64, 4), { bytes: 60 }, { rounds: 3 }, env), (e) => e.status === 422);
});
