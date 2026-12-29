// Every frame of an effect, numbered, in one PNG, to look at.
//   node test/sheet.mjs petpet [picture] [--out=file.png] [--api] [--size=128] [--bg=#dfe8ee] [--text="Hi"] ...
// picture: a PNG, JPEG or GIF file, a mascot such as pi-happy, or a sample such as clear or wide.
// For two people give two pictures separated by a comma. Any other --name=value is a parameter.
// Reads the effect's own file, so another effect that does not work yet is not in the way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { read } from '../engine/core/read.js';
import { runChain } from '../engine/core/run.js';
import { Stage } from '../engine/core/stage.js';
import { png } from '../engine/core/write.js';
import { env, root } from './env.mjs';
import { mascot, sampleParams, samples } from './samples.mjs';

const flags = {}, words = [];
for (const a of process.argv.slice(2)) {
  const m = /^--([\w-]+)(?:=([\s\S]*))?$/.exec(a);
  if (m) flags[m[1]] = m[2] ?? true; else words.push(a);
}
const [name, from] = words;
if (!name) throw new Error('Which effect? node test/sheet.mjs <effect> [picture]');
const { out = path.join(os.tmpdir(), `dagpi-${name}.png`), api = false, bg = '#dfe8ee', ...params } = flags;

const load = async n => (await import(pathToFileURL(path.join(root, 'engine/effects', `${n}.js`)))).default;
const effect = await load(name);
const input = async v => {
  if (samples[v]) return samples[v];
  if (/^(pi|tau)-\w+$/.test(v)) return mascot(v);
  return read(new Uint8Array(fs.readFileSync(v)), env, { max: 512, maxFrames: api ? 12 : 60 });
};
const clips = await Promise.all((from || 'pi-calm,tau-calm').split(',').map(input));
if ((effect.people || 1) > 1 && clips.length < 2) clips.push(await mascot('tau-calm'));

// Effects that hand over to another one load it here, by file.
const found = new Map();
if (effect.pick) for (const f of fs.readdirSync(path.join(root, 'engine/effects'))) {
  if (f !== 'registry.js' && f.endsWith('.js')) found.set(f.slice(0, -3), await load(f.slice(0, -3)));
}
const options = { target: api ? 'api' : 'web', find: n => found.get(n) };
const raw = { ...sampleParams(effect), ...params };
const people = clips.slice(0, (effect.people || 1) + (from ? effect.optional || 0 : 0));
const { clip } = await runChain([effect], people, raw, env, { ...options, output: 'clip' });
const file = await runChain([effect], people, raw, env, options);

// 3 x 5 digits, so the tool works without the text engine.
const DIGITS = ['75557', '26227', '71747', '71717', '55711', '74717', '74757', '71111', '75757', '75717'];
function digits(s, str, x, y, u) {
  for (const c of str) {
    [...DIGITS[c]].forEach((row, j) => { for (let i = 0; i < 3; i++) if (row >> (2 - i) & 1) s.rect(x + i * u, y + j * u, u, u, { fill: 0x55606a }); });
    x += 4 * u;
  }
}

const n = clip.frames.length, cell = Math.max(clip.w, clip.h) > 300 && n > 1 ? 300 / Math.max(clip.w, clip.h) : 1;
const w = Math.round(clip.w * cell), h = Math.round(clip.h * cell), gap = 12, foot = 20;
const across = Math.min(n, Math.max(1, Math.floor(1500 / (w + gap)))), down = Math.ceil(n / across);
const sheet = new Stage(across * (w + gap) + gap, down * (h + gap + foot) + gap);
sheet.clear(bg);
clip.frames.forEach((d, i) => {
  const x = gap + i % across * (w + gap), y = gap + Math.floor(i / across) * (h + gap + foot);
  sheet.rect(x - 1, y - 1, w + 2, h + 2, { fill: 0xc5d3db }).rect(x, y, w, h, { fill: bg });
  sheet.image({ w: clip.w, h: clip.h, d }, { x, y, w, h });
  digits(sheet, String(i + 1), x, y + h + 5, 2);
});
fs.writeFileSync(out, await png(sheet, { colours: 0 }, env));
const ending = file.type === 'image/gif' ? '.gif' : '.file.png', real = out.replace(/\.png$/, '') + ending;
fs.writeFileSync(real, file.bytes);
console.log(`${clip.w} x ${clip.h}, ${n} frames, ${clip.delays.reduce((a, b) => a + b, 0)} ms, ${(file.bytes.length / 1024).toFixed(1)} KB\n${out}\n${real}`);
