// A second opinion on the finished files: Python's Pillow library opens what the engine wrote.
// Tests that ask it are skipped on a computer without Python and Pillow.
import { spawnSync } from 'node:child_process';

const python = (name, args) => spawnSync(name, ['-X', 'utf8', '-c', ...args], { encoding: 'utf8', maxBuffer: 1e8 });
const name = ['python', 'python3'].find(n => python(n, ['import PIL']).status === 0);

export const skip = name ? false : 'Python with Pillow is not installed';

/** Runs a Python program on the files and returns the JSON it prints. */
export function ask(program, files) {
  const r = python(name, [program, ...files]);
  if (r.status !== 0) throw new Error(r.stderr || String(r.error));
  return JSON.parse(r.stdout);
}
