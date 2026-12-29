// Bundles the engine into one small file for browsers: out/site/js/engine.js.
// Usage: node build/engine.mjs [--out=file.js]
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const asked = process.argv.slice(2).find(a => a.startsWith('--out='))?.slice(6);
const file = path.resolve(asked || path.join(root, 'out/site/js/engine.js'));

const { outputFiles: [js] } = await build({
  entryPoints: [path.join(root, 'engine/index.js')],
  bundle: true, minify: true, write: false,
  format: 'esm', platform: 'browser', target: ['es2022', 'safari16.4'],
  legalComments: 'none', banner: { js: '/* Dagpi engine, MIT licence, https://dagpi.xyz */' },
  logLevel: 'warning',
});

fs.mkdirSync(path.dirname(file), { recursive: true });
// Written aside and renamed, so a page never loads half a file.
const part = `${file}.${process.pid}`;
fs.writeFileSync(part, js.contents);
fs.renameSync(part, file);
const kb = n => `${(n / 1024).toFixed(1)} KB`;
console.log(`${kb(js.contents.length)}, gzip ${kb(gzipSync(js.contents).length)}, brotli ${kb(brotliCompressSync(js.contents).length)}  ${file}`);
