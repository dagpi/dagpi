import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { TextEngine, latinGlyphs } from '../engine/core/text.js';

const assets = new URL('../assets/', import.meta.url);
const asked = [];
const env = {
  inflate: u => inflateSync(u),
  deflate: (u, level) => deflateSync(u, { level }),
  emoji: async id => (id === '11111' ? env.asset('emoji/1f600.png') : null),
  asset(name) {
    asked.push(name);
    const url = new URL(name, assets);
    return existsSync(url) ? new Uint8Array(readFileSync(url)) : null;
  },
};
const canvas = (w, h) => ({ w, h, d: new Uint8ClampedArray(w * h * 4) });

// Bounding box and amount of ink on an empty canvas.
function inkOf(st) {
  let x0 = st.w, y0 = st.h, x1 = -1, y1 = -1, sum = 0;
  for (let i = 3, p = 0; i < st.d.length; i += 4, p++) {
    if (st.d[i] < 8) continue;
    const x = p % st.w, y = (p - x) / st.w;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    sum += st.d[i] / 255;
  }
  return { x0, y0, x1, y1, sum };
}
async function drawn(str, opts = {}, w = 400, h = 120) {
  const text = new TextEngine(env), st = canvas(w, h);
  await text.prepare([str], { fonts: [opts.font || 'sans'] });
  return { st, r: text.draw(st, str, { size: 40, colour: 0xffffff, ...opts }), text };
}
const same = async (a, b, opts) => assert.deepEqual((await drawn(a, opts)).st.d, (await drawn(b, opts)).st.d);

const SAMPLES = ['Hello Agjy', 'Привет Ёжик', 'Γειά σου', 'مرحبا بالعالم 123 ok', 'שלום', 'สวัสดีครับ', '你好世界',
  'こんにちは 漢字', '안녕하세요', '👩‍🚀🇹🇷👍🏽❤️'];
const ZALGO = Array.from('Zalgo he comes', c => c + '\u0301\u0316\u0322\u0338\u030a\u0353\u0300\u0320\u0334\u0311\u0317\u0360\u0315\u031b').join('').slice(0, 200);

test('every sample draws in every font and stays in its box', async () => {
  for (const s of SAMPLES) {
    for (const font of ['sans', 'meme', 'hand', 'mono']) {
      const { st, r } = await drawn(s, { x: 20, y: 10, w: 360, h: 100, fit: true, font, outline: 0, outlineWidth: 4 });
      const box = inkOf(st);
      assert.ok(box.sum > 300, `${s} in ${font}: ${box.sum}`);
      assert.ok(box.x0 >= 19 && box.x1 <= 380 && box.y0 >= 9 && box.y1 <= 110, `${s} in ${font}: ${JSON.stringify(box)}`);
      assert.equal(r.lines, 1);
    }
  }
});

test('coverage table matches the files on disk', () => {
  const source = readFileSync(new URL('../engine/core/text.js', import.meta.url), 'utf8');
  for (const font of ['meme', 'sans', 'hand', 'mono', 'jp', 'sc']) {
    const listed = [];
    for (const part of source.match(new RegExp(`  ${font}: '([^']+)'`))[1].split(' ')) {
      const [a, b = a] = part.split('-').map(v => parseInt(v, 16));
      for (let i = a; i <= b; i++) listed.push(i);
    }
    const files = readdirSync(new URL(`glyphs/${font}/`, assets)).map(f => parseInt(f, 16)).sort((a, b) => a - b);
    assert.deepEqual(listed, files, font);
  }
});

test('bundled Latin blocks stay under 200 KB', () => {
  const total = latinGlyphs.reduce((n, name) => n + readFileSync(new URL(name, assets)).length, 0);
  assert.ok(total < 200 * 1024, String(total));
});

test('Latin text asks for Latin blocks only', async () => {
  asked.length = 0;
  await new TextEngine({ ...env, asset: n => { asked.push(n); return env.asset(n); } }).prepare(['Plain words, "quoted" - 100%']);
  assert.ok(asked.every(n => latinGlyphs.includes(n)), asked.join());
});

test('solid shapes have the right area', async () => {
  // The bar of an em dash is a plain rectangle: ink must equal width * height.
  const { st } = await drawn('\u2014', { size: 100 });
  const { sum, x0, x1, y0, y1 } = inkOf(st);
  assert.ok(Math.abs(sum - (x1 - x0) * (y1 - y0)) < (x1 - x0 + y1 - y0) * 1.1);
});

test('outline grows evenly on every side', async () => {
  const a = inkOf((await drawn('o', { x: 50, y: 20, size: 60 })).st);
  const b = inkOf((await drawn('o', { x: 50, y: 20, size: 60, outline: 0, outlineWidth: 6 })).st);
  assert.ok(Math.abs(b.x1 - b.x0 - (a.x1 - a.x0) - 12) <= 1);
  assert.ok(Math.abs(b.y1 - b.y0 - (a.y1 - a.y0) - 12) <= 1);
});

test('Arabic letters join, and lam-alef becomes one shape', async () => {
  const { text } = await drawn('بب ب', {});
  const w = s => text.measure(s, { size: 1000 }).w;
  assert.ok(w('بب') < 2 * w('ب') - 100, 'joined letters are narrower than two separate ones');
  const lam = await drawn('لا', {});
  assert.ok(lam.text.measure('لا', { size: 100 }).w < lam.text.measure('ل', { size: 100 }).w + lam.text.measure('ا', { size: 100 }).w);
  await same('\ufefb', 'لا');
  assert.ok(Math.abs(w('ب\u200cب') - 2 * w('ب')) < 1, 'a zero width non-joiner keeps them apart');
  await same('ب\u0651\u064e', 'ب\u064e\u0651');
});

test('mixed directions put numbers and Latin where they belong', async () => {
  // The Latin word is last in the string, so it ends up leftmost; digits keep their own order.
  const right = await drawn('שלום ab', { align: 'left' }), left = await drawn('ab', { align: 'left' });
  const width = inkOf(left.st).x1;
  for (let y = 0; y < 120; y++) for (let x = 0; x <= width; x++) {
    assert.equal(right.st.d[(y * 400 + x) * 4 + 3], left.st.d[(y * 400 + x) * 4 + 3]);
  }
  const start = inkOf((await drawn('שלום', {})).st);
  assert.ok(start.x1 > 390, 'right-to-left text starts on the right by default');
});

test('brackets around Latin stay together in a right-to-left line', async () => {
  const a = await drawn('שלום (ab)', { align: 'left' }), b = await drawn('(ab)', { align: 'left' });
  const width = inkOf(b.st).x1;
  for (let x = 0; x <= width; x++) assert.equal(a.st.d[(20 * 400 + x) * 4 + 3], b.st.d[(20 * 400 + x) * 4 + 3]);
});

test('Thai tone marks climb above vowels instead of landing on them', async () => {
  const vowel = inkOf((await drawn('ที', { y: 60, h: 60, valign: 'bottom' })).st);
  const both = inkOf((await drawn('ที่', { y: 60, h: 60, valign: 'bottom' })).st);
  assert.ok(both.y0 < vowel.y0 - 2);
  await same('\u0e19\u0e49\u0e33', '\u0e19\u0e4d\u0e49\u0e32');
});

test('kerning tightens AV', async () => {
  const { text } = await drawn('AV', {});
  const w = s => text.measure(s, { size: 1000 }).w;
  assert.ok(w('AV') < w('A') + w('V') - 10);
});

test('fancy letters turn plain', async () => {
  await same('𝓯𝓪𝓷𝓬𝔂 ⓗⓘ ｆｕｌｌ ℋ', 'fancy hi full H');
  await same('🅷🅸', 'HI');
});

test('upper case, custom emoji and its fallback', async () => {
  await same('straße', 'STRASSE', { upper: true });
  await same('<:pepe:22222>', ':pepe:');
  await same('<a:x:11111>', '😀', { upper: true });
});

test('unknown emoji sequence falls back to its members, unknown characters vanish', async () => {
  await same('😀\u200d🍕', '😀🍕');
  await same('a\u{13000}b\u{10ffff}', 'ab');
  await same('👍🏽', '👍🏽');
  assert.notDeepEqual((await drawn('👍🏽')).st.d, (await drawn('👍')).st.d);
});

test('fit: one line, then wrapping, then an ellipsis', async () => {
  const box = { x: 0, y: 0, w: 200, h: 80, fit: true };
  const one = await drawn('Short one', box), two = await drawn('Quite a bit longer than the short one was', box);
  const cut = await drawn('word '.repeat(150), box);
  assert.equal(one.r.lines, 1);
  assert.equal(one.r.size, 40);
  assert.ok(two.r.lines > 1 && two.r.size < 40);
  assert.ok(cut.r.size >= 10 && cut.r.h <= 80.01);
  for (const c of [one, two, cut]) assert.ok(c.r.w <= 200.5 && inkOf(c.st).x1 <= 200 && inkOf(c.st).y1 <= 80, JSON.stringify([c.r, inkOf(c.st)]));
});

test('maxLines, long words, line breaks', async () => {
  assert.equal((await drawn('one two three four five six seven eight nine', { w: 150, maxLines: 2 })).r.lines, 2);
  assert.equal((await drawn('a\nb\nc', { h: 200, size: 20 }, 400, 200)).r.lines, 3);
  const long = await drawn('x'.repeat(300), { w: 200, h: 100, fit: true });
  assert.ok(long.r.lines > 1 && inkOf(long.st).x1 <= 201);
  // No line of Japanese starts with a full stop.
  const { text } = await drawn('あああ。', {});
  assert.equal(text.measure('あああ。', { size: 40, w: 130 }).lines, 2);
  assert.ok(text.measure('あああ。', { size: 40, w: 130 }).w <= 81);
});

test('nothing at all, spaces, and only emoji', async () => {
  for (const s of ['', '   ', '\n\n', null, undefined, '\u0301', '\ud83d', '\u200d']) {
    const { r } = await drawn(s, { fit: true, w: 100, h: 50 });
    assert.ok(r.w <= 100 && Number.isFinite(r.h), JSON.stringify([s, r]));
  }
  assert.equal((await drawn('')).r.lines, 0);
  assert.ok(inkOf((await drawn('🔥🔥', { fit: true, w: 60, h: 50 })).st).x1 < 61);
});

test('Zalgo stays in the box', async () => {
  const { st, r } = await drawn(ZALGO, { x: 30, y: 30, w: 200, h: 60, fit: true });
  const box = inkOf(st);
  assert.ok(box.y0 >= 29 && box.y1 <= 91 && box.x0 >= 28 && box.x1 <= 232, JSON.stringify([box, r]));
});

test('odd boxes and huge sizes do not throw or hang', async () => {
  for (const o of [{ w: 0, h: 0 }, { w: 1, h: 1, fit: true }, { x: -500, y: 900 }, { size: 4000 }, { size: 0.5 }, { x: 1e6 },
    { w: 100, h: 40, fit: true, outline: 0, outlineWidth: 60 }]) {
    const { r } = await drawn('Hello مرحبا 😀', { shadow: true, ...o });
    assert.ok(Number.isFinite(r.w) && Number.isFinite(r.h), JSON.stringify([o, r]));
  }
});

test('signs that may be letters or emoji arrive together, however many there are', async () => {
  for (const s of ['🌡🌤🌥🌦🌧🌨🌩🌪🌫🌬', 'a❤♥♠♣♦♨♻♿⚒⚔⚖⚗']) {
    let rounds = 0;
    const asked = [], text = new TextEngine({ ...env, asset: async name => {
      if (!asked.length) { rounds++; setTimeout(() => { asked.length = 0; }, 0); }
      asked.push(name);
      await new Promise(done => setTimeout(done, 1));
      return env.asset(name);
    } });
    await text.prepare([s]);
    const wide = text.measure(s, { size: 40 }).w, parts = [...s].reduce((sum, c) => sum + text.measure(c, { size: 40 }).w, 0);
    assert.ok(Math.abs(wide - parts) < 2, `${s}: ${wide} instead of ${parts}`);
    assert.ok(rounds <= 4, `${rounds} rounds`);
  }
});

test('a text in letters we do not have is recognized', async () => {
  for (const [s, known] of [['नमस्ते, कैसे हो?', false], ['বাংলা', false], ['Rahul राहुल', true], ['?!', true], ['123', true], ['😀', true], ['مرحبا', true], ['สวัสดี', true], ['你好', true], ['𝕯𝖆𝖗𝖐', true]]) {
    for (const font of ['sans', 'meme', 'hand']) {
      const text = new TextEngine(env);
      await text.prepare([s], { fonts: [font] });
      assert.equal(text.knows(s, font), known, `${s} in ${font}`);
    }
  }
});

test('missing files cost letters, not the picture', async () => {
  const text = new TextEngine({ ...env, asset: () => null }), st = canvas(50, 50);
  await text.prepare(['Ωб語'], { fonts: ['hand'] });
  text.draw(st, 'Ωб語', {});
});

test('200 characters of mixed noise', async () => {
  let seed = 7;
  const next = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) % n;
  const pools = [[32, 95], [0x300, 112], [0x600, 256], [0xe00, 96], [0x4e00, 20000], [0x590, 112], [0x1f300, 700], [0x2000, 0x700], [0x200c, 2], [0xfb00, 0x500], [0xe0000, 128]];
  for (let k = 0; k < 40; k++) {
    let s = '';
    for (let i = 0; i < 200; i++) { const [a, n] = pools[next(pools.length)]; s += String.fromCodePoint(a + next(n)); }
    const { r, st } = await drawn(s, { x: 20, y: 20, w: 300, h: 80, fit: true });
    const box = inkOf(st);
    assert.ok(r.w <= 301 && box.x1 <= 324 && box.y1 <= 104 && box.y0 >= 16, JSON.stringify([k, r, box]));
  }
});

test('speed of a 20 letter line, warm', async t => {
  const s = 'The quick brown fox!', text = new TextEngine(env), st = canvas(400, 100);
  await text.prepare([s], { fonts: ['meme'] });
  const time = async f => {
    const all = [];
    for (let i = 0; i < 300; i++) { const a = performance.now(); await f(i); all.push(performance.now() - a); }
    return all.slice(100).sort((a, b) => a - b)[100];
  };
  const opts = { font: 'meme', size: 40, outline: 0, outlineWidth: 3 };
  const prepare = await time(() => new TextEngine(env).prepare([s], { fonts: ['meme'] }));
  const repeat = await time(() => text.draw(st, s, opts));
  const fresh = await time(i => text.draw(st, s, { ...opts, size: 30 + i / 20 }));
  const plain = await time(() => text.draw(st, s, { size: 40, font: 'meme' }));
  t.diagnostic(`prepare ${prepare.toFixed(3)} ms, plain ${plain.toFixed(3)} ms, outlined ${repeat.toFixed(3)} ms, outlined at a new size every time ${fresh.toFixed(3)} ms`);
  assert.ok(repeat < 10);
});
