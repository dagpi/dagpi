// Runs the real dagpijs 2.1.1 package against the API. Usage: node js_dagpijs.mjs <package folder> <key file>
import { createRequire } from 'node:module';
import fs from 'node:fs';
const [, , dir, keyFile] = process.argv;
const require = createRequire(dir.replace(/\\/g, '/') + '/x.js');
const { Client } = ((m) => (m.Client ? m : m.default ? { Client: m.default.Client ?? m.default } : m))(require('dagpijs'));
const key = keyFile ? fs.readFileSync(keyFile, 'utf8').trim() : 'any-old-token';
const c = new Client(key);
if (process.env.DAGPI_BASE) c.http.defaults.baseURL = process.env.DAGPI_BASE + '/';
const P = 'https://cdn.discordapp.com/embed/avatars/0.png', Q = 'https://cdn.discordapp.com/embed/avatars/3.png';
const bad = []; let ok = 0;
const images = { pixel: {}, petpet: {}, carcoal: {}, triggered: {}, jail: {}, wasted: {}, mosiac: {}, colors: {}, america: {}, triangle: {}, deepfry: {}, ascii: {}, pride: { flag: 'transgender' },
  retromeme: { top_text: 'old bots', bottom_text: 'work again' }, modernmeme: { text: 'hello' }, captcha: { text: 'dogs' }, slap: { url2: Q } };
for (const [n, extra] of Object.entries(images)) {
  try {
    const r = await c.image_process(n, { url: P, ...extra }); const b = r.image ?? r.buffer ?? r;
    if (!['png', 'gif'].includes(r.format)) throw new Error('format ' + r.format); if (!(b.length ?? b.byteLength)) throw new Error('empty'); ok++;
  } catch (e) { bad.push([n, e.name, String(e.message).slice(0, 120)]); }
  await new Promise((r) => setTimeout(r, 400));
}
try { await c.special_image({ url: P }); ok++; } catch (e) { bad.push(['special', String(e.message).slice(0, 120)]); }
for (const m of ['joke', 'wtp', 'roast', 'yomama', 'pickup_line', 'fact', 'eight_ball', 'captcha', 'typeracer']) {
  try { const r = await c[m](); if (!r) throw new Error('no answer'); ok++; } catch (e) { bad.push([m, e.name, String(e.message).slice(0, 120)]); }
}
try { await c.logo(); bad.push(['logo', 'should be refused']); } catch { ok++; }
console.log('dagpijs ok', ok, '| ratelimits', JSON.stringify(c.ratelimits), '| failed', JSON.stringify(bad));
process.exit(bad.length ? 1 : 0);
