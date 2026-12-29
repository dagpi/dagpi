// The stage drawn by the kernel against the stage drawn by JavaScript, byte for byte.
//   KERNEL=file.wasm node --test test/kernel-stage.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { load } from '../engine/core/art.js';
import { hash, picture, random } from '../engine/core/pixels.js';
import { settle, Stage } from '../engine/core/stage.js';
import { kernel, lend, start, stop } from '../engine/kernel/index.js';
import { env, root } from './env.mjs';
import { samples } from './samples.mjs';

const module = new WebAssembly.Module(readFileSync(process.env.KERNEL ?? join(root, 'engine/kernel/kernel.wasm')));

// Every call into the kernel is counted, so a test cannot pass by quietly drawing in JavaScript twice.
const calls = {}, Real = WebAssembly.Instance;
WebAssembly.Instance = class {
  constructor(...args) {
    this.exports = {};
    for (const [name, f] of Object.entries(new Real(...args).exports)) {
      this.exports[name] = typeof f !== 'function' ? f : (...a) => { calls[name] = (calls[name] || 0) + 1; return f(...a); };
    }
  }
};
after(() => { stop(); WebAssembly.Instance = Real; });

const count = name => calls[name] || 0;

/** go(check) draws and calls check(stage or bytes, what) after every step. */
function same(go, ...names) {
  const want = [], before = names.map(count);
  stop();
  go((s, what) => want.push([hash(s.d ?? s), what]));
  start(module);
  let i = 0;
  go((s, what) => {
    const [h, first] = want[i++];
    if (h !== hash(s.d ?? s)) assert.fail(`step ${i} differs: ${JSON.stringify(what ?? first)}`);
  });
  stop();
  assert.equal(i, want.length);
  names.forEach((n, k) => assert.ok(count(n) > before[k], `${n} was never called`));
  return i;
}

// kind 0: solid, 1: any alpha, 2: a drawing, mostly empty with soft edges, 3: empty
function texture(w, h, kind, rnd) {
  const p = picture(w, h), cx = rnd() * w, cy = rnd() * h, r = rnd() * Math.min(w, h) * 0.6 + 1, coarse = rnd() < 0.5;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const k = kind === 2 ? Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy))) : 1;
    if (kind === 3 || k === 0) continue;
    for (let c = 0; c < 3; c++) p.d[i + c] = coarse ? (x * 3 + y * (c + 1)) & 255 : rnd() * 256;
    p.d[i + 3] = kind === 1 ? [0, 255, rnd() * 256, 1, 254][rnd() * 5 | 0] : k * 255;
  }
  return p;
}
const backdrop = (w, h, rnd) => {
  const s = new Stage(w, h), kind = rnd() * 4 | 0;
  if (kind) s.d.set(texture(s.w, s.h, kind - 1, rnd).d);
  return s;
};
const colour = rnd => [rnd() * 255, rnd() * 255, rnd() * 255, rnd() < 0.5 ? 1 : rnd()];
const pick = (rnd, ...list) => list[rnd() * list.length | 0];

test('thousands of random pictures', () => {
  let n = 0;
  for (let seed = 1; seed <= 30; seed++) {
    n += same(check => {
      const rnd = random(seed), side = () => pick(rnd, 1, 2, 3, 5, 8, 33, 64, 100) + (rnd() * 4 | 0);
      const pics = Array.from({ length: 12 }, (_, i) => { const p = texture(side(), side(), i % 4, rnd); return i % 3 ? settle(p) : p; });
      let s;
      for (let i = 0; i < 200; i++) {
        if (i % 25 === 0) s = backdrop(1 + rnd() * 90, 1 + rnd() * 90, rnd);
        const pic = pics[rnd() * 12 | 0], place = size => (rnd() < 0.3 ? Math.round(rnd() * size - size / 4) : rnd() * size * 1.4 - size * 0.4);
        const o = { x: place(s.w), y: place(s.h) };
        if (rnd() < 0.8) { o.w = pick(rnd, rnd() * 120, rnd() * 20, pic.w, pic.w * 2, Math.ceil(rnd() * 60), 0.4); o.h = pick(rnd, rnd() * 120, rnd() * 20, pic.h, o.w, 0.7); }
        if (rnd() < 0.5) { o.rot = pick(rnd, rnd() * 7 - 3.5, Math.PI / 2, Math.PI, 1e-3); o.cx = rnd() * 2 - 0.5; o.cy = rnd() * 2 - 0.5; }
        if (rnd() < 0.4) o.flip = pick(rnd, true, 'h', 'v', 'hv');
        if (rnd() < 0.4) o.alpha = rnd() * 1.1;
        if (rnd() < 0.5) o.mask = pick(rnd, 'circle', 'round', pics[rnd() * 12 | 0]);
        if (rnd() < 0.3) o.tint = colour(rnd);
        if (rnd() < 0.3) o.crop = [rnd() * pic.w / 2, rnd() * pic.h / 2, rnd() * pic.w + 0.1, rnd() * pic.h + 0.1];
        s.image(pic, o);
        check(s, { ...o, mask: typeof o.mask === 'object' ? !!o.mask : o.mask, pic: [pic.w, pic.h], stage: [s.w, s.h] });
      }
    }, 'st_level', 'st_image');
  }
  assert.equal(n, 6000);
});

test('pictures copied pixel for pixel', () => {
  same(check => {
    const rnd = random(5);
    for (let i = 0; i < 1500; i++) {
      const pic = texture(1 + rnd() * 40 | 0, 1 + rnd() * 40 | 0, i % 4, rnd), s = backdrop(1 + rnd() * 40, 1 + rnd() * 40, rnd);
      if (rnd() < 0.4) settle(pic);
      const o = { x: rnd() * 60 - 30 | 0, y: rnd() * 60 - 30 | 0 };
      if (rnd() < 0.5) o.crop = [rnd() * 9 - 3 | 0, rnd() * 9 - 3 | 0, 1 + rnd() * 30 | 0, 1 + rnd() * 30 | 0];
      check(s.image(pic, o), o);
    }
  }, 'st_copy');
});

test('thousands of random quads', () => {
  for (let seed = 1; seed <= 12; seed++) same(check => {
    const rnd = random(seed), side = () => pick(rnd, 1, 2, 7, 64, 130, 256) + (rnd() * 3 | 0);
    const pics = Array.from({ length: 8 }, (_, i) => { const p = texture(side(), side(), i % 4, rnd); return i % 3 ? settle(p) : p; });
    let s;
    for (let i = 0; i < 250; i++) {
      if (i % 25 === 0) s = backdrop(1 + rnd() * 100, 1 + rnd() * 100, rnd);
      const pic = pics[rnd() * 8 | 0], n = () => rnd() * 160 - 40, x = n(), y = n(), w = n(), h = n(), e = () => rnd() * 24;
      const q = pick(rnd, Array.from({ length: 8 }, n), [x, y, x + w, y, x + w, y + h, x, y + h], [x, y, x + w + e(), y + e(), x + w + e(), y + h + e(), x + e(), y + h], [x, y, x + w, y + 9, x + w, y + 9, x, y + h]);
      const o = { alpha: rnd() < 0.5 ? 1 : rnd(), shade: rnd() < 0.5 ? 0 : rnd() };
      if (rnd() < 0.3) o.crop = [rnd() * pic.w / 2, rnd() * pic.h / 2, rnd() * pic.w / 2 + 0.1, rnd() * pic.h / 2 + 0.1];
      check(s.quad(pic, q, o), { q, ...o, pic: [pic.w, pic.h] });
    }
  }, 'st_warp');
});

test('thousands of random shapes', () => {
  for (let seed = 1; seed <= 16; seed++) same(check => {
    const rnd = random(seed);
    let s;
    for (let i = 0; i < 400; i++) {
      if (i % 25 === 0) s = backdrop(1 + rnd() * 110, 1 + rnd() * 110, rnd);
      const n = () => (rnd() < 0.2 ? Math.round(rnd() * 160 - 30) : rnd() * 160 - 30), size = () => pick(rnd, rnd() * 3, rnd() * 30, rnd() * 140, 0, Math.round(rnd() * 50));
      const o = { fill: rnd() < 0.7 ? colour(rnd) : null, stroke: rnd() < 0.6 ? colour(rnd) : null, width: pick(rnd, 1, rnd(), rnd() * 12), alpha: rnd() < 0.6 ? 1 : rnd() };
      const kind = i % 5, args = kind < 2 ? [n(), n(), size(), size()] : kind === 2 ? [n(), n(), size(), size(), rnd() * 30] : [Array.from({ length: (1 + rnd() * 7 | 0) * 2 }, n)];
      s[['rect', 'ellipse', 'round', 'line', 'poly'][kind]](...args, o);
      check(s, { kind, args, ...o });
    }
  }, 'st_rect', 'st_ellipse', 'st_outline', 'st_stroke');
});

test('avatars, sprites and drawings as the effects use them', async () => {
  const packs = await Promise.all([256, 512].map(size => load(['petpet/hand', 'jail/bars', 'shared/hand-grip-left'], env, size)));
  same(check => {
    for (const name of ['square', 'wide', 'tall', 'clear', 'dot']) for (const side of [128, 256]) for (const art of packs) {
      const { w, h, frames } = samples[name], pic = settle({ w, h, d: frames[0] }), s = new Stage(side, side, { art });
      for (let i = 0; i < 6; i++) {
        s.clear(i % 2 ? null : '#bfe3f3');
        check(s.image(pic, { x: side * 0.1, y: 3 * i, w: side * 0.8, h: side * (0.8 - i / 30), mask: i % 3 ? 'circle' : null }), [name, i]);
        check(s.art('petpet/hand', { x: side * 0.13, y: i, w: side * 0.86, rot: 0.12 - i / 20, cx: 0.75, cy: 0.36, flip: i === 3 }), [name, 'hand', i]);
        check(s.art('jail/bars'), [name, 'bars', i]);
        check(s.art('shared/hand-grip-left', { x: -i, y: 40, w: side * 0.7, alpha: 0.8 }), [name, 'grip', i]);
        check(s.quad(pic, [9, 9, side - 9, 4 * i, side - 20, side - 9, 5, side - 4 * i], { shade: i / 9 }), [name, 'quad', i]);
      }
    }
  }, 'st_image', 'st_warp');
});

test('a stage drawn on itself, layers and changing pictures', () => {
  same(check => {
    const rnd = random(3), s = backdrop(50, 40, rnd), l = s.layer(20, 30);
    for (let i = 0; i < 60; i++) {
      check(s.image(s, { x: 3.5, y: 2, w: 40, h: 30, rot: 0.1 }), 'self');
      check(s.quad(s, [2, 2, 48, 5, 40, 38, 6, 30]), 'self quad');
      l.clear(colour(rnd)).ellipse(9, 9, 6, 6, { fill: colour(rnd) });
      check(s.image(l, { x: i, y: 4, w: 13, h: 17, mask: i % 2 ? l : 'round' }), 'layer');
    }
  });
});

test('what the kernel keeps survives a full memory', () => {
  const seen = new Set();
  same(check => {
    const rnd = random(8), pics = Array.from({ length: 9 }, (_, i) => settle(texture(700, 640, i % 3, rnd)));
    for (let i = 0; i < 40; i++) {
      const s = backdrop(120, 90, rnd), a = pics[i % 9], b = pics[(i * 3 + 1) % 9], now = {};
      if (kernel()) { lend(now, new Uint8Array(0)); seen.add(now.lentAt); }
      check(s.image(a, { w: 90 + i, h: 40 + i, mask: b }), i);
      check(s.quad(b, [3, 4, 110, 9, 100, 80, 8, 70 + i % 9]), i);
    }
  }, 'st_warp');
  assert.ok(seen.size > 1, 'the memory never filled up');
});

test('numbers beyond all bounds take the JavaScript way', () => {
  same(check => {
    const rnd = random(2), s = new Stage(40, 40), pic = texture(9, 9, 1, rnd);
    s.image(pic, { x: -1e12, w: 2e12, h: 30 }); check(s, 'wide');
    s.quad(pic, [-1e9, 0, 1e9, 3, 30, 1e9, 4, 30]); check(s, 'quad');
    s.poly([-1e8, 5, 1e8, 9, 20, 30], { fill: 0x336699, stroke: 0, width: 2 }); check(s, 'poly');
    s.ellipse(1e8, 20, 1e8, 1e8, { fill: 0xff0000 }); check(s, 'ellipse');
    assert.throws(() => s.poly([0, 0, 5, NaN, 4, 4], { fill: 0 }), TypeError);
    assert.throws(() => s.line([0, 0, undefined, 4], { stroke: 0 }), TypeError);
  });
});
