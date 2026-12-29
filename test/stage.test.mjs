import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from '../engine/core/art.js';
import { EngineError } from '../engine/core/error.js';
import { parse } from '../engine/core/params.js';
import { blur, contain, cover, ease, hash, mix, picture, random, resize, rgba } from '../engine/core/pixels.js';
import { settle, Stage } from '../engine/core/stage.js';
import { env } from './env.mjs';

const noise = (w, h, seed = 1, alpha = false) => {
  const rnd = random(seed), p = picture(w, h);
  for (let i = 0; i < p.d.length; i++) p.d[i] = i % 4 === 3 && !alpha ? 255 : rnd() * 256;
  return p;
};
const flat = (w, h, c) => {
  const p = picture(w, h);
  for (let i = 0; i < p.d.length; i += 4) p.d.set(c, i);
  return p;
};
const at = (s, x, y) => Array.from(s.d.subarray((y * s.w + x) * 4, (y * s.w + x) * 4 + 4));
const near = (a, b, by, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${what}: ${a} against ${b}`));
const ink = s => { let n = 0; for (let i = 3; i < s.d.length; i += 4) n += s.d[i]; return n / 255; };

// Straight alpha "over", in plain floating point.
const over = (d, s) => {
  const sa = s[3] / 255, da = d[3] / 255, a = sa + da * (1 - sa);
  return a === 0 ? [0, 0, 0, 0] : [0, 1, 2].map(k => (s[k] * sa + d[k] * da * (1 - sa)) / a).concat(a * 255);
};

test('a plain copy is exact and is clipped at every side', () => {
  const p = noise(20, 14), s = new Stage(20, 14);
  assert.deepEqual(s.image(p).d, p.d);
  for (const [x, y] of [[-7, -5], [9, 6], [-7, 6], [9, -5], [40, 0], [0, -40]]) {
    const t = new Stage(20, 14).image(p, { x, y });
    for (let j = 0; j < 14; j++) for (let i = 0; i < 20; i++) {
      const u = i - x, v = j - y, inside = u >= 0 && v >= 0 && u < 20 && v < 14;
      assert.deepEqual(at(t, i, j), inside ? Array.from(p.d.subarray((v * 20 + u) * 4, (v * 20 + u) * 4 + 4)) : [0, 0, 0, 0]);
    }
  }
});

test('mirroring and the slow path keep whole pixels exact', () => {
  const p = noise(16, 10, 3);
  const h = new Stage(16, 10).image(p, { flip: true }), v = new Stage(16, 10).image(p, { flip: 'v' });
  for (let y = 0; y < 10; y++) for (let x = 0; x < 16; x++) {
    assert.deepEqual(at(h, 15 - x, y), at(p, x, y));
    assert.deepEqual(at(v, x, 9 - y), at(p, x, y));
  }
  const half = new Stage(16, 10).image(p, { rot: Math.PI });
  for (let y = 0; y < 10; y++) for (let x = 0; x < 16; x++) near(at(half, 15 - x, 9 - y), at(p, x, y), 2, 'half turn');
});

test('semi-transparent pixels blend like the reference on any background', () => {
  const src = noise(64, 64, 5, true), under = noise(64, 64, 6, true);
  for (const alpha of [1, 0.4]) {
    const s = new Stage(64, 64);
    s.d.set(under.d);
    s.image(src, { alpha });
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const c = at(src, x, y), want = over(at(under, x, y), [c[0], c[1], c[2], c[3] * alpha]), got = at(s, x, y);
      // Eight bit premultiplied colour gets coarser as alpha falls; what is seen is colour times alpha.
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k] - want[k]) * want[3] / 255 <= 1.6, `${got} against ${want}`);
      assert.ok(Math.abs(got[3] - want[3]) <= 1.1);
    }
  }
});

test('a flat colour stays exactly that colour through every path', () => {
  const c = [30, 199, 77, 255], p = flat(37, 23, c);
  const draw = {
    scaled: s => s.image(p, { x: 3.3, y: 4.7, w: 61.4, h: 22.9 }),
    reduced: s => s.image(p, { x: 3, y: 4, w: 15, h: 9 }),
    turned: s => s.image(p, { x: 20, y: 20, rot: 0.7 }),
    circle: s => s.image(p, { x: 8, y: 8, w: 50, h: 50, mask: 'circle' }),
    quad: s => s.quad(p, [10, 10, 60, 14, 52, 66, 5, 58]),
    ellipse: s => s.ellipse(40, 40, 22, 17, { fill: c.slice(0, 3) }),
    line: s => s.line([5, 5, 60, 70], { stroke: c.slice(0, 3), width: 9 }),
    poly: s => s.poly([5, 5, 70, 20, 30, 70], { fill: c.slice(0, 3) }),
  };
  for (const [name, f] of Object.entries(draw)) {
    const s = new Stage(80, 80);
    f(s);
    let full = 0;
    for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
      const g = at(s, x, y);
      if (g[3] === 255) { full++; assert.deepEqual(g, c, name); } else if (g[3] > 40) near(g.slice(0, 3), c, 5, name);
    }
    assert.ok(full > 80, name);
  }
});

test('shapes cover the area they should', () => {
  const s = () => new Stage(100, 100), k = { fill: 0 };
  const close = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got} against ${want}`);
  close(ink(s().rect(10.25, 20.5, 30.5, 40.25, k)), 30.5 * 40.25, 1, 'rect');
  close(ink(s().rect(-10, -10, 30, 30, k)), 400, 0.01, 'clipped rect');
  close(ink(s().rect(50, 50, -20, -10, k)), 200, 0.01, 'negative rect');
  close(ink(s().rect(20, 20, 40, 40, { stroke: 0, width: 4 })), 44 * 44 - 36 * 36, 1, 'frame');
  close(ink(s().round(10, 10, 60, 40, 12, k)), 2400 - (4 - Math.PI) * 144, 3, 'round corners');
  close(ink(s().ellipse(50, 50, 30, 30, k)), Math.PI * 900, 6, 'circle');
  close(ink(s().ellipse(50, 50, 40, 15, k)), Math.PI * 600, 6, 'ellipse');
  close(ink(s().ellipse(50, 50, 45, 5, k)), Math.PI * 225, 4, 'slim ellipse');
  close(ink(s().ellipse(50.3, 50.6, 0.6, 0.6, k)), Math.PI * 0.36, 0.15, 'speck');
  close(ink(s().ellipse(50, 50, 30, 30, { stroke: 0, width: 6 })), Math.PI * (33 ** 2 - 27 ** 2), 6, 'ring');
  close(ink(s().poly([10, 10, 90, 10, 50, 90], k)), 3200, 1, 'triangle');
  close(ink(s().poly([50, 90, 90, 10, 10, 10], k)), 3200, 1, 'triangle the other way round');
  close(ink(s().poly([-50, 50, 50, -50, 150, 50, 50, 150], k)), 10000, 0.01, 'larger than the stage');
  close(ink(s().line([20, 20, 80, 60], { stroke: 0, width: 6 })), Math.hypot(60, 40) * 6 + Math.PI * 9, 5, 'line');
  close(ink(s().line([20, 50, 80, 50], { stroke: 0, width: 0.3 })), 60 * 0.3, 1.2, 'hair line');
  close(ink(s().image(noise(40, 40), { x: 30, y: 30, rot: 0.5 })), 1600, 8, 'turned picture');
  close(ink(s().image(noise(40, 40), { x: 30.4, y: 30.7 })), 1600, 1, 'shifted picture');
  close(ink(s().image(noise(80, 80), { x: 10, y: 10, mask: 'circle' })), Math.PI * 1600, 8, 'round picture');
});

test('a joint in a see-through line is not darker than the line', () => {
  const s = new Stage(60, 60).line([10, 10, 30, 40, 50, 10, 10, 10], { stroke: '#ff0000', width: 8, alpha: 0.5 });
  let most = 0;
  for (let i = 3; i < s.d.length; i += 4) most = Math.max(most, s.d[i]);
  assert.equal(most, 128);
});

test('neighbouring quads leave no seam and all corners land', () => {
  const p = flat(32, 32, [200, 60, 20, 255]), s = new Stage(120, 90);
  const a = [10.3, 8.1, 55.7, 20.2, 52.4, 77.7, 12.9, 82.2], b = [55.7, 20.2, 108.6, 9.4, 104.4, 84.9, 52.4, 77.7];
  s.quad(p, a).quad(p, b);
  for (let y = 24; y < 74; y++) for (let x = 20; x < 98; x++) assert.equal(at(s, x, y)[3], 255, `hole at ${x}, ${y}`);
  // A picture with one colour per corner shows which way it is mapped.
  const c = picture(2, 2, new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 255, 255, 0, 255, 0, 0, 255, 255]));
  const q = new Stage(100, 100).quad(c, [10, 10, 80, 20, 90, 90, 5, 70]);
  near(at(q, 14, 14), [255, 0, 0, 255], 60, 'top left');
  near(at(q, 76, 24), [0, 255, 0, 255], 60, 'top right');
  near(at(q, 85, 84), [0, 0, 255, 255], 60, 'bottom right');
  near(at(q, 10, 66), [255, 255, 0, 255], 60, 'bottom left');
  near(at(new Stage(100, 100).quad(p, [10, 10, 80, 10, 80, 80, 10, 80], { shade: 0.5 }), 40, 40), [100, 30, 10, 255], 1, 'shade');
});

test('odd quads draw something sensible or nothing, never fail', () => {
  const p = noise(16, 16);
  assert.ok(ink(new Stage(50, 50).quad(p, [5, 5, 45, 5, 25, 45, 25, 45])) > 700); // a triangle
  assert.ok(ink(new Stage(50, 50).quad(p, [45, 5, 5, 5, 5, 45, 45, 45])) > 1500); // seen from behind
  assert.equal(ink(new Stage(50, 50).quad(p, [5, 5, 45, 45, 25, 25, 15, 15])), 0); // no area
  assert.equal(ink(new Stage(50, 50).quad(p, [105, 5, 145, 5, 145, 45, 105, 45])), 0); // outside
  const rnd = random(9);
  for (let i = 0; i < 3000; i++) new Stage(24, 24).quad(p, Array.from({ length: 8 }, () => rnd() * 60 - 18), { alpha: rnd(), shade: rnd() });
});

test('shrinking averages instead of skipping', () => {
  const p = picture(128, 128);
  for (let y = 0, i = 0; y < 128; y++) for (let x = 0; x < 128; x++, i += 4) p.d.set((x + y) & 1 ? [255, 255, 255, 255] : [0, 0, 0, 255], i);
  for (const o of [{ w: 40, h: 40 }, { w: 40, h: 40, rot: 0.4 }, { w: 30, h: 90, mask: 'circle' }]) {
    const s = new Stage(100, 100).clear(0x808080).image(p, { x: 20, y: 5, ...o });
    for (let y = 15; y < 35; y++) for (let x = 30; x < 45; x++) near(at(s, x, y).slice(0, 3), [128, 128, 128], 12, JSON.stringify(o));
  }
  const q = new Stage(100, 100).clear(0x808080).quad(p, [40, 10, 60, 10, 90, 50, 10, 50]);
  for (let y = 12; y < 48; y++) near(at(q, 50, y).slice(0, 3), [128, 128, 128], 14, 'quad');
});

test('clear edges never pull in hidden colour', () => {
  const p = picture(40, 40);
  for (let y = 0, i = 0; y < 40; y++) for (let x = 0; x < 40; x++, i += 4) p.d.set(x < 20 ? [255, 255, 255, 255] : [0, 0, 0, 0], i);
  const list = [resize(p, 13, 13), resize(p, 97, 97), blur(p, 3), new Stage(50, 50).image(p, { w: 17.3, h: 21 }), new Stage(50, 50).image(p, { rot: 0.3 })];
  for (const s of list) for (let i = 0; i < s.d.length; i += 4) if (s.d[i + 3] > 8) assert.ok(s.d[i] >= 250, `grey ${s.d[i]} at alpha ${s.d[i + 3]}`);
});

test('tint, masks, crops, layers', () => {
  const p = noise(32, 32, 2);
  near(at(new Stage(32, 32).image(p, { tint: '#12608f' }), 9, 9), [0x12, 0x60, 0x8f, 255], 0, 'silhouette');
  const half = at(new Stage(32, 32).image(p, { tint: [255, 0, 0, 0.5] }), 9, 9), c = at(p, 9, 9);
  near(half, [(c[0] + 255) / 2, c[1] / 2, c[2] / 2, 255], 1, 'half tint');
  const mask = picture(2, 1, new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0])), m = new Stage(32, 32).image(p, { mask });
  assert.equal(at(m, 2, 16)[3], 255);
  assert.equal(at(m, 30, 16)[3], 0);
  assert.deepEqual(at(new Stage(8, 8).image(p, { crop: [12, 4, 8, 8] }), 3, 3), at(p, 15, 7));
  near(at(new Stage(16, 16).image(p, { crop: [12, 4, 8, 8], w: 16, h: 16, rot: 1e-9 }), 7, 7), at(new Stage(16, 16).image(p, { crop: [12, 4, 8, 8], w: 16, h: 16 }), 7, 7), 2, 'crop paths');
  const s = new Stage(20, 20), l = s.layer(10, 10);
  l.clear('#00ff00');
  assert.deepEqual(at(s.image(l, { x: 5, y: 5 }), 6, 6), [0, 255, 0, 255]);
  // Layers are reused and redrawn; an old reduced copy must not come back.
  l.clear('#0000ff');
  near(at(s.image(l, { x: 0, y: 0, w: 4, h: 4 }), 2, 2), [0, 0, 255, 255], 0, 'redrawn layer');
  assert.deepEqual(new Stage(9, 9).image(settle(noise(30, 30, 4)), { w: 7, h: 8 }).d, new Stage(9, 9).image(noise(30, 30, 4), { w: 7, h: 8 }).d);
});

test('wrong numbers are reported, empty sizes are not an error', () => {
  const s = new Stage(10, 10), p = noise(4, 4);
  assert.throws(() => s.image(p, { x: NaN }), TypeError);
  assert.throws(() => s.line([0, 0, undefined, 4], { stroke: 0 }), TypeError);
  assert.throws(() => s.poly([0, 0, 5, NaN, 4, 4], { fill: 0 }), TypeError);
  assert.throws(() => s.rect(0, 0, 5, undefined, { fill: 0 }), TypeError);
  assert.throws(() => s.rect(0, 0, 5, 5, { fill: 'reddish' }), TypeError);
  assert.throws(() => s.art('nope'), /not loaded/);
  s.image(p, { w: 0, h: 5 }).rect(1, 1, 0, 4, { fill: 0 }).ellipse(5, 5, 0, 3, { fill: 0 }).line([], { stroke: 0 }).poly([], { fill: 0, stroke: 0 });
  assert.equal(ink(s), 0);
});

test('thousands of random calls stay inside the stage and repeat exactly', () => {
  const go = () => {
    const rnd = random(77), s = new Stage(48, 40), p = noise(21, 17, 8, true), n = () => rnd() * 90 - 25;
    const c = () => [rnd() * 255, rnd() * 255, rnd() * 255, rnd()];
    for (let i = 0; i < 1500; i++) {
      s.image(p, { x: n(), y: n(), w: rnd() * 60, h: rnd() * 60, rot: rnd() < 0.5 ? 0 : rnd() * 7, alpha: rnd(), flip: rnd() < 0.5, mask: [null, 'circle', 'round', p][rnd() * 4 | 0], tint: rnd() < 0.3 ? c() : null });
      s.ellipse(n(), n(), rnd() * 30, rnd() * 30, { fill: c(), stroke: c(), width: rnd() * 9 });
      s.round(n(), n(), rnd() * 50, rnd() * 50, rnd() * 20, { fill: c(), stroke: c(), width: rnd() * 9 });
      s.line([n(), n(), n(), n(), n(), n()], { stroke: c(), width: rnd() * 9 });
      s.poly([n(), n(), n(), n(), n(), n(), n(), n()], { fill: c(), stroke: c(), width: rnd() * 3 });
      s.rect(n(), n(), rnd() * 50, rnd() * 50, { fill: c(), stroke: c(), width: rnd() * 5 });
    }
    return hash(s.d);
  };
  assert.equal(go(), go());
});

test('resize, cover and contain', () => {
  const p = noise(30, 20, 4);
  assert.deepEqual(resize(p, 30, 20).d, p.d);
  assert.notEqual(resize(p, 30, 20).d, p.d);
  const mean = q => { let n = 0; for (let i = 0; i < q.d.length; i += 4) n += q.d[i]; return n / q.d.length * 4; };
  for (const [w, h] of [[15, 10], [7, 5], [10, 20], [61, 47], [1, 1]]) {
    const q = resize(p, w, h);
    assert.deepEqual([q.w, q.h, q.d.length], [w, h, w * h * 4]);
    assert.ok(Math.abs(mean(q) - mean(p)) < 6, `${w} x ${h}`);
    for (let i = 3; i < q.d.length; i += 4) assert.equal(q.d[i], 255);
  }
  const c = cover(p, 10, 10), mid = resize(picture(20, 20, new Stage(20, 20).image(p, { x: -5 }).d), 10, 10);
  assert.deepEqual(c.d, mid.d);
  const k = contain(p, 12, 12);
  assert.deepEqual([at(k, 5, 0)[3], at(k, 5, 6)[3], at(k, 5, 11)[3]], [0, 255, 0]);
  for (const r of [0.5, 1.5, 4, 40]) near(at(blur(flat(33, 9, [9, 99, 199, 255]), r), 3, 3), [9, 99, 199, 255], 1, `blur ${r}`);
});

test('colour, chance and easing', () => {
  assert.deepEqual(rgba(0x12608f), [0x12, 0x60, 0x8f, 1]);
  assert.deepEqual(rgba('#fa0'), [255, 170, 0, 1]);
  assert.deepEqual(rgba([1, 2, 3, 0.5]), [1, 2, 3, 0.5]);
  assert.deepEqual(mix([0, 0, 0], [200, 100, 50], 0.5), [100, 50, 25, 1]);
  const a = random(5), b = random(5), list = Array.from({ length: 2000 }, a);
  assert.deepEqual(list, Array.from({ length: 2000 }, b));
  assert.ok(Math.abs(list.reduce((x, y) => x + y) / 2000 - 0.5) < 0.03);
  assert.equal(a.at(12), b.at(12));
  assert.notEqual(a.at(12), a.at(13));
  const u8 = Uint8Array.from({ length: 103 }, (_, i) => i * 7), odd = new Uint8Array(110);
  odd.set(u8, 1);
  assert.equal(hash(u8), hash(odd.subarray(1, 104)));
  assert.notEqual(hash(u8), hash(u8.subarray(0, 102)));
  for (const [name, f] of Object.entries(ease)) {
    assert.ok(Math.abs(f(0)) < 1e-9 && Math.abs(f(1) - 1) < 1e-9 && f(-3) === f(0) && f(9) === f(1), name);
  }
});

test('drawings come out of the pack in place', async () => {
  for (const size of [256, 512]) {
    const art = await load(['petpet/hand', 'jail/bars'], env, size), a = art.get('petpet/hand');
    assert.ok(a.y < 0.01 && a.y + a.h > 0.9 && a.pic.w <= size && a.pic.h <= size);
    const s = new Stage(200, 200, { art }), t = new Stage(200, 200, { art });
    s.art('petpet/hand');
    assert.ok(at(s, 170, 2)[3] > 200, 'the sleeve touches the top edge');
    t.art('petpet/hand', { flip: true });
    assert.ok(at(t, 29, 2)[3] > 200, 'and does so mirrored');
    near([ink(s)], [ink(t)], 6, 'mirrored area');
    // Turning about a point of the full box, not of the trimmed drawing.
    near([ink(new Stage(200, 200, { art }).art('petpet/hand', { rot: Math.PI * 2 }))], [ink(s)], 6, 'full turn');
  }
  await assert.rejects(load(['no/such'], env, 256), EngineError);
});

test('parameters', () => {
  const e = { params: [
    { name: 'text', type: 'text', max: 10, required: true }, { name: 'pixels', type: 'int', min: 2, max: 64, default: 16 },
    { name: 'dark', type: 'bool', default: false }, { name: 'country', type: 'country', aliases: ['flag'] }, { name: 'bg', type: 'colour' },
    { name: 'for', type: 'choice', choices: ['slack', 'teams'], default: 'slack' },
  ] };
  const p = parse(e, { text: ' hi \u0007 ', dark: 'True', flag: 'UK', bg: 'F00', format: 'GIF', other: 'x' });
  assert.deepEqual(p, { text: 'hi', pixels: 16, dark: true, country: 'gb', bg: '#ff0000', for: 'slack', size: null, speed: 1, format: 'gif', matte: null, fit: 'cover' });
  assert.equal(parse(e, new URLSearchParams('text=👍👍👍👍👍👍👍👍👍👍👍👍')).text, '👍👍👍👍👍👍👍👍👍…');
  assert.deepEqual(parse(e, new Map([['text', 'a']])).text, 'a');
  const fails = [[{}, 'text'], [{ text: '  ' }, 'text'], [{ text: 'a', pixels: '1' }, 'pixels'], [{ text: 'a', pixels: '4.5' }, 'pixels'],
    [{ text: 'a', dark: 'maybe' }, 'dark'], [{ text: 'a', bg: 'zzz' }, 'bg'], [{ text: 'a', format: 'webp' }, 'format'], [{ text: 'a', size: '9999' }, 'size'], [{ text: 'a', speed: 'NaN' }, 'speed']];
  for (const [raw, name] of fails) {
    assert.throws(() => parse(e, raw), err => err instanceof EngineError && err.status === 422 && err.loc[1] === name && err.message.includes(name), JSON.stringify(raw));
  }
});
