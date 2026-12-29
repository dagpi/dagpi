// How long the first pictures of a freshly started process take. Servers start often, so these count.
//   node test/cold.mjs [petpet:avatar-256.jpg,sepia:avatar-128.png,...] [--runs=7] [--kernel=file.wasm]
// Every column is the median of several fresh processes: without and with the compiled kernel.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..'), option = n => process.argv.find(a => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const list = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2]
  : 'petpet:avatar-256.jpg,petpet:avatar-128.png,sepia:avatar-256.jpg,jail:avatar-128.png,petpet:avatar-256.jpg,petpet:avatar-128.png,petpet:avatar-256.jpg,petpet:avatar-128.png';
const wasm = option('kernel') ?? join(root, 'engine/kernel/kernel.wasm');

if (option('child')) {
  const { effects, read, run } = await import('../engine/index.js'), { start } = await import('../engine/kernel/index.js');
  const { env } = await import('./env.mjs'), { sampleParams } = await import('./samples.mjs');
  if (option('child') === 'on') start(new WebAssembly.Module(readFileSync(wasm)));
  env.asset('art/256.bin'); // reading files is not what is measured
  const steps = list.split(',').map(s => s.split(':')).map(([name, file]) => [effects.get(name), new Uint8Array(readFileSync(join(root, 'test/fixtures', file)))]);
  const ms = [];
  for (const [effect, file] of steps) {
    const from = performance.now();
    const clip = await read(file, env, { max: effect.size?.api || 256, maxFrames: 12, limits: { bytes: 2 << 20, side: 1024 } });
    await run([effect.name], [clip, clip].slice(0, effect.people || 1), sampleParams(effect), env, { target: 'api' });
    ms.push(performance.now() - from);
  }
  console.log(JSON.stringify(ms));
} else {
  const runs = +(option('runs') ?? 7), got = { off: [], on: [] }, sides = existsSync(wasm) ? ['off', 'on'] : ['off'];
  for (let i = 0; i < runs; i++) for (const side of sides) {
    const r = spawnSync(process.execPath, ['--single-threaded', import.meta.filename, list, `--child=${side}`, `--kernel=${wasm}`], { encoding: 'utf8' });
    if (r.status) throw new Error(r.stderr);
    got[side].push(JSON.parse(r.stdout));
  }
  const middle = a => a.sort((p, q) => p - q)[a.length >> 1];
  list.split(',').forEach((step, i) => console.log(`${String(i + 1).padStart(2)}. ${step.padEnd(28)}${sides.map(s => `${s} ${middle(got[s].map(r => r[i])).toFixed(1).padStart(6)} ms`).join('   ')}`));
}
