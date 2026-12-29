const NIGHT = [20, 24, 28];
// The first letter decides the side everything hangs on: Hebrew and Arabic start on the right.
const RTL = /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufefc]/u;

export default {
  name: 'quote', title: 'Quote', group: 'text',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [{ name: 'text', type: 'text', max: 280, required: true }, { name: 'username', type: 'text', max: 60 }],
  fonts: ['sans', 'hand'],
  words: ['\u201c'],
  shape: ({ size }) => ({ w: size * 2, h: size }),
  draw({ stage, a, p }) {
    const h = stage.h, d = stage.d, src = a.d, W = stage.w;
    stage.clear(NIGHT);
    // Black and white, darker towards the edges, and gone before the words begin.
    for (let y = 0; y < h; y++) {
      const v = y / h - 0.5, dim = 1 - 1.1 * v * v;
      for (let x = 0; x < h; x++) {
        const i = (y * a.w + x) * 4, o = (y * W + x) * 4, k = src[i + 3] / 255;
        const u = x / h, f = u < 0.4 ? 1 : (1 - u) / 0.6, keep = f * f * (3 - 2 * f) * dim;
        // Clear parts turn middle grey: dark cut-out logos still show.
        const l = (src[i] * 0.3 + src[i + 1] * 0.59 + src[i + 2] * 0.11) * k + 118 * (1 - k);
        const g = l < 128 ? l * l / 190 + l * 0.33 : 235 - (255 - l) * 0.83;
        d[o] = NIGHT[0] + (g - NIGHT[0]) * keep; d[o + 1] = NIGHT[1] + (g - NIGHT[1]) * keep; d[o + 2] = NIGHT[2] + (g * 1.02 - NIGHT[2]) * keep;
      }
    }
    const x = h * 0.95, w = h * 0.96, name = p.username;
    const words = { font: 'sans', size: h * 0.135, x, w, fit: true, min: h * 0.045, colour: 0xf4f7f9 };
    const box = h * (name ? 0.51 : 0.62), at = stage.measure(p.text, { ...words, h: box });
    const mark = h * 0.17, foot = name ? h * 0.19 : 0, y = (h - mark - at.h - foot) / 2 + mark;
    const side = RTL.test(p.text) ? 'right' : 'left';
    stage.text('\u201c', { font: 'sans', size: h * 0.4, x: x - h * 0.01, w: w + h * 0.02, y: y - mark, align: side, colour: 0xf5b93a });
    stage.text(p.text, { ...words, align: side, y, h: box });
    if (name) {
      const line = { font: 'hand', size: h * 0.082, fit: true, maxLines: 1, min: h * 0.05 }, ny = y + at.h + h * 0.055;
      stage.rect(side === 'left' ? x : x + w - h * 0.11, ny, h * 0.11, h * 0.014, { fill: 0xff7461 });
      stage.text(name, { ...line, x, w, y: ny + h * 0.035, h: h * 0.105, valign: 'middle', align: side, colour: 0xf5b93a });
    }
  },
};
