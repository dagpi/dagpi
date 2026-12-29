// The compiled loops of effects/shared/filter.js give the same bytes as the JavaScript ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bytes, kernel, start, stop } from '../engine/kernel/index.js';
import { effects, read, run } from '../engine/index.js';
import { picture } from '../engine/core/pixels.js';
import { samples, sampleParams } from './samples.mjs';
import { env, root } from './env.mjs';

const file = process.env.KERNEL ?? join(root, 'engine/kernel/kernel.wasm');
const module = existsSync(file) ? new WebAssembly.Module(readFileSync(file)) : null;
const ready = module && WebAssembly.Module.exports(module).some(e => e.name === 'fx_soften');
const skip = ready ? false : 'this kernel has no filter functions';

// Two copies of the module: the noise is made once and kept.
const plain = await import('../engine/effects/shared/filter.js?plain'), fast = await import('../engine/effects/shared/filter.js?fast');

// start() with every function counted, and old memory full of rubbish.
const calls = {};
function begin() {
  const Real = WebAssembly.Instance;
  WebAssembly.Instance = function (m, imports) {
    const real = new Real(m, imports).exports, exports = {};
    for (const [name, f] of Object.entries(real)) {
      exports[name] = typeof f === 'function' ? (...a) => { calls[name] = (calls[name] || 0) + 1; return f(...a); } : f;
    }
    return { exports };
  };
  try { start(module); } finally { WebAssembly.Instance = Real; }
  bytes().fill(0xa7, kernel().__heap_base.value);
}

function dice(seed) {
  const next = () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  next.int = (a, b) => a + Math.floor(next() * (b - a + 1));
  next.of = list => list[next.int(0, list.length - 1)];
  return next;
}

const SIDES = [1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 16, 17, 31, 32, 40, 63];

function plane(rnd, n, kind = rnd.int(0, 4)) {
  const p = new Float32Array(n);
  for (let i = 0; i < n; i++) p[i] = kind === 0 ? rnd() : kind === 1 ? rnd() * 3 - 1 : kind === 2 ? rnd.int(0, 1) : kind === 3 ? 0.4 + rnd() * 0.02 : i / n;
  return p;
}

// Noise, smooth colour, or flat patches; opaque, soft or mostly see-through.
function photo(rnd, w, h) {
  const d = new Uint8ClampedArray(w * h * 4), kind = rnd.int(0, 2), see = rnd.int(0, 3), colours = Array.from({ length: 5 }, () => [rnd.int(0, 255), rnd.int(0, 255), rnd.int(0, 255)]);
  let held = 0;
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    if (kind === 2 && rnd() < 0.08) held = rnd.int(0, 4);
    for (let c = 0; c < 3; c++) d[o + c] = kind === 0 ? rnd() * 256 : kind === 1 ? 128 + 90 * Math.sin(i / (9 + c)) + rnd() * 9 : colours[held][c];
    d[o + 3] = see < 2 ? 255 : see === 2 ? rnd() * 256 : rnd.of([0, 0, 127, 128, 255]);
  }
  return picture(w, h, d);
}

const whole = rnd => ({ w: rnd.of(SIDES), h: rnd.of(SIDES) });
const JOBS = {
  grey: rnd => { const { w, h } = whole(rnd), a = photo(rnd, w, h), under = rnd.of([1, 0, 0.5]); return f => f.grey(a, under); },
  soften: rnd => {
    const { w, h } = whole(rnd), p = plane(rnd, w * h), r = rnd.of([0.4, 0.5, 1, 1, 1.5, 2, 3, 5, 12, 40, 200, rnd() * 9]), n = rnd.int(1, 3);
    return f => { const q = p.slice(), back = f.soften(q, w, h, r, n); assert.equal(back, q); return q; };
  },
  slopes: rnd => { const { w, h } = whole(rnd), p = plane(rnd, w * h); return f => f.slopes(p, w, h); },
  strength: rnd => { const n = rnd.int(1, 99), gx = plane(rnd, n), gy = plane(rnd, n); return f => f.strength({ gx, gy }); },
  share: rnd => { const p = plane(rnd, rnd.int(0, 300)), q = rnd.of([0, 0.02, 0.5, 0.97, 1, rnd()]), top = rnd.of([1, 1, 2.5]); return f => [f.share(p, q, top)]; },
  level: rnd => {
    const p = plane(rnd, rnd.int(1, 300)), o = rnd.of([undefined, { lo: 0.02, hi: 0.98, least: 0.6 }, { lo: 0.005, hi: 0.995, least: 0.1 }]);
    return f => { const q = p.slice(); assert.equal(f.level(q, o), q); return q; };
  },
  grain: rnd => { const n = rnd.of([1, 300, 80000]), at = rnd.of([0, 0.5, 0.99999, rnd()]); return f => f.grain(n, () => at); },
  pull: rnd => {
    const { w, h } = whole(rnd), a = photo(rnd, w, h), n = rnd.int(1, 200), out = photo(rnd, n, 1).d;
    const spot = side => { const p = new Float32Array(n), kind = rnd.int(0, 2); for (let i = 0; i < n; i++) p[i] = kind === 0 ? i % side + 0.5 : kind === 1 ? rnd() * side : rnd() * side * 2 - side / 2; return p; };
    const sx = spot(w), sy = spot(h);
    return f => { const o = out.slice(); f.pull(a, o, sx, sy); return o; };
  },
  calm: rnd => { const { w, h } = whole(rnd), a = photo(rnd, w, h), r = rnd.of([1, 2, 3, 3, 4, 6, 7, 15]); return f => f.calm(a, r); },
  tent: rnd => { const { w, h } = whole(rnd), a = photo(rnd, w, h); return f => f.tent(a); },
  lines: rnd => {
    const { w, h } = whole(rnd), p = plane(rnd, w * h), r = rnd.of([0.1, 0.3, 1, 1.5, 3, 9, rnd() * 5]), o = rnd.of([undefined, { from: 0.012, to: 0.1 }, { from: 0.03, to: 0.03 }]);
    return f => { const q = p.slice(), out = f.lines(q, w, h, r, o); assert.deepEqual(q, p); return out; };
  },
  dominant: rnd => { const { w, h } = whole(rnd), a = photo(rnd, w, h), n = rnd.int(1, 7); return f => f.dominant(a, n); },
};

function compare(name, jobs) {
  stop();
  const want = jobs.map(job => job(plain));
  begin();
  const before = calls[`fx_${name}`] || 0;
  jobs.forEach((job, i) => assert.deepEqual(job(fast), want[i], `${name}, job ${i}`));
  stop();
  return (calls[`fx_${name}`] || 0) - before;
}

for (const name in JOBS) test(`${name}: random input`, { skip }, () => {
  const rnd = dice(name.length * 7919 + name.charCodeAt(0)), n = name === 'grain' ? 40 : 700;
  const used = compare(name, Array.from({ length: n }, () => JOBS[name](rnd)));
  if (name === 'grain') assert.equal(calls.fx_noise, 1);
  else if (name === 'dominant') assert.ok(calls.fx_settle >= n && calls.fx_runs >= n);
  else assert.ok(used > n * 0.8, `fx_${name} ran ${used} times`);
});

test('photos, and pixels that do not start at a whole word', { skip }, async () => {
  const pics = [picture(256, 256, samples.square.frames[0]), picture(400, 120, samples.wide.frames[0]), picture(200, 200, samples.clear.frames[0])];
  for (const name of ['avatar-256.jpg', 'avatar-128.png']) {
    const clip = await read(new Uint8Array(readFileSync(join(root, 'test/fixtures', name))), env, { max: 256, maxFrames: 1, limits: { bytes: 2 << 20, side: 1024 } });
    pics.push(picture(clip.w, clip.h, clip.frames[0]));
  }
  const odd = new Uint8ClampedArray(pics[1].d.length + 1);
  odd.set(pics[1].d, 1);
  pics.push(picture(400, 120, odd.subarray(1)));
  for (const a of pics) {
    const { w, h } = a, l = plain.grey(a);
    for (const r of [2, 3, 6]) assert.equal(compare('calm', [f => f.calm(a, r)]), 1);
    compare('tent', [f => f.tent(a), f => f.tent(f.tent(a))]);
    compare('soften', [1, 5, 40].map(r => f => f.soften(l.slice(), w, h, r)));
    compare('lines', [f => f.lines(l, w, h, 1), f => f.lines(l, w, h, 1.5, { from: 0.012, to: 0.1 })]);
    compare('level', [f => f.level(l.slice())]);
    compare('slopes', [f => f.slopes(l, w, h), f => f.strength(f.slopes(l, w, h))]);
    compare('dominant', [f => f.dominant(a, 6)]);
  }
});

test('a picture too large for the kernel falls back', { skip }, () => {
  const w = 3400, h = 3100, a = picture(w, h);
  for (let i = 0; i < a.d.length; i++) a.d[i] = i * 7919 >> 5;
  assert.equal(compare('grey', [f => f.grey(a)]), 0);
  assert.equal(compare('tent', [f => f.tent(a)]), 0);
});

test('effects that filter give the same picture', { skip }, async () => {
  const list = ['ascii', 'charcoal', 'colors', 'comic', 'deepfry', 'hog', 'magik', 'neon', 'night', 'paint', 'poster', 'rainbow', 'sepia', 'sobel', 'swirl', 'triangle'].map(n => effects.get(n)).filter(Boolean);
  assert.ok(list.length > 12);
  const make = async () => {
    const out = [];
    for (const e of list) for (const s of [samples.square, samples.clear, samples.tall]) {
      const r = await run([e.name], [s, s].slice(0, e.people || 1), sampleParams(e), env, { target: 'api' });
      out.push(Buffer.from(r.bytes ?? r.data ?? r.u8 ?? r));
    }
    return out;
  };
  stop();
  const want = await make();
  begin();
  const got = await make();
  stop();
  want.forEach((w, i) => { assert.ok(w.length > 100); assert.ok(w.equals(got[i]), list[i / 3 | 0].name); });
});
