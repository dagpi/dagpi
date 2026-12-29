// Time of every effect against petpet, measured in turns so the computer's mood cancels out.
//   node test/bench.mjs [effect ...] [--rounds=40]
// Input is a 256 pixel PNG; reading, drawing and writing are all counted, at API size.
// Goal: median ratio at most 1.5, no effect above 2.
import { effects, read, run } from '../engine/index.js';
import { png } from '../engine/core/write.js';
import { env } from './env.mjs';
import { sampleParams, samples } from './samples.mjs';

const args = process.argv.slice(2), rounds = +(args.find(a => a.startsWith('--rounds='))?.slice(9) || 40);
const only = args.filter(a => !a.startsWith('--')), names = only.length ? only : [...effects.keys()];
const pic = c => png({ w: c.w, h: c.h, d: c.frames[0] }, { colours: 0 }, env);
const one = await pic(samples.square), two = await pic(samples.clear);

const once = async name => {
  const effect = effects.get(name), start = performance.now();
  const max = effect.size?.api || 128, limits = { bytes: 2 << 20, side: 1024 };
  const clips = [await read(one, env, { max, limits })];
  if ((effect.people || 1) > 1) clips.push(await read(two, env, { max, limits }));
  await run([name], clips, sampleParams(effect), env, { target: 'api' });
  return performance.now() - start;
};
const middle = a => a.sort((x, y) => x - y)[a.length >> 1];
// The faster quarter of the runs: other programs only ever make a run slower.
const typical = a => a.sort((x, y) => x - y)[a.length >> 2];

for (let i = 0; i < 40; i++) await once('petpet');
const rows = [];
for (const name of names) {
  for (let i = 0; i < 12; i++) await once(name);
  const a = [], b = [];
  for (let i = 0; i < rounds; i++) { b.push(await once('petpet')); a.push(await once(name)); }
  const ms = typical(a), base = typical(b);
  rows.push({ name, ms, ratio: ms / base });
}
rows.sort((a, b) => b.ratio - a.ratio);
for (const r of rows) console.log(`${r.name.padEnd(14)} ${r.ms.toFixed(1).padStart(6)} ms  x${r.ratio.toFixed(2)}${r.ratio > 2 ? '  too slow' : r.ratio > 1.5 ? '  high' : ''}`);
const mid = middle(rows.map(r => r.ratio));
console.log(`${rows.length} effects, median x${mid.toFixed(2)}, worst x${rows[0].ratio.toFixed(2)}`);
if (rows[0].ratio > 2 || mid > 1.5) process.exitCode = 1;
