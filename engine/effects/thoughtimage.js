import { clamp } from '../core/pixels.js';

const INK = 0x1e2328, LINE = 14 / 512, FACE = 0.56;
// The words keep to a box inside the cloud: this wide, and this far from its top and bottom.
const WIDE = 0.66, EDGE = 0.14;
// A few words may shout, a long thought gets smaller type.
const type = (s, str) => ({ font: 'hand', size: s * (str.length < 12 ? 0.14 : str.length < 36 ? 0.108 : 0.076), w: s * WIDE });
// Room the words need decides how tall the cloud and the whole picture become.
const cloudOf = (measure, s, str) => clamp(measure(str, type(s, str)).h / s + EDGE * 2 + 0.03, 0.42, 0.9);

// Between an oval and a box, so the first and last line of a long thought still fit.
const bend = v => Math.sign(v) * Math.abs(v) ** 0.55;

// Lumps at even steps along that shape and a body that fills it, first in ink and then a line's width smaller in white.
function cloud(g, x, y, rx, ry, line) {
  const lump = Math.min(rx * 0.34, ry * 0.4), ax = rx - lump, ay = ry - lump, path = [];
  let round = 0;
  for (let k = 0; k < 240; k++) {
    const t = k / 240 * Math.PI * 2;
    path.push(x + bend(Math.cos(t)) * ax, y + bend(Math.sin(t)) * ay);
    if (k) round += Math.hypot(path[k * 2] - path[k * 2 - 2], path[k * 2 + 1] - path[k * 2 - 1]);
  }
  const n = Math.round(round / (lump * 1.25)), spots = [];
  for (let k = 1, gone = 0; k < 240 && spots.length < n; k++) {
    gone += Math.hypot(path[k * 2] - path[k * 2 - 2], path[k * 2 + 1] - path[k * 2 - 1]);
    if (gone >= round / n * (spots.length + 0.35)) spots.push([path[k * 2], path[k * 2 + 1], lump * (0.9 + 0.1 * Math.sin(spots.length * 2.4))]);
  }
  // A long thought needs the corners too, so the body of a tall cloud reaches further into its lumps.
  const body = lump * clamp((ry / rx - 0.42) * 2, 0.28, 0.5), wide = 1 + body / ax, high = 1 + body / ay, core = path.map((v, k) => (k % 2 ? y + (v - y) * high : x + (v - x) * wide));
  for (const [cx, cy, r] of spots) g.ellipse(cx, cy, r, r, { fill: INK });
  g.poly(core, { fill: INK, stroke: INK, width: line * 2 });
  for (const [cx, cy, r] of spots) g.ellipse(cx, cy, r - line, r - line, { fill: 0xffffff });
  g.poly(core, { fill: 0xffffff });
}

export default {
  name: 'thoughtimage', title: 'Thought Bubble', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [{ name: 'text', type: 'text', max: 200, required: true }],
  fonts: ['hand'],
  shape: ({ size, p, measure }) => ({ w: size, h: size * (cloudOf(measure, size, p.text) + FACE + 0.09) }),
  draw({ stage, a, p }) {
    const s = stage.w, line = s * LINE, tall = cloudOf((str, o) => stage.measure(str, o), s, p.text) * s;
    const r = s * FACE / 2 - line / 2, x = s * 0.36, y = stage.h - r - line / 2 - 1;
    stage.ellipse(x, y, r - 1, r - 1, { fill: 0xbfe3f3 });
    stage.image(a, { x: x - r, y: y - r, w: 2 * r, h: 2 * r, mask: 'circle' });
    stage.ellipse(x, y, r, r, { stroke: INK, width: line });
    cloud(stage, s / 2, tall / 2, s / 2 - 1, tall / 2 - 1, line);
    for (const [u, v, size] of [[0.7, 0.045, 0.052], [0.665, 0.145, 0.034]]) stage.ellipse(s * u + s * 0.05, tall + s * v, s * size, s * size * 0.9, { fill: 0xffffff, stroke: INK, width: line });
    stage.text(p.text, { ...type(s, p.text), x: s * (1 - WIDE) / 2, y: s * EDGE, h: tall - s * EDGE * 2, fit: true, colour: INK, align: 'center', valign: 'middle' });
  },
};
