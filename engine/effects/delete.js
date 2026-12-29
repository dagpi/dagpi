const INK = 0x1e2328, TALL = 0.8;

export default {
  name: 'delete', title: 'Delete', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  words: ['Delete', 'forever?', 'Keep'],
  fonts: ['hand'],
  art: ['shared/hand-point'],
  shape: ({ size }) => ({ w: size, h: size * TALL }),
  draw({ stage, a }) {
    const s = stage.w, line = s * 0.02, k = line / 2 + 1, W = s - 2 * k, H = stage.h - 2 * k, r = s * 0.035;
    stage.round(k, k, W, H, r, { fill: 0xffffff });
    // The title bar is the punched edge of an animator's sheet.
    const bar = s * 0.105;
    stage.round(k, k, W, bar + r, r, { fill: 0xf5b93a }).rect(k, k + bar, W, r + 1, { fill: 0xffffff });
    stage.line([k, k + bar, k + W, k + bar], { stroke: INK, width: line * 0.7 });
    const hole = s * 0.019, cy = k + bar * 0.5;
    stage.round(s * 0.375, cy - hole * 0.62, s * 0.075, hole * 1.24, hole, { fill: INK });
    stage.ellipse(s * 0.5, cy, hole, hole, { fill: INK });
    stage.round(s * 0.55, cy - hole * 0.62, s * 0.075, hole * 1.24, hole, { fill: INK });
    stage.round(k, k, W, H, r, { stroke: INK, width: line });

    const n = Math.round(s * 0.43), x = Math.round(s * 0.065), y = Math.round(s * 0.245);
    stage.rect(x, y, n, n, { fill: 0xbfe3f3 }).image(a, { x, y, w: n, h: n });
    stage.rect(x, y, n, n, { stroke: INK, width: line * 0.7 });
    const tx = s * 0.525, big = s * 0.098;
    stage.text('Delete\nforever?', { x: tx, y: s * 0.185, w: s * 0.43, size: big, font: 'hand', colour: INK, align: 'left' });

    const by = s * 0.465, bh = s * 0.115, small = s * 0.06;
    const button = (label, bx, bw, fill, colour) => {
      stage.round(bx, by, bw, bh, bh * 0.28, { fill, stroke: INK, width: line * 0.7 });
      stage.text(label, { x: bx, y: by, w: bw, h: bh, size: small, font: 'hand', colour, align: 'center', valign: 'middle' });
    };
    button('Keep', tx, s * 0.185, 0xffffff, INK);
    button('Delete', tx + s * 0.21, s * 0.225, 0xc22f1f, 0xffffff);
    // A glove for a pointer, about to press the red one.
    const w = s * 0.34;
    stage.art('shared/hand-point', { x: tx + s * 0.345 - 0.45 * w, y: s * 0.545 - 0.12 * w, w, rot: Math.PI / 2 - 0.16 });
  },
};
