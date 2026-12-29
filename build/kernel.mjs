// Compiles engine/kernel/*.c to engine/kernel/kernel.wasm.
//   node build/kernel.mjs [--only=jpeg,png] [--out=file.wasm] [--o=3]
// Needs clang with the wasm32 target (LLVM 16 or newer). The finished file is part of the source, so
// only people who change the C files need the compiler.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const option = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const dir = join(import.meta.dirname, '..', 'engine', 'kernel'), out = option('out') ?? join(dir, 'kernel.wasm');
const only = option('only')?.split(',').concat('memory');
const files = readdirSync(dir).filter(f => f.endsWith('.c') && (!only || only.includes(f.slice(0, -2))));
const clang = [process.env.CLANG, 'C:/Program Files/LLVM/bin/clang.exe'].find(p => p && existsSync(p)) ?? 'clang';
execFileSync(clang, [
  '--target=wasm32', '-std=c17', `-O${option('o') ?? 3}`, '-msimd128', '-mbulk-memory', '-mnontrapping-fptoint',
  '-ffp-contract=off', '-fno-strict-aliasing', '-fwrapv', '-nostdlib', '-ffreestanding', '-fvisibility=hidden',
  '-Wall', '-Wextra', '-Werror', '-Wno-unused-function', '-Wno-unused-parameter', '-Wno-incompatible-library-redeclaration',
  '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,--gc-sections', '-Wl,--export=__heap_base', '-Wl,-z,stack-size=65536', '-Wl,--initial-memory=8388608',
  '-o', out, ...files.map(f => join(dir, f)),
], { stdio: 'inherit' });
const made = readFileSync(out);
console.log(`${out}: ${(made.length / 1024).toFixed(1)} KB, ${WebAssembly.Module.exports(new WebAssembly.Module(made)).length - 2} functions from ${files.length} files`);
