const TURN = -0.07, INK = 0x1e2328;

export default {
  name: 'polaroid', title: 'Polaroid', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [{ name: 'text', type: 'text', max: 60 }],
  fonts: ['hand'],
  shape: ({ size }) => ({ w: size * 0.9, h: size }),
  draw({ stage, a, p }) {
    const s = stage.h, W = stage.w, w = Math.round(s * 0.76), h = Math.round(s * 0.88), line = s * 0.02;
    const card = stage.layer(w + 8, h + 8), rim = w * 0.07, n = Math.round(w - 2 * rim), x = Math.round(4 + rim), y = x;
    card.round(4 + line / 2, 4 + line / 2, w - line, h - line, line, { fill: 0xffffff, stroke: INK, width: line });
    card.rect(x, y, n, n, { fill: 0xbfe3f3 }).image(a, { x, y, w: n, h: n });
    card.rect(x, y, n, n, { stroke: INK, width: line * 0.6 });
    const low = y + n + line * 0.3, room = h + 4 - line - low;
    if (p.text) card.text(p.text, { x: x + n * 0.02, y: low + room * 0.06, w: n * 0.96, h: room * 0.86, size: room * 0.66, fit: true, font: 'hand', colour: INK, align: 'center', valign: 'middle' });
    stage.image(card, { x: (W - card.w) / 2, y: s * 0.99 - card.h - s * 0.015, rot: TURN });
    // Tape with torn ends, across the top edge.
    const cx = W * 0.47, cy = s * 0.095, tw = s * 0.15, th = s * 0.047, c = Math.cos(0.1), q = Math.sin(0.1);
    const tape = [-1, -1, 1, -1, 0.93, -0.5, 1, 0, 0.93, 0.5, 1, 1, -1, 1, -0.93, 0.5, -1, 0, -0.93, -0.5];
    for (let k = 0; k < tape.length; k += 2) {
      const u = tape[k] * tw, v = tape[k + 1] * th;
      tape[k] = cx + u * c - v * q; tape[k + 1] = cy + u * q + v * c;
    }
    stage.poly(tape, { fill: 0x8ccbea, alpha: 0.8 }).poly(tape, { stroke: INK, width: line * 0.7 });
  },
};
