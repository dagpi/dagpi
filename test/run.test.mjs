// The path from decoded pictures to a finished file: chains, timing, formats, platform limits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EngineError } from '../engine/core/error.js';
import { platforms } from '../engine/core/params.js';
import { hash } from '../engine/core/pixels.js';
import { runChain } from '../engine/core/run.js';
import { Stage } from '../engine/core/stage.js';
import { parse, probe, read, run } from '../engine/index.js';
import { env } from './env.mjs';
import { samples } from './samples.mjs';

const base = { title: 'Probe', group: 'motion', people: 1, optional: 0, input: 'square', size: { api: 64, web: 96 }, params: [] };
const fails = (p, status, what) => assert.rejects(p, e => e instanceof EngineError && e.status === status && what.test(e.message) && e.loc.length === 2);
const sum = a => a.reduce((x, y) => x + y, 0);

test('files, formats and sizes', async () => {
  const still = await run('sepia', [samples.wide], {}, env);
  assert.deepEqual([still.type, still.w, still.h, still.frames, probe(still.bytes).type], ['image/png', 512, 154, 1, 'png']);
  const moving = await run(['petpet'], [samples.square], { size: '96' }, env);
  assert.deepEqual([moving.type, moving.w, moving.h, moving.frames, probe(moving.bytes).type], ['image/gif', 96, 96, 10, 'gif']);
  const apng = await run('petpet', [samples.square], { format: 'apng' }, env);
  assert.deepEqual([apng.type, apng.frames, probe(apng.bytes).type], ['image/png', 10, 'png']);
  assert.equal((await read(apng.bytes, env, {})).frames.length, 10);
  const first = await run('petpet', [samples.square], { format: 'png', matte: '#ff0000' }, env);
  assert.deepEqual([first.type, first.frames], ['image/png', 1]);
  const back = await read(first.bytes, env, {});
  assert.deepEqual(Array.from(back.frames[0].subarray(0, 4)), [255, 0, 0, 255], 'matte fills the clear corner');
  assert.deepEqual([(await run('sepia', [samples.tall], {}, env, { target: 'web', output: 'clip' })).clip.h], [512]);
});

test('time is kept', async () => {
  const time = async (raw, target = 'api') => sum((await run('petpet', [samples.square], raw, env, { target, output: 'clip' })).clip.delays);
  assert.equal(await time({}), 600);
  assert.equal(await time({}, 'web'), 600);
  assert.equal(await time({ speed: '2' }), 300);
  assert.equal(await time({ speed: '4' }, 'web'), 150);
  const { clip } = await run('sepia', [samples.moving], {}, env, { output: 'clip' });
  assert.deepEqual([clip.frames.length, sum(clip.delays), clip.w], [20, 1600, 256]);
  const all = await run('sepia', [samples.moving], { speed: 2 }, env, { target: 'web', output: 'clip' });
  assert.deepEqual([all.clip.frames.length, sum(all.clip.delays)], [20, 800]);
});

test('a moving input plays inside a moving effect, chance stays put, memo follows the picture', async () => {
  const seen = [], drawn = [], made = [];
  const probeEffect = {
    ...base, name: 'probe', frames: { api: 8, web: 8 }, seconds: 1.6,
    draw({ stage, a, b, rnd, t, i, n, memo, web }) {
      seen.push(hash(a.d)); drawn.push(rnd() + rnd());
      made.push(memo('grey', () => hash(a.d)));
      assert.ok(b === null && t === i / n && n === 8 && web === false && a.w === stage.w && a.h === stage.h);
      stage.image(a);
    },
  };
  await runChain([probeEffect], [samples.moving], {}, env, { output: 'clip' });
  assert.equal(new Set(seen).size, 8);
  assert.equal(new Set(drawn).size, 1);
  assert.deepEqual(made, seen);
});

test('effects on top of each other', async () => {
  const { clip } = await run(['petpet', 'sepia', 'jail'], [samples.square], { speed: 2 }, env, { target: 'web', output: 'clip' });
  assert.deepEqual([clip.frames.length, sum(clip.delays), clip.w], [15, 300, 512]);
  const split = await run(['sepia', 'petpet'], [samples.square], [{ size: 100 }, { size: 200 }], env, { target: 'web', output: 'clip' });
  assert.equal(split.clip.w, 200);
});

test('platform limits are met', async () => {
  for (const target of ['api', 'web']) for (const [name, limit] of Object.entries(platforms)) {
    for (const [effect, input] of [['petpet', samples.square], ['jail', samples.moving], ['sepia', samples.square]]) {
      const out = await run(effect, [input], { for: name }, env, { target }), at = `${effect} for ${name}, ${target}`;
      assert.ok(out.bytes.length <= limit.bytes && out.w <= limit.w && out.h <= limit.h, `${at}: ${out.w} x ${out.h}, ${out.bytes.length}`);
      assert.ok(out.frames <= (limit.frames || 999), at);
      assert.equal(probe(out.bytes).type, effect === 'sepia' || limit.type === 'apng' ? 'png' : 'gif', at);
    }
  }
});

test('words, pictures and shape', async () => {
  const card = {
    ...base, name: 'card', group: 'text', words: ['Welcome'], fonts: ['meme'], assets: p => [`flags/${p.country}.png`],
    params: [{ name: 'text', type: 'text', max: 40 }, { name: 'country', type: 'country', default: 'tr' }],
    shape: ({ a, size, p, measure }) => ({ w: a.w * 3, h: size + Math.ceil(measure(p.text, { font: 'meme', size: 20 }).h) }),
    draw({ stage, a, p, pics }) {
      assert.ok(pics.length === 1 && pics[0] === pics[`flags/${p.country}.png`] && pics[0].w > 8);
      stage.clear('#ffffff').image(a, { mask: 'circle' }).image(pics[0], { x: 70, y: 4, w: 40 });
      const box = stage.text('Welcome', { x: 66, y: 34, w: 120, h: 28, font: 'meme', size: 24, colour: 0 });
      assert.ok(box.w > 20 && box.lines === 1);
      stage.text(p.text, { x: 4, y: 66, w: 184, h: stage.h - 66, font: 'meme', size: 20, colour: '#c22f1f', fit: true });
    },
  };
  const { clip } = await runChain([card], [samples.square], { text: 'Hello Ёжик 👍' }, env, { output: 'clip' });
  assert.ok(clip.w === 192 && clip.h > 80);
  let red = 0;
  for (let i = 0; i < clip.frames[0].length; i += 4) if (clip.frames[0][i] === 0xc2 && clip.frames[0][i + 1] === 0x2f) red++;
  assert.ok(red > 100, 'the text is there');
  await assert.rejects(runChain([card], [samples.square], { country: 'zz' }, env, {}), e => e instanceof EngineError && e.status === 422);
});

test('two people, and an effect that picks another', async () => {
  const pair = { ...base, name: 'pair', people: 2, draw: ({ stage, a, b }) => stage.image(a, { w: 32 }).image(b, { x: 32, w: 32 }) };
  await fails(runChain([pair], [samples.square], {}, env, {}), 422, /url2/);
  await fails(run('petpet', [], {}, env), 422, /url/);
  assert.ok((await runChain([pair], [samples.square, samples.clear], {}, env, {})).bytes.length > 100);
  const surprise = { name: 'surprise', title: 'S', group: 'motion', pick: ({ hash: h }) => ['pair', 'pair'][h % 2], params: [] };
  const got = await runChain([surprise], [samples.square, samples.clear], { size: 40 }, env, { output: 'clip', find: () => pair });
  assert.equal(got.clip.w, 40);
});

test('unknown effects and parameters', async () => {
  assert.throws(() => parse('nope', {}), e => e instanceof EngineError && e.status === 404);
  await assert.rejects(run('nope', [samples.dot], {}, env), e => e.status === 404);
  await fails(run('petpet', [samples.dot], { size: '5000' }, env), 422, /size must be between 32 and 512/);
});

test('speed also moves the pictures inside a moving effect', async () => {
  const frames = async speed => (await run('petpet', [samples.moving], { speed }, env, { output: 'clip' })).clip.frames.map(f => hash(f));
  assert.deepEqual(await frames('2'), await frames('1'));
});

test('the horizon of floor is never black', async () => {
  for (const size of [447, 494, 500]) {
    const d = (await run('floor', [samples.square], { size: String(size) }, env, { output: 'clip' })).clip.frames[0];
    for (let y = 0; y < size; y++) assert.ok(d.subarray(y * size * 4, (y + 1) * size * 4).some((v, i) => i % 4 < 3 && v > 0), `${size}: row ${y}`);
  }
});

test('emoji: a platform by default, a size when asked for, both when both are given', async () => {
  const side = async raw => (await run('emoji', [samples.square], raw, env)).w;
  assert.deepEqual([await side({}), await side({ size: '64' }), await side({ size: '300' }), await side({ size: '300', for: 'slack' })], [128, 64, 300, 128]);
});

test('a moving picture under a still effect really plays faster', async () => {
  const quick = { ...samples.moving, frames: Array.from({ length: 12 }, () => samples.moving.frames[0]), delays: Array(12).fill(20) };
  const { delays } = (await run('invert', [quick], { speed: '4' }, env, { output: 'clip' })).clip;
  assert.deepEqual(delays, [20, 20, 20]);
});

test('a country without a flag names its parameter', async () => {
  await assert.rejects(run('flag', [samples.square], { country: 'qq' }, env), e => e.status === 422 && /no flag for qq/.test(e.message) && e.loc[1] === 'country');
});

test('a long thought stays inside its bubble', async () => {
  const write = Stage.prototype.text;
  const draw = async (text, mute) => {
    Stage.prototype.text = mute ? () => ({ w: 0, h: 0 }) : write;
    try { return (await run('thoughtimage', [samples.wide], { text, size: 256 }, env, { output: 'clip' })).clip; } finally { Stage.prototype.text = write; }
  };
  for (const text of ['Did I leave the oven on?', 'W'.repeat(130), 'I keep thinking about whether I left the oven on, whether the cat is fed, and whether anybody noticed that I walked into the wrong meeting', '天地玄黄宇宙洪荒日月盈昃辰宿列张'.repeat(8)]) {
    const { w, frames: [ink] } = await draw(text), { frames: [cloud] } = await draw(text, true);
    let words = 0, outside = 0;
    for (let i = 0; i < ink.length; i += 4) {
      if (Math.abs(ink[i] - cloud[i]) < 60) continue;
      words++;
      for (const near of [i, i - 4, i + 4, i - w * 4, i + w * 4]) if (cloud[near] < 250 || cloud[near + 3] < 250) { outside++; break; }
    }
    assert.ok(words > 200 && outside === 0, `${outside} of ${words} in ${text.slice(0, 20)}`);
  }
});

test('a text in letters we do not have says so, a name is left out', async () => {
  await fails(run('caption', [samples.square], { text: 'नमस्ते दुनिया!' }, env), 422, /no letters for this text/);
  await fails(run('retromeme', [samples.square], { top_text: 'ok', bottom_text: 'বাংলা' }, env), 422, /no letters/);
  assert.equal((await run('caption', [samples.wide], { text: 'नमस्ते world' }, env)).type, 'image/gif');
  assert.equal((await run('welcome', [samples.wide], { username: 'राहुल' }, env)).type, 'image/png');
});

test('a sticker measures 320 x 320 also when it stands still', async () => {
  const wide = { w: 40, h: 20, frames: [new Uint8ClampedArray(3200).fill(200)], delays: [0] };
  const got = await run('invert', [wide], { for: 'discord-sticker' }, env);
  assert.deepEqual([got.type, got.w, got.h], ['image/png', 320, 320]);
});

test('a banner slimmer than 8:1 is cut, or shown whole when asked', async () => {
  // Red on the far left, blue everywhere else.
  const w = 320, h = 10, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set(i % w < 40 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
  const reds = async (name, raw) => {
    const { frames: [f] } = (await run(name, [{ w, h, frames: [d], delays: [0] }], raw, env, { output: 'clip' })).clip;
    let n = 0;
    for (let i = 0; i < f.length; i += 4) if (f[i] > 200 && f[i + 2] < 60 && f[i + 3] > 200) n++;
    return n;
  };
  for (const name of ['mirror', 'emoji']) {
    assert.equal(await reds(name, {}), 0, name);
    assert.ok(await reds(name, { fit: 'contain' }) > 0, name);
  }
});

test('emoji finds a small shape that a banner keeps inside its middle', async () => {
  const w = 640, h = 20, d = new Uint8ClampedArray(w * h * 4);
  for (let y = 5; y < 15; y++) for (let x = 330; x < 340; x++) d.set([0, 160, 0, 255], (y * w + x) * 4);
  const { frames: [f] } = (await run('emoji', [{ w, h, frames: [d], delays: [0] }], {}, env, { output: 'clip' })).clip;
  let n = 0;
  for (let i = 3; i < f.length; i += 4) if (f[i] > 200) n++;
  assert.ok(n > f.length / 4 * 0.8, `${n} of ${f.length / 4} filled`);
});

test('every platform gets a square file, the exact ones to the pixel', async () => {
  const wide = { w: 40, h: 30, frames: [0, 1].map(k => new Uint8ClampedArray(4800).fill(90 + k * 90)), delays: [100, 100] };
  for (const [place, { w, h, exact }] of Object.entries(platforms)) {
    const got = await run('invert', [wide], { for: place }, env);
    assert.equal(got.w, got.h, place);
    assert.ok(exact ? got.w === w && got.h === h : got.w <= w, `${place}: ${got.w}`);
  }
});
