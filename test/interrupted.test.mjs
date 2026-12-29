// A server may stop a request anywhere, and the next one finds the memory as it was left.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { quantize } from '../engine/core/palette.js';
import { Stage } from '../engine/core/stage.js';
import { start, stop } from '../engine/kernel/index.js';

const module = new WebAssembly.Module(readFileSync(new URL('../engine/kernel/kernel.wasm', import.meta.url)));
const W = 384, H = 384;

// Every third pixel is white, the others have far more than 256 colours.
const busy = soft => {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0, k = 0; k < d.length; i++, k += 4) {
    if (i % 3 === 0) { d.fill(255, k, k + 4); continue; }
    d[k] = i * 7; d[k + 1] = i >> 9; d[k + 2] = i * i; d[k + 3] = soft && i % 3 === 1 ? 40 + i % 160 : 255;
  }
  return { w: W, h: H, frames: [d], delays: [0] };
};
const pictures = [busy(false), busy(true)];
// Short prints: a failing comparison of whole pictures would take minutes to describe.
const print = (...parts) => parts.reduce((h, p) => h.update(typeof p === 'number' ? String(p) : p), createHash('sha1')).digest('hex');
const reduced = k => {
  const { palette, alpha, count, transparent, frames } = quantize(pictures[k], { colours: 255, dither: !k, soft: !!k });
  return print(palette, alpha, count, transparent, frames[0]);
};
const drawn = () => {
  const s = new Stage(120, 120);
  for (let k = 0; k < 40; k++) s.poly([5 + k, 5, 110, 20 + k, 60, 110 - k], { fill: 0xff8800, stroke: 0x112233, width: 5 });
  return print(s.d);
};

function interrupt(work, ms) {
  const context = vm.createContext({ work });
  try { vm.runInContext('for (;;) work()', context, { timeout: ms }); } catch (e) { return e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'; }
  return false;
}

for (const [name, before] of [['JavaScript', stop], ['WebAssembly', () => start(module)]]) {
  test(`what a stopped call leaves behind does not reach the next picture, ${name}`, () => {
    before();
    try {
      const clean = [reduced(0), reduced(1)], lines = drawn();
      let stopped = 0;
      for (let i = 0; i < 24; i++) {
        stopped += interrupt(i % 3 === 2 ? drawn : () => reduced(i % 3), 9 + i);
        for (const k of [0, 1]) assert.equal(reduced(k), clean[k], `after ${stopped} stops`);
        assert.equal(drawn(), lines, `lines after ${stopped} stops`);
      }
      assert.ok(stopped > 20, String(stopped));
    } finally { stop(); }
  });
}
