const WIDE = 0.84;

export default {
  name: 'wanted', title: 'Wanted', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [{ name: 'reward', type: 'text', max: 40, default: '$5,000' }],
  words: ['REWARD'],
  fonts: ['meme'],
  art: ['wanted/paper', 'wanted/nail', 'wanted/letters'],
  shape: ({ size }) => ({ w: size * WIDE, h: size }),
  draw({ stage, a, p }) {
    const s = stage.h, m = stage.w / 2, left = m - s / 2;
    const sheet = { x: left, y: 0, w: s, h: s };
    stage.art('wanted/paper', sheet);
    stage.art('wanted/letters', { x: m - s * 0.37, y: -s * 0.184, w: s * 0.74 });

    // Printed on the sheet: the paper is the white of the picture.
    const n = Math.round(s * 0.478), pic = stage.layer(n, n);
    pic.clear(0xffffff).image(a, { w: n, h: n });
    const d = pic.d;
    for (let i = 0; i < d.length; i += 4) {
      const g = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11, k = 0.12 + 0.88 * g / 255;
      d[i] = (d[i] * 0.3 + g * 0.7) * 0.25 + 235 * k * 0.75 + 4;
      d[i + 1] = (d[i + 1] * 0.3 + g * 0.7) * 0.2 + 208 * k * 0.8;
      d[i + 2] = (d[i + 2] * 0.3 + g * 0.7) * 0.12 + 152 * k * 0.88;
    }
    const x = Math.round(m - n / 2), y = Math.round(s * 0.34), line = Math.max(1, s * 0.016);
    stage.image(pic, { x, y });
    stage.rect(x, y, n, n, { stroke: 0x1e2328, width: line });

    const ink = 0x1e2328, low = s * 0.831, tall = s * 0.103;
    const label = stage.measure('REWARD', { font: 'meme', size: s * 0.06 });
    const text = stage.measure(p.reward, { font: 'meme', size: tall, fit: true, w: s * 0.68, h: tall, maxLines: 1, upper: true });
    if (text.w + label.w + s * 0.03 < s * 0.68) {
      const from = m - (text.w + label.w + s * 0.03) / 2;
      stage.text('REWARD', { x: from, y: low, h: tall, w: label.w + 2, size: s * 0.06, font: 'meme', valign: 'middle', align: 'left', colour: 0xc22f1f });
      stage.text(p.reward, { x: from + label.w + s * 0.03, y: low, w: s * 0.7, h: tall, size: tall, fit: true, maxLines: 1, font: 'meme', valign: 'middle', align: 'left', colour: ink, upper: true });
    } else stage.text(p.reward, { x: m - s * 0.35, y: low, w: s * 0.7, h: tall, size: tall, fit: true, font: 'meme', valign: 'middle', align: 'center', colour: ink, upper: true });
    stage.art('wanted/nail', sheet);
  },
};
