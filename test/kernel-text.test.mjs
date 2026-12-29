// The compiled loops of core/text.js give the same bytes as the JavaScript ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { kernel, start, stop } from '../engine/kernel/index.js';
import { effects, run } from '../engine/index.js';
import { samples, sampleParams } from './samples.mjs';
import { env as base, root } from './env.mjs';

const file = process.env.KERNEL ?? join(root, 'engine/kernel/kernel.wasm');
const module = existsSync(file) ? new WebAssembly.Module(readFileSync(file)) : null;
const ready = module && WebAssembly.Module.exports(module).some(e => e.name === 'tx_raster');
const skip = ready ? false : 'this kernel has no text functions';

// Two copies of the module, so neither sees glyphs the other one made.
const plain = await import('../engine/core/text.js?plain'), fast = await import('../engine/core/text.js?fast');
const env = { ...base, emoji: async id => (id === '11111' ? base.asset('emoji/1f600.png') : null) };

// start() with every function counted.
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

const WORDS = ['Hello Agjy', 'WHEN THE BOT', 'works first time', 'Привет Ёжик', 'Γειά σου', 'مرحبا بالعالم 123 ok', 'שלום (ab)',
  'สวัสดีครับ ที่', '你好世界', 'こんにちは 漢字', '안녕하세요', '😀 ok 👍🏽', '🇹🇷👩‍🚀', '<:pepe:11111> hi', 'a\u0301\u0316\u0322 e\u0308', '@#&%$ 0123456789', 'i', '—', ' '];

function colour(rnd) {
  const c = [rnd.int(0, 255), rnd.int(0, 255), rnd.int(0, 255)];
  if (rnd() < 0.3) return c[0] << 16 | c[1] << 8 | c[2];
  if (rnd() < 0.3) for (let i = 0; i < 3; i++) c[i] = rnd() * 255; // what mix() returns
  if (rnd() < 0.4) c.push(rnd.of([0, 0.004, 0.3, 0.55, 0.9995, 1, rnd()]));
  return c;
}

function trial(rnd) {
  const w = rnd.of([1, 2, 17, 64, 100, 128, 200, 256]), h = rnd.of([1, 3, 16, 40, 64, 128]);
  const size = rnd.of([1, 7, 12, 16.5, 24, 32, 40, 63.3, rnd() * 90 + 4]), opts = { size, font: rnd.of(['sans', 'meme', 'hand', 'mono']) };
  if (rnd() < 0.98 && w * h > 4000 && rnd() < 0.03) opts.size = rnd.int(200, 600);
  if (rnd() < 0.7) opts.x = rnd() < 0.5 ? rnd.int(-60, w) : rnd() * w - 10;
  if (rnd() < 0.7) opts.y = rnd() < 0.5 ? rnd.int(-60, h) : rnd() * h - 10;
  if (rnd() < 0.4) opts.w = rnd.int(1, w);
  if (rnd() < 0.4) opts.h = rnd.int(1, h);
  if (rnd() < 0.5) opts.fit = true;
  if (rnd() < 0.5) opts.align = rnd.of(['left', 'center', 'right']);
  if (rnd() < 0.5) opts.valign = rnd.of(['top', 'middle', 'bottom']);
  if (rnd() < 0.8) opts.colour = colour(rnd);
  if (rnd() < 0.3) opts.alpha = rnd.of([0, 0.2, 0.5, 0.997, 1, 1.7, rnd()]);
  if (rnd() < 0.6) { opts.outline = colour(rnd); opts.outlineWidth = rnd.of([0.5, 1, 2, 3.3, 5, 8, rnd() * 12]); }
  if (rnd() < 0.25) opts.shadow = true;
  else if (rnd() < 0.3) {
    opts.shadow = { colour: colour(rnd) };
    if (rnd() < 0.6) opts.shadow.x = rnd() * 20 - 10;
    if (rnd() < 0.6) opts.shadow.y = rnd() * 20 - 10;
    if (rnd() < 0.7) opts.shadow.blur = rnd.of([0, 1, 2, 5, 12, 40, 300, 900]);
  }
  const text = Array.from({ length: rnd.int(1, 3) }, () => rnd.of(WORDS)).join(rnd.of([' ', '', '\n']));
  const d = new Uint8ClampedArray(w * h * 4), see = rnd.int(0, 3);
  if (see) for (let i = 0; i < d.length; i++) d[i] = (i & 3) === 3 && see > 1 ? 255 : rnd() * 256;
  return { text, w, h, opts, d };
}

const engines = [new plain.TextEngine(env), new fast.TextEngine(env)];
async function drawn(engine, t) {
  await engine.prepare([t.text], { fonts: [t.opts.font] });
  const stage = { w: t.w, h: t.h, d: t.d.slice() };
  const r = engine.draw(stage, t.text, t.opts);
  return { r, d: Buffer.from(stage.d.buffer) };
}
async function compare(trials) {
  stop();
  const want = [];
  for (const t of trials) want.push(await drawn(engines[0], t));
  begin();
  let changed = 0;
  for (let i = 0; i < trials.length; i++) {
    const t = trials[i], got = await drawn(engines[1], t);
    assert.deepEqual(got.r, want[i].r);
    const at = Buffer.compare(got.d, want[i].d) ? got.d.findIndex((v, j) => v !== want[i].d[j]) : -1;
    assert.equal(at, -1, `byte ${at}: ${got.d[at]} for ${want[i].d[at]} in ${JSON.stringify({ ...t, d: 0 })}`);
    if (Buffer.compare(got.d, Buffer.from(t.d.buffer))) changed++;
  }
  stop();
  return changed;
}

test('random text on random pictures', { skip }, async () => {
  const rnd = dice(20261229);
  let changed = 0, n = 0;
  for (; n < 6000; n += 500) changed += await compare(Array.from({ length: 500 }, () => trial(rnd)));
  assert.ok(changed > n / 2, `only ${changed} of ${n} drew anything`);
  for (const name of ['decode', 'raster', 'stamp', 'shade', 'soften', 'ink', 'paste']) assert.ok(calls[`tx_${name}`] > 100, `tx_${name}: ${calls[`tx_${name}`]}`);
});

test('every glyph of the Latin blocks, with and without an outline', { skip }, async () => {
  const list = [];
  for (const font of ['sans', 'meme', 'hand', 'mono']) {
    for (let from = 0x21; from < 0x250; from += 24) {
      const text = String.fromCodePoint(...Array.from({ length: 24 }, (_, i) => from + i).filter(c => c < 0x7f || c > 0xa0));
      for (const size of [19, 46.7]) for (const outline of [null, 0]) {
        list.push({ text, w: 700, h: 70, d: new Uint8ClampedArray(700 * 70 * 4), opts: { font, size, outline, outlineWidth: size / 9 } });
      }
    }
  }
  assert.ok(await compare(list) > list.length * 0.9);
});

test('a picture too large for the kernel falls back', { skip }, async () => {
  const w = 3400, h = 3000;
  const t = { text: 'Hi', w, h, d: new Uint8ClampedArray(w * h * 4), opts: { font: 'meme', size: 1000, y: 0, outline: 0, outlineWidth: 30, shadow: true, valign: 'middle', h } };
  assert.equal(await compare([t]), 1);
});

test('effects that write give the same picture', { skip }, async () => {
  const list = ['caption', 'modernmeme', 'retromeme', 'motiv', 'quote', 'welcome', 'speech', 'wanted', 'lego', 'wasted'].map(n => effects.get(n)).filter(Boolean);
  assert.ok(list.length > 5);
  const make = async () => {
    const out = [];
    for (const e of list) for (const s of [samples.square, samples.clear]) {
      const r = await run([e.name], [s, s].slice(0, e.people || 1), sampleParams(e), env, { target: 'api' });
      out.push(Buffer.from(r.bytes ?? r.data ?? r.u8 ?? r));
    }
    return out;
  };
  stop();
  const want = await make();
  begin();
  const before = calls.tx_ink, got = await make();
  stop();
  want.forEach((w, i) => { assert.ok(w.length > 100); assert.ok(w.equals(got[i]), list[i >> 1].name); });
  assert.ok(calls.tx_ink > before);
  assert.equal(kernel(), null);
});
