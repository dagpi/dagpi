import { dominant } from './shared/filter.js';

const HEX = '0123456789ABCDEF';

export default {
  name: 'colors', title: 'Colors', group: 'colour',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  fonts: ['mono'],
  words: [`#${HEX}%`],
  shape: ({ size }) => ({ w: size * 1.7, h: size }),
  draw({ stage, a }) {
    const { w, h } = stage, list = dominant(a, 6), n = list.length || 1;
    stage.clear(0xffffff).rect(0, 0, h, h, { fill: 0xe8eef1 }).image(a, { x: 0, y: 0, w: h, h });
    for (let i = 0; i < list.length; i++) {
      const { rgb: [r, g, b], share } = list[i], y0 = Math.round(h * i / n), y1 = Math.round(h * (i + 1) / n), row = y1 - y0;
      stage.rect(h, y0, w - h, row, { fill: [r, g, b, 1] });
      const light = (r * 0.299 + g * 0.587 + b * 0.114) > 140, colour = light ? 0x1e2328 : 0xffffff;
      const hex = `#${[r, g, b].map(v => HEX[v >> 4] + HEX[v & 15]).join('')}`, pad = h * 0.05, high = Math.min(row, h * 0.17), y = y0 + (row - high) / 2;
      stage.text(hex, { x: h + pad, y, w: (w - h) * 0.62, h: high, font: 'mono', size: high * 0.56, align: 'left', valign: 'middle', colour, fit: true });
      stage.text(`${Math.max(1, Math.round(share * 100))}%`, { x: w - pad - (w - h) * 0.3, y, w: (w - h) * 0.3, h: high, font: 'mono', size: high * 0.4, align: 'right', valign: 'middle', colour, fit: true });
    }
  },
};
