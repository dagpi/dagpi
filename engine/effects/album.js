const TALL = 0.72, INK = 0x1e2328;

// The most common strong colour of the picture, dark enough to carry white letters.
function cloth(d) {
  const bins = new Float64Array(12 * 4);
  for (let i = 0; i < d.length; i += 28) {
    const r = d[i], g = d[i + 1], b = d[i + 2], hi = Math.max(r, g, b), span = hi - Math.min(r, g, b);
    if (d[i + 3] < 128 || span < 40) continue;
    const turn = hi === r ? (g - b) / span + 6 : hi === g ? (b - r) / span + 2 : (r - g) / span + 4;
    const at = Math.floor(turn * 2 + 0.5) % 12 * 4;
    bins[at] += r * span; bins[at + 1] += g * span; bins[at + 2] += b * span; bins[at + 3] += span;
  }
  let best = 0;
  for (let k = 4; k < 48; k += 4) if (bins[k + 3] > bins[best + 3]) best = k;
  const n = bins[best + 3];
  if (n < 2000) return [85, 96, 106];
  const [r, g, b] = [bins[best] / n, bins[best + 1] / n, bins[best + 2] / n];
  const low = Math.min(r, g, b) * 0.6, f = Math.min(1.5, 92 / ((r - low) * 0.3 + (g - low) * 0.59 + (b - low) * 0.11));
  return [Math.min(255, (r - low) * f), Math.min(255, (g - low) * f), Math.min(255, (b - low) * f)];
}

export default {
  name: 'album', title: 'Album', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [{ name: 'text', type: 'text', max: 60 }],
  fonts: ['meme'],
  art: ['album/record'],
  shape: ({ size }) => ({ w: size, h: size * TALL }),
  draw({ stage, a, p, memo }) {
    const s = stage.w, line = s * 0.024, x = Math.round(line / 2 + 1), n = Math.round(stage.h - line - 3), y = x;
    const disc = n * 0.95;
    stage.art('album/record', { x: s - disc - s * 0.004, y: y + (n - disc) / 2, w: disc, rot: 0.35 });
    stage.rect(x, y, n, n, { fill: 0xbfe3f3 });
    if (p.text) {
      const strip = Math.round(n * 0.2), keep = n - strip, cut = a.w * strip / n;
      stage.image(a, { x, y: y + strip, w: n, h: keep, crop: [0, cut * 0.45, a.w, a.h - cut] });
      stage.rect(x, y, n, strip, { fill: memo('cloth', () => cloth(a.d)) });
      stage.text(p.text, { x: x + n * 0.05, y: y + strip * 0.1, w: n * 0.9, h: strip * 0.8, size: strip * 0.7, fit: true, font: 'meme', colour: 0xffffff, align: 'left', valign: 'middle', upper: true });
      stage.rect(x, y + strip - line * 0.3, n, line * 0.6, { fill: INK });
    } else stage.image(a, { x, y, w: n, h: n });
    // The fold of the card, along the spine.
    stage.rect(x + n * 0.035, y, Math.max(1, n * 0.012), n, { fill: 0xffffff, alpha: 0.35 });
    stage.round(x, y, n, n, line, { stroke: INK, width: line });
  },
};
