// From the bytes of a real PNG, JPEG or GIF to a finished file, opened again by our reader and by Pillow.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { hash } from '../engine/core/pixels.js';
import { runChain } from '../engine/core/run.js';
import { probe, read, run } from '../engine/index.js';
import { env, root } from './env.mjs';
import { ask, skip } from './pillow.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dagpi-e2e-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const sources = {
  png: { file: 'avatar-128.png', moves: false },
  jpeg: { file: 'avatar-256.jpg', moves: false },
  gif: { file: 'avatar-128.gif', moves: true },
};
const bytesOf = name => new Uint8Array(fs.readFileSync(path.join(root, 'test/fixtures', name)));
const limits = { api: { bytes: 2 << 20, side: 1024 }, web: { bytes: 20 << 20, side: 4096 } };
const open = (name, target, max) => read(bytesOf(name), env, { max, maxFrames: target === 'api' ? 20 : 60, limits: limits[target] });
const sum = a => a.reduce((x, y) => x + y, 0);

// Pillow draws every frame in full; the test compares them with what our own reader sees.
const PILLOW = `
import hashlib, json, sys
from PIL import Image
out = []
for path in sys.argv[1:]:
    with Image.open(path) as im:
        im.load()
        frames, times = [], []
        for i in range(getattr(im, 'n_frames', 1)):
            im.seek(i)
            raw = bytearray(im.convert('RGBA').tobytes())
            for k in range(3, len(raw), 4):
                if raw[k] == 0:
                    raw[k - 3:k] = b'\\0\\0\\0'
            frames.append(hashlib.md5(raw).hexdigest())
            times.append(im.info.get('duration', 0))
        out.append({'format': im.format, 'size': im.size, 'frames': frames, 'time': sum(times)})
print(json.dumps(out))
`;

const md5 = d => {
  const copy = d.slice();
  for (let i = 0; i < copy.length; i += 4) if (copy[i + 3] === 0) copy[i] = copy[i + 1] = copy[i + 2] = 0;
  return createHash('md5').update(copy).digest('hex');
};
const made = [];

async function finish(out, label) {
  const head = probe(out.bytes);
  assert.deepEqual([`image/${head.type}`, head.w, head.h], [out.type, out.w, out.h], label);
  const back = await read(out.bytes, env, {});
  const file = path.join(dir, `${made.length}.${head.type}`);
  fs.writeFileSync(file, out.bytes);
  made.push({ label, file, type: head.type, size: [out.w, out.h], frames: back.frames.map(md5), time: back.frames.length > 1 ? sum(back.delays) : 0 });
  return back;
}

const effects = {
  petpet: { api: 256, web: 256, moves: true, time: 600 },
  sepia: { api: 512, web: 512 },
  jail: { api: 512, web: 512 },
};

for (const [name, want] of Object.entries(effects)) {
  test(name, async () => {
    for (const target of ['api', 'web']) for (const [kind, source] of Object.entries(sources)) {
      const label = `${name}, ${kind}, ${target}`, clip = await open(source.file, target, want[target]);
      const out = await run([name], [clip], {}, env, { target });
      const moves = want.moves || source.moves;
      assert.equal(out.type, moves ? 'image/gif' : 'image/png', label);
      const side = !want.moves && source.moves && target === 'api' ? 256 : want[target];
      assert.deepEqual([out.w, out.h], [side, side], label);
      const back = await finish(out, label);
      if (moves) assert.ok(back.frames.length > 4, `${label}: ${back.frames.length} frames`);
      if (want.time) assert.equal(sum(back.delays), want.time, label);
      else if (source.moves) assert.ok(Math.abs(sum(back.delays) - sum(clip.delays)) <= 10, `${label}: the clip keeps its length`);
      assert.ok(new Set(back.frames.map(f => hash(f))).size > (moves ? 3 : 0), label);
    }
  });
}

test('the same bytes give the same file, also after other sizes were drawn', async () => {
  const once = async () => (await run('petpet', [await open('avatar-128.png', 'api', 128)], {}, env)).bytes;
  const first = await once();
  await run('petpet', [await open('avatar-128.gif', 'api', 128)], { size: 90 }, env);
  await run('jail', [await open('avatar-128.gif', 'api', 256)], {}, env);
  assert.deepEqual(await once(), first);
  const both = await Promise.all([once(), run('jail', [await open('avatar-256.jpg', 'api', 256)], {}, env), once()]);
  assert.deepEqual(both[0], first);
  assert.deepEqual(both[2], first);
});

test('words, in an effect that is not registered', async () => {
  const label = {
    name: 'label', title: 'Label', group: 'text', people: 1, optional: 0, input: 'square', size: { api: 160, web: 320 },
    fonts: ['meme', 'sans'], params: [{ name: 'text', type: 'text', max: 60, required: true }],
    shape: ({ size }) => ({ w: size, h: size * 1.25 }),
    draw({ stage, a, p }) {
      const s = stage.w;
      stage.clear('#ffffff').image(a, { w: s, h: s });
      stage.text(p.text, { x: s * 0.05, y: s, w: s * 0.9, h: s * 0.25, font: 'meme', size: s * 0.2, fit: true, colour: '#c22f1f' });
    },
  };
  for (const target of ['api', 'web']) for (const [kind, source] of Object.entries(sources)) for (const text of ['Hello Agjy', 'مرحبا 12', '👍 Ёжик 你好']) {
    const at = `${text}, ${kind}, ${target}`, clip = await open(source.file, target, label.size[target]);
    const out = await runChain([label], [clip], { text }, env, { target });
    const back = await finish(out, at), d = back.frames[0], from = out.w * (out.w + 1) * 4;
    let red = 0;
    for (let i = from; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 110 && d[i + 2] < 100) red++;
    assert.ok(red > out.w * 0.6, `${at}: ${red} red pixels`);
    assert.deepEqual(Array.from(d.subarray(from, from + 4)), [255, 255, 255, 255], `${at}: text stays inside`);
  }
});

test('APNG and the platform sizes', async () => {
  const clip = await open('avatar-128.gif', 'web', 512);
  await finish(await run('petpet', [clip], { format: 'apng' }, env), 'apng');
  await finish(await run('petpet', [clip], { for: 'discord-sticker' }, env, { target: 'web' }), 'sticker');
  await finish(await run('jail', [clip], { for: 'slack' }, env, { target: 'web' }), 'slack');
});

test('Pillow sees the same pictures', { skip }, () => {
  ask(PILLOW, made.map(m => m.file)).forEach((seen, i) => {
    const m = made[i];
    assert.deepEqual(seen.size, m.size, m.label);
    assert.equal(seen.format, m.type.toUpperCase(), m.label);
    assert.equal(seen.frames.length, m.frames.length, `${m.label}: frames`);
    assert.deepEqual(seen.frames, m.frames, `${m.label}: pixels`);
    if (m.frames.length > 1) assert.ok(Math.abs(seen.time - m.time) <= 1, `${m.label}: ${seen.time} and ${m.time} ms`);
  });
  assert.ok(made.length > 30);
});
