import { resize } from '../core/pixels.js';
import { grey, level } from './shared/filter.js';

const LETTERS = ' .,:;-_=+*!?/\\|()[]<>^~icvxzjtfrsneoaukhywmXYZUCLJTVIOQAGSEFPBDKNRHMW0123456789&%#@$';
const PARTS = 8; // a letter is compared with the picture on a grid of 2 x 4

export default {
  name: 'ascii', title: 'ASCII', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  fonts: ['mono'],
  words: [LETTERS],
  draw({ stage, a, memo, rnd }) {
    const { w, h } = stage, out = stage.d, long = Math.max(w, h);
    const cw = Math.max(4, Math.round(long / 50)), ch = Math.max(6, Math.round(cw * 1.4)), cell = cw * ch;
    const cols = Math.ceil(w / cw), rows = Math.ceil(h / ch), ox = (w - cols * cw) >> 1, oy = (h - rows * ch) >> 1;
    const font = memo('letters', () => {
      const n = LETTERS.length, ink = new Uint8Array(n * cell), part = new Float32Array(n * PARTS);
      for (let g = 1; g < n; g++) {
        const s = stage.layer(cw * 3, ch * 3);
        s.text(LETTERS[g], { x: 0, y: 0, w: cw * 3, h: ch * 3, font: 'mono', size: cw / 0.6, align: 'center', valign: 'middle', colour: 0xffffff });
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
          const v = s.d[((y + ch) * cw * 3 + x + cw) * 4 + 3];
          ink[g * cell + y * cw + x] = v;
          part[g * PARTS + (y * 4 / ch | 0) * 2 + (x * 2 / cw | 0)] += v;
        }
      }
      let top = 1;
      for (const v of part) if (v > top) top = v;
      for (let i = 0; i < part.length; i++) part[i] /= top * 0.8;
      return { ink, part };
    });
    // The picture, reduced to the same grid.
    const small = stage.layer(cols * 2, rows * 4);
    small.image(a, { x: -ox / cw * 2, y: -oy / ch * 4, w: w / cw * 2, h: h / ch * 4 });
    const l = level(grey(small, 0), { lo: 0.02, hi: 0.98, least: 0.5 }), tint = resize(small, cols, rows).d;
    stage.clear(0x0f1317);
    const want = new Float32Array(PARTS), letters = LETTERS.length;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const t = (r * cols + c) * 4;
      if (tint[t + 3] < 60) continue;
      let sum = 0;
      for (let k = 0; k < PARTS; k++) {
        const v = l[(r * 4 + (k >> 1)) * cols * 2 + c * 2 + (k & 1)];
        want[k] = 0.1 + 0.9 * v; sum += v;
      }
      let best = 0, least = Infinity;
      for (let g = 0; g < letters; g++) {
        // Among letters that fit about equally well chance decides, or flat areas repeat one letter.
        let e = rnd() * 0.3;
        for (let k = 0; k < PARTS; k++) { const q = font.part[g * PARTS + k] - want[k]; e += q * q; }
        if (e < least) { least = e; best = g; }
      }
      const mean = sum / PARTS, peak = Math.max(tint[t], tint[t + 1], tint[t + 2], 1), lift = Math.max(1, (70 + 185 * Math.sqrt(mean)) / peak);
      const cr = Math.min(255, tint[t] * lift + 8), cg = Math.min(255, tint[t + 1] * lift + 8), cb = Math.min(255, tint[t + 2] * lift + 8);
      const x0 = ox + c * cw, y0 = oy + r * ch;
      for (let y = Math.max(0, -y0); y < ch && y0 + y < h; y++) for (let x = Math.max(0, -x0); x < cw && x0 + x < w; x++) {
        // A faint wash of the same colour behind the letters holds the picture together.
        const v = 0.4 * mean + (1 - 0.4 * mean) * font.ink[best * cell + y * cw + x] / 255, o = ((y0 + y) * w + x0 + x) * 4;
        out[o] += (cr - out[o]) * v; out[o + 1] += (cg - out[o + 1]) * v; out[o + 2] += (cb - out[o + 2]) * v;
      }
    }
  },
};
