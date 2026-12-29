import { cover } from '../core/pixels.js';

const TURN = Math.PI * 2, GRID = 192; // the cloth is woven no finer than this, larger pictures stretch it

// Folds along the cloth: radians per width and height, both waves run whole turns per loop.
const PX = 10.6, PY = 2.1, QX = 5.2, QY = -3.4;

export function drawFlag({ stage, a, t, memo, pics }) {
  const s = stage.w, src = a.d, out = stage.d, pixels = new Uint32Array(out.buffer);
  const flag = memo('flag', () => {
    const f = pics[0], n = Math.min(GRID, s);
    // Very long flags lose a little on both sides rather than being squeezed flat.
    return cover(f, Math.round(n * Math.min(1.6, f.w / f.h)), n);
  });
  const lum = memo('lum', () => {
    const l = new Float32Array(s * s);
    for (let i = 0, k = 0; i < l.length; i++, k += 4) l[i] = 0.57 * (0.4 + 0.72 * (src[k] * 0.3 + src[k + 1] * 0.59 + src[k + 2] * 0.11) / 255);
    return l;
  });
  const fw = flag.w, fh = flag.h, f = flag.d, turn = TURN * t;
  // The gust: folds travel faster and stand higher in one half of the loop.
  const gust = 1 + 0.28 * Math.sin(turn - 0.6), run = turn + 0.35 * Math.sin(turn);
  // Stepping along a row turns each wave by a fixed angle, so no sine is needed per pixel.
  const cp = Math.cos(PX / s), sp = Math.sin(PX / s), cq = Math.cos(QX / s), sq = Math.sin(QX / s);
  const right = fw - 1.001, low = fh - 1.001, stepX = 0.93 * fw / s, stepG = 0.55 * gust / s, wide = fw * 4;
  for (let y = 0, i = 0, k = 0; y < s; y++) {
    const v = y / s, p = v * PY - run, q = v * QY - run + 1.3, baseY = ((y + 0.5) * 0.89 / s + 0.055) * fh - 0.5;
    let sinP = Math.sin(p), cosP = Math.cos(p), sinQ = Math.sin(q), cosQ = Math.cos(q), grow = 0.45 * gust, baseX = 0.035 * fw - 0.5 + stepX / 2;
    for (let x = 0; x < s; x++, i += 4, k++) {
      const alpha = src[i + 3];
      if (alpha !== 0) {
        let fx = baseX + sinP * 0.026 * grow * fw, fy = baseY + (sinP * 0.034 + sinQ * 0.022) * grow * fh;
        if (fx < 0) fx = 0; else if (fx > right) fx = right;
        if (fy < 0) fy = 0; else if (fy > low) fy = low;
        const cx = fx | 0, cy = fy | 0, ax = fx - cx, ay = fy - cy, o = (cy * fw + cx) * 4, n = o + wide;
        // The picture shines through the cloth: its light and shade stay, part of the colour is the flag's.
        const light = 1 + (cosP * 0.72 + cosQ * 0.38) * 0.34 * grow, m = lum[k] * light, own = 0.276 + 0.184 * light;
        const k11 = ax * ay * m, k01 = ay * m - k11, k10 = ax * m - k11, k00 = m - k10 - k01 - k11;
        let r = src[i] * own + f[o] * k00 + f[o + 4] * k10 + f[n] * k01 + f[n + 4] * k11;
        let g = src[i + 1] * own + f[o + 1] * k00 + f[o + 5] * k10 + f[n + 1] * k01 + f[n + 5] * k11;
        let b = src[i + 2] * own + f[o + 2] * k00 + f[o + 6] * k10 + f[n + 2] * k01 + f[n + 6] * k11;
        if (r > 255) r = 255;
        if (g > 255) g = 255;
        if (b > 255) b = 255;
        pixels[k] = alpha << 24 | b << 16 | g << 8 | r;
      }
      const nextP = sinP * cp + cosP * sp, nextQ = sinQ * cq + cosQ * sq;
      cosP = cosP * cp - sinP * sp; sinP = nextP;
      cosQ = cosQ * cq - sinQ * sq; sinQ = nextQ;
      baseX += stepX; grow += stepG;
    }
  }
}

export default {
  name: 'flag', title: 'Flag', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 8, web: 16 }, seconds: 0.9,
  params: [{ name: 'country', type: 'country', default: 'us', aliases: ['flag'] }],
  assets: p => [`flags/${p.country}.png`],
  draw: drawFlag,
};
