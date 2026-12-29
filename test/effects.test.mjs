// Runs every registered effect on awkward inputs, in both targets, twice.
//   node --test test/effects.test.mjs            everything
//   EFFECTS=petpet,jail node --test test/effects.test.mjs
//   PART=2/4 node --test test/effects.test.mjs   the second quarter of the list
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hash } from '../engine/core/pixels.js';
import { effects, probe, read, run } from '../engine/index.js';
import { env } from './env.mjs';
import { sampleParams, samples } from './samples.mjs';

const { EFFECTS, PART } = process.env;
let names = EFFECTS ? EFFECTS.split(',') : [...effects.keys()];
if (PART) {
  const [k, of] = PART.split('/').map(Number);
  names = names.filter((_, i) => i % of === k - 1);
}

const copy = clip => ({ ...clip, frames: clip.frames.map(f => f.slice()) });
const mark = clip => clip.frames.map(f => hash(f)).join();
const MAX_BYTES = { api: 3 << 20, web: 24 << 20 }, MAX_SIDE = { api: 1600, web: 1600 }, MAX_FRAMES = { api: 20, web: 60 };

for (const name of names) {
  const effect = effects.get(name);
  test(name, async () => {
    assert.ok(effect, 'not registered');
    const second = samples.clear, raw = sampleParams(effect);
    for (const target of ['api', 'web']) {
      for (const [kind, input] of Object.entries(samples)) {
        const at = `${name}, ${kind}, ${target}`;
        const people = (effect.people || 1) > 1 || (effect.optional && kind === 'wide') ? [copy(input), copy(second)] : [copy(input)];
        const before = people.map(mark).join('/');
        const { clip } = await run([name], people, raw, env, { target, output: 'clip' });
        assert.equal(people.map(mark).join('/'), before, `${at}: the input picture was changed`);

        const { w, h, frames, delays } = clip;
        assert.ok(w >= 1 && h >= 1 && w <= MAX_SIDE[target] && h <= MAX_SIDE[target], `${at}: ${w} x ${h}`);
        assert.ok(frames.length >= 1 && frames.length <= MAX_FRAMES[target] && delays.length === frames.length, `${at}: ${frames.length} frames`);
        assert.ok(frames.every(f => f instanceof Uint8ClampedArray && f.length === w * h * 4), `${at}: frame data`);
        if (frames.length > 1) assert.ok(delays.every(d => d >= 20 && d <= 10000), `${at}: delays ${delays}`);
        if (effect.frames) assert.ok(new Set(frames.map(f => hash(f))).size > 1, `${at}: nothing moves`);
        assert.ok(frames.some(f => { for (let i = 3; i < f.length; i += 4) if (f[i]) return true; return false; }), `${at}: nothing is drawn`);

        const again = await run([name], [copy(input), ...people.slice(1).map(() => copy(second))], raw, env, { target, output: 'clip' });
        assert.equal(mark(again.clip), mark(clip), `${at}: two runs differ`);

        // Writing is tested on its own; here one still and one moving file per target are enough.
        if (kind !== 'square' && kind !== 'moving') continue;
        const file = await run([name], people, raw, env, { target });
        const head = probe(file.bytes);
        assert.equal(`image/${head.type}`, file.type, at);
        assert.deepEqual([head.w, head.h], [file.w, file.h], at);
        assert.ok(file.bytes.length <= MAX_BYTES[target], `${at}: ${file.bytes.length} bytes`);
        const back = await read(file.bytes, env, {});
        assert.equal(back.frames.length, frames.length > 1 ? file.frames : 1, `${at}: frames in the file`);
      }
    }
  });
}
