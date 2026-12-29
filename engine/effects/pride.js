// Stripes from top to bottom: [colour, share]. `extra` draws what is not a stripe.
const even = (...c) => c.map(v => [v, 1]);
const RAINBOW = even(0xe40303, 0xff8c00, 0xffed00, 0x008026, 0x24408e, 0x732982);

const FLAGS = {
  gay: { stripes: RAINBOW },
  bisexual: { stripes: [[0xd60270, 2], [0x9b4f96, 1], [0x0038a8, 2]] },
  transgender: { stripes: even(0x5bcefa, 0xf5a9b8, 0xffffff, 0xf5a9b8, 0x5bcefa) },
  lesbian: { stripes: even(0xd52d00, 0xff9a56, 0xffffff, 0xd362a4, 0xa30262) },
  pansexual: { stripes: even(0xff218c, 0xffd800, 0x21b1ff) },
  asexual: { stripes: even(0x000000, 0xa3a3a3, 0xffffff, 0x800080) },
  nonbinary: { stripes: even(0xfcf434, 0xffffff, 0x9c59d1, 0x2c2c2c) },
  genderfluid: { stripes: even(0xff76a4, 0xffffff, 0xc011d7, 0x000000, 0x2f3cbe) },
  genderqueer: { stripes: even(0xb57edc, 0xffffff, 0x4a8123) },
  polysexual: { stripes: even(0xf61cb9, 0x07d569, 0x1c92f6) },
  agender: { stripes: even(0x000000, 0xb9b9b9, 0xffffff, 0xb8f483, 0xffffff, 0xb9b9b9, 0x000000) },
  aromantic: { stripes: even(0x3da542, 0xa7d379, 0xffffff, 0xa9a9a9, 0x000000) },
  // The circle is widened until it runs inside the ring, where it can be seen.
  intersex: { stripes: even(0xffd800), extra: (g, s) => g.ellipse(s / 2, s / 2, s * RING, s * RING, { stroke: 0x7902aa, width: s * 0.036 }) },
  progress: {
    stripes: RAINBOW,
    extra(g, s) {
      const c = [0x000000, 0x613915, 0x74d7ee, 0xffafc8, 0xffffff];
      // Points a little further right than on cloth, so the bands show beside the picture.
      c.forEach((fill, k) => { const x = s * (0.62 - 0.095 * k); g.poly([x - s * 0.5, 0, x, s / 2, x - s * 0.5, s, -1, s, -1, 0], { fill }); });
    },
  },
  ally: {
    stripes: even(0x000000, 0xffffff, 0x000000, 0xffffff, 0x000000, 0xffffff),
    extra(g, s) {
      const n = RAINBOW.length;
      RAINBOW.forEach(([fill], k) => {
        const y0 = s * k / n, y1 = s * (k + 1) / n, half = y => s * 0.06 + y * 0.46, gap = y => Math.max(0, y - s * 0.42) * 0.46;
        const c = s / 2;
        g.poly([c - half(y0), y0, c - gap(y0), y0, c - gap(y1), y1, c - half(y1), y1], { fill });
        g.poly([c + gap(y0), y0, c + half(y0), y0, c + half(y1), y1, c + gap(y1), y1], { fill });
      });
    },
  },
};
// The short names older libraries send.
const SHORT = { trans: 'transgender', pan: 'pansexual' };

const RING = 0.462, HOLE = 0.41; // of the side: middle of the ring, radius of the picture

function flag(g, name) {
  const s = g.w, { stripes, extra } = FLAGS[SHORT[name] || name], all = stripes.reduce((n, c) => n + c[1], 0);
  let y = 0;
  for (const [fill, share] of stripes) {
    const next = y + share * s / all;
    g.rect(0, y, s, next - y, { fill });
    y = next;
  }
  if (extra) extra(g, s);
  return g;
}

export function drawPride({ stage, a, memo }, name) {
  const s = stage.w, r = HOLE * s, cloth = memo('flag', () => flag(stage.layer(), name));
  stage.image(cloth);
  stage.ellipse(s / 2, s / 2, r + s * 0.012, r + s * 0.012, { fill: 0xffffff });
  const box = { x: s / 2 - r, y: s / 2 - r, w: 2 * r, h: 2 * r, mask: 'circle' };
  stage.image(a, box);
  // A breath of the same stripes over the picture.
  stage.image(cloth, { ...box, alpha: 0.13 });
}

export default {
  name: 'pride', title: 'Pride', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [{ name: 'flag', type: 'choice', choices: [...Object.keys(FLAGS), ...Object.keys(SHORT)], default: 'gay' }],
  draw: ctx => drawPride(ctx, ctx.p.flag),
};
