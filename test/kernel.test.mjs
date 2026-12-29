// Every effect, drawn with and without the compiled loops, gives the same file.
//   PART=2/4 node --test test/kernel.test.mjs   the second quarter of the list
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { start, stop } from '../engine/kernel/index.js';
import { effects, read, run } from '../engine/index.js';
import { samples, sampleParams } from './samples.mjs';
import { env, root } from './env.mjs';

const file = process.env.KERNEL ?? join(root, 'engine/kernel/kernel.wasm');
const module = existsSync(file) ? new WebAssembly.Module(readFileSync(file)) : null;
const skip = module && WebAssembly.Module.exports(module).length > 3 ? false : 'no kernel';
const files = ['avatar-256.jpg', 'avatar-128.png', 'avatar-128.gif'].map(n => [n, new Uint8Array(readFileSync(join(root, 'test/fixtures', n)))]);

const [part, of] = (process.env.PART || '1/1').split('/').map(Number);
for (const [name, effect] of [...effects].filter((_, i) => i % of === part - 1)) {
  test(name, { skip }, async () => {
    const people = (effect.people || 1) + (effect.optional || 0);
    const both = async (what, make) => {
      stop();
      const plain = await make();
      start(module);
      const fast = await make();
      const again = await make();
      stop();
      assert.equal(fast.type, plain.type, what);
      assert.ok(Buffer.compare(Buffer.from(plain.bytes), Buffer.from(fast.bytes)) === 0, `${what}: ${plain.bytes.length} and ${fast.bytes.length} bytes differ`);
      assert.ok(Buffer.compare(Buffer.from(fast.bytes), Buffer.from(again.bytes)) === 0, `${what}: differs the second time`);
    };
    for (const [n, bytes] of files) {
      const max = effect.size?.api || 256;
      await both(n, async () => {
        const clips = [];
        for (let k = 0; k < people; k++) clips.push(await read(k ? files[1][1] : bytes, env, { max, maxMoving: Math.min(max, 256), maxFrames: 20 }));
        return run([name], clips, sampleParams(effect), env, { target: 'api', output: 'file' });
      });
    }
    for (const n of ['clear', 'wide', 'tall', 'dot']) {
      await both(n, () => run([name], Array(people).fill(samples[n]), sampleParams(effect), env, { target: 'api', output: 'file' }));
    }
  });
}
