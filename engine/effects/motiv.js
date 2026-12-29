import { EngineError } from '../core/error.js';

const WALL = 0x0c0e10;

// Everything on the poster, measured from the size of the picture that hangs on it.
function plan(a, p, size, measure) {
  const w = size, most = Math.min(w * 0.8, size * 0.86 * a.w / a.h), pw = Math.max(w * 0.12, most), ph = pw * a.h / a.w;
  const top = w * 0.085, gap = w * 0.022;
  const title = { font: 'meme', upper: true, size: w * 0.125, w: w * 0.84, h: w * 0.31, maxLines: 2, fit: true, min: w * 0.05, align: 'center' };
  const line = { font: 'sans', size: w * 0.05, w: w * 0.8, h: w * 0.28, maxLines: 5, fit: true, min: w * 0.036, align: 'center' };
  const th = p.top_text ? measure(p.top_text, title).h : 0, lh = p.bottom_text ? measure(p.bottom_text, line).h : 0;
  const ty = top + ph + gap * 2 + w * 0.025, ly = ty + th + (th && lh ? w * 0.032 : 0);
  return { w, pw, ph, top, gap, title, line, th, lh, ty, ly, h: Math.round(ly + lh + w * 0.065) };
}

export default {
  name: 'motiv', title: 'Motivational Poster', group: 'text',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'top_text', type: 'text', max: 80 }, { name: 'bottom_text', type: 'text', max: 200 }],
  fonts: ['meme', 'sans'],
  shape({ a, p, size, measure }) {
    if (!p.top_text && !p.bottom_text) throw new EngineError(422, 'Field required: top_text or bottom_text', { loc: ['query', 'top_text'], type: 'value_error.missing' });
    return plan(a, p, size, measure);
  },
  draw({ stage, a, p }) {
    const m = plan(a, p, stage.w, (s, o) => stage.measure(s, o)), x = (m.w - m.pw) / 2, thin = Math.max(1, m.w * 0.0045);
    stage.clear(WALL);
    stage.rect(x - m.gap, m.top - m.gap, m.pw + m.gap * 2, m.ph + m.gap * 2, { stroke: 0xe9eef1, width: thin });
    // Paper behind the picture, or a dark cut-out logo would vanish on the wall.
    stage.rect(x, m.top, m.pw, m.ph, { fill: 0xe8eef1 }).image(a, { x, y: m.top, w: m.pw, h: m.ph });
    if (m.th) stage.text(p.top_text, { ...m.title, x: (m.w - m.title.w) / 2, y: m.ty, colour: 0xffffff });
    if (m.lh) stage.text(p.bottom_text, { ...m.line, x: (m.w - m.line.w) / 2, y: m.ly, colour: 0xd5dde2 });
  },
};
