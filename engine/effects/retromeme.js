import { EngineError } from '../core/error.js';

export default {
  name: 'retromeme', title: 'Retro Meme', group: 'text',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'top_text', type: 'text', max: 160 }, { name: 'bottom_text', type: 'text', max: 160 }],
  fonts: ['meme'],
  shape({ a, p }) {
    if (!p.top_text && !p.bottom_text) throw new EngineError(422, 'Field required: top_text or bottom_text', { loc: ['query', 'top_text'], type: 'value_error.missing' });
    return a;
  },
  draw({ stage, a, p }) {
    const { w, h } = stage, edge = Math.min(w, h) * 0.03;
    // One line alone may grow taller than two that share the picture.
    const room = (h - edge * 2) * (p.top_text && p.bottom_text ? 0.33 : 0.46), size = Math.min(w * 0.15, h * 0.24, room);
    const opts = {
      font: 'meme', upper: true, size, fit: true, min: Math.min(size, Math.max(8, size * 0.24)),
      x: edge, w: w - edge * 2, h: room, align: 'center', colour: 0xffffff, outline: 0x000000, outlineWidth: Math.max(1.4, size * 0.085),
    };
    stage.image(a);
    if (p.top_text) stage.text(p.top_text, { ...opts, y: edge });
    if (p.bottom_text) stage.text(p.bottom_text, { ...opts, y: h - edge - room, valign: 'bottom' });
  },
};
