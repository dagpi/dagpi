// Node side of the engine's environment, shared by the tests and tools.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = new Map();

export const env = {
  // limit: the most bytes the caller can use; anything longer is a bomb and throws.
  inflate: (u8, limit) => zlib.inflateSync(u8, limit ? { maxOutputLength: limit } : undefined),
  deflate: (u8, level) => zlib.deflateSync(u8, { level }),
  asset(name) {
    if (!files.has(name)) {
      const full = path.join(root, 'assets', name);
      files.set(name, fs.existsSync(full) ? new Uint8Array(fs.readFileSync(full)) : null);
    }
    return files.get(name);
  },
  emoji: async () => null,
};
