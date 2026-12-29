import { resize } from '../core/pixels.js';
import { atMost, grain, soften } from './shared/filter.js';

// The 8 x 8 cosine transform behind JPEG, used only to throw most of it away.
const WAVE = new Float32Array(64);
for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++) WAVE[u * 8 + x] = Math.cos((2 * x + 1) * u * Math.PI / 16) * (u ? 0.5 : Math.SQRT1_2 / 2);

const box = new Float32Array(64), half = new Float32Array(64), wave = new Float32Array(64);
function crush(p, w, h, coarse) {
  for (let y0 = 0; y0 < h; y0 += 8) for (let x0 = 0; x0 < w; x0 += 8) {
    for (let y = 0; y < 8; y++) {
      const row = Math.min(h - 1, y0 + y) * w;
      for (let x = 0; x < 8; x++) box[y * 8 + x] = p[row + Math.min(w - 1, x0 + x)];
    }
    // Only the lowest four frequencies ever survive, so only those are worked out.
    for (let y = 0; y < 8; y++) for (let u = 0; u < 4; u++) {
      let s = 0;
      for (let x = 0; x < 8; x++) s += box[y * 8 + x] * WAVE[u * 8 + x];
      half[y * 8 + u] = s;
    }
    for (let v = 0; v < 4; v++) for (let u = 0; u < 4; u++) {
      let s = 0;
      if (u + v < 5) for (let y = 0; y < 8; y++) s += half[y * 8 + u] * WAVE[v * 8 + y];
      const q = coarse * (1 + (u + v) * 0.55);
      wave[v * 8 + u] = Math.round(s / q) * q;
    }
    for (let y = 0; y < 8; y++) for (let u = 0; u < 4; u++) {
      let s = 0;
      for (let v = 0; v < 4; v++) s += wave[v * 8 + u] * WAVE[v * 8 + y];
      half[y * 8 + u] = s;
    }
    const y1 = Math.min(8, h - y0), x1 = Math.min(8, w - x0);
    for (let y = 0; y < y1; y++) for (let x = 0; x < x1; x++) {
      let s = 0;
      for (let u = 0; u < 4; u++) s += half[y * 8 + u] * WAVE[u * 8 + x];
      p[(y0 + y) * w + x0 + x] = s;
    }
  }
}

export default {
  name: 'deepfry', title: 'Deep fry', group: 'colour',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a, rnd }) {
    const pic = atMost(a, 256), { w, h } = pic, n = w * h, src = pic.d, d = new Uint8ClampedArray(n * 4);
    const l = new Float32Array(n), cb = new Float32Array(n), cr = new Float32Array(n), noise = grain(n, rnd);
    for (let i = 0, o = 0; i < n; i++, o += 4) l[i] = src[o] * 0.299 + src[o + 1] * 0.587 + src[o + 2] * 0.114;
    const wide = soften(l.slice(), w, h, 4, 1);
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const v = l[i], sharp = v + (v - wide[i]) * 2.2 + (noise[i] - 0.5) * 70;
      // Hard contrast, and everything pushed towards the pan: red and yellow.
      l[i] = 122 + (sharp - 126) * 1.5;
      cb[i] = (src[o + 2] - v) * 0.564 * 2.6 - 24;
      cr[i] = (src[o] - v) * 0.713 * 2.6 + 24;
    }
    crush(l, w, h, 34);
    // Colour is kept at half size, as real files do; it smears over the outlines.
    const cw = w + 1 >> 1, ch = h + 1 >> 1;
    const small = p => {
      const s = new Float32Array(cw * ch);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const r = y * 2 * w, q = Math.min(h - 1, y * 2 + 1) * w, x1 = Math.min(w - 1, x * 2 + 1);
        s[y * cw + x] = (p[r + x * 2] + p[r + x1] + p[q + x * 2] + p[q + x1]) / 4;
      }
      crush(s, cw, ch, 44);
      return s;
    };
    const sb = small(cb), sr = small(cr);
    for (let y = 0, i = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, i++, o += 4) {
      const c = (y >> 1) * cw + (x >> 1), v = l[i];
      d[o] = v + 1.402 * sr[c]; d[o + 1] = v - 0.344 * sb[c] - 0.714 * sr[c]; d[o + 2] = v + 1.772 * sb[c];
      d[o + 3] = src[o + 3];
    }
    stage.d.set((w === stage.w && h === stage.h ? { d } : resize({ w, h, d }, stage.w, stage.h)).d);
  },
};
