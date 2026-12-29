import { mix, rgba } from '../core/pixels.js';

const part = c => (c /= 255, c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const light = c => 0.2126 * part(c[0]) + 0.7152 * part(c[1]) + 0.0722 * part(c[2]);
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const DARK = [16, 19, 22], WHITE = [255, 255, 255];

// The colour people would name when asked about the picture: vivid pixels vote by hue.
function colourOf({ d }) {
  const votes = new Float64Array(12 * 4);
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 28) {
    if (d[i + 3] < 128) continue;
    const x = d[i], y = d[i + 1], z = d[i + 2], max = Math.max(x, y, z), c = max - Math.min(x, y, z);
    r += x; g += y; b += z; n++;
    if (c < 24) continue;
    const hue = max === x ? (y - z) / c + 6 : max === y ? (z - x) / c + 2 : (x - y) / c + 4, k = (hue * 2 | 0) % 12 * 4;
    votes[k] += c; votes[k + 1] += x * c; votes[k + 2] += y * c; votes[k + 3] += z * c;
  }
  if (!n) return [18, 96, 143];
  let best = 0;
  for (let k = 4; k < 48; k += 4) if (votes[k] > votes[best]) best = k;
  const v = votes[best];
  let c = v > n * 5 ? [votes[best + 1] / v, votes[best + 2] / v, votes[best + 3] / v] : mix([r / n, g / n, b / n], [18, 96, 143], 0.35);
  // A bright colour keeps its spirit and gets dark letters; others go deep enough for white ones.
  if (light(c) > 0.3) return c.slice(0, 3);
  while (contrast(light(c), 1) < 5) c = c.map(q => q * 0.94);
  while (light(c) < 0.035) c = c.map(q => q * 1.06 + 3);
  return c.slice(0, 3);
}

export default {
  name: 'welcome', title: 'Welcome', group: 'text',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [
    { name: 'username', type: 'text', max: 60, required: true },
    { name: 'text', type: 'text', max: 120 },
    { name: 'bg', type: 'colour' },
  ],
  fonts: ['sans', 'hand'],
  words: ['Welcome'],
  shape: ({ size }) => ({ w: size * 2, h: Math.round(size * 2 / 3) }),
  draw({ stage, a, p, rnd, memo }) {
    const h = stage.h, w = stage.w, back = memo('back', () => (p.bg ? rgba(p.bg).slice(0, 3) : colourOf(a))), l = light(back);
    const ink = contrast(l, light(DARK)) > contrast(l, 1) ? DARK : WHITE, cx = h * 0.6, cy = h * 0.5, r = h * 0.36;
    stage.clear(back);
    const tint = k => mix(back, ink, k);
    // Rings around the avatar and paper snips, all close to the background: letters stay readable.
    stage.ellipse(cx, cy, h * 0.86, h * 0.86, { fill: tint(0.05) }).ellipse(cx, cy, h * 0.6, h * 0.6, { fill: tint(0.1) });
    for (let k = 0; k < 26; k++) {
      const x = w * (k + rnd()) / 26, y = h * (k % 2 ? 0.02 + 0.13 * rnd() : 0.98 - 0.13 * rnd()), turn = rnd() * 3.14, z = h * (0.018 + 0.02 * rnd());
      if (k % 3) stage.line([x - Math.cos(turn) * z, y - Math.sin(turn) * z, x + Math.cos(turn) * z, y + Math.sin(turn) * z], { stroke: tint(0.3), width: h * 0.022 });
      else stage.ellipse(x, y, h * 0.018, h * 0.018, { fill: tint(0.42) });
    }
    stage.ellipse(cx, cy, r + h * 0.035, r + h * 0.035, { fill: ink });
    stage.ellipse(cx, cy, r, r, { fill: tint(0.72) }).image(a, { x: cx - r, y: cy - r, w: r * 2, h: r * 2, mask: 'circle' });

    const x = h * 1.16, bw = w - x - h * 0.16;
    const hello = { font: 'hand', size: h * 0.155, x, w: bw }, who = { font: 'sans', size: h * 0.27, x, w: bw, fit: true, maxLines: 1, min: h * 0.12, h: h * 0.38 };
    const more = { font: 'sans', size: h * 0.105, x, w: bw, fit: true, maxLines: 2, min: h * 0.08, h: h * 0.27 };
    const a1 = stage.measure('Welcome', hello).h, a2 = stage.measure(p.username, who).h, a3 = p.text ? stage.measure(p.text, more).h : 0;
    const g1 = h * 0.025, g2 = a3 ? h * 0.05 : 0;
    let y = (h - a1 - a2 - a3 - g1 - g2) / 2;
    stage.text('Welcome', { ...hello, y, colour: ink });
    stage.text(p.username, { ...who, y: y += a1 + g1, align: 'left', colour: ink });
    if (a3) stage.text(p.text, { ...more, y: y + a2 + g2, align: 'left', colour: ink });
  },
};
