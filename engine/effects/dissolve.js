import { clamp, words } from '../core/pixels.js';

const TAU = Math.PI * 2;

export default {
  name: 'dissolve', title: 'Dissolve', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 2.2,
  params: [{ name: 'transparent', type: 'bool', default: false }],
  draw({ stage, a, t, p, rnd, memo }) {
    const s = stage.w, src = a.px || words(a.d), out = stage.px;
    // Dust shows on what it is not: a dark ground for light pictures and the other way round.
    const ground = memo('ground', () => {
      let sum = 0, n = 0;
      for (let i = 0; i < a.d.length; i += 64) if (a.d[i + 3] > 127) { sum += a.d[i] * 0.3 + a.d[i + 1] * 0.59 + a.d[i + 2] * 0.11; n++; }
      return n && sum / n < 92 ? 0xe8eef1 : 0x1e2328;
    });
    if (!p.transparent) stage.clear(ground);
    if (t < 0.03) { stage.image(a); return; }
    const grain = Math.max(2, Math.round(s / 56)), across = Math.ceil(s / grain);
    const specks = memo('specks', () => {
      const list = new Float32Array(across * across * 5);
      for (let k = 0, q = 0; k < across * across; k++, q += 5) {
        const x = k % across / across, y = (k / across | 0) / across;
        // Loosens at the right, with ragged clumps.
        list[q] = clamp((1 - x) * 0.72 + 0.1 * Math.sin(y * 11 + 1) * Math.sin(x * 7 + y * 5) + 0.1 + (rnd() - 0.5) * 0.3) * 0.26;
        list[q + 1] = 0.45 + 0.75 * rnd(); list[q + 2] = -0.12 - 0.5 * rnd(); list[q + 3] = rnd(); list[q + 4] = rnd();
      }
      return list;
    });
    for (let k = 0, q = 0; k < across * across; k++, q += 5) {
      const cx = k % across * grain, cy = (k / across | 0) * grain, late = specks[q];
      // Carried off on the way out, drawn back in along a wider curl.
      const turn = 0.45 + late * 0.75, home = t >= turn;
      const go = home ? 1 - clamp((t - turn) / 0.28) : clamp((t - 0.05 - late) / 0.3);
      if (go <= 0) {
        for (let y = cy, ye = Math.min(s, cy + grain); y < ye; y++) for (let x = cx, xe = Math.min(s, cx + grain); x < xe; x++) {
          const v = src[y * s + x];
          if (v >= 0xff000000 || (v >>> 24) > 127) out[y * s + x] = (v | 0xff000000) >>> 0;
        }
        continue;
      }
      if (go >= 1) continue;
      const v = src[Math.min(s - 1, cy + (grain >> 1)) * s + Math.min(s - 1, cx + (grain >> 1))];
      if ((v >>> 24) < 128) continue;
      const f = home ? go * go * (3 - 2 * go) : go ** 1.7, curl = Math.sin(go * 4 + specks[q + 3] * TAU) * 0.07 * go;
      const x = cx + s * (f * specks[q + 1] * 0.62 + curl), y = cy + s * (f * specks[q + 2] * (home ? 0.75 : 0.8) + (home ? 0.1 * Math.sin(Math.PI * go) : 0) + curl * 0.8);
      const size = Math.max(1, Math.round(grain * (go > 0.72 + 0.28 * specks[q + 4] ? 0 : go > 0.45 ? 0.7 : 1)));
      if (go > 0.76 + 0.24 * specks[q + 4]) continue;
      const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y)), x1 = Math.min(s, Math.round(x) + size), y1 = Math.min(s, Math.round(y) + size);
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) out[j * s + i] = (v | 0xff000000) >>> 0;
    }
  },
};
